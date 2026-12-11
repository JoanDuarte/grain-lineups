import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { MockLanguageModelV4 } from "ai/test";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents } from "../src/history.ts";
import { buildFacts, generateWeeklyNote, latestNote, validateNote, writeNote } from "../src/note.ts";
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
    expect(b.facts[0]).toEqual({ id: "F1", text: "Latest line-up: NABSA Circ. 227 dated 04/12/2026, ports SAN LORENZO + ROSARIO." });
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
    expect(validateNote("30 vessels are waiting [F1].", facts)[0]).toMatch(/"30"/); // 30 only exists inside 30/11
    expect(validateNote("2026 was a record [F1].", facts)[0]).toMatch(/"2026"/);
    expect(validateNote("Week-on-week 196,000 t [F1].", facts)).toEqual([]); // a hyphen is not a minus
  });

  it("lets the citations that close a bullet vouch for its earlier sentences, on that line only", () => {
    const facts = [{ id: "F1", text: "Week of 30/11: 512,300 t sailed." }, { id: "F2", text: "3 vessels waiting." }];
    expect(validateNote("- 512,300 t sailed in the week of 30/11. 3 vessels are waiting. [F1][F2]", facts)).toEqual([]);
    expect(validateNote("- 512,300 t sailed. 4 vessels are waiting. [F1][F2]", facts)).toEqual([expect.stringMatching(/"4" .* F1,F2/)]); // not in the borrowed facts
    expect(validateNote("- 512,300 t sailed [F1]. 3 vessels are waiting.", facts)).toEqual([expect.stringMatching(/"3" .*none cited/)]); // nothing cited after it
    expect(validateNote("- 3 vessels are waiting.\n- 512,300 t sailed [F1][F2].", facts)).toEqual([expect.stringMatching(/"3" .*none cited/)]); // another line
  });

  it("does not end a sentence at \"Circ.\"", () => {
    const facts = [{ id: "F1", text: "Latest line-up: NABSA Circ. 230 dated 11/12/2026." }];
    expect(validateNote("The latest line-up [F1] is NABSA Circ. 230.", facts)).toEqual([]);
    expect(validateNote("It is NABSA Circ. 230 [F1]. It lists 101 vessels.", facts)).toEqual([expect.stringMatching(/"101" .*none cited/)]); // a real full stop still ends one
  });

  // The real case (test/circ230.ts): every draft cites two-sentence bullets once, at the end, and all were rejected.
  it("accepts the drafts the model writes for the Circ. 230 fact sheet", async () => {
    expect(await writeNote(mock(f.first_draft, f.retry_draft), f.facts)).toEqual({ body: f.first_draft, attempts: 1 });
    for (const draft of [f.retry_draft, ...f.other_first_drafts]) expect(validateNote(draft, f.facts)).toEqual([]);
  });

  it("stores a note only after it passes validation, retrying once with the problems", async () => {
    await load();
    const facts = (await buildFacts(env.DB))!.facts;
    const good = `Gran Rosario line-up [F1]\n- ${facts[1].text} [F2]`;
    const r: any = await generateWeeklyNote(env.DB, { model: mock("Exports jumped 40% this week.", good) });
    expect(r, JSON.stringify(r)).toMatchObject({ status: "new", attempts: 2 });
    const n = (await latestNote(env.DB))!;
    expect(n.body).toBe(good);
    expect(n.facts).toEqual(facts);
    expect(((await generateWeeklyNote(env.DB, { model: mock("never called") })) as any).status).toBe("unchanged");
  });

  it("refuses to store a note that keeps inventing numbers", async () => {
    await load();
    await env.DB.prepare("DELETE FROM weekly_notes").run(); // storage is shared across the tests of a file
    const r: any = await generateWeeklyNote(env.DB, { model: mock("Exports jumped 40% this week.") });
    expect(r).toMatchObject({ error: expect.stringMatching(/could not produce/), drafts: ["Exports jumped 40% this week.", "Exports jumped 40% this week."] });
    expect(await latestNote(env.DB)).toBeNull();
  });
});
