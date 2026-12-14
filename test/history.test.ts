import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents, congestion, weekStart, weeklyFlows } from "../src/history.ts";
import { derived, fixture, fixtureFetch } from "./helpers.ts";
import { parseWeekly } from "../src/adapters/magyp.ts";

const NOW = new Date("2026-12-04T22:00:00Z");

async function load(order?: number[]) {
  const ds = await derived("nabsa_");
  for (const i of order ?? ds.map((_, i) => i)) await store(env, ADAPTERS.nabsa, [ds[i].fetched], NOW);
  await runAdapters(env, [ADAPTERS.magyp], fixtureFetch, NOW);
  await buildEvents(env.DB);
}
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;

describe("history", () => {
  it("weeks start on Monday", () => {
    expect(["2026-11-30", "2026-12-04", "2026-12-06", "2026-12-07"].map(weekStart)).toEqual(["2026-11-30", "2026-11-30", "2026-11-30", "2026-12-07"]);
  });

  it("derives events between consecutive reports, idempotently and in any ingest order", async () => {
    await load([4, 1, 0]); // 04/12, 01/12, 30/11 first …
    await buildEvents(env.DB);
    await load([2, 3]); // … then 02/12 and 03/12 back-filled in the middle: the pairs they split are rebuilt
    expect(await count("SELECT COUNT(*) AS n FROM diff_pairs")).toBe(4);
    expect(await count("SELECT COUNT(*) AS n FROM lineup_events e WHERE NOT EXISTS (SELECT 1 FROM diff_pairs p WHERE p.from_report = e.from_report AND p.to_report = e.to_report)")).toBe(0);
    const before = await count("SELECT COUNT(*) AS n FROM lineup_events");
    expect((await buildEvents(env.DB)).pairs_added).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM lineup_events")).toBe(before);
    const alpha = await env.DB.prepare("SELECT * FROM lineup_events WHERE kind = 'sailed' AND vessel = 'ALPHA SPIRIT'").first<any>();
    expect(alpha).toMatchObject({ on_date: "2026-12-04", port: "SAN LORENZO", terminal: "RENOVA NORTH", commodity: "wheat", tons: 49500 });
    const slip = await env.DB.prepare("SELECT * FROM lineup_events WHERE kind = 'eta_shift' AND vessel = 'RICHMOND PARK'").first<any>();
    expect(slip).toMatchObject({ eta_before: "2026-11-29", eta_after: "2026-12-29", shift_days: 30 });
  });

  it("sums sailed tonnes per week by terminal, shipper or destination, next to MAGyP's loaded figures", async () => {
    await load();
    const f: any = await weeklyFlows(env.DB, { group_by: "terminal", ports: ["SAN LORENZO", "ROSARIO"] });
    expect(f.weeks).toEqual(["2026-11-30"]);
    expect(f.rows.find((r: any) => r.terminal === "SAN LORENZO / RENOVA NORTH").latest_week).toBeGreaterThanOrEqual(49500);
    expect(f.rows.every((r: any) => r.previous_week === null)).toBe(true); // one week of history: no invented baseline
    expect(f.magyp_loaded_by_week).toEqual({ "2026-11-23": { period: "2026-11-24/2026-11-30", tons: expect.any(Number) } });
    expect(f.coverage).toMatchObject({ first_report: "2026-11-30", last_report: "2026-12-04", reports: 5 });
    const byShipper: any = await weeklyFlows(env.DB, { group_by: "charterer" });
    expect(byShipper.rows.length).toBeGreaterThan(3);
  });

  it("reports congestion signals per terminal", async () => {
    await load();
    const c: any = await congestion(env.DB, { ports: ["SAN LORENZO", "ROSARIO"] });
    expect(c.report.as_of).toBe("2026-12-04");
    const waiting = c.rows.flatMap((r: any) => r.waiting_now.map((w: any) => w.vessel));
    expect(waiting).toContain("HANZE GENUA"); // expected -> arrived on 04/12
    const paced = c.rows.filter((r: any) => r.days_of_lineup !== null);
    expect(paced.length).toBeGreaterThan(3); // terminal names line up with MAGyP's weekly sheet
    expect(paced.every((r: any) => r.days_of_lineup >= 0 && r.magyp_loaded_last_week > 0)).toBe(true);
  });

  it("flags an arrival date after the report date as doubtful instead of counting negative days", async () => {
    await load();
    // The real case: NABSA's edition of 10/12 printed "AT REC 20/12". Here, the 04/12 edition re-issued a day later with that typo.
    const [{ fetched, report }] = (await derived("nabsa_")).slice(-1);
    const rows = report.rows.map((r) => (r.vessel === "HANZE GENUA" && r.status === "arrived" ? { ...r, eta: "2026-12-14", timing_raw: "AT REC 14/12" } : r));
    const stored = await store(env, ADAPTERS.nabsa, [{ ...fetched, reports: [{ ...report, as_of: "2026-12-05", label: "Circ. 228", rows }] }], new Date("2026-12-05T22:00:00Z"));
    expect(stored).toMatchObject([{ status: "new", as_of: "2026-12-05" }]);
    const c: any = await congestion(env.DB, { ports: ["SAN LORENZO", "ROSARIO"] });
    expect(c.report.as_of).toBe("2026-12-05");
    const waiting = c.rows.flatMap((r: any) => r.waiting_now);
    expect(waiting.find((w: any) => w.vessel === "HANZE GENUA")).toEqual({ vessel: "HANZE GENUA", since: "2026-12-14", days: null, since_doubtful: true, tons: expect.any(Number) });
    const lady = waiting.find((w: any) => w.vessel === "LADY SACHA");
    expect(lady).toMatchObject({ since: "2026-11-23", days: 12 });
    expect(lady).not.toHaveProperty("since_doubtful");
    expect(waiting.every((w: any) => w.days === null || w.days >= 0)).toBe(true);
  });

  it("normalizes commodity aliases in weeklyFlows and deduplicates magyp_loaded_by_week across versions", async () => {
    await load();
    const ports = ["SAN LORENZO", "ROSARIO"];
    const canonical: any = await weeklyFlows(env.DB, { group_by: "commodity", ports, commodity: "soybean_meal" });
    expect(canonical.rows.length).toBeGreaterThan(0);
    for (const alias of ["soybean meal", "SBM", "HARINA DE SOJA"]) {
      const r: any = await weeklyFlows(env.DB, { group_by: "commodity", ports, commodity: alias });
      expect(r.rows, alias).toEqual(canonical.rows);
      expect(r.totals, alias).toEqual(canonical.totals);
    }
    const wheatCanonical: any = await weeklyFlows(env.DB, { ports, commodity: "wheat" });
    const wheatUpper: any = await weeklyFlows(env.DB, { ports, commodity: "WHEAT" });
    expect(wheatUpper.rows).toEqual(wheatCanonical.rows);

    const allBefore: any = await weeklyFlows(env.DB, { ports });
    const loadedBefore = allBefore.magyp_loaded_by_week["2026-11-23"].tons;
    const wkBytes = await fixture("magyp_cargados_anunciados.xlsx");
    const wk = parseWeekly(wkBytes);
    const secondVersion = {
      ...wk,
      as_of: "2026-12-01",
      totals: wk.totals!.map((t, i) => (i === wk.totals!.length - 1 && t.kind === "announced" ? { ...t, tons: t.tons + 1 } : t)),
    };
    const stored = await store(env, ADAPTERS.magyp, [{ file: { url: "https://magyp.example/wk2.xlsx", bytes: wkBytes, contentType: "application/octet-stream", ext: "xlsx" }, reports: [secondVersion] }], new Date("2026-12-05T22:00:00Z"));
    expect(stored).toMatchObject([{ status: "new" }]);

    const allAfter: any = await weeklyFlows(env.DB, { ports });
    expect(allAfter.magyp_loaded_by_week["2026-11-23"].tons).toBeCloseTo(loadedBefore, 3);
    const wheatAfter: any = await weeklyFlows(env.DB, { ports, commodity: "WHEAT" });
    expect(wheatAfter.magyp_loaded_by_week["2026-11-23"].tons).toBeLessThan(loadedBefore);
    expect(wheatAfter.magyp_loaded_by_week["2026-11-23"].tons).toBeGreaterThan(0);
  });

  it("treats explicit empty ports: [] as matching zero ports in weeklyFlows and congestion", async () => {
    await load();
    const f: any = await weeklyFlows(env.DB, { ports: [] });
    expect(f.weeks).toEqual([]);
    expect(f.rows).toEqual([]);
    expect(f.magyp_loaded_by_week).toEqual({});
    const c: any = await congestion(env.DB, { ports: [] });
    expect(c.waiting_vessels).toBe(0);
    expect(c.rows).toEqual([]);
  });

  it("merges multi-terminal same-commodity positions by status precedence so berthed parcels sail regardless of row order", async () => {
    await load();
    const nesrin = (await env.DB.prepare("SELECT on_date, kind, terminal, tons FROM lineup_events WHERE vessel = 'NESRIN AKSOY' ORDER BY on_date, kind").all<any>()).results;
    expect(nesrin.some((e) => e.on_date === "2026-12-01" && e.kind === "berthed")).toBe(false);

    const [c228] = await derived("circ228_");
    await store(env, ADAPTERS.nabsa, [c228.fetched], new Date("2026-12-09T22:00:00Z"));
    await buildEvents(env.DB);
    const jipro = (await env.DB.prepare("SELECT on_date, kind, terminal, tons FROM lineup_events WHERE vessel = 'JIPRO NEFTIS' AND on_date = '2026-12-09'").all<any>()).results;
    expect(jipro).toEqual([{ on_date: "2026-12-09", kind: "sailed", terminal: "VICENTIN", tons: 20000 }]);
  });
});
