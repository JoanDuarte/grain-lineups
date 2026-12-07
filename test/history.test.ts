import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { buildEvents, congestion, weekStart, weeklyFlows } from "../src/history.ts";
import { derived, fixtureFetch } from "./helpers.ts";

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
});
