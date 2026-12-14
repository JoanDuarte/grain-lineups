// JSON endpoints behind the web app. Read-only; same queries the MCP tools use.
import { changesSinceLast, latestReport, listReports } from "./queries.ts";
import { agriSql, countVessels, distinctVesselNames } from "./core.ts";
import { congestion, weeklyFlows, FLOW_KEYS, type FlowKey } from "./history.ts";
import { GRAN_ROSARIO, riverOrder, terminalInfo } from "./terminals.ts";
import { latestNote } from "./note.ts";
import { pendingRejection } from "./ingest.ts";

type Row = Record<string, any>;
const AGRI = agriSql();

/** Cargo-mix bins of the design system (cargo-* tokens). */
export const cargoBin = (c: string) =>
  c === "wheat" ? "wheat" : c === "corn" ? "corn" : c === "soybean_meal" || c === "soy_hulls" ? "soybean_meal" : c === "soybean_oil" ? "soybean_oil" : "other";

/** Shares in whole percent that add up to exactly 100 (largest remainder). */
export function percentages<T extends { tons: number }>(xs: T[]): (T & { pct: number })[] {
  const total = xs.reduce((s, x) => s + x.tons, 0);
  if (!total) return xs.map((x) => ({ ...x, pct: 0 }));
  const raw = xs.map((x) => (x.tons / total) * 100);
  const out = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  const missing = 100 - out.reduce((s, x) => s + x, 0);
  for (let k = 0; k < missing; k++) out[order[k][1]]++;
  return xs.map((x, i) => ({ ...x, pct: out[i] }));
}

export function cargoMix(rows: Row[]) {
  const by = new Map<string, number>();
  for (const r of rows) by.set(cargoBin(r.commodity), (by.get(cargoBin(r.commodity)) ?? 0) + (r.tons ?? 0));
  const order = ["wheat", "corn", "soybean_meal", "soybean_oil", "other"];
  return percentages(order.filter((k) => by.get(k)).map((k) => ({ cargo: k, tons: Math.round(by.get(k)!) })));
}

/** Deduped and capped: each port is a D1 bind parameter (D1 allows 100 per query) and a cache key. */
export const MAX_PORTS = 10;
const portsParam = (url: URL) =>
  [...new Set((url.searchParams.get("ports") ?? GRAN_ROSARIO.join(",")).split(",").map((p) => p.trim().toUpperCase().slice(0, 40)).filter(Boolean))].slice(0, MAX_PORTS);

/**
 * NABSA publishes every weekday and the cron fetches it at 21:00 UTC. From 21:30 UTC a weekday counts as missed if the
 * latest stored edition is older than that day. One or two missed days can be public holidays; three is stale.
 */
export const STALE_AFTER = 3;
export function missedWeekdays(asOf: string, now: number) {
  let n = 0;
  for (let t = Date.parse(asOf + "T21:30:00Z") + 86400000; t <= now; t += 86400000) if (new Date(t).getUTCDay() % 6) n++; // 0 and 6: Sunday, Saturday
  return n;
}

async function today(db: D1Database, url: URL, now: number) {
  const ports = portsParam(url), all = url.searchParams.get("all") === "1";
  const rep = await latestReport(db, "nabsa");
  const rejected = await pendingRejection(db, "nabsa", rep as any);
  if (!rep) return { ports, report: null, rejected };
  const rows = (await db.prepare(`SELECT port, terminal, terminal_raw, vessel, vessel_key, commodity, commodity_raw, commodity_group, operation, tons, status, eta, eta_ref, etb, etf, destination, charterer
      FROM lineup_rows WHERE report_id = ? AND port IN (${ports.map(() => "?").join(",")}) ${all ? "" : `AND ${AGRI}`}`).bind(rep.report_id, ...ports).all<Row>()).results;
  // The headline counts cargo being loaded, as the note and the River view do; with all=1 it counts every row listed.
  const stat = (s: string) => { const xs = rows.filter((r) => r.status === s && (all || r.operation === "load")); return { vessels: countVessels(xs), tons: Math.round(xs.reduce((a, r) => a + (r.tons ?? 0), 0)) }; };
  const d: Row = await changesSinceLast(db, "nabsa", undefined, undefined, ports);
  let changes = null;
  if (!d.error) {
    const keep = (p: Row) => all || p.group !== "non_agri";
    const added = d.added.filter(keep), removed = d.removed.filter(keep), changed = d.changed.filter(keep);
    const list = [
      ...removed.map((p: Row) => ({ kind: p.likely === "sailed" ? "sailed" : "dropped", ...pick(p) })),
      ...changed.filter((c: Row) => c.changes.status && ["arrived", "berthed"].includes(c.changes.status[1])).map((c: Row) => ({ kind: "arrived", ...pick(c), status: c.changes.status })),
      ...added.map((p: Row) => ({ kind: "new", ...pick(p) })),
      // A new ETA reference point (Recalada -> port) is progress, not a slip: only same-reference moves count.
      ...changed.filter((c: Row) => c.changes.eta_shift_days || (c.changes.etb && c.changes.etb[0] && c.changes.etb[1])).map((c: Row) => ({
        kind: "eta", ...pick(c), field: c.changes.eta_shift_days ? "eta" : "etb", was: (c.changes.eta_shift_days ? c.changes.eta : c.changes.etb)[0], now: (c.changes.eta_shift_days ? c.changes.eta : c.changes.etb)[1],
        shift_days: c.changes.eta_shift_days?.[1] ?? null, month_typo: !!c.changes.possible_month_typo })),
      ...changed.filter((c: Row) => c.changes.tons).map((c: Row) => ({ kind: "tonnage", ...pick(c), was: c.changes.tons[0], now: c.changes.tons[1] })),
    ];
    const ref_updates = changed.filter((c: Row) => c.changes.eta_ref && !c.changes.eta_shift_days && !c.changes.etb).length;
    // Vessels, not list lines: a vessel that sailed with two cargoes has two lines in the list and counts once.
    const counts = Object.fromEntries(["sailed", "arrived", "new", "eta", "tonnage", "dropped"].map((k) => [k, countVessels(list.filter((x) => x.kind === k))]));
    changes = { from_report: d.from_report, to_report: d.to_report, counts, ref_updates, list };
  }
  const mg = await latestReport(db, "magyp");
  const magyp = mg ? {
    as_of: mg.as_of,
    rows: (await db.prepare(`SELECT port, commodity_raw, tons FROM port_totals WHERE report_id = ? AND kind = 'next_15_days' AND commodity <> 'total' AND port IN (${ports.map(() => "?").join(",")})`)
      .bind(mg.report_id, ...ports).all<Row>()).results,
  } : null;
  return {
    ports, all, report: { report_id: rep.report_id, as_of: rep.as_of, label: rep.label, fetched_at: rep.fetched_at, source_url: rep.source_url },
    stats: { berthed: stat("berthed"), arrived: stat("arrived"), expected: stat("expected") },
    cargo_mix: cargoMix(rows.filter((r) => r.operation === "load")),
    rows: rows.sort((a, b) => ["berthed", "arrived", "expected", "unknown"].indexOf(a.status) - ["berthed", "arrived", "expected", "unknown"].indexOf(b.status)
      || riverOrder(a.port, a.terminal) - riverOrder(b.port, b.terminal) || String(a.eta ?? a.etb ?? "").localeCompare(String(b.eta ?? b.etb ?? ""))),
    changes, magyp, rejected,
    stale: missedWeekdays(rep.as_of, now) >= STALE_AFTER ? { missed_weekdays: missedWeekdays(rep.as_of, now) } : null,
  };
}
const pick = (p: Row) => ({ vessel: p.vessel, port: p.port, terminal: p.terminal, commodity: p.commodity, tons: p.tons, eta: p.eta, etb: p.etb, destinations: p.destinations, charterer: p.charterer });

/** Terminals along the river with what is at each one now, plus the congestion signals. */
async function river(db: D1Database, url: URL) {
  const ports = portsParam(url);
  const rep = await latestReport(db, "nabsa");
  if (!rep) return { ports, report: null, terminals: [] };
  type RiverRow = { port: string; terminal: string | null; vessel: string; vessel_key: string; status: string; commodity: string; tons: number | null };
  const rows = (await db.prepare(`SELECT port, terminal, vessel, vessel_key, status, commodity, tons FROM lineup_rows WHERE report_id = ? AND operation = 'load' AND ${AGRI}
      AND port IN (${ports.map(() => "?").join(",")})`).bind(rep.report_id, ...ports).all<RiverRow>()).results;
  const cg: Row = await congestion(db, { ports });
  const sig = new Map<string, Row>((cg.rows ?? []).map((r: Row) => [r.terminal, r]));
  const by = new Map<string, RiverRow[]>();
  for (const r of rows) { const k = `${r.port}|${r.terminal ?? "?"}`; by.set(k, [...(by.get(k) ?? []), r]); }
  const terminals = [...by].map(([k, rs]) => {
    const [port, terminal] = k.split("|");
    const st = (s: string) => { const xs = rs.filter((r) => r.status === s); return { vessels: distinctVesselNames(xs), tons: Math.round(xs.reduce((a, r) => a + (r.tons ?? 0), 0)) }; };
    const c = sig.get(`${port} / ${terminal}`);
    return { ...terminalInfo(port, terminal), terminal, berthed: st("berthed"), arrived: st("arrived"), expected: st("expected"), cargo_mix: cargoMix(rs),
      days_of_lineup: c?.days_of_lineup ?? null, magyp_loaded_last_week: c?.magyp_loaded_last_week ?? null, waiting_now: c?.waiting_now ?? [], eta_reliability: c?.eta_reliability ?? null };
  }).sort((a, b) => riverOrder(a.port, a.terminal) - riverOrder(b.port, b.terminal));
  return { ports, report: { as_of: rep.as_of, label: rep.label }, terminals, notes: cg.notes, coverage: cg.coverage };
}

const TTL_MS = 5 * 60_000, MAX_ENTRIES = 200;
const cache = new Map<string, { at: number; body: string }>();
/** After a manual ingest or note, so the API does not serve the previous data. */
export const clearApiCache = () => cache.clear();

/**
 * Every public request is answered from a per-isolate cache for 5 minutes, keyed by the normalised parameters only
 * (so ?x=random does not bypass it). Data changes once per weekday cron, and a request loop must not turn into D1 reads:
 * congestion() reads the whole NABSA history. Cache API is not an option: it is a no-op on *.workers.dev.
 */
export async function handleApi(db: D1Database, url: URL, now = Date.now()): Promise<Response | null> {
  const p = url.pathname;
  const groupBy = url.searchParams.get("group_by") ?? "terminal";
  if (p === "/api/week" && !Object.hasOwn(FLOW_KEYS, groupBy)) return Response.json({ error: `group_by must be one of ${Object.keys(FLOW_KEYS).join(", ")}` }, { status: 400, headers: HEADERS });
  const at = p === "/api/health" && url.searchParams.has("at") ? Date.parse(url.searchParams.get("at")!) : now;
  if (Number.isNaN(at)) return Response.json({ error: "at must be a time such as 2026-12-25T00:00:00Z" }, { status: 400, headers: HEADERS });
  const source = (url.searchParams.get("source") ?? "").slice(0, 40) || undefined;
  const key = JSON.stringify([p, portsParam(url).sort(), url.searchParams.get("all") === "1", groupBy, source]);
  const hit = cache.get(key);
  let text = hit && now - hit.at < TTL_MS ? hit.body : null;
  if (text === null) {
    const body =
      p === "/api/today" ? await today(db, url, now)
      : p === "/api/river" ? await river(db, url)
      : p === "/api/week" ? { flows: await weeklyFlows(db, { group_by: groupBy as FlowKey, ports: portsParam(url) }), congestion: await congestion(db, { ports: portsParam(url) }) }
      : p === "/api/note" ? (await latestNote(db)) ?? { note: null }
      : p === "/api/reports" ? await listReports(db, source)
      : p === "/api/health" ? { latest: await latestReport(db, "nabsa").then((r) => r && { as_of: r.as_of, label: r.label, fetched_at: r.fetched_at }) }
      : null;
    if (body === null) return null;
    if (cache.size >= MAX_ENTRIES) cache.clear();
    text = JSON.stringify(body);
    cache.set(key, { at: now, body: text });
  }
  if (p !== "/api/health") return new Response(text, { headers: HEADERS });
  // Health: 503 once the data is stale (the "Stale data" workflow fails on it and GitHub emails the failure). Only the
  // latest edition comes from the cache; the verdict is worked out on every request. ?at= asks about another moment.
  const { latest } = JSON.parse(text);
  const missed_weekdays = latest ? missedWeekdays(latest.as_of, at) : null;
  const ok = missed_weekdays !== null && missed_weekdays < STALE_AFTER;
  return Response.json({ ok, latest, missed_weekdays, stale_after: STALE_AFTER }, { status: ok ? 200 : 503, headers: { ...HEADERS, "cache-control": "no-store" } });
}
const HEADERS = { "content-type": "application/json", "cache-control": "public, max-age=60", "x-content-type-options": "nosniff" };
