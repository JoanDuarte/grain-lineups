// Read side: everything the MCP tools answer. Pure SQL over D1 plus small in-memory diffing.
import { commodityCode, vesselKey } from "./core.ts";

type Row = Record<string, any>;

export async function listReports(db: D1Database, source?: string, limit = 20) {
  const q = source
    ? db.prepare("SELECT report_id, source, channel, as_of, label, row_count, fetched_at FROM reports WHERE source = ? ORDER BY as_of DESC, fetched_at DESC LIMIT ?").bind(source, limit)
    : db.prepare("SELECT report_id, source, channel, as_of, label, row_count, fetched_at FROM reports ORDER BY as_of DESC, fetched_at DESC LIMIT ?").bind(limit);
  return (await q.all()).results;
}

/** Latest report per source on or before `asOf` (default: latest overall). */
export async function latestReport(db: D1Database, source: string, asOf?: string): Promise<Row | null> {
  return db
    .prepare("SELECT * FROM reports WHERE source = ? AND (?2 IS NULL OR as_of <= ?2) ORDER BY as_of DESC, fetched_at DESC LIMIT 1")
    .bind(source, asOf ?? null)
    .first();
}

async function resolveReports(db: D1Database, sources: string[], asOf?: string) {
  return (await Promise.all(sources.map((s) => latestReport(db, s, asOf)))).filter(Boolean) as Row[];
}


export interface SearchArgs {
  port?: string; commodity?: string; vessel?: string; destination?: string; status?: string;
  eta_from?: string; eta_to?: string; sources?: string[]; as_of?: string; limit?: number;
}

export async function searchLineup(db: D1Database, a: SearchArgs) {
  const reports = await resolveReports(db, a.sources ?? ["nabsa", "antares"], a.as_of);
  if (!reports.length) return { reports: [], rows: [] };
  const where = [`report_id IN (${reports.map(() => "?").join(",")})`];
  const binds: unknown[] = reports.map((r) => r.report_id);
  if (a.port) { where.push("port = ?"); binds.push(a.port.toUpperCase()); }
  if (a.commodity) { where.push("commodity = ?"); binds.push(commodityCode(a.commodity)); }
  if (a.vessel) { where.push("vessel_key LIKE ?"); binds.push(`%${vesselKey(a.vessel)}%`); }
  if (a.destination) { where.push("destination LIKE ? ESCAPE '\\'"); binds.push(`%${a.destination.toUpperCase().replace(/[\\%_]/g, "\\$&")}%`); }
  if (a.status) { where.push("status = ?"); binds.push(a.status); }
  if (a.eta_from) { where.push("eta >= ?"); binds.push(a.eta_from); }
  if (a.eta_to) { where.push("eta <= ?"); binds.push(a.eta_to); }
  const rows = (await db
    .prepare(`SELECT r.source, l.port, l.terminal, l.vessel, COALESCE(l.imo, v.imo) AS imo, l.commodity, l.commodity_raw, l.operation, l.tons, l.status, l.eta, l.etb, l.etf,
                     l.destination, l.origin, l.charterer
              FROM lineup_rows l JOIN reports r USING (report_id) LEFT JOIN vessels v ON v.vessel_key = l.vessel_key
              WHERE ${where.map((w) => "l." + w).join(" AND ")}
              ORDER BY l.port, l.terminal, l.eta LIMIT ?`)
    .bind(...binds, a.limit ?? 200)
    .all()).results;
  return { reports: reports.map(pickReport), rows };
}

const pickReport = (r: Row) => ({ report_id: r.report_id, source: r.source, as_of: r.as_of, label: r.label });

// ---------- versions / diffs ----------

/** A "position" = one vessel loading one commodity at one port. Parcels to several destinations are summed. */
export type Position = { key: string; vessel: string; vessel_key: string; port: string; commodity: string; group: string; terminal: string | null; charterer: string | null; operation: string | null; tons: number; status: string; eta: string | null; eta_ref: string | null; etb: string | null; etf: string | null; destinations: string[] };

async function positions(db: D1Database, reportId: string): Promise<Map<string, Position>> {
  const rows = (await db.prepare("SELECT * FROM lineup_rows WHERE report_id = ? ORDER BY seq").bind(reportId).all()).results as Row[];
  const m = new Map<string, Position>();
  for (const r of rows) {
    const key = `${r.vessel_key}|${r.port}|${r.commodity}`;
    const p = m.get(key);
    if (p) {
      p.tons += r.tons ?? 0;
      if (r.destination && !p.destinations.includes(r.destination)) p.destinations.push(r.destination);
      p.charterer ??= r.charterer;
    } else {
      m.set(key, { key, vessel: r.vessel, vessel_key: r.vessel_key, port: r.port, commodity: r.commodity, group: r.commodity_group, terminal: r.terminal, charterer: r.charterer, operation: r.operation, tons: r.tons ?? 0, status: r.status, eta: r.eta, eta_ref: r.eta_ref, etb: r.etb, etf: r.etf, destinations: r.destination ? [r.destination] : [] });
    }
  }
  return m;
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export async function diffReports(db: D1Database, fromId: string, toId: string, ports?: string[]) {
  const inPorts = (m: Map<string, Position>) => (ports?.length ? new Map([...m].filter(([, p]) => ports.includes(p.port))) : m);
  const [a, b] = (await Promise.all([positions(db, fromId), positions(db, toId)])).map(inPorts);
  const added: Position[] = [], removed: (Position & { likely: string })[] = [], changed: (Position & { changes: Record<string, [unknown, unknown]> })[] = [];
  for (const [k, p] of b) if (!a.has(k)) added.push(p);
  for (const [k, p] of a) {
    const q = b.get(k);
    if (!q) {
      // NABSA drops a vessel once it sails; one that was alongside/finishing is most likely gone.
      // A vessel that was discharging left too, but its cargo came in: it is not tonnes sailed.
      removed.push({ ...p, likely: p.status === "berthed" && p.operation !== "discharge" ? "sailed" : "dropped_or_moved" });
      continue;
    }
    const ch: Record<string, [unknown, unknown]> = {};
    for (const f of ["terminal", "status", "eta", "eta_ref", "etb", "etf"] as const) if (p[f] !== q[f]) ch[f] = [p[f], q[f]];
    if (Math.abs(p.tons - q.tons) >= 1) ch.tons = [p.tons, q.tons];
    if (p.destinations.join() !== q.destinations.join()) ch.destinations = [p.destinations, q.destinations];
    // A shift is only meaningful against the same reference point (ETA at pilot station vs ETA at port is not a slip).
    if (p.eta && q.eta && p.eta !== q.eta && p.eta_ref === q.eta_ref) {
      ch.eta_shift_days = [null, days(p.eta, q.eta)];
      // Same day, different month (29/11 -> 29/12) is more often a typo in the source than a real 30-day slip.
      if (p.eta.slice(8) === q.eta.slice(8) && Math.abs(days(p.eta, q.eta)) >= 28) ch.possible_month_typo = [p.eta, q.eta];
    }
    if (Object.keys(ch).length) changed.push({ ...q, changes: ch });
  }
  const sum = (xs: Position[]) => Math.round(xs.reduce((s, x) => s + x.tons, 0));
  const vessels = (xs: Position[]) => new Set(xs.map((x) => x.vessel_key)).size;
  return {
    from: fromId, to: toId,
    // added, removed and changed count positions (a vessel with two cargoes is two); the *_vessels fields count vessels.
    summary: { added: added.length, added_vessels: vessels(added), added_tons: sum(added), removed: removed.length, removed_vessels: vessels(removed), removed_tons: sum(removed), changed: changed.length, changed_vessels: vessels(changed) },
    added, removed, changed,
  };
}

/** Diff the latest report of a source against the one before it (or an explicit pair). */
export async function changesSinceLast(db: D1Database, source = "nabsa", toId?: string, fromId?: string, ports?: string[]) {
  const to = toId ? await db.prepare("SELECT * FROM reports WHERE report_id = ?").bind(toId).first<Row>() : await latestReport(db, source);
  if (!to) return { error: `no reports for ${source}` };
  const from = fromId
    ? await db.prepare("SELECT * FROM reports WHERE report_id = ?").bind(fromId).first<Row>()
    : await db.prepare("SELECT * FROM reports WHERE source = ? AND (as_of < ? OR (as_of = ? AND fetched_at < ?)) ORDER BY as_of DESC, fetched_at DESC LIMIT 1")
        .bind(to.source, to.as_of, to.as_of, to.fetched_at).first<Row>();
  if (!from) return { error: `only one ${to.source} report stored; nothing to diff yet`, to: pickReport(to) };
  return { from_report: pickReport(from), to_report: pickReport(to), ...(await diffReports(db, from.report_id, to.report_id, ports)) };
}

// ---------- aggregates ----------

const GROUPS = { commodity: "commodity", destination: "COALESCE(destination, 'UNKNOWN')", port: "port", charterer: "COALESCE(charterer, 'UNKNOWN')", terminal: "port || ' / ' || COALESCE(terminal, '?')", status: "status" } as const;

export async function totals(db: D1Database, a: { group_by: keyof typeof GROUPS; then_by?: keyof typeof GROUPS; source?: string; as_of?: string; port?: string; commodity?: string; operation?: string; grains_only?: boolean }) {
  const rep = await latestReport(db, a.source ?? "nabsa", a.as_of);
  if (!rep) return { error: "no report" };
  const g = [GROUPS[a.group_by], a.then_by ? GROUPS[a.then_by] : null].filter(Boolean);
  const where = ["report_id = ?"]; const binds: unknown[] = [rep.report_id];
  if (a.port) { where.push("port = ?"); binds.push(a.port.toUpperCase()); }
  if (a.commodity) { where.push("commodity = ?"); binds.push(commodityCode(a.commodity)); }
  if (a.operation) { where.push("operation = ?"); binds.push(a.operation); }
  if (a.grains_only ?? true) where.push("commodity_group IN ('grain','oilseed_product','other_agri')");
  const rows = (await db
    .prepare(`SELECT ${g.map((x, i) => `${x} AS k${i}`).join(", ")}, COUNT(DISTINCT vessel_key) AS vessels, ROUND(SUM(COALESCE(tons,0))) AS tons
              FROM lineup_rows WHERE ${where.join(" AND ")} GROUP BY ${g.map((_, i) => `k${i}`).join(", ")} ORDER BY tons DESC`)
    .bind(...binds).all()).results as Row[];
  return {
    report: pickReport(rep),
    rows: rows.map((r) => ({ [a.group_by]: r.k0, ...(a.then_by ? { [a.then_by]: r.k1 } : {}), vessels: r.vessels, tons: r.tons })),
    total_tons: rows.reduce((s, r) => s + r.tons, 0),
  };
}

// ---------- cross-source ----------

/** Vessel keys that are alongside or at the anchorage: the most date-sensitive part of a line-up. */
async function activeVessels(db: D1Database, reportId: string) {
  const r = await db.prepare("SELECT DISTINCT vessel_key FROM lineup_rows WHERE report_id = ? AND status IN ('berthed','arrived')").bind(reportId).all<{ vessel_key: string }>();
  return new Set(r.results.map((x) => x.vessel_key));
}

/**
 * Pick the report of `source` whose snapshot best matches `ref`. Agencies publish on different days and Williams
 * re-issues the ANTARES sheet unchanged for days, so "same as_of" is not "same moment". We take the candidate
 * within ±5 days with the highest overlap of berthed/arrived vessels.
 */
export async function alignReport(db: D1Database, source: string, ref: Row) {
  const cands = (await db.prepare("SELECT * FROM reports WHERE source = ? AND as_of BETWEEN date(?, '-5 days') AND date(?, '+5 days')")
    .bind(source, ref.as_of, ref.as_of).all<Row>()).results;
  if (!cands.length) return null;
  const target = await activeVessels(db, ref.report_id);
  let best = cands[0], bestScore = -1;
  for (const c of cands) {
    const v = await activeVessels(db, c.report_id);
    const inter = [...v].filter((k) => target.has(k)).length;
    const score = inter / (new Set([...v, ...target]).size || 1);
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return { report: best, overlap: Math.round(bestScore * 100) / 100 };
}

/** Same vessel + commodity + port in two independent agencies' line-ups: where do they disagree? */
export async function discrepancies(db: D1Database, a: { source_a?: string; source_b?: string; as_of?: string; port?: string; min_tons_diff?: number; min_eta_days?: number }) {
  const sa = a.source_a ?? "nabsa", sb = a.source_b ?? "antares";
  const rb = await latestReport(db, sb, a.as_of);
  if (!rb) return { error: `no ${sb} report` };
  const aligned = await alignReport(db, sa, rb);
  if (!aligned) return { error: `no ${sa} report within 5 days of ${sb} ${rb.as_of}` };
  const ra = aligned.report;
  const [pa, pb] = await Promise.all([positions(db, ra.report_id), positions(db, rb.report_id)]);
  const minTons = a.min_tons_diff ?? 2000, minDays = a.min_eta_days ?? 2;
  const keep = (p: Position) => !a.port || p.port === a.port.toUpperCase();
  const issues: Row[] = [];
  let matched = 0;
  for (const [k, x] of pa) {
    const y = pb.get(k);
    if (!y || !keep(x)) continue;
    matched++;
    const base = { vessel: x.vessel, port: x.port, commodity: x.commodity };
    if (x.tons && y.tons && Math.abs(x.tons - y.tons) >= minTons) issues.push({ ...base, field: "tons", [sa]: x.tons, [sb]: y.tons, diff: y.tons - x.tons });
    if (x.eta && y.eta && x.eta_ref === y.eta_ref && Math.abs(days(x.eta, y.eta)) >= minDays)
      issues.push({ ...base, field: "eta", eta_ref: x.eta_ref, [sa]: x.eta, [sb]: y.eta, diff_days: days(x.eta, y.eta) });
    if (x.terminal && y.terminal && x.terminal !== y.terminal) issues.push({ ...base, field: "terminal", [sa]: x.terminal, [sb]: y.terminal });
    if (x.destinations.length && y.destinations.length && !x.destinations.some((d) => y.destinations.includes(d)))
      issues.push({ ...base, field: "destination", [sa]: x.destinations, [sb]: y.destinations });
  }
  // Coverage: grain/oilseed positions only one agency lists, at ports both cover. A vessel listed by both at
  // different ports (e.g. top-off at Bahía Blanca) shows up here once per side.
  const portsOf = (m: Map<string, Position>) => new Set([...m.values()].map((p) => p.port));
  const sharedPorts = new Set([...portsOf(pa)].filter((p) => portsOf(pb).has(p)));
  const only = (m: Map<string, Position>, other: Map<string, Position>) =>
    [...m.values()]
      .filter((p) => keep(p) && sharedPorts.has(p.port) && !other.has(p.key) && (p.group === "grain" || p.group === "oilseed_product"))
      .map((p) => ({ vessel: p.vessel, port: p.port, terminal: p.terminal, commodity: p.commodity, tons: p.tons, status: p.status }));
  return {
    report_a: { ...pickReport(ra), alignment_overlap: aligned.overlap }, report_b: pickReport(rb),
    matched_positions: matched,
    issues,
    [`only_in_${sa}`]: only(pa, pb),
    [`only_in_${sb}`]: only(pb, pa),
    notes: [
      `${sa} report chosen as the snapshot closest to ${sb} ${rb.as_of} (overlap of berthed/arrived vessels), not by date.`,
      "Matched on vessel name + port + canonical commodity; no IMO is published, so name collisions are possible. Terminals are compared on canonical names.",
      "ETAs are compared only when both refer to the same point (pilot station, roads, port, ready).",
    ],
  };
}

/** `vessel` is a name or a 7-digit IMO (resolved through the vessels registry). */
export async function vesselHistory(db: D1Database, vessel: string) {
  const imo = vessel.replace(/^IMO\s*/i, "").trim();
  const key = /^\d{7}$/.test(imo)
    ? (await db.prepare("SELECT vessel_key FROM vessels WHERE imo = ?").bind(imo).first<{ vessel_key: string }>())?.vessel_key ?? ""
    : vesselKey(vessel);
  return (await db
    .prepare(`SELECT r.source, r.as_of, r.report_id, l.vessel, COALESCE(l.imo, v.imo) AS imo, l.port, l.terminal, l.commodity, l.tons, l.status, l.eta, l.etb, l.etf, l.destination, l.charterer
              FROM lineup_rows l JOIN reports r USING (report_id) LEFT JOIN vessels v ON v.vessel_key = l.vessel_key
              WHERE l.vessel_key = ? ORDER BY r.as_of, r.source, l.seq`)
    .bind(key).all()).results;
}

/** Vessel-level line-up vs MAGyP's published per-port totals for the next 15 days. */
export async function reconcileWithMagyp(db: D1Database, as_of?: string) {
  const mg = await latestReport(db, "magyp", as_of);
  if (!mg) return { error: "no MAGyP report" };
  const nb = await latestReport(db, "nabsa", mg.as_of);
  const official = (await db.prepare("SELECT port, commodity, SUM(tons) AS tons FROM port_totals WHERE report_id = ? AND kind = 'next_15_days' AND commodity <> 'total' GROUP BY port, commodity").bind(mg.report_id).all()).results as Row[];
  const fromNabsa = nb
    ? ((await db.prepare(`SELECT port, CASE WHEN commodity_group = 'oilseed_product' THEN 'byproducts' ELSE commodity END AS commodity, SUM(tons) AS tons
                         FROM lineup_rows WHERE report_id = ? AND operation = 'load'
                         AND (eta IS NULL OR eta <= date(?, '+15 days')) GROUP BY 1, 2`).bind(nb.report_id, mg.as_of).all()).results as Row[])
    : [];
  const idx = new Map(fromNabsa.map((r) => [`${r.port}|${r.commodity}`, r.tons]));
  return {
    magyp_report: pickReport(mg), nabsa_report: nb ? pickReport(nb) : null,
    note: "MAGyP lumps meals, oils and hulls into SUBPROD; NABSA oilseed products are summed into 'byproducts' here to compare like with like. NABSA rows without ETA count as within the window.",
    rows: official.map((r) => ({ port: r.port, commodity: r.commodity, magyp_tons: r.tons, nabsa_tons_within_15d: idx.get(`${r.port}|${r.commodity}`) ?? null })),
  };
}

// ---------- windows and vessel-level cross-checks ----------

const AGRI = "commodity_group IN ('grain','oilseed_product','other_agri')";

async function windowRows(db: D1Database, rep: Row, a: { commodity?: string; ports?: string[]; days: number }) {
  const where = ["report_id = ?", "operation = 'load'", AGRI, "(status IN ('arrived','berthed') OR (eta IS NOT NULL AND eta <= date(?, '+' || ? || ' days')))"];
  const binds: unknown[] = [rep.report_id, rep.as_of, a.days];
  if (a.commodity) { where.push("commodity = ?"); binds.push(commodityCode(a.commodity)); }
  if (a.ports?.length) { where.push(`port IN (${a.ports.map(() => "?").join(",")})`); binds.push(...a.ports); }
  return (await db.prepare(`SELECT port, terminal, vessel, vessel_key, commodity, tons, status, eta, eta_ref, etb, destination, charterer FROM lineup_rows
      WHERE ${where.join(" AND ")} ORDER BY CASE status WHEN 'berthed' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END, eta`).bind(...binds).all<Row>()).results;
}
const summarize = (rows: Row[]) => ({ vessels: new Set(rows.map((r) => r.vessel_key)).size, tons: Math.round(rows.reduce((s, r) => s + (r.tons ?? 0), 0)) });

/** Vessels alongside, at anchorage, or due within `days` of the report date; optionally vs the report a week earlier. */
export async function lineupWindow(db: D1Database, a: { commodity?: string; ports?: string[]; days?: number; as_of?: string; compare_to?: "previous_week" }) {
  const days = a.days ?? 7;
  const rep = await latestReport(db, "nabsa", a.as_of);
  if (!rep) return { error: "no NABSA report" };
  const rows = await windowRows(db, rep, { ...a, days });
  const out: Row = { report: pickReport(rep), window: `alongside + at anchorage + ETA up to ${days} days after ${rep.as_of}`, summary: summarize(rows), rows };
  if (a.compare_to === "previous_week") {
    const prev = await latestReport(db, "nabsa", new Date(Date.parse(rep.as_of) - 7 * 864e5).toISOString().slice(0, 10));
    if (!prev) out.previous_week = { error: "no NABSA report a week before this one is stored yet" };
    else {
      const p = summarize(await windowRows(db, prev, { ...a, days }));
      out.previous_week = { report: pickReport(prev), summary: p, change: { vessels: out.summary.vessels - p.vessels, tons: out.summary.tons - p.tons } };
    }
  }
  return out;
}

/**
 * Vessel by vessel: MAGyP's 15-day list vs the NABSA line-up of the closest earlier-or-same day. MAGyP lumps oilseed
 * products as byproducts and has no ETAs, so positions are matched on vessel + port with products folded the same way.
 */
export async function nabsaVsMagyp(db: D1Database, a: { as_of?: string; ports?: string[]; min_tons_diff?: number } = {}) {
  const mg = await latestReport(db, "magyp", a.as_of);
  if (!mg) return { error: "no MAGyP report" };
  const nb = await latestReport(db, "nabsa", mg.as_of) ?? await latestReport(db, "nabsa");
  if (!nb) return { error: "no NABSA report" };
  const min = a.min_tons_diff ?? 2000;
  const portSql = a.ports?.length ? `AND port IN (${a.ports.map(() => "?").join(",")})` : "";
  const load = async (rep: Row, window: boolean) => (await db.prepare(`SELECT port, vessel_key, MAX(vessel) AS vessel, GROUP_CONCAT(DISTINCT terminal) AS terminal,
        GROUP_CONCAT(DISTINCT CASE WHEN commodity_group = 'oilseed_product' THEN 'byproducts' ELSE commodity END) AS commodity, SUM(COALESCE(tons,0)) AS tons, MIN(status) AS status, MIN(eta) AS eta
      FROM lineup_rows WHERE report_id = ? AND operation = 'load' AND ${AGRI} ${portSql}
      ${window ? "AND (status IN ('arrived','berthed') OR eta IS NULL OR eta <= date(?, '+15 days'))" : ""} GROUP BY port, vessel_key`)
    .bind(rep.report_id, ...(a.ports ?? []), ...(window ? [mg.as_of] : [])).all<Row>()).results;
  if (!mg.row_count) return { magyp_report: pickReport(mg), error: "this MAGyP edition has no usable vessel list (its vessel sheet did not add up to its own totals); use reconcile_with_magyp for port totals" };
  const [m, n] = await Promise.all([load(mg, false), load(nb, true)]);
  const ports = new Set(m.map((r) => r.port)); // compare only ports MAGyP covers
  const idx = new Map(n.filter((r) => ports.has(r.port)).map((r) => [`${r.port}|${r.vessel_key}`, r]));
  const only_in_magyp: Row[] = [], tons_differ: Row[] = [], terminal_differs: Row[] = [];
  for (const r of m) {
    const o = idx.get(`${r.port}|${r.vessel_key}`);
    if (!o) { only_in_magyp.push({ port: r.port, vessel: r.vessel, terminal: r.terminal, commodity: r.commodity, tons: r.tons }); continue; }
    idx.delete(`${r.port}|${r.vessel_key}`);
    if (Math.abs(r.tons - o.tons) >= min) tons_differ.push({ port: r.port, vessel: r.vessel, commodity_magyp: r.commodity, commodity_nabsa: o.commodity, magyp_tons: r.tons, nabsa_tons: o.tons });
    if (r.terminal && o.terminal && r.terminal !== o.terminal) terminal_differs.push({ port: r.port, vessel: r.vessel, magyp: r.terminal, nabsa: o.terminal });
  }
  const only_in_nabsa = [...idx.values()].map((r) => ({ port: r.port, vessel: r.vessel, terminal: r.terminal, commodity: r.commodity, tons: r.tons, status: r.status, eta: r.eta }));
  return {
    magyp_report: pickReport(mg), nabsa_report: pickReport(nb),
    note: "MAGyP compiles its list from agency data, so it is not fully independent of NABSA. NABSA side = loading positions alongside, at anchorage, without ETA or due within 15 days of the MAGyP date; oilseed products folded into 'byproducts' as MAGyP does.",
    counts: { magyp_vessels: m.length, matched: m.length - only_in_magyp.length, only_in_magyp: only_in_magyp.length, only_in_nabsa: only_in_nabsa.length, tons_differ: tons_differ.length, terminal_differs: terminal_differs.length },
    only_in_magyp, only_in_nabsa, tons_differ, terminal_differs,
  };
}
