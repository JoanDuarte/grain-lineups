// NABSA Circ. 230 (11/12/2026): the weekly note said "10 vessels are waiting to berth" next to "9 vessels arrived",
// and the page said "14 sailed" for 10 vessels. A vessel loading two cargoes has two rows; it is one vessel.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents, congestion } from "../src/history.ts";
import { buildFacts } from "../src/note.ts";
import { clearApiCache, handleApi } from "../src/api.ts";
import { changesSinceLast } from "../src/queries.ts";
import { vesselKey } from "../src/core.ts";
import { derived } from "./helpers.ts";

const PORTS = ["SAN LORENZO", "ROSARIO"];
const unique = (xs: any[]) => new Set(xs.map((x) => vesselKey(x.vessel))).size;

// The committed editions of 30/11 to 04/12, then Circ. 230 (fixtures/derived/circ230_2026-12-11.json, parsed from the same file production stored).
async function load() {
  for (const d of [...(await derived("nabsa_")), ...(await derived("circ230_"))]) await store(env, ADAPTERS.nabsa, [d.fetched], new Date("2026-12-11T23:20:00Z"));
  await buildEvents(env.DB);
}

describe("vessel counts on Circ. 230", () => {
  it("lists each waiting vessel once per terminal and counts it once overall", async () => {
    await load();
    const c: any = await congestion(env.DB, { ports: PORTS });
    expect(c.report.label).toBe("Circ. 230");
    for (const r of c.rows) expect(unique(r.waiting_now), r.terminal).toBe(r.waiting_now.length);
    // DEANA waits with two cargoes (30,000 t + 5,000 t): one entry, both cargoes.
    expect(c.rows.find((r: any) => r.terminal === "SAN LORENZO / COFCO TIMBUES SOUTH").waiting_now.filter((w: any) => w.vessel === "DEANA"))
      .toEqual([{ vessel: "DEANA", since: "2026-12-09", days: 2, tons: 35000 }]);
    // FYNBOS GALAXY waits for two terminals: listed at both, counted once.
    expect(c.rows.filter((r: any) => r.waiting_now.some((w: any) => w.vessel === "FYNBOS GALAXY")).length).toBe(2);
    expect(c.waiting_vessels).toBe(9);
  });

  it("writes the same number of vessels waiting as arrived in the note's facts", async () => {
    await load();
    const facts = (await buildFacts(env.DB))!.facts.map((f) => f.text);
    expect(facts).toContain("SAN LORENZO + ROSARIO: 9 vessels arrived, 331,000 t of grains and oilseed products.");
    expect(facts).toContain("9 vessels are waiting to berth; the longest wait is LADY SACHA at ROSARIO / CARGILL VGG, 18 days since arrival on 23/11.");
  });

  it("counts vessels, not positions, in the page's change counts and the diff summary", async () => {
    await load();
    const { changes } = await (await handleApi(env.DB, new URL("http://x/api/today")))!.json<any>();
    const of = (kind: string) => changes.list.filter((x: any) => x.kind === kind);
    for (const kind of Object.keys(changes.counts)) expect(changes.counts[kind], kind).toBe(unique(of(kind)));
    expect(of("sailed").length).toBeGreaterThan(changes.counts.sailed); // the list keeps one line per cargo
    const d: any = await changesSinceLast(env.DB, "nabsa", undefined, undefined, PORTS);
    expect(d.summary).toMatchObject({ added: d.added.length, added_vessels: unique(d.added), removed: d.removed.length, removed_vessels: unique(d.removed), changed: d.changed.length, changed_vessels: unique(d.changed) });
    expect(d.summary.added).toBeGreaterThan(d.summary.added_vessels);
  });

  it("excludes unknown-group cargo (PHOSPHORIC ROCK) from /api/today changes unless all=1", async () => {
    await load();
    clearApiCache();
    const agri: any = await (await handleApi(env.DB, new URL("http://x/api/today")))!.json();
    expect(agri.rows.some((r: any) => r.vessel === "AGIOS FANOURIOS")).toBe(false);
    expect(agri.changes.list.some((c: any) => c.vessel === "AGIOS FANOURIOS")).toBe(false);
    const all: any = await (await handleApi(env.DB, new URL("http://x/api/today?all=1")))!.json();
    expect(all.rows.some((r: any) => r.vessel === "AGIOS FANOURIOS")).toBe(true);
    expect(all.changes.list.some((c: any) => c.vessel === "AGIOS FANOURIOS")).toBe(true);
  });

  it("deduplicates spelling variants of one vessel by vessel_key in /api/today, /api/river, and congestion", async () => {
    await load();
    const [last] = await derived("circ230_");
    const lady = last.report.rows.find((r) => r.vessel === "LADY SACHA")!;
    const report = { ...last.report, as_of: "2026-12-12", label: "Circ. 231", rows: [...last.report.rows, { ...lady, vessel: "LADY-SACHA", commodity_raw: "CORN", tons: 5000 }] };
    await store(env, ADAPTERS.nabsa, [{ ...last.fetched, reports: [report] }], new Date("2026-12-12T23:20:00Z"));
    clearApiCache();
    const today: any = await (await handleApi(env.DB, new URL("http://x/api/today")))!.json();
    const river: any = await (await handleApi(env.DB, new URL("http://x/api/river")))!.json();
    const c: any = await congestion(env.DB, { ports: PORTS });
    expect(today.stats.arrived.vessels).toBe(9);
    expect(c.waiting_vessels).toBe(9);
    const vgg = river.terminals.find((t: any) => t.terminal === "CARGILL VGG");
    expect(vgg.arrived.vessels).toHaveLength(1);
    expect(vgg.waiting_now).toHaveLength(1);
  });
});
