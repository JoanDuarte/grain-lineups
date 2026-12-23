import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { SELF } from "cloudflare:test";
import { runAdapters, store } from "../src/ingest.ts";
import { ADAPTERS } from "../src/adapters/index.ts";
import { clearApiCache } from "../src/api.ts";
import { buildEvents } from "../src/history.ts";
import { changesSinceLast, discrepancies, lineupWindow, nabsaVsMagyp, reconcileWithMagyp, searchLineup, totals } from "../src/queries.ts";
import { derived, fixtureFetch, hasFixture } from "./helpers.ts";
import { MAGYP_FIXTURE_IDS } from "./shared.ts";

const NOW = new Date("2026-12-04T22:00:00Z");
// ANTARES snapshots are local-only (git-ignored, Williams terms): the cross-agency checks skip in a clean clone.
const ANTARES = hasFixture("williams_vapores_2026-12-01.json");
const antaresIt = ANTARES ? it : it.skip;
const sources = ANTARES ? ["nabsa", "antares"] : ["nabsa"];

// Loads the committed parsed snapshots (no raw third-party files needed) plus the committed MAGyP files.
async function loadAll() {
  const res = [];
  for (const d of await derived("nabsa_")) res.push(...(await store(env, ADAPTERS.nabsa, [d.fetched], NOW)));
  for (const d of await derived("williams_")) res.push(...(await store(env, ADAPTERS.williams, [d.fetched], NOW)));
  res.push(...(await runAdapters(env, [ADAPTERS.magyp], fixtureFetch, NOW)));
  return res;
}

describe("ingest → versions → queries → MCP", () => {
  it("stores one version per distinct content, idempotently, and keeps NABSA/Williams originals out of R2", async () => {
    const first = await loadAll();
    expect(first.filter((r) => "error" in r)).toEqual([]);
    const fresh = first.filter((r) => "status" in r && r.status === "new");
    // 5 NABSA editions + 2 distinct ANTARES sheets (Williams re-issues each for two days) + 2 MAGyP files.
    expect(fresh.map((r: any) => r.report_id.split(":")[0]).sort()).toEqual([...(ANTARES ? ["antares", "antares"] : []), "magyp", "magyp_weekly", "nabsa", "nabsa", "nabsa", "nabsa", "nabsa"]);
    // The Lambda on AWS must reach the same ids (aws/aws.check.mjs).
    expect(fresh.map((r: any) => r.report_id).filter((id: string) => id.startsWith("magyp")).sort()).toEqual(MAGYP_FIXTURE_IDS);
    expect((await loadAll()).every((r) => "status" in r && r.status === "duplicate")).toBe(true);

    const reps = (await env.DB.prepare("SELECT source, as_of, raw_key FROM reports ORDER BY source, as_of").all<any>()).results;
    expect(reps.filter((r) => r.source === "antares").map((r) => r.as_of)).toEqual(ANTARES ? ["2026-12-01", "2026-12-03"] : []);
    expect(reps.filter((r) => r.source === "nabsa" || r.source === "antares").every((r) => r.raw_key === null)).toBe(true);
    const mg = reps.find((r) => r.source === "magyp");
    expect(await env.RAW.head(mg.raw_key)).not.toBeNull();
  });

  it("diffs the latest NABSA report against the previous one", async () => {
    await loadAll();
    const d: any = await changesSinceLast(env.DB, "nabsa");
    expect([d.from_report.as_of, d.to_report.as_of]).toEqual(["2026-12-03", "2026-12-04"]);
    expect(d.removed.find((p: any) => p.vessel === "ALPHA SPIRIT" && p.port === "SAN LORENZO")).toMatchObject({ likely: "sailed" });
    expect(d.changed.find((c: any) => c.vessel === "JAL PRERANA").changes.etf).toEqual([null, "2026-12-05"]);
    expect(d.changed.find((c: any) => c.vessel === "RICHMOND PARK").changes.possible_month_typo).toEqual(["2026-11-29", "2026-12-29"]);
    // ETA REC 04/12 -> ETA 05/12 changes the reference point (pilot station -> port); not reported as a 1-day slip.
    const gr: any = await changesSinceLast(env.DB, "nabsa", undefined, undefined, ["ROSARIO"]);
    expect(gr.added.length).toBeGreaterThan(0);
    expect([...gr.added, ...gr.removed, ...gr.changed].every((p: any) => p.port === "ROSARIO")).toBe(true);
    const mumbai = d.changed.find((c: any) => c.vessel === "BOCHEM MUMBAI").changes;
    expect(mumbai.eta_ref).toEqual(["recalada", "port"]);
    expect(mumbai.eta_shift_days).toBeUndefined();
  });

  antaresIt("aligns ANTARES with the closest NABSA snapshot and lists disagreements per port", async () => {
    await loadAll();
    const r: any = await discrepancies(env.DB, {});
    expect(r.report_b.as_of).toBe("2026-12-03");
    expect(r.report_a.as_of).toBe("2026-12-01"); // ANTARES lags: its berthed/arrived set matches NABSA of Dec 1 best
    expect(r.matched_positions).toBeGreaterThan(100);
    expect(r.issues.every((i: any) => i.field !== "eta" || i.eta_ref)).toBe(true);
    expect(r.issues.some((i: any) => i.field === "tons" && i.port)).toBe(true);
    const milos = r.issues.filter((i: any) => i.vessel === "MILOS I");
    expect(milos.every((i: any) => i.port)).toBe(true); // compared per port, never summed across ports
  });

  it("aggregates and searches with codes or raw spellings", async () => {
    await loadAll();
    const t: any = await totals(env.DB, { group_by: "commodity", port: "BAHIA BLANCA" });
    expect(t.rows.map((r: any) => r.commodity)).toContain("wheat");
    for (const c of ["soybean_oil", "SBO"]) {
      const s: any = await searchLineup(env.DB, { port: "SAN LORENZO", commodity: c });
      expect(new Set(s.rows.map((r: any) => r.source))).toEqual(new Set(sources));
    }
    const sun: any = await totals(env.DB, { group_by: "port", commodity: "sunflower_oil" });
    expect(sun.total_tons).toBeGreaterThan(0);
    const rec: any = await reconcileWithMagyp(env.DB);
    expect(rec.rows.find((r: any) => r.port === "SAN LORENZO" && r.commodity === "wheat").magyp_tons).toBe(1239205);
  });

  it("answers line-up windows with a week-on-week comparison and checks MAGyP vessel by vessel", async () => {
    await loadAll();
    const w: any = await lineupWindow(env.DB, { commodity: "soybean meal", days: 7, ports: ["SAN LORENZO", "ROSARIO"], compare_to: "previous_week" });
    expect(w.report.as_of).toBe("2026-12-04");
    expect(w.rows.length).toBeGreaterThan(0);
    for (const r of w.rows) {
      expect(r.commodity).toBe("soybean_meal");
      expect(["SAN LORENZO", "ROSARIO"]).toContain(r.port);
      if (r.status === "expected") expect(r.eta <= "2026-12-11").toBe(true);
    }
    expect(w.summary.tons).toBe(Math.round(w.rows.reduce((s: number, r: any) => s + r.tons, 0)));
    expect(w.previous_week.error).toMatch(/a week before/); // fixtures start 30/11: nothing on or before 27/11
    const m: any = await nabsaVsMagyp(env.DB, { ports: ["SAN LORENZO", "ROSARIO"] });
    expect(m.magyp_report.as_of).toBe("2026-12-02");
    expect(m.error).toMatch(/no usable vessel list/); // the fixture's vessel sheet is stale (test/parsers.test.ts)
  });

  it("serves the tools over MCP (streamable HTTP)", async () => {
    await loadAll();
    const call = async (body: unknown) => {
      const res = await SELF.fetch("http://localhost/mcp", {
        method: "POST",
        headers: { host: "localhost", authorization: "Bearer test-mcp-token", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${text}`);
      const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5);
      return JSON.parse(data);
    };
    const anon = await SELF.fetch("http://localhost/mcp", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: "{}" });
    expect(anon.status).toBe(401);
    const list = await call({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }); // the local dev token is admin
    expect(list.result.tools.map((t: any) => t.name).sort()).toEqual(
      ["changes_since_last_report", "congestion", "generate_weekly_note", "lineup_window", "list_reports", "nabsa_vs_magyp", "reconcile_with_magyp", "run_ingest", "search_lineup", "shippers", "source_discrepancies", "totals", "vessel_history", "weekly_flows", "weekly_note"],
    );
    const res = await call({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "vessel_history", arguments: { vessel: "Bochem Mumbai" } } });
    const rows = JSON.parse(res.result.content[0].text);
    expect(new Set(rows.map((r: any) => r.source))).toEqual(new Set(sources));

    await buildEvents(env.DB);
    const shipAlias = JSON.parse((await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "shippers", arguments: { commodity: "soybean meal" } } })).result.content[0].text);
    expect(shipAlias.in_lineup.reduce((s: number, x: any) => s + x.total_tons, 0)).toBeGreaterThan(0);
    expect(shipAlias.sailed.rows.length).toBeGreaterThan(0);

    const shipEmpty = JSON.parse((await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "shippers", arguments: { ports: [] } } })).result.content[0].text);
    expect(shipEmpty.in_lineup).toEqual([]);
    expect(shipEmpty.sailed.rows).toEqual([]);
    expect(shipEmpty.sailed.magyp_loaded_by_week).toEqual({});
  });
});

describe("web app API", () => {
  it("serves today's Gran Rosario line-up, the changes and a cargo mix computed from the data", async () => {
    await loadAll();
    const t: any = await (await SELF.fetch("http://localhost/api/today")).json();
    expect(t.ports).toEqual(["SAN LORENZO", "ROSARIO"]);
    expect(t.report.as_of).toBe("2026-12-04");
    expect(t.changes.list.find((c: any) => c.kind === "sailed" && c.vessel === "ALPHA SPIRIT")).toMatchObject({ terminal: "RENOVA NORTH" });
    expect(t.changes.list.find((c: any) => c.vessel === "RICHMOND PARK")).toMatchObject({ kind: "eta", shift_days: 30, month_typo: true });
    expect(t.changes.ref_updates).toBeGreaterThan(0); // Recalada -> port updates are counted apart, not as slips
    expect(t.cargo_mix.reduce((s: number, c: any) => s + c.pct, 0)).toBe(100);
    const loadTons = t.rows.filter((r: any) => r.operation === "load").reduce((s: number, r: any) => s + (r.tons ?? 0), 0);
    expect(t.cargo_mix.reduce((s: number, c: any) => s + c.tons, 0)).toBe(Math.round(loadTons));
    expect(t.rows.every((r: any) => ["SAN LORENZO", "ROSARIO"].includes(r.port))).toBe(true);
    const bb: any = await (await SELF.fetch("http://localhost/api/today?ports=BAHIA%20BLANCA")).json();
    expect(bb.rows.every((r: any) => r.port === "BAHIA BLANCA")).toBe(true);
  });

  it("lists terminals in river order with what is at each and its congestion signals", async () => {
    await loadAll();
    const r: any = await (await SELF.fetch("http://localhost/api/river")).json();
    const names = r.terminals.map((t: any) => t.terminal);
    expect(names.indexOf("RENOVA NORTH")).toBeLessThan(names.indexOf("TERMINAL 6 TBC")); // Timbúes is upstream of PGSM
    expect(names.indexOf("TPR UNIT 7")).toBeLessThan(names.indexOf("LDC GENERAL LAGOS")); // Rosario is upstream of Gral. Lagos
    expect(r.terminals.find((t: any) => t.terminal === "COFCO TIMBUES SOUTH").town).toBe("Timbúes");
    expect(r.terminals.some((t: any) => t.days_of_lineup !== null)).toBe(true);
  });

  it("handles empty ?ports= consistently with zero rows, changes, flows, and congestion", async () => {
    await loadAll();
    await buildEvents(env.DB);
    clearApiCache();
    const t: any = await (await SELF.fetch("http://localhost/api/today?ports=")).json();
    expect(t.ports).toEqual([]);
    expect(t.rows).toEqual([]);
    expect(t.changes.list).toEqual([]);
    expect(t.magyp.rows).toEqual([]);
    const w: any = await (await SELF.fetch("http://localhost/api/week?ports=")).json();
    expect(w.flows.rows).toEqual([]);
    expect(w.flows.magyp_loaded_by_week).toEqual({});
    expect(w.congestion.waiting_vessels).toBe(0);
    expect(w.congestion.rows).toEqual([]);
    const d: any = await changesSinceLast(env.DB, "nabsa", undefined, undefined, []);
    expect([d.added, d.removed, d.changed]).toEqual([[], [], []]);
    const win: any = await lineupWindow(env.DB, { ports: [] });
    expect(win.rows).toEqual([]);
    expect(win.summary).toEqual({ vessels: 0, tons: 0 });
  });
});

// End to end from the real downloaded files, through the adapters' own fetch code. Skipped without fixtures/raw/.
describe.skipIf(!hasFixture("nabsa_2026-12-04.pdf"))("adapters on raw files", () => {
  it("produce the same versions as the committed snapshots", async () => {
    const fromRaw = await runAdapters(env, [ADAPTERS.nabsa, ADAPTERS.williams], fixtureFetch, NOW);
    expect(fromRaw.filter((r) => "error" in r)).toEqual([]);
    const fromDerived = (await loadAll()).filter((r: any) => r.adapter !== "magyp");
    const ids = (xs: any[]) => new Set(xs.map((r) => r.report_id));
    for (const id of ids(fromRaw)) expect(ids(fromDerived)).toContain(id);
  });
});
