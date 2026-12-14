// The model half of the weekly-note eval. It runs the app's own writeNote and judgeNote (production's prompt, its two
// attempts and its validator) on the cases of evals/cases.json, and grades each note with evals/grade.ts and the judge.
// The model is reached through headless Claude Code (`claude -p`): a Claude subscription or CLAUDE_CODE_OAUTH_TOKEN,
// no API key. docs/evals.md explains how to read the results.
//
//   EVAL_MAX_CALLS=300 node scripts/eval.ts run --models claude-haiku-5-5,claude-sonnet-5-5 --reps 2   every case (or --cases a,b); resumes where it stopped
//   EVAL_MAX_CALLS=15 node scripts/eval.ts smoke [--summary file.md]                                   5 cases, production's model; exit 1 below the threshold
//   EVAL_MAX_CALLS=30 node scripts/eval.ts calibrate                                                   the judge on notes whose answer is known
//   node scripts/eval.ts report                                                                        the table of models, from the stored runs
//
// EVAL_MAX_CALLS is required by run, smoke and calibrate: the most calls the job may make. With EVAL_LEDGER (a file
// with one line per call made) the cap spans several commands; without it, this one.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import type { LanguageModel } from "ai";
import { DEFAULT_NOTE_MODEL, type Fact, SYSTEM, writeNote } from "../src/note.ts";
import { JUDGE_SYSTEM, RUBRIC, judgeModelFor, judgeNote } from "../src/judge.ts";
import { type Check, type Expected, gradeNote } from "../evals/grade.ts";
import { CALIBRATION_CASES, calibrationSet } from "../evals/calibration.ts";

// US$ per million tokens, input and output: Anthropic's public list prices on 11/12/2026 (the AI Gateway charges the same).
const PRICE: Record<string, [number, number]> = { "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10], "claude-opus-5-5": [4, 20] };
// Production sends no effort, so each model runs at the API's default. Claude Code has its own default: name the API's.
const EFFORT: Record<string, string> = { "claude-haiku-5-5": "medium", "claude-sonnet-5-5": "high", "claude-opus-5-5": "medium" };
/** The floor a model must reach to write the note, and the correct notes the smoke eval needs out of its 5 cases. */
export const FLOOR = 0.95, SMOKE_MIN_CORRECT = 4;

const root = new URL("..", import.meta.url).pathname;
const json = (p: string) => JSON.parse(readFileSync(root + p, "utf8"));
const lines = (p: string): any[] => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const cliId = (gatewayId: string) => gatewayId.replace("anthropic/", "").replace(".", "-"); // anthropic/claude-sonnet-5.5 -> claude-sonnet-5-5
const sha8 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 8);
// A stored run counts only for the prompts (the writer's and the judge's) and the fact sheet it was made with.
const judgeId = sha8(JUDGE_SYSTEM + RUBRIC), promptId = `${sha8(SYSTEM)}-${judgeId}`, factsId = (c: { facts: Fact[] }) => sha8(JSON.stringify(c.facts));

type Tokens = { input_tokens: number; output_tokens: number };
interface Call extends Tokens { model: string; stop_reason: string }
/** The job must stop: its call cap is reached, or the account's usage limit is (every further call would be refused). */
class Stop extends Error {}

/** The calls a job may make. Required: every run spends the subscription, so its cap is agreed before it starts. */
export function callCap(raw = process.env.EVAL_MAX_CALLS): number {
  const n = Number(raw);
  if (!raw?.trim() || !Number.isInteger(n) || n <= 0) {
    throw new Error(`EVAL_MAX_CALLS must be a positive whole number (got ${JSON.stringify(raw ?? null)}). Agree a call cap before the run, e.g. EVAL_MAX_CALLS=15 node scripts/eval.ts smoke (docs/evals.md).`);
  }
  return n;
}

let made = 0; // calls made by this process, when no EVAL_LEDGER counts them across commands
function claude(args: string[], stdin: string): Promise<any> {
  const ledger = process.env.EVAL_LEDGER, max = callCap();
  if ((ledger ? lines(ledger).length : made) >= max) throw new Stop(`call cap reached: ${max} calls${ledger ? ` in ${ledger}` : ""}`);
  made++;
  if (ledger) appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), model: args[args.indexOf("--model") + 1] }) + "\n");
  return new Promise((resolve, reject) => {
    // A neutral folder: no project instructions reach the model.
    const p = spawn("claude", args, { cwd: tmpdir(), timeout: 600_000 });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => { try { resolve(JSON.parse(out)); } catch { reject(new Error(`claude exited with ${code}: ${(err || out).trim().slice(0, 300)}`)); } });
    p.stdin.end(stdin);
  });
}

/** A model for the AI SDK that answers through `claude -p`, with no tools, no settings and the given system prompt. */
export function cliModel(id: string, calls: Call[] = []): LanguageModel {
  const text = (c: unknown) => (typeof c === "string" ? c : (c as { text?: string }[]).map((p) => p.text ?? "").join(""));
  return {
    specificationVersion: "v4", provider: "claude-code", modelId: id, supportedUrls: {},
    async doGenerate(o) {
      const of = (role: string) => o.prompt.filter((m) => m.role === role).map((m) => text(m.content)).join("\n\n");
      const schema = o.responseFormat?.type === "json" ? o.responseFormat.schema : undefined;
      const r = await claude(["-p", "--model", id, "--effort", EFFORT[id] ?? "medium", "--system-prompt", of("system"), "--tools", "", "--setting-sources", "", "--strict-mcp-config",
        "--disable-slash-commands", "--no-session-persistence", "--output-format", "json", ...(schema ? ["--json-schema", JSON.stringify(schema)] : [])], of("user"));
      const u = r.usage, served = Object.keys(r.modelUsage ?? {});
      if (r.is_error && /hit your .*limit|usage limit|rate limit/i.test(String(r.result))) throw new Stop(`usage limit: ${String(r.result).slice(0, 200)}`);
      if (r.is_error || !u || !served.includes(id)) throw new Error(`claude -p did not answer with ${id}: ${String(r.result ?? r.subtype).slice(0, 300)} (models: ${served.join(", ") || "none"})`);
      // The tokens of the answer itself (`usage`), where Claude Code adds about 1,000 input tokens of its own. Cached
      // input counts as plain input: production sends no cache. Not `modelUsage`, which also counts a background call
      // Claude Code makes to Haiku. (The Haiku and Sonnet runs stored on 11-12 Dec 2026 were taken from `modelUsage`:
      // the same for Sonnet, and for Haiku that call is inside its figures.)
      const call = { model: id, stop_reason: String(r.stop_reason), input_tokens: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output_tokens: u.output_tokens };
      calls.push(call);
      // With a schema the answer comes as a tool call (stop_reason "tool_use"): what counts is that the object is there.
      const done = schema ? r.structured_output !== undefined : r.stop_reason === "end_turn";
      return {
        content: [{ type: "text", text: schema ? JSON.stringify(r.structured_output ?? null) : String(r.result ?? "") }],
        finishReason: { unified: done ? "stop" : r.stop_reason === "max_tokens" ? "length" : "other", raw: call.stop_reason },
        usage: { inputTokens: { total: call.input_tokens, noCache: undefined, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: call.output_tokens, text: undefined, reasoning: undefined } },
        warnings: [],
      };
    },
    doStream() { throw new Error("the eval does not stream"); },
  };
}

type Case = { id: string; facts: Fact[] };
type Outcome = "correct" | "incorrect" | "unknown" | "code_fail" | "no_note" | "cut_short" | "error";
interface Run {
  case: string; model: string; rep: number; prompt: string; facts: string; outcome: Outcome; attempts?: number; body?: string | null; rejected_drafts?: string[];
  checks?: Check[]; judge?: { model: string; verdict: string; explanation: string }; usage?: { writer: Tokens; judge: Tokens }; error?: string;
}

/**
 * One note, graded. It is correct when the app produced a note (the validator passed within its two attempts), every
 * code check passes and the judge says "correct". Calls that failed or were cut short are set apart, not counted as wrong.
 */
async function runCase(c: Case, e: Expected, model: string, rep: number): Promise<Run> {
  const base = { case: c.id, model, rep, prompt: promptId, facts: factsId(c) };
  try {
    const calls: Call[] = [];
    const w = await writeNote(cliModel(model, calls), c.facts);
    const usage = { writer: w.usage, judge: { input_tokens: 0, output_tokens: 0 } };
    const cut = calls.find((x) => x.stop_reason !== "end_turn");
    if (cut) return { ...base, outcome: "cut_short", error: `the writer stopped with ${cut.stop_reason}`, usage };
    if (!("body" in w) || !w.body) return { ...base, outcome: "no_note", attempts: 2, body: null, rejected_drafts: w.rejected_drafts, usage };
    const checks = gradeNote(w.body, c.facts, e);
    const judge = cliId(judgeModelFor(model));
    const { usage: ju, no_verdict, ...verdict } = await judgeNote(cliModel(judge), c.facts, w.body);
    if (no_verdict) return { ...base, outcome: "error", error: `judge (${judge}): ${verdict.explanation}`, body: w.body, usage: { ...usage, judge: ju } };
    const outcome = checks.some((k) => !k.pass) ? "code_fail" : verdict.verdict;
    return { ...base, outcome, attempts: w.attempts, body: w.body, rejected_drafts: w.rejected_drafts, checks, judge: { model: judge, ...verdict }, usage: { ...usage, judge: ju } };
  } catch (err) {
    if (err instanceof Stop) throw err;
    return { ...base, outcome: "error", error: String(err).slice(0, 400) };
  }
}

async function pool<T>(jobs: (() => Promise<T>)[], size: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); } }));
  return out;
}

const why = (r: Run) =>
  r.outcome === "code_fail" ? r.checks!.filter((k) => !k.pass).map((k) => `${k.name}: ${k.detail}`).join("; ")
  : r.outcome === "no_note" ? "the validator rejected both drafts"
  : r.outcome === "incorrect" || r.outcome === "unknown" ? `judge (${r.judge!.model}): ${r.judge!.explanation}`
  : r.error ?? "";
const usd = (model: string, t: Tokens) => (t.input_tokens * PRICE[model][0] + t.output_tokens * PRICE[model][1]) / 1e6;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (a: number, b: number) => (b ? `${Math.round((1000 * a) / b) / 10}%` : "n/a");
const money = (x: number) => `$${x.toFixed(x < 0.01 ? 5 : 4)}`;
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 400);

function report(runs: Run[]): string {
  const out = [`Prompt ${promptId}, ${new Set(runs.map((r) => r.case)).size} cases. A note is correct when the app produced it, every code check passes and the judge says so. Cost is what the tokens of each call would cost at the public API price; Claude Code adds about 1,000 input tokens per call that production does not send.`, "",
    "| model | notes | correct | accuracy | runs | passes 95% | not correct | set apart | attempts | writer tokens in / out | cost per note | cost per correct note | judge cost per note |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const model of new Set(runs.map((r) => r.model))) {
    const all = runs.filter((r) => r.model === model), counted = all.filter((r) => r.outcome !== "error" && r.outcome !== "cut_short");
    const ok = counted.filter((r) => r.outcome === "correct"), n = (o: Outcome) => counted.filter((r) => r.outcome === o).length;
    const cost = sum(counted.map((r) => usd(model, r.usage!.writer)));
    const judged = counted.filter((r) => r.judge), judgeCost = sum(judged.map((r) => usd(r.judge!.model, r.usage!.judge)));
    const reps = [...new Set(counted.map((r) => r.rep))].sort().map((rep) => { const x = counted.filter((r) => r.rep === rep); return `${x.filter((r) => r.outcome === "correct").length}/${x.length}`; });
    out.push(`| ${model} | ${counted.length} | ${ok.length} | ${pct(ok.length, counted.length)} | ${reps.join(", ")} | ${counted.length && ok.length / counted.length >= FLOOR ? "yes" : "no"} | ` +
      `${n("code_fail")} code, ${n("incorrect")} judge, ${n("unknown")} unknown, ${n("no_note")} no note | ${all.length - counted.length} | ${(sum(counted.map((r) => r.attempts ?? 2)) / (counted.length || 1)).toFixed(2)} | ` +
      `${Math.round(sum(counted.map((r) => r.usage!.writer.input_tokens)) / (counted.length || 1))} / ${Math.round(sum(counted.map((r) => r.usage!.writer.output_tokens)) / (counted.length || 1))} | ` +
      `${money(cost / (counted.length || 1))} | ${ok.length ? money(cost / ok.length) : "n/a"} | ${judged.length ? money(judgeCost / judged.length) : "n/a"} |`);
  }
  const bad = runs.filter((r) => r.outcome !== "correct");
  if (bad.length) out.push("", "| case | model | run | result | why |", "|---|---|---|---|---|", ...bad.map((r) => `| ${r.case} | ${r.model} | ${r.rep} | ${r.outcome} | ${cell(why(r))} |`));
  return out.join("\n");
}

async function main() {
  const { positionals: [cmd], values: v } = parseArgs({ allowPositionals: true, options: {
    models: { type: "string", default: cliId(DEFAULT_NOTE_MODEL) }, reps: { type: "string", default: "2" }, concurrency: { type: "string", default: "2" },
    out: { type: "string", default: root + "evals/results/runs.jsonl" }, summary: { type: "string" }, cases: { type: "string" }, judges: { type: "string", default: "claude-opus-5-5,claude-sonnet-5-5" },
  } });
  const cases: Case[] = json("evals/cases.json").filter((c: Case) => !v.cases || v.cases.split(",").includes(c.id)), golden: { id: string; smoke: boolean; expected: Expected }[] = json("evals/golden.json").cases;
  const expected = (id: string) => golden.find((g) => g.id === id)!.expected;
  mkdirSync(dirname(v.out), { recursive: true });
  // Every command but `report` calls the model: no cap, no start.
  if (cmd === "run" || cmd === "smoke" || cmd === "calibrate") callCap();

  if (cmd === "run") {
    const key = (r: { case: string; model: string; rep: number; prompt: string; facts: string }) => [r.case, r.model, r.rep, r.prompt, r.facts].join("|");
    const done = new Set(lines(v.out).filter((r: Run) => r.outcome !== "error").map(key));
    const jobs = v.models.split(",").flatMap((model) => Array.from({ length: Number(v.reps) }, (_, i) => cases.map((c) => ({ c, model, rep: i + 1 }))).flat())
      .filter((j) => !done.has(key({ case: j.c.id, model: j.model, rep: j.rep, prompt: promptId, facts: factsId(j.c) })));
    console.log(`${jobs.length} notes to write (${done.size} already stored), prompt ${promptId}`);
    await pool(jobs.map((j) => async () => {
      const r = await runCase(j.c, expected(j.c.id), j.model, j.rep);
      appendFileSync(v.out, JSON.stringify(r) + "\n");
      console.log(`${r.model} ${r.case} #${r.rep}: ${r.outcome}${r.outcome === "correct" ? "" : ` (${why(r).slice(0, 160)})`}`);
    }), Number(v.concurrency));
  } else if (cmd === "smoke") {
    const model = v.models.split(",")[0];
    const runs = await pool(cases.filter((c) => golden.find((g) => g.id === c.id)!.smoke).map((c) => () => runCase(c, expected(c.id), model, 1)), Number(v.concurrency));
    const ok = runs.filter((r) => r.outcome === "correct").length, failed = runs.filter((r) => r.outcome === "error" || r.outcome === "cut_short");
    const state = failed.length ? "could not run" : ok >= SMOKE_MIN_CORRECT ? "passed" : "failed";
    const md = [`### Weekly-note smoke eval ${state}: ${ok} of ${runs.length} notes correct (needs ${SMOKE_MIN_CORRECT})`, "",
      `Model ${model}, prompt ${promptId}. Each case is one circular and one port zone; the note is written with the prompt of this branch and graded by code against \`evals/golden.json\` and by the judge.`, "",
      "| case | result | why |", "|---|---|---|", ...runs.map((r) => `| ${r.case} | ${r.outcome} | ${cell(why(r))} |`)].join("\n");
    console.log(md);
    if (v.summary) writeFileSync(v.summary, md + "\n");
    // 2: the eval itself did not run (no credentials, the CLI failed). 1: it ran and the notes are not good enough.
    process.exitCode = failed.length ? 2 : ok >= SMOKE_MIN_CORRECT ? 0 : 1;
  } else if (cmd === "calibrate") {
    // Verdicts given under an earlier rubric or fact sheet stay in the file and are left out of the table.
    const file = root + "evals/results/calibration.jsonl", mine = (r: any) => r.rubric === judgeId && r.facts === factsId(cases.find((c) => c.id === r.id.split("/")[0])!);
    const done = new Set(lines(file).filter(mine).map((r) => `${r.judge}|${r.id}`));
    const set = CALIBRATION_CASES.filter((id) => cases.some((c) => c.id === id)).flatMap((id) => calibrationSet(cases.find((c) => c.id === id)!, expected(id)));
    const jobs = v.judges.split(",").flatMap((judge) => set.filter((x) => !done.has(`${judge}|${x.id}`)).map((x) => async () => {
      const { usage, no_verdict: _, ...verdict } = await judgeNote(cliModel(judge), cases.find((c) => c.id === x.case)!.facts, x.body);
      appendFileSync(file, JSON.stringify({ judge, rubric: judgeId, facts: factsId(cases.find((c) => c.id === x.case)!), id: x.id, label: x.label, code_can_tell: x.code_can_tell, why: x.why, ...verdict, usage }) + "\n");
      console.log(`${judge} ${x.id}: ${verdict.verdict} (labelled ${x.label})`);
    }));
    await pool(jobs, Number(v.concurrency));
    const rows = lines(file).filter(mine), out = ["| judge | agrees with the code graders | catches what only a reader sees | unknown | cost per verdict |", "|---|---|---|---|---|"];
    for (const judge of new Set(rows.map((r) => r.judge))) {
      const its = rows.filter((r) => r.judge === judge), code = its.filter((r) => r.code_can_tell), reader = its.filter((r) => !r.code_can_tell), agree = (xs: any[]) => xs.filter((r) => r.verdict === r.label).length;
      out.push(`| ${judge} | ${agree(code)} of ${code.length} | ${agree(reader)} of ${reader.length} | ${its.filter((r) => r.verdict === "unknown").length} | ${money(sum(its.map((r) => usd(judge, r.usage))) / its.length)} |`);
    }
    const off = rows.filter((r) => r.verdict !== r.label);
    if (off.length) out.push("", "| judge | note | labelled | judge said | explanation |", "|---|---|---|---|---|", ...off.map((r) => `| ${r.judge} | ${r.id} | ${r.label}: ${r.why} | ${r.verdict} | ${cell(r.explanation)} |`));
    console.log(out.join("\n"));
    writeFileSync(root + "evals/results/calibration.md", out.join("\n") + "\n");
  } else if (cmd === "report") {
    // The last stored run of each note counts (a run that failed and was repeated is one note). Graded again with the
    // graders as they are now: what a stored run keeps for good is the note and the judge's verdict.
    const last = new Map<string, Run>();
    for (const r of lines(v.out) as Run[]) if (r.prompt === promptId && r.facts === factsId(cases.find((c) => c.id === r.case)!)) last.set([r.case, r.model, r.rep].join("|"), r);
    const md = report([...last.values()].map((r) => {
      if (!r.body || !r.judge) return r;
      const checks = gradeNote(r.body, cases.find((c) => c.id === r.case)!.facts, expected(r.case));
      return { ...r, checks, outcome: checks.some((k) => !k.pass) ? "code_fail" : (r.judge.verdict as Outcome) };
    }));
    console.log(md);
    writeFileSync(v.summary ?? root + "evals/results/report.md", md + "\n");
  } else {
    console.error("usage: node scripts/eval.ts run|smoke|calibrate|report (see the head of the file)");
    process.exitCode = 2;
  }
}

if (import.meta.main) await main().catch((e) => { console.error(String(e)); process.exitCode = 2; });
