// The stale-data alert: /api/health answers 503 after three weekday runs without a new NABSA edition, and the
// "Stale data" workflow (.github/workflows/stale-data.yml) fails on it. The page shows the same verdict.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { SELF } from "cloudflare:test";
import { store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { handleApi, missedWeekdays } from "../src/api.ts";
import { derived } from "./helpers.ts";

const at = (iso: string) => Date.parse(iso);
const get = async (path: string, now: string) => { const r = (await handleApi(env.DB, new URL("http://x" + path), at(now)))!; return { status: r.status, body: await r.json<any>() }; };
// The committed editions: the latest is Circ. 227 of Friday 04/12/2026.
const load = async () => { for (const d of await derived("nabsa_")) await store(env, ADAPTERS.nabsa, [d.fetched], new Date("2026-12-04T21:00:00Z")); };

describe("stale data alert", () => {
  it("counts the weekday runs that passed without a newer edition", () => {
    expect(missedWeekdays("2026-12-11", at("2026-12-11T23:00:00Z"))).toBe(0); // Friday's edition, Friday night
    expect(missedWeekdays("2026-12-11", at("2026-12-13T23:00:00Z"))).toBe(0); // … and on Sunday: weekends do not count
    expect(missedWeekdays("2026-12-11", at("2026-12-14T21:29:00Z"))).toBe(0); // Monday, before the run is due
    expect(missedWeekdays("2026-12-11", at("2026-12-14T21:30:00Z"))).toBe(1);
    expect(missedWeekdays("2026-12-04", at("2026-12-08T23:00:00Z"))).toBe(2); // the holidays of 7 and 8 Dec 2026
    expect(missedWeekdays("2026-12-10", at("2026-12-14T23:00:00Z"))).toBe(2); // Friday's run missed, Monday night
    expect(missedWeekdays("2026-12-10", at("2026-12-15T23:00:00Z"))).toBe(3); // … and Tuesday night
  });

  // Storage is shared across the tests of a file: this one runs before any edition is stored.
  it("fires while no edition is stored at all", async () => {
    expect(await get("/api/health", "2026-11-02T22:37:00Z")).toEqual({ status: 503, body: { ok: false, latest: null, missed_weekdays: null, stale_after: 3 } });
  });

  it("stays quiet while the data is up to date", async () => {
    await load();
    for (const now of ["2026-12-04T22:37:00Z", "2026-12-06T12:00:00Z", "2026-12-08T22:37:00Z"]) { // that night, the weekend, two holidays later
      expect(await get("/api/health", now), now).toEqual({ status: 200, body: { ok: true, latest: { as_of: "2026-12-04", label: "Circ. 227", fetched_at: "2026-12-04T21:00:00.000Z" }, missed_weekdays: expect.any(Number), stale_after: 3 } });
    }
    expect((await get("/api/today", "2026-12-08T22:37:00Z")).body.stale).toBeNull();
  });

  it("fires after three weekday runs without a new edition, and stops when one arrives", async () => {
    await load();
    expect(await get("/api/health", "2026-12-09T22:37:00Z")).toMatchObject({ status: 503, body: { ok: false, latest: { as_of: "2026-12-04" }, missed_weekdays: 3 } });
    expect((await get("/api/health", "2026-12-09T22:37:01Z")).status).toBe(503); // answered from the cache, still 503
    expect((await get("/api/today", "2026-12-09T22:37:00Z")).body.stale).toEqual({ missed_weekdays: 3 });
    // The edition of 11/12 arrives; once the cached report expires the alert clears.
    for (const d of await derived("circ230_")) await store(env, ADAPTERS.nabsa, [d.fetched], new Date("2026-12-11T23:20:00Z"));
    expect(await get("/api/health", "2026-12-11T23:30:00Z")).toMatchObject({ status: 200, body: { ok: true, latest: { label: "Circ. 230" }, missed_weekdays: 0 } });
  });

  it("lets the workflow ask about another moment with ?at=", async () => {
    await load();
    const fetch = async (q: string) => (await SELF.fetch("http://localhost/api/health" + q)).status; // through the Worker, as the workflow calls it
    expect(await fetch("?at=2026-12-04T22:37:00Z")).toBe(200);
    expect(await fetch("?at=2030-01-01T00:00:00Z")).toBe(503);
    expect(await fetch("?at=yesterday")).toBe(400);
  });

  it("computes missedWeekdays in O(1) even for far-future ?at= timestamps", async () => {
    await load();
    const t0 = performance.now();
    expect(missedWeekdays("2026-12-04", at("+275760-09-13T00:00:00Z"))).toBe(71413720);
    const res = await SELF.fetch("http://localhost/api/health?at=%2B275760-09-13T00:00:00Z");
    const elapsed = performance.now() - t0;
    expect(res.status).toBe(503);
    expect(elapsed).toBeLessThan(200);
  });
});
