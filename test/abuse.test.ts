// What a curious or hostile visitor would try. Each test pins a fix from the abuse pass of 2026-12-07.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { SELF } from "cloudflare:test";
import { bearer, makeApp } from "../src/index.ts";
import { clearApiCache, handleApi, MAX_PORTS } from "../src/api.ts";
import { searchLineup } from "../src/queries.ts";
import { pendingRejection, runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { derived, fixture, fixtureFetch, hasFixture, makeNabsaPdf } from "./helpers.ts";
import * as XLSX from "xlsx";
import { parseNext15, parseWeekly } from "../src/adapters/magyp.ts";
import type { FetchFn, Fetched } from "../src/core.ts";

const get = (path: string, init?: RequestInit) => SELF.fetch("http://localhost" + path, init);

async function mcp(args: unknown, name = "search_lineup", token = "test-mcp-token") {
  const res = await get("/mcp", {
    method: "POST",
    headers: { host: "localhost", authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5));
}

describe("abuse: public API", () => {
  it("rejects a group_by that is not a flow key instead of putting it in the SQL (was a 500 with the D1 error)", async () => {
    for (const g of ["constructor", "__proto__", "toString", "x", "port; DROP TABLE reports"]) {
      const res = await get(`/api/week?group_by=${encodeURIComponent(g)}`);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toMatch(/D1_ERROR|SQLITE|at /);
    }
  });

  it("caps ports (150 ports was a 500: too many D1 bind parameters)", async () => {
    const many = Array.from({ length: 150 }, (_, i) => `P${i}`).join(",");
    for (const p of ["/api/today", "/api/river", "/api/week"]) {
      const res = await get(`${p}?ports=${many}`);
      expect(res.status).toBe(200);
    }
    const t: any = await (await get(`/api/today?ports=${many},P0,P0`)).json();
    expect(t.ports.length).toBe(MAX_PORTS);
  });

  it("answers unknown /api paths and other methods with JSON 404/405, not the SPA page", async () => {
    expect((await get("/api/nope")).status).toBe(404);
    expect((await get("/api/today", { method: "POST" })).status).toBe(405);
    expect((await get("/api/today", { method: "DELETE" })).status).toBe(405);
  });

  it("never leaks a stack trace, SQL or a path on an internal error", async () => {
    const broken = { prepare() { throw new Error("D1_ERROR: no such table: reports at /src/queries.ts:16"); } } as unknown as D1Database;
    const app = makeApp({});
    const res = await app.fetch(new Request("http://x/api/today?ports=ZZ"), { ...env, DB: broken } as any, {} as ExecutionContext);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal error" });
  });

  it("serves repeated requests from cache, whatever junk is in the query string", async () => {
    let calls = 0;
    const db = new Proxy(env.DB, { get: (t, k) => (k === "prepare" ? (...a: [string]) => (calls++, t.prepare(...a)) : (t as any)[k]?.bind?.(t) ?? (t as any)[k]) });
    const t0 = 1_000_000_000;
    await handleApi(db, new URL("http://x/api/reports?source=cachetest"), t0);
    const first = calls;
    expect(first).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) await handleApi(db, new URL(`http://x/api/reports?source=cachetest&junk=${i}`), t0 + 1000);
    expect(calls).toBe(first);
    // Same ports in another order or repeated: same entry (the river/week views read the whole history on a miss).
    await handleApi(db, new URL("http://x/api/river?ports=ROSARIO,SAN%20LORENZO"), t0);
    const river = calls;
    for (const q of ["SAN%20LORENZO,ROSARIO", "rosario,%20san%20lorenzo,ROSARIO", "SAN%20LORENZO,ROSARIO,SAN%20LORENZO"]) await handleApi(db, new URL(`http://x/api/river?ports=${q}`), t0 + 1000);
    expect(calls).toBe(river);
    await handleApi(db, new URL("http://x/api/reports?source=cachetest"), t0 + 10 * 60_000); // expired
    expect(calls).toBeGreaterThan(first);
  });

  it("ignores unused route query params in the cache key so they cannot bypass or wipe cached routes", async () => {
    clearApiCache();
    let calls = 0;
    const db = new Proxy(env.DB, { get: (t, k) => (k === "prepare" ? (...a: [string]) => (calls++, t.prepare(...a)) : (t as any)[k]?.bind?.(t) ?? (t as any)[k]) });
    const t0 = 2_000_000_000;
    await handleApi(db, new URL("http://x/api/today"), t0);
    await handleApi(db, new URL("http://x/api/river"), t0);
    await handleApi(db, new URL("http://x/api/note"), t0);
    await handleApi(db, new URL("http://x/api/health"), t0);
    const warmed = calls;
    expect(warmed).toBeGreaterThan(0);
    for (let i = 0; i < 210; i++) {
      await handleApi(db, new URL(`http://x/api/today?group_by=g${i}&source=s${i}`), t0 + 1000);
      await handleApi(db, new URL(`http://x/api/river?group_by=g${i}&source=s${i}&all=1`), t0 + 1000);
      await handleApi(db, new URL(`http://x/api/note?ports=P${i}&group_by=g${i}&source=s${i}&all=1`), t0 + 1000);
      await handleApi(db, new URL(`http://x/api/health?ports=P${i}&group_by=g${i}&source=s${i}&all=1`), t0 + 1000);
    }
    expect(calls).toBe(warmed);
    await handleApi(db, new URL("http://x/api/river"), t0 + 2000);
    expect(calls).toBe(warmed);
  });

  it("ignores Object.prototype keys in /ingest?sources=", async () => {
    const app = makeApp({ nabsa: ADAPTERS.nabsa });
    const res = await app.fetch(
      new Request("http://localhost/ingest?sources=toString,constructor,__proto__", { method: "POST", headers: { authorization: "Bearer test-ingest" } }),
      { ...env, INGEST_TOKEN: "test-ingest" } as any,
      {} as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("sends nosniff and a cache lifetime on JSON", async () => {
    const res = await get("/api/note");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toMatch(/max-age=\d+/);
  });
});

describe("abuse: tokens", () => {
  it("keeps /mcp closed without the exact Bearer token", async () => {
    for (const h of [undefined, "", "Bearer", "Bearer ", "bearer test-mcp-token", "Bearer test-mcp-tokenX", "Bearer test-mcp-toke", "Basic dGVzdA=="]) {
      const res = await get("/mcp", { method: "POST", headers: h === undefined ? {} : { authorization: h }, body: "{}" });
      expect(res.status, String(h)).toBe(401);
    }
    expect(await bearer(new Request("http://x", { headers: { authorization: "Bearer s" } }), "s")).toBe(true);
    expect(await bearer(new Request("http://x", { headers: { authorization: "Bearer s" } }), undefined)).toBe(false);
    expect(await bearer(new Request("http://x", { headers: { authorization: "Bearer " } }), "")).toBe(false);
  });

  it("has no write or AI path without INGEST_TOKEN (the deployed app has none)", async () => {
    for (const p of ["/ingest", "/api/note/generate"]) for (const h of [{}, { authorization: "Bearer fake" }, { authorization: "Bearer undefined" }] as Record<string, string>[]) {
      const res = await get(p, { method: "POST", headers: h });
      expect(res.status, p).not.toBe(200);
    }
  });
});

describe("abuse: MCP inputs", () => {
  it("rejects unbounded limits, huge strings and huge port lists before they reach D1", async () => {
    const bad: [string, unknown][] = [
      ["search_lineup", { limit: -1 }],
      ["list_reports", { limit: -1 }],
      ["search_lineup", { vessel: "X".repeat(100_000) }],
      ["search_lineup", { sources: Array.from({ length: 300 }, (_, i) => `s${i}`) }],
      ["lineup_window", { ports: Array.from({ length: 300 }, (_, i) => `P${i}`) }],
      ["weekly_flows", { ports: Array.from({ length: 300 }, (_, i) => `P${i}`) }],
      ["congestion", { ports: Array.from({ length: 300 }, (_, i) => `P${i}`) }],
      ["shippers", { ports: Array.from({ length: 300 }, (_, i) => `P${i}`) }],
      ["source_discrepancies", { min_tons_diff: -1e308 }],
    ];
    for (const [name, args] of bad) {
      const r = await mcp(args, name);
      expect(r.result.isError, name).toBe(true);
      expect(r.result.content[0].text, name).toMatch(/validation/i);
    }
  });

  it("treats % and _ in a destination as literal characters", async () => {
    for (const d of await derived("nabsa_2026-12-04")) await store(env, ADAPTERS.nabsa, [d.fetched]);
    expect((await searchLineup(env.DB, { destination: "" })).rows.length).toBeGreaterThan(0);
    expect((await searchLineup(env.DB, { destination: "%" })).rows).toEqual([]);
    expect((await searchLineup(env.DB, { destination: "_" })).rows).toEqual([]);
  });
});

describe("abuse: web app headers (npm test builds web/dist first)", () => {
  it("serves the page with a CSP that blocks inline scripts and framing", async () => {
    const res = await get("/");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toMatch(/script-src 'self'(;|$)/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("abuse: broken source files", () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it("refuses MAGyP 15-day files that are empty, HTML, text or lost their TOTALES column (were stored as empty versions)", async () => {
    for (const b of [new Uint8Array(), enc("<html><body><table><tr><td>Error 500</td></tr></table></body></html>"), enc("hola,mundo\n1,2")]) {
      expect(() => parseNext15(b, "2026-12-02")).toThrow(/MAGyP/);
    }
    const x15 = await fixture("magyp_15dias.xlsx");
    expect(() => parseNext15(x15.slice(0, x15.length / 2), "2026-12-02")).toThrow();
    const wb = XLSX.read(x15, { type: "array" });
    for (const s of wb.SheetNames) for (const [k, c] of Object.entries(wb.Sheets[s])) if (!k.startsWith("!") && (c as any).v === "TOTALES") Object.assign(c as any, { v: "TOTAL", w: "TOTAL" });
    expect(() => parseNext15(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), "2026-12-02")).toThrow(/TOTALES/);
    expect(() => parseWeekly(enc("<html></html>"))).toThrow();
  });

  it("does not store a report that is empty or lost most of its rows (a corrupt NABSA PDF parsed to 9 of 292)", async () => {
    const [d] = await derived("nabsa_2026-12-03");
    expect(await store(env, ADAPTERS.nabsa, [d.fetched])).toMatchObject([{ status: "new" }]);
    const cut = (n: number): Fetched => ({ file: d.fetched.file, reports: [{ ...d.report, as_of: "2026-12-04", rows: d.report.rows.slice(0, n) }] });
    for (const n of [0, 9]) {
      const [r] = await store(env, ADAPTERS.nabsa, [cut(n)]);
      expect(r).toMatchObject({ error: expect.stringMatching(/^rejected/) });
    }
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE row_count < 100").first<any>()).n).toBe(0);
    expect(await store(env, ADAPTERS.nabsa, [cut(250)])).toMatchObject([{ status: "new" }]); // a normal day-to-day change still goes in
  });
});

describe("abuse: CSV download", () => {
  it("neutralises cells a spreadsheet would run as formulas and quotes separators", async () => {
    const { csv } = await import("../web/src/format.ts");
    const out = csv([{ vessel: '=HYPERLINK("http://evil","x")', terminal: "+1", charterer: "@SUM(A1)", destination: "-2+3", port: "A,B", tons: -5 }]).split("\n")[1];
    expect(out).toBe(`"A,B",'+1,"'=HYPERLINK(""http://evil"",""x"")",,,,-5,,,,,'-2+3,'@SUM(A1)`);
  });
});

describe("abuse: rate limit", () => {
  it("answers 429 past 60 requests a minute per IP on /api and 30 on /mcp, other IPs unaffected", async () => {
    const hit = (path: string, ip: string, method = "GET") => get(path, { method, headers: { "cf-connecting-ip": ip } }).then((r) => r.status);
    // The limiter counts per clock minute (epoch = floor(now / 60 s)): a burst that straddles the minute is split in two counts.
    const left = 60_000 - (Date.now() % 60_000);
    if (left < 5_000) await new Promise((r) => setTimeout(r, left + 100));
    const api = await Promise.all(Array.from({ length: 70 }, () => hit("/api/note", "203.0.113.1")));
    expect(api.filter((s) => s === 200).length).toBe(60);
    expect(api.filter((s) => s === 429).length).toBe(10);
    expect(await hit("/api/note", "203.0.113.2")).toBe(200);
    const mcp = await Promise.all(Array.from({ length: 35 }, () => hit("/mcp", "203.0.113.3", "POST")));
    expect(mcp.filter((s) => s === 401).length).toBe(30); // no token: still counted, so guessing tokens is throttled too
    expect(mcp.filter((s) => s === 429).length).toBe(5);
  }, 15_000);
});

describe("abuse: rejected reports are visible", () => {
  it("records a rejected NABSA report and /api/today warns until a newer good one arrives", async () => {
    await env.DB.batch(["lineup_rows", "reports", "rejected_reports"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    const [d] = await derived("nabsa_2026-12-03");
    await store(env, ADAPTERS.nabsa, [d.fetched], new Date("2026-12-03T22:00:00Z"));
    const bad: Fetched = { file: { ...d.fetched.file, bytes: new TextEncoder().encode("broken") }, reports: [{ ...d.report, as_of: "2026-12-04", rows: d.report.rows.slice(0, 9) }] };
    await store(env, ADAPTERS.nabsa, [bad], new Date("2026-12-04T22:00:00Z"));
    await store(env, ADAPTERS.nabsa, [bad], new Date("2026-12-05T22:00:00Z")); // the cron sees the same file again
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rejected_reports").first<any>()).n).toBe(1);
    clearApiCache();
    const t: any = await (await get("/api/today")).json();
    expect(t.report.as_of).toBe("2026-12-03");
    expect(t.rejected).toMatchObject({ as_of: "2026-12-04", reason: expect.stringMatching(/only 9 rows/) });
    const [good] = await derived("nabsa_2026-12-04");
    await store(env, ADAPTERS.nabsa, [good.fetched], new Date("2026-12-06T22:00:00Z"));
    clearApiCache();
    expect(((await (await get("/api/today")).json()) as any).rejected).toBeNull();
  });

  it("keeps the rejection warning visible when a prior edition backfills in the same ingest run", async () => {
    await env.DB.batch(["lineup_rows", "reports", "rejected_reports"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    const [prior] = await derived("nabsa_2026-12-03");
    const sameNow = new Date("2026-12-04T21:00:00Z");
    const badCurrent: Fetched = {
      file: { url: "https://www.nabsa.com.ar/assets/vessel_update.pdf", bytes: new TextEncoder().encode("corrupt"), contentType: "application/pdf", ext: "pdf" },
      reports: [],
      error: "unreadable PDF: bad",
    };
    await store(env, ADAPTERS.nabsa, [badCurrent, prior.fetched], sameNow);
    const latest = await env.DB.prepare("SELECT as_of, fetched_at FROM reports WHERE source = 'nabsa' ORDER BY as_of DESC, fetched_at DESC LIMIT 1").first<{ as_of: string; fetched_at: string }>();
    expect(latest).toEqual({ as_of: "2026-12-03", fetched_at: sameNow.toISOString() });
    expect(await pendingRejection(env.DB, "nabsa", latest)).toMatchObject({ as_of: null, reason: "unreadable PDF: bad" });
    clearApiCache();
    expect(((await (await get("/api/today")).json()) as any).rejected).toMatchObject({ reason: "unreadable PDF: bad" });
  });

  it("isolates sibling file failures in nabsa and magyp adapters and records rejections", async () => {
    const validPdf = makeNabsaPdf("Line Up: December 4, 2026 Circ. Nbr. 999");
    const nabsaPrior503: FetchFn = async (url) =>
      url.includes("vessel_update") ? new Response(validPdf, { headers: { "content-type": "application/pdf" } })
      : url.includes("vessel_prior4") ? new Response("unavailable", { status: 503 })
      : new Response("not found", { status: 404 });
    const nabsaOut = await ADAPTERS.nabsa.fetch(nabsaPrior503, new Date("2026-12-04T21:00:00Z"));
    expect(nabsaOut.filter((f) => f.reports.length)).toHaveLength(1);

    await env.DB.batch(["port_totals", "lineup_rows", "reports", "rejected_reports"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    const brokenNext15: FetchFn = async (url) => (url.includes("volumen_a_embarcar_15_dias.xlsx") ? new Response("not-xlsx") : fixtureFetch(url));
    const resA = await runAdapters(env, [ADAPTERS.magyp], brokenNext15, new Date("2026-12-04T21:00:00Z"));
    expect(resA.some((r) => "status" in r && r.status === "new")).toBe(true);
    expect((await env.DB.prepare("SELECT source FROM reports").all<any>()).results.map((r) => r.source)).toContain("magyp_weekly");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rejected_reports").first<any>()).n).toBe(1);

    await env.DB.batch(["port_totals", "lineup_rows", "reports", "rejected_reports"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    const brokenWeekly: FetchFn = async (url) => (url.includes("buques_cargados_y_anunciados.xlsx") ? new Response("not-xlsx") : fixtureFetch(url));
    const resB = await runAdapters(env, [ADAPTERS.magyp], brokenWeekly, new Date("2026-12-04T21:00:00Z"));
    expect(resB.some((r) => "status" in r && r.status === "new")).toBe(true);
    expect((await env.DB.prepare("SELECT source FROM reports").all<any>()).results.map((r) => r.source)).toContain("magyp");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rejected_reports").first<any>()).n).toBe(1);
  });
});

describe.skipIf(!hasFixture("nabsa_2026-12-04.pdf"))("abuse: NABSA adapter with a broken file (needs fixtures/raw)", () => {
  it("keeps the other editions when a prior PDF is broken, and reports a broken current edition", async () => {
    const real = await import("./helpers.ts");
    const broken = (which: string): FetchFn => async (url) => (url.includes(which) ? new Response("not a pdf") : real.fixtureFetch(url));
    const prior = await ADAPTERS.nabsa.fetch(broken("vessel_prior2"), new Date());
    expect(prior.some((f) => f.error)).toBe(false);
    expect(prior.filter((f) => f.reports.length).length).toBe(4);
    const cur = await ADAPTERS.nabsa.fetch(broken("vessel_update"), new Date());
    expect(cur.filter((f) => f.reports.length).length).toBe(4);
    expect(cur.find((f) => f.error)).toMatchObject({ file: { url: expect.stringContaining("vessel_update") }, reports: [], error: expect.stringMatching(/unreadable PDF/) });
    const res = await store(env, ADAPTERS.nabsa, cur.filter((f) => f.error));
    expect(res).toMatchObject([{ as_of: null, error: expect.stringMatching(/^rejected: unreadable PDF/) }]);
  });
});
