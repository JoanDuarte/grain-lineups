import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { MockLanguageModelV4 } from "ai/test";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents } from "../src/history.ts";
import { buildFacts, generateWeeklyNote, latestNote, validateNote, writeNote } from "../src/note.ts";
import { judgeLatestNote } from "../src/judge.ts";
import { derived, fixtureFetch } from "./helpers.ts";
import { CIRC_230 as f } from "./circ230.ts";

const NOW = new Date("2026-12-04T22:00:00Z");
async function load() {
  for (const d of await derived("nabsa_")) await store(env, ADAPTERS.nabsa, [d.fetched], NOW);
  await runAdapters(env, [ADAPTERS.magyp], fixtureFetch, NOW);
  await buildEvents(env.DB);
}
const mock = (...texts: string[]) => {
  let i = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: texts[Math.min(i++, texts.length - 1)] }],
      finishReason: { unified: "stop", raw: undefined },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
      warnings: [],
    }),
  });
};

describe("weekly note", () => {
  it("builds a fact sheet from the data, saying when history is too short to compare", async () => {
    await load();
    const b = (await buildFacts(env.DB))!;
    expect(b.week_start).toBe("2026-11-30");
    expect(b.facts[0]).toEqual({ id: "F1", key: "lineup", text: "Latest line-up: NABSA Circ. 227 dated 04/12/2026, ports SAN LORENZO + ROSARIO." });
    expect(b.facts.some((f) => f.text.startsWith("Only one week of history is stored"))).toBe(true);
    expect(b.facts.some((f) => /days of line-up/.test(f.text))).toBe(true);
  });

  it("rejects any number that is not in a cited fact", () => {
    const facts = [{ id: "F1", text: "Week of 30/11: 512,300 t sailed." }, { id: "F2", text: "3 vessels waiting." }];
    expect(validateNote("512,300 t sailed in the week of 30/11 [F1].", facts)).toEqual([]);
    expect(validateNote("512,300 t sailed [F2].", facts)[0]).toMatch(/512300/); // wrong citation
    expect(validateNote("About 500,000 t sailed [F1].", facts)[0]).toMatch(/500000/); // rounded = invented
    expect(validateNote("3 vessels are waiting.", facts)[0]).toMatch(/none cited/);
    expect(validateNote("See [F9].", facts)).toEqual(["unknown citation [F9]"]);
  });

  it("keeps the sign and dates whole, so a fact's date or a -11% can't vouch for another number", () => {
    const facts = [
      { id: "F1", text: "Latest line-up dated 04/12/2026; week of 30/11: 196,000 t sailed." },
      { id: "F2", text: "So the latest week is -11% vs the previous week." },
    ];
    expect(validateNote("Sailings fell -11% [F2]. Week of 30/11: 196,000 t [F1]. Line-up of 04/12 [F1].", facts)).toEqual([]);
    expect(validateNote("Sailings fell \u221211% [F2].", facts)).toEqual([]); // typographic minus
    expect(validateNote("Sailings rose 11% [F2].", facts)[0]).toMatch(/"11"/); // sign dropped
    expect(validateNote("Sailings fell \u201315% [F3].", [...facts, { id: "F3", text: "Week of 07/12 is up 15% on the previous week." }])[0]).toMatch(/"-15"/);
    expect(validateNote("Gran Rosario \u2013 up 15% [F3].", [...facts, { id: "F3", text: "Week of 07/12 is up 15% on the previous week." }])).toEqual([]);
    expect(validateNote("Circ. 223\u2013230 [F4].", [...facts, { id: "F4", text: "Circulars 223 and 230." }])).toEqual([]);
    expect(validateNote("", facts).length).toBeGreaterThan(0);
    expect(validateNote("   \n\t  ", facts).length).toBeGreaterThan(0);
    expect(validateNote("30 vessels are waiting [F1].", facts)[0]).toMatch(/"30"/); // 30 only exists inside 30/11
    expect(validateNote("2026 was a record [F1].", facts)[0]).toMatch(/"2026"/);
    expect(validateNote("Week-on-week 196,000 t [F1].", facts)).toEqual([]); // a hyphen is not a minus
  });

  it("lets citations written after a bullet's last full stop vouch for the uncited sentences before them, on that line only", () => {
    const facts = [{ id: "F1", text: "Week of 30/11: 512,300 t sailed." }, { id: "F2", text: "3 vessels waiting." }];
    const none = [expect.stringMatching(/"3" .*none cited/)];
    expect(validateNote("- 512,300 t sailed in the week of 30/11. 3 vessels are waiting. [F1][F2]", facts)).toEqual([]);
    expect(validateNote("- 512,300 t sailed. 4 vessels are waiting. [F1][F2]", facts)).toEqual([expect.stringMatching(/"4" .* F1,F2/)]); // not in those facts
    expect(validateNote("- 3 vessels are waiting. 512,300 t sailed [F1][F2].", facts)).toEqual(none); // cited inside the next sentence: that sentence only
    expect(validateNote("- 3 vessels are waiting. No change. 512,300 t sailed [F1]. Done. [F2]", facts)).toEqual(none); // a cited sentence stands in between
    expect(validateNote("- 512,300 t sailed [F1]. 3 vessels are waiting.", facts)).toEqual(none); // nothing cited after it
    expect(validateNote("- 3 vessels are waiting.\n- 512,300 t sailed. [F1][F2]", facts)).toEqual(none); // another line
    expect(validateNote("- 3 vessels are waiting.\n[F2] - 512,300 t sailed [F1].", facts)).toEqual(none); // a line's leading citation is its own
    expect(validateNote("- 3 vessels are waiting.\n  [F2]", facts)).toEqual([]); // unless the line holds only citations: they belong to the sentence above
    expect(validateNote("- 512,300 t sailed. 3 vessels are waiting.\n  [F1][F2]", facts)).toEqual([expect.stringMatching(/"512300" .*none cited/)]); // and cover that sentence only
  });

  it("does not end a sentence at an abbreviation's full stop", () => {
    const facts = [{ id: "F1", text: "Latest line-up: NABSA Circ. 230 dated 11/12/2026." }, { id: "F2", text: "The latest week is 14% vs the previous week." }];
    expect(validateNote("The latest line-up [F1] is NABSA Circ. 230.", facts)).toEqual([]);
    expect(validateNote("THE LATEST LINE-UP [F1] IS NABSA CIRC. 230.", facts)).toEqual([]);
    expect(validateNote("Sailings were 14% vs. the previous week [F2].", facts)).toEqual([]);
    expect(validateNote("It is NABSA Circ. 230 [F1]. It lists 101 vessels.", facts)).toEqual([expect.stringMatching(/"101" .*none cited/)]); // a real full stop still ends one
  });

  // The real case (test/circ230.ts): every draft cites two-sentence bullets once, at the end, and all were rejected.
  it("accepts the drafts the model writes for the Circ. 230 fact sheet", async () => {
    expect(await writeNote(mock(f.first_draft, f.retry_draft), f.facts)).toEqual({ body: f.first_draft, attempts: 1, rejected_drafts: [], usage: { input_tokens: 1, output_tokens: 1 } });
    for (const draft of [f.retry_draft, ...f.other_first_drafts]) expect(validateNote(draft, f.facts)).toEqual([]);
  });

  it("stores a note only after it passes validation, retrying once with the problems", async () => {
    await load();
    const facts = (await buildFacts(env.DB))!.facts;
    const good = `Gran Rosario line-up [F1]\n- ${facts[1].text} [F2]`;
    const r: any = await generateWeeklyNote(env.DB, { model: mock("Exports jumped 40% this week.", good) });
    expect(r, JSON.stringify(r)).toMatchObject({ status: "new", attempts: 2, rejected_drafts: ["Exports jumped 40% this week."] });
    const n = (await latestNote(env.DB))!;
    expect(n.body).toBe(good);
    expect(n.facts).toEqual(facts);
    expect(((await generateWeeklyNote(env.DB, { model: mock("never called") })) as any).status).toBe("unchanged");
  });

  it("refuses to store a note that keeps inventing numbers", async () => {
    await load();
    await env.DB.prepare("DELETE FROM weekly_notes").run(); // storage is shared across the tests of a file
    const r: any = await generateWeeklyNote(env.DB, { model: mock("Exports jumped 40% this week.") });
    expect(r).toMatchObject({ error: expect.stringMatching(/could not produce/), rejected_drafts: ["Exports jumped 40% this week.", "Exports jumped 40% this week."] });
    expect(await latestNote(env.DB)).toBeNull();

    const empty: any = await generateWeeklyNote(env.DB, { model: mock("", "   ") });
    expect(empty).toMatchObject({ error: expect.stringMatching(/could not produce/), rejected_drafts: ["", "   "] });
    expect(await latestNote(env.DB)).toBeNull();
  });

  it("judges the published note once and keeps the verdict beside it; a judge that cannot be reached leaves it for the next run", async () => {
    await load();
    await env.DB.prepare("DELETE FROM weekly_notes").run();
    expect(await judgeLatestNote(env.DB, { model: mock("never called") })).toBeNull(); // no note, nothing to judge
    const facts = (await buildFacts(env.DB))!.facts;
    await generateWeeklyNote(env.DB, { model: mock(`Gran Rosario line-up [F1]\n- ${facts[1].text} [F2]`) });
    expect((await latestNote(env.DB))!.judge).toBeNull();

    const down = new MockLanguageModelV4({ doGenerate: async () => { throw new Error("gateway timeout"); } });
    expect(await judgeLatestNote(env.DB, { model: down })).toMatchObject({ error: expect.stringMatching(/gateway timeout/) });
    expect(await judgeLatestNote(env.DB, {})).toMatchObject({ error: "AI_GATEWAY_API_KEY is not set" });
    expect((await latestNote(env.DB))!.judge).toBeNull();

    const verdict = { explanation: "The note says 12 vessels where F2 gives 9.", verdict: "incorrect" };
    expect(await judgeLatestNote(env.DB, { model: mock(JSON.stringify(verdict)) })).toMatchObject({ ...verdict, judge_model: "anthropic/claude-opus-5.5", add_to_eval_suite: true });
    expect((await latestNote(env.DB))!.judge).toMatchObject({ ...verdict, model: "anthropic/claude-opus-5.5" });
    expect(await judgeLatestNote(env.DB, { model: mock("never called") })).toBeNull(); // judged: no second call

    // "unknown" from the judge is a verdict and is stored. A reply that is not the asked object is not: the next run asks again.
    await env.DB.prepare("UPDATE weekly_notes SET judge_verdict = NULL").run();
    expect(await judgeLatestNote(env.DB, { model: mock("I would rather not say.") })).toMatchObject({ error: expect.stringMatching(/no usable verdict/) });
    expect((await latestNote(env.DB))!.judge).toBeNull();
    expect(await judgeLatestNote(env.DB, { model: mock(JSON.stringify({ explanation: "F6 does not say which week.", verdict: "unknown" })) })).toMatchObject({ verdict: "unknown", add_to_eval_suite: true });
    expect((await latestNote(env.DB))!.judge).toMatchObject({ verdict: "unknown" });
  });
});
