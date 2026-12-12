// History built from stored snapshots: events between consecutive reports, weekly flows, congestion.
// NABSA keeps only five editions online, so everything here grows with the cron; every answer states its coverage.
import { type Position, diffReports } from "./queries.ts";

type Row = Record<string, any>;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
/** Monday of the ISO week of a YYYY-MM-DD date. */
export const weekStart = (d: string) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

// ---------- events ----------

const COLS = "from_report, to_report, source, on_date, kind, vessel, vessel_key, port, terminal, commodity, commodity_group, tons, tons_before, charterer, destinations, eta_before, eta_after, eta_ref, shift_days";

/**
 * Make lineup_events match the consecutive report pairs of `source`. Pairs already computed are kept; a pair split by a
 * back-filled report is deleted and its two halves computed. Cheap per cron run: usually one new pair.
 */
export async function buildEvents(db: D1Database, source = "nabsa") {
  const reps = (await db.prepare("SELECT report_id, as_of FROM reports WHERE source = ? ORDER BY as_of, fetched_at").bind(source).all<Row>()).results;
  const want = new Map<string, [Row, Row]>();
  for (let i = 1; i < reps.length; i++) want.set(`${reps[i - 1].report_id}>${reps[i].report_id}`, [reps[i - 1], reps[i]]);
  const have = (await db.prepare("SELECT from_report, to_report FROM diff_pairs WHERE source = ?").bind(source).all<Row>()).results;
  const stmts: D1PreparedStatement[] = [];
  for (const h of have) {
    if (want.delete(`${h.from_report}>${h.to_report}`)) continue;
    stmts.push(db.prepare("DELETE FROM lineup_events WHERE from_report = ? AND to_report = ?").bind(h.from_report, h.to_report),
      db.prepare("DELETE FROM diff_pairs WHERE from_report = ? AND to_report = ?").bind(h.from_report, h.to_report));
  }
  for (const [a, b] of want.values()) {
    const d = await diffReports(db, a.report_id, b.report_id);
    const ev = (kind: string, p: Position, x: Partial<Record<string, unknown>> = {}) =>
      db.prepare(`INSERT INTO lineup_events (${COLS}) VALUES (${COLS.split(",").map(() => "?").join(",")})`).bind(
        a.report_id, b.report_id, source, b.as_of, kind, p.vessel, p.vessel_key, p.port, p.terminal, p.commodity, p.group,
        p.tons, x.tons_before ?? null, p.charterer, p.destinations.join(", ") || null, x.eta_before ?? null, x.eta_after ?? null, x.eta_ref ?? null, x.shift_days ?? null);
    stmts.push(db.prepare("INSERT INTO diff_pairs (source, from_report, to_report) VALUES (?,?,?)").bind(source, a.report_id, b.report_id));
    for (const p of d.added) stmts.push(ev("added", p, { eta_after: p.eta, eta_ref: p.eta_ref }));
    for (const p of d.removed) stmts.push(ev(p.likely === "sailed" ? "sailed" : "dropped", p));
    for (const c of d.changed) {
      const x = c.changes;
      if (x.status && (x.status[1] === "arrived" || x.status[1] === "berthed")) stmts.push(ev(x.status[1] as string, c, { eta_after: c.eta, eta_ref: c.eta_ref }));
      if (x.eta_shift_days) stmts.push(ev("eta_shift", c, { eta_before: x.eta?.[0], eta_after: x.eta?.[1], eta_ref: c.eta_ref, shift_days: x.eta_shift_days[1] }));
      if (x.tons) stmts.push(ev("tons_change", c, { tons_before: x.tons[0] }));
    }
  }
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  return { pairs_added: want.size };
}

async function coverage(db: D1Database, source = "nabsa") {
  return db.prepare("SELECT MIN(as_of) AS first_report, MAX(as_of) AS last_report, COUNT(*) AS reports FROM reports WHERE source = ?").bind(source).first<Row>();
}

// ---------- weekly flows ----------

export const FLOW_KEYS = { terminal: "port || ' / ' || COALESCE(terminal, '?')", commodity: "commodity", charterer: "COALESCE(charterer, 'UNKNOWN')", destination: "COALESCE(destinations, 'UNKNOWN')", port: "port" } as const;
export type FlowKey = keyof typeof FLOW_KEYS;

/**
 * Tonnes that SAILED per week (positions that left the NABSA line-up while alongside), grouped by terminal, commodity,
 * shipper or destination; latest week vs the previous week and vs the average of the 4 weeks before it.
 * Next to it, what MAGyP says was loaded per terminal in the same weeks (an independent tally of the same thing).
 */
export async function weeklyFlows(db: D1Database, a: { group_by?: FlowKey; ports?: string[]; commodity?: string; weeks?: number; grains_only?: boolean } = {}) {
  const g = FLOW_KEYS[a.group_by ?? "commodity"];
  const where = ["kind = 'sailed'", "source = 'nabsa'"]; const binds: unknown[] = [];
  if (a.ports?.length) { where.push(`port IN (${a.ports.map(() => "?").join(",")})`); binds.push(...a.ports); }
  if (a.commodity) { where.push("commodity = ?"); binds.push(a.commodity); }
  if (a.grains_only ?? true) where.push("commodity_group IN ('grain','oilseed_product','other_agri')");
  const ev = (await db.prepare(`SELECT on_date, ${g} AS k, tons, vessel_key FROM lineup_events WHERE ${where.join(" AND ")}`).bind(...binds).all<Row>()).results;
  const weeks = [...new Set(ev.map((e) => weekStart(e.on_date)))].sort().slice(-(a.weeks ?? 8));
  const cell = new Map<string, { tons: number; vessels: Set<string> }>();
  for (const e of ev) {
    const w = weekStart(e.on_date); if (!weeks.includes(w)) continue;
    const c = cell.get(`${w}|${e.k}`) ?? { tons: 0, vessels: new Set() };
    c.tons += e.tons ?? 0; c.vessels.add(e.vessel_key); cell.set(`${w}|${e.k}`, c);
  }
  const keys = [...new Set(ev.map((e) => e.k))];
  const last = weeks.at(-1), prev = weeks.at(-2), base = weeks.slice(-6, -2);
  const t = (w: string | undefined, k: string) => (w ? Math.round(cell.get(`${w}|${k}`)?.tons ?? 0) : 0);
  const rows = keys.map((k) => {
    const latest = t(last, k), previous = prev ? t(prev, k) : null;
    const avg4 = base.length ? Math.round(base.reduce((s, w) => s + t(w, k), 0) / base.length) : null;
    return { [a.group_by ?? "commodity"]: k, by_week: Object.fromEntries(weeks.map((w) => [w, t(w, k)])), latest_week: latest, previous_week: previous,
      vs_previous_pct: previous ? Math.round(((latest - previous) / previous) * 100) : null, avg_4_weeks_before: avg4,
      vessels_latest_week: last ? cell.get(`${last}|${k}`)?.vessels.size ?? 0 : 0 };
  }).sort((x, y) => y.latest_week - x.latest_week);

  // MAGyP weekly "Buques cargados" per terminal, by the week its period starts in.
  const mg = (await db.prepare(`SELECT period, port, terminal, commodity, SUM(tons) AS tons FROM port_totals WHERE kind = 'loaded'
      ${a.ports?.length ? `AND port IN (${a.ports.map(() => "?").join(",")})` : ""} GROUP BY period, port, terminal, commodity`).bind(...(a.ports ?? [])).all<Row>()).results;
  // MAGyP's weeks run Tuesday to Monday; each is filed under the ISO week its period starts in, with the period kept.
  const magyp = new Map<string, { period: string; tons: number }>();
  for (const m of mg) {
    const w = weekStart(String(m.period).slice(0, 10)), x = magyp.get(w) ?? { period: m.period, tons: 0 };
    x.tons += m.tons; magyp.set(w, x);
  }

  return {
    measure: "tonnes that left the NABSA line-up while alongside (sailed), by week of the report that no longer lists them",
    weeks, rows,
    totals: Object.fromEntries(weeks.map((w) => [w, rows.reduce((s, r) => s + (r.by_week[w] ?? 0), 0)])),
    // Vessels, each once per week: one that sailed with two cargoes is one vessel.
    vessels: Object.fromEntries(weeks.map((w) => [w, new Set(ev.filter((e) => weekStart(e.on_date) === w).map((e) => e.vessel_key)).size])),
    magyp_loaded_by_week: Object.fromEntries([...magyp].sort()),
    coverage: { ...(await coverage(db)), note: "Weeks before the first stored report have no data. Comparisons need at least two weeks of reports." },
  };
}

// ---------- congestion ----------

/**
 * Per terminal, three delay-risk signals:
 * - waiting now: vessels arrived (at Recalada/roads) and not yet alongside, with days since arrival;
 * - observed wait: days from arrival to first report alongside, for vessels seen in both states;
 * - days of line-up: queued tonnes (arrived + expected within 7 days) / MAGyP's loading pace last week at that terminal.
 */
export async function congestion(db: D1Database, a: { ports?: string[] } = {}) {
  const rep = await db.prepare("SELECT * FROM reports WHERE source = 'nabsa' ORDER BY as_of DESC, fetched_at DESC LIMIT 1").first<Row>();
  if (!rep) return { error: "no NABSA report" };
  const inPorts = a.ports?.length ? `AND port IN (${a.ports.map(() => "?").join(",")})` : "";
  const P = a.ports ?? [];
  const agri = "commodity_group IN ('grain','oilseed_product','other_agri')";
  const now = (await db.prepare(`SELECT port, terminal, vessel, vessel_key, status, eta, eta_ref, tons FROM lineup_rows WHERE report_id = ? AND operation = 'load' AND ${agri} ${inPorts}`)
    .bind(rep.report_id, ...P).all<Row>()).results;

  // First time each vessel was seen alongside, and its arrival date, across all stored reports.
  const seen = (await db.prepare(`SELECT l.vessel_key, l.port, l.terminal, l.status, l.eta, l.etb, r.as_of FROM lineup_rows l JOIN reports r USING (report_id)
      WHERE r.source = 'nabsa' AND l.status IN ('arrived','berthed') AND l.${agri} ${inPorts.replace("port", "l.port")}`).bind(...P).all<Row>()).results;
  const arrivedOn = new Map<string, string>(), berthedOn = new Map<string, { d: string; terminal: string }>();
  for (const s of seen) {
    const k = `${s.vessel_key}|${s.port}`;
    // An arrival date after its own report ("AT REC 20/12" in the edition of 10/12) is a typo in the source: not an arrival.
    if (s.status === "arrived" && s.eta && s.eta <= s.as_of && (!arrivedOn.has(k) || s.eta < arrivedOn.get(k)!)) arrivedOn.set(k, s.eta);
    if (s.status === "berthed") {
      const d = s.etb && s.etb <= s.as_of ? s.etb : s.as_of; // a bare/past ETB on an alongside row is the berthing date
      if (!berthedOn.has(k) || d < berthedOn.get(k)!.d) berthedOn.set(k, { d, terminal: s.terminal });
    }
  }
  const waits = new Map<string, number[]>();
  for (const [k, b] of berthedOn) {
    const arr = arrivedOn.get(k); if (!arr || b.d < arr) continue;
    const t = `${k.split("|")[1]} / ${b.terminal}`; waits.set(t, [...(waits.get(t) ?? []), days(arr, b.d)]);
  }

  // MAGyP loaded last week per terminal -> tonnes per day.
  const mgRep = await db.prepare("SELECT report_id FROM reports WHERE source = 'magyp_weekly' ORDER BY as_of DESC LIMIT 1").first<Row>();
  const pace = new Map<string, { tons: number; period: string }>();
  if (mgRep) for (const m of (await db.prepare(`SELECT port, terminal, period, SUM(tons) AS tons FROM port_totals WHERE report_id = ? AND kind = 'loaded' ${inPorts} GROUP BY port, terminal, period`)
    .bind(mgRep.report_id, ...P).all<Row>()).results) pace.set(`${m.port} / ${m.terminal}`, { tons: m.tons, period: m.period });

  const horizon = addDays(rep.as_of, 7);
  const byT = new Map<string, Row[]>();
  for (const r of now) { const t = `${r.port} / ${r.terminal ?? "?"}`; byT.set(t, [...(byT.get(t) ?? []), r]); }
  const rows = [...byT].map(([t, rs]) => {
    // One entry per vessel: a vessel loading two cargoes has two rows.
    const waiting = new Map<string, Row[]>();
    for (const r of rs) if (r.status === "arrived") waiting.set(r.vessel_key, [...(waiting.get(r.vessel_key) ?? []), r]);
    const queued = rs.filter((r) => r.status === "arrived" || (r.status === "expected" && r.eta && r.eta <= horizon));
    const queuedTons = Math.round(queued.reduce((s, r) => s + (r.tons ?? 0), 0));
    const p = pace.get(t), w = waits.get(t) ?? [];
    const perDay = p ? p.tons / 7 : null;
    return {
      terminal: t,
      alongside: new Set(rs.filter((r) => r.status === "berthed").map((r) => r.vessel_key)).size,
      // Same typo here: the date is kept and flagged, and no days are counted (they would be negative).
      waiting_now: [...waiting.values()].map((xs) => {
        const since: string | null = xs.map((r) => r.eta).filter(Boolean).sort()[0] ?? null;
        const doubtful = !!since && since > rep.as_of;
        return { vessel: xs[0].vessel, since, days: since && !doubtful ? days(since, rep.as_of) : null, ...(doubtful && { since_doubtful: true }), tons: xs.some((r) => r.tons != null) ? xs.reduce((s, r) => s + (r.tons ?? 0), 0) : null };
      }),
      queued_tons_7d: queuedTons,
      magyp_loaded_last_week: p ? Math.round(p.tons) : null,
      days_of_lineup: perDay ? Math.round((queuedTons / perDay) * 10) / 10 : null,
      observed_wait_days: w.length ? { n: w.length, avg: Math.round((w.reduce((s, x) => s + x, 0) / w.length) * 10) / 10, max: Math.max(...w) } : null,
    };
  }).sort((x, y) => (y.days_of_lineup ?? -1) - (x.days_of_lineup ?? -1));

  // ETA reliability from eta_shift events (same reference point only).
  const slips = (await db.prepare(`SELECT port || ' / ' || COALESCE(terminal, '?') AS t, COUNT(*) AS n, AVG(shift_days) AS avg, MAX(shift_days) AS max FROM lineup_events
      WHERE kind = 'eta_shift' AND source = 'nabsa' AND ABS(shift_days) < 28 ${inPorts} GROUP BY 1`).bind(...P).all<Row>()).results;
  const slip = new Map(slips.map((s) => [s.t, { eta_moves: s.n, avg_shift_days: Math.round(s.avg * 10) / 10, max_shift_days: s.max }]));

  return {
    report: { report_id: rep.report_id, as_of: rep.as_of, label: rep.label },
    // A vessel waiting for two terminals is in both lists below and counts once here.
    waiting_vessels: new Set(now.filter((r) => r.status === "arrived").map((r) => r.vessel_key)).size,
    rows: rows.map((r) => ({ ...r, eta_reliability: slip.get(r.terminal) ?? null })),
    notes: [
      "Waiting = arrived at Recalada/roads, not yet alongside. Days since the arrival date the agency prints (AT …).",
      "An arrival date after the report date is doubtful (a typo in the source): no days are counted and the date is shown with a question mark (since_doubtful).",
      "days_of_lineup = queued tonnes (arrived + expected within 7 days) / (MAGyP tonnes loaded last week at that terminal / 7). Null when MAGyP has no figure for the terminal.",
      "observed_wait_days needs a vessel seen both arrived and alongside in stored reports; it grows with history.",
      "ETA moves exclude 28+ day jumps (likely month typos).",
    ],
    coverage: await coverage(db),
  };
}
