import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { MockLanguageModelV4 } from "ai/test";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents } from "../src/history.ts";
import { buildFacts, generateWeeklyNote, latestNote, validateNote } from "../src/note.ts";
import { derived, fixtureFetch } from "./helpers.ts";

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
    expect(r).toMatchObject({ error: expect.stringMatching(/could not produce/) });
    expect(await latestNote(env.DB)).toBeNull();
  });
});
