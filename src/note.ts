// Weekly note: the Worker builds a fact sheet from the data, a model writes the note citing [F#] after every number,
// and a validator rejects the note if any number is not in the facts it cites. Nothing unverified is stored.
import { createGateway, generateText, type LanguageModel } from "ai";
import { latestReport } from "./queries.ts";
import { congestion, weekStart, weeklyFlows } from "./history.ts";
import { GRAN_ROSARIO } from "./terminals.ts";
import { sha256 } from "./core.ts";

type Row = Record<string, any>;
/** `key` says what a fact is about ("arrived", "waiting", "sailed_week"…): the eval graders use it to find the sentence that reports each figure. The model never sees it. */
export interface Fact { id: string; text: string; key?: string }
export const DEFAULT_NOTE_MODEL = "anthropic/claude-sonnet-5.5";

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const label = (c: string) => c.replace(/_/g, " ");

/** Everything the note may say, as numbered one-line facts. */
export async function buildFacts(db: D1Database, ports = GRAN_ROSARIO): Promise<{ week_start: string; facts: Fact[] } | null> {
  const rep = await latestReport(db, "nabsa");
  if (!rep) return null;
  const facts: Fact[] = [];
  const add = (key: string, text: string) => facts.push({ id: `F${facts.length + 1}`, key, text });
  const where = ports.join(" + ");
  add("lineup", `Latest line-up: NABSA ${rep.label ?? ""} dated ${dm(rep.as_of)}/${rep.as_of.slice(0, 4)}, ports ${where}.`);

  const st = (await db.prepare(`SELECT status, COUNT(DISTINCT vessel_key) AS v, SUM(COALESCE(tons,0)) AS t FROM lineup_rows WHERE report_id = ? AND operation = 'load'
      AND commodity_group IN ('grain','oilseed_product','other_agri') AND port IN (${ports.map(() => "?").join(",")}) GROUP BY status`).bind(rep.report_id, ...ports).all<Row>()).results;
  for (const s of st.filter((x) => x.status !== "unknown")) add(s.status === "berthed" ? "alongside" : s.status, `${where}: ${s.v} vessels ${s.status === "berthed" ? "alongside" : s.status}, ${n(s.t)} t of grains and oilseed products.`);

  const f: Row = await weeklyFlows(db, { group_by: "commodity", ports });
  const wk = f.weeks.at(-1);
  if (wk) {
    add("sailed_week", `Week of ${dm(wk)}: ${n(f.totals[wk])} t sailed from ${where} on ${f.vessels[wk]} vessel${f.vessels[wk] === 1 ? "" : "s"} (positions that left the line-up while alongside).`);
    const prev = f.weeks.at(-2);
    if (prev) {
      // "up 14%" / "down 3%", and both weeks named: a signed "-3%" invites "down 3%", which is not the number in the fact.
      const pct = f.totals[prev] ? Math.round(((f.totals[wk] - f.totals[prev]) / f.totals[prev]) * 100) : null;
      const vs = pct === null ? `there is no comparison for the week of ${dm(wk)}` : `the week of ${dm(wk)} is ${pct ? `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on it` : "level with it"}`;
      add("sailed_previous_week", `Week of ${dm(prev)}: ${n(f.totals[prev])} t sailed, so ${vs}.`);
    }
    else add("history", `Only one week of history is stored (since ${dm(f.coverage.first_report)}), so there is no week-on-week comparison yet.`);
    for (const r of f.rows.slice(0, 4)) if (r.latest_week) add("sailed_commodity", `Week of ${dm(wk)}: ${n(r.latest_week)} t of ${label(r.commodity)} sailed on ${r.vessels_latest_week} vessel${r.vessels_latest_week === 1 ? "" : "s"}.`);
    for (const key of ["charterer", "destination"] as const) {
      const g: Row = await weeklyFlows(db, { group_by: key, ports });
      const top = g.rows.filter((r: Row) => r[key] !== "UNKNOWN" && r.latest_week > 0).slice(0, 3); // a shipper of an earlier week is not a top shipper of this one
      if (top.length) add(key === "charterer" ? "top_shippers" : "top_destinations", `Week of ${dm(wk)}, top ${key === "charterer" ? "shippers" : "destinations"} by tonnes sailed: ${top.map((r: Row) => `${r[key]} ${n(r.latest_week)} t`).join("; ")}.`);
    }
  }

  const c: Row = await congestion(db, { ports });
  for (const r of (c.rows ?? []).filter((x: Row) => x.days_of_lineup !== null).slice(0, 3))
    add("queue", `${r.terminal}: ${n(r.queued_tons_7d)} t queued for the next 7 days against ${n(r.magyp_loaded_last_week)} t loaded last week (MAGyP), about ${r.days_of_lineup} days of line-up.`);
  const waiting = (c.rows ?? []).flatMap((r: Row) => r.waiting_now.map((w: Row) => ({ ...w, terminal: r.terminal }))).filter((w: Row) => w.days !== null).sort((a: Row, b: Row) => b.days - a.days);
  if (c.waiting_vessels) add("waiting", `${c.waiting_vessels} vessels are waiting to berth${waiting.length ? `; the longest wait is ${waiting[0].vessel} at ${waiting[0].terminal}, ${waiting[0].days} days since arrival on ${dm(waiting[0].since)}` : ""}.`);

  const mg = await latestReport(db, "magyp");
  if (mg) {
    const t = (await db.prepare(`SELECT port, tons FROM port_totals WHERE report_id = ? AND kind = 'next_15_days' AND commodity = 'total' AND port IN (${ports.map(() => "?").join(",")})`).bind(mg.report_id, ...ports).all<Row>()).results;
    for (const r of t) add("magyp", `MAGyP (${dm(mg.as_of)}): ${n(r.tons)} t to load at ${r.port} in the next 15 days.`);
  }
  return { week_start: weekStart(rep.as_of), facts };
}

// A date stays whole ("30/11" does not vouch for 30 or 11; "04/12/2026" also gives "4/12"), and a minus counts
// unless it is a hyphen after a word or number ("-11%" is not 11; "2026-12" is not -12).
export const numbers = (s: string) =>
  (s.replace(/\u2212/g, "-").match(/\d+(?:\/\d+)+|(?:(?<!\w)-)?\d[\d,]*(?:\.\d+)?/g) ?? []).flatMap((x) => {
    if (!x.includes("/")) return [String(Number(x.replace(/,/g, "")))];
    const d = x.split("/").map(Number);
    return d.length === 3 ? [d.join("/"), d.slice(0, 2).join("/")] : [d.join("/")];
  });

/**
 * The note cut into sentences, each with the facts it cites. Citations written after the end of a sentence
 * ("A. B. [F1][F2]") also cover the uncited sentences before them on that line, back to the previous cited
 * sentence: a bullet cited once at its end.
 */
export function citedSentences(body: string): { text: string; cited: string[] }[] {
  const sentences: { text: string; line: number; closed: boolean; cited: string[] }[] = [];
  body.split(/\n+/).forEach((text, line) => {
    // The full stop of an abbreviation does not end a sentence ("NABSA Circ. 230", "14% vs. the previous week").
    for (const p of text.split(/(?<=[.!?])(?<!\b(?:Circ|vs|approx)\.)\s+/i).map((s) => s.trim()).filter(Boolean)) {
      // "… 196,000 t. [F2]": citations right after the full stop belong to the sentence before them. From the line
      // above only when the line holds nothing else; "[F2] More text" on a new line cites its own sentence.
      const prev = sentences.at(-1);
      const group = prev && p.match(/^(\[F\d+\][\s,;]*)+/)?.[0];
      const lead = group && (prev.line === line || group.length === p.length) ? group : undefined;
      if (prev && lead) { prev.text += " " + lead.trim(); prev.closed ||= prev.line === line; }
      const rest = lead ? p.slice(lead.length).trim() : p;
      if (rest) sentences.push({ text: rest, line, closed: false, cited: [] });
    }
  });
  let closing: (typeof sentences)[number] | undefined;
  for (let i = sentences.length - 1; i >= 0; i--) {
    const s = sentences[i];
    s.cited = own(s.text);
    if (s.cited.length) closing = s.closed ? s : undefined;
    else if (closing?.line === s.line) s.cited = closing.cited;
  }
  return sentences.map(({ text, cited }) => ({ text, cited }));
}
const own = (text: string) => [...text.matchAll(/\[(F\d+)\]/g)].map((m) => m[1]);
/** The numbers a sentence states, citations left out. */
export const stated = (text: string) => numbers(text.replace(/\[F\d+\]/g, ""));

/** Every number in the note must appear in a fact cited in the same sentence. Returns the problems found. */
export function validateNote(body: string, facts: Fact[]): string[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const problems: string[] = [];
  for (const { text, cited } of citedSentences(body)) {
    for (const id of own(text)) if (!byId.has(id)) problems.push(`unknown citation [${id}]`);
    const nums = stated(text);
    if (!nums.length) continue;
    const allowed = new Set(cited.flatMap((id) => numbers(byId.get(id)?.text ?? "")));
    for (const x of nums) if (!allowed.has(x)) problems.push(`"${x}" in "${text.slice(0, 80)}" is not in the cited facts ${cited.length ? cited.join(",") : "(none cited)"}`);
  }
  return problems;
}

// The eval (docs/evals.md) measures this prompt: a pull request that changes it runs the smoke eval.
export const SYSTEM = `You write the weekly note of a grain freight and operations desk about the Argentine ports named in the facts.
Use ONLY the facts given, and name ports and regions only as the facts name them.
After every sentence that contains a number, cite the fact(s) it comes from as [F#]: the headline too, and each sentence of a bullet that has two.
Copy numbers exactly as written in the facts (same rounding, same thousands separators, same sign, dates as dd/mm). Do not compute new numbers.
If history is short, say so plainly. No forecasts, no prices, no adjectives about markets.
Format: a one-line headline, then 4 to 6 short bullet points. English. At most 160 words.`;

export async function writeNote(model: LanguageModel, facts: Fact[]) {
  const sheet = facts.map((f) => `[${f.id}] ${f.text}`).join("\n");
  let feedback = "";
  const drafts: string[] = [];
  // Tokens of every attempt, rejected drafts included: they are paid for too.
  const usage = { input_tokens: 0, output_tokens: 0 };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await generateText({ model, system: SYSTEM, prompt: `Facts:\n${sheet}${feedback}`, temperature: 0 });
    const text = r.text;
    usage.input_tokens += r.usage.inputTokens ?? 0; usage.output_tokens += r.usage.outputTokens ?? 0;
    const problems = validateNote(text, facts);
    if (!problems.length) return { body: text.trim(), attempts: attempt, rejected_drafts: drafts, usage };
    drafts.push(text);
    feedback = `\n\nYour previous draft was rejected:\n- ${problems.slice(0, 10).join("\n- ")}\nRewrite it so every number is copied from a cited fact.`;
  }
  // The rejected drafts go to the caller (the cron logs them): without them a rejection cannot be explained afterwards.
  return { error: "the model could not produce a note whose numbers all match the cited facts", feedback, rejected_drafts: drafts, usage };
}

export async function generateWeeklyNote(db: D1Database, opts: { apiKey?: string; modelId?: string; model?: LanguageModel }) {
  const built = await buildFacts(db);
  if (!built) return { error: "no NABSA report" };
  const modelId = opts.modelId ?? DEFAULT_NOTE_MODEL;
  const model = opts.model ?? (opts.apiKey ? createGateway({ apiKey: opts.apiKey })(modelId) : null);
  if (!model) return { error: "AI_GATEWAY_API_KEY is not set" };
  const factsJson = JSON.stringify(built.facts);
  const noteId = `${built.week_start}:${(await sha256(new TextEncoder().encode(factsJson))).slice(0, 12)}`;
  const existing = await db.prepare("SELECT note_id FROM weekly_notes WHERE note_id = ?").bind(noteId).first();
  if (existing) return { note_id: noteId, status: "unchanged" }; // same facts, same note: no new model call
  const out = await writeNote(model, built.facts);
  if ("error" in out) return out;
  await db.prepare("INSERT INTO weekly_notes (note_id, week_start, model, facts_json, body, created_at) VALUES (?,?,?,?,?,?)")
    .bind(noteId, built.week_start, opts.model ? "test-model" : modelId, factsJson, out.body, new Date().toISOString()).run();
  return { note_id: noteId, status: "new", attempts: out.attempts, rejected_drafts: out.rejected_drafts };
}

export async function latestNote(db: D1Database) {
  const r = await db.prepare("SELECT * FROM weekly_notes ORDER BY created_at DESC LIMIT 1").first<Row>();
  if (!r) return null;
  // The judge's verdict on this note (src/judge.ts), null until the cron has judged it.
  const judge = r.judge_verdict ? { model: r.judge_model, verdict: r.judge_verdict, explanation: r.judge_explanation, judged_at: r.judged_at } : null;
  return { note_id: r.note_id, week_start: r.week_start, model: r.model, created_at: r.created_at, body: r.body, facts: JSON.parse(r.facts_json) as Fact[], judge };
}
