// Builds evals/golden.json: the expected answer of every eval case, worked out from the parsed NABSA rows in
// fixtures/derived/ and nothing else. It does not go through D1, src/queries.ts, src/history.ts or src/note.ts, so a
// counting error in those shows up as a difference (test/eval.test.ts compares them). It does reuse two normalisers from
// src/core.ts: vesselKey (one vessel, one key) and normCommodity (which cargoes are grains and oilseed products).
// Run: node scripts/build-golden.ts          (rewrites the file; commit the result)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { normCommodity, vesselKey } from "../src/core.ts";

type Raw = { port: string; terminal: string | null; vessel: string; commodity_raw: string | null; operation: string; tons: number | null; eta: string | null; status: string; charterer: string | null };
type Row = Raw & { key: string; commodity: string; agri: boolean };
type Edition = { as_of: string; label: string; rows: Row[] };

/** The three views of each circular. "upriver" is the note production writes. */
export const ZONES: Record<string, string[]> = {
  upriver: ["SAN LORENZO", "ROSARIO"],
  south: ["BAHIA BLANCA", "NECOCHEA"],
  argentina: ["SAN LORENZO", "ROSARIO", "SAN NICOLAS", "RAMALLO", "LIMA", "CAMPANA", "ZARATE", "PARANA GUAZU", "BAHIA BLANCA", "NECOCHEA"],
};
// One of each kind, for the smoke eval of a pull request.
const SMOKE = ["c223-upriver", "c226-upriver", "c228-upriver", "c229-south", "c230-upriver"];
// The five Joan checks by hand against the circulars (docs/evals.md).
const HAND_CHECK = ["c223-upriver", "c227-south", "c228-upriver", "c229-argentina", "c230-upriver"];
const AGRI = new Set(["grain", "oilseed_product", "other_agri"]);

const dir = new URL("../fixtures/derived/", import.meta.url);
const editions: Edition[] = readdirSync(dir).filter((n) => /^(nabsa_|circ\d)/.test(n)).map((n) => {
  const { report } = JSON.parse(readFileSync(new URL(n, dir), "utf8"));
  return { as_of: report.as_of, label: report.label, rows: report.rows.map((r: Raw) => {
    const c = normCommodity(r.commodity_raw);
    return { ...r, key: vesselKey(r.vessel), commodity: c.commodity, agri: AGRI.has(c.group), unclassified: c.group === "unknown" };
  }) };
}).sort((a, b) => a.as_of.localeCompare(b.as_of));

const monday = (d: string) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const sum = (xs: { tons: number | null }[]) => Math.round(xs.reduce((s, x) => s + (x.tons ?? 0), 0));
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const names = (xs: Row[]) => uniq(xs.map((r) => r.vessel)).sort();

/** One vessel loading one cargo at one port. */
type Position = { key: string; vessel: string; port: string; commodity: string; charterer: string | null; tons: number; status: string };
function positions(ed: Edition, ports: string[]) {
  const m = new Map<string, Position>();
  for (const r of ed.rows) {
    if (!ports.includes(r.port) || r.operation !== "load" || !r.agri) continue;
    const id = `${r.key}|${r.port}|${r.commodity}`, p = m.get(id);
    if (p) { p.tons += r.tons ?? 0; p.charterer ??= r.charterer; }
    else m.set(id, { key: r.key, vessel: r.vessel, port: r.port, commodity: r.commodity, charterer: r.charterer, tons: r.tons ?? 0, status: r.status });
  }
  return m;
}

function expected(n: number, ports: string[]) {
  const ed = editions[n];
  const loading = ed.rows.filter((r) => ports.includes(r.port) && r.operation === "load" && r.agri);
  const by = (status: string) => { const xs = loading.filter((r) => r.status === status); return { vessels: uniq(xs.map((r) => r.key)).length, rows: xs.length, tons: sum(xs), names: names(xs) }; };
  const arrived = by("arrived"), alongside = by("berthed"), exp = by("expected");
  const anyOp = ed.rows.filter((r) => ports.includes(r.port) && r.agri && r.status === "berthed");

  // Sailed: a position alongside in one edition and gone from the next, dated by the edition that no longer lists it.
  const sailed: (Position & { on: string })[] = [];
  for (let i = 1; i <= n; i++) {
    const before = positions(editions[i - 1], ports), after = positions(editions[i], ports);
    for (const [id, p] of before) if (p.status === "berthed" && !after.has(id)) sailed.push({ ...p, on: editions[i].as_of });
  }
  const week = monday(ed.as_of), previous = monday(new Date(Date.parse(week) - 7 * 86400000).toISOString().slice(0, 10));
  const inWeek = (w: string) => sailed.filter((s) => monday(s.on) === w);
  // A week has a figure only if some edition after the first falls in it: the first stored edition has nothing to compare with.
  const covered = (w: string) => editions.slice(1, n + 1).some((e) => monday(e.as_of) === w);
  const now = inWeek(week), prev = inWeek(previous);
  const group = (xs: typeof sailed, f: (s: Position) => string | null) => {
    const m = new Map<string, { tons: number; vessels: Set<string> }>();
    for (const s of xs) { const k = f(s); if (!k) continue; const c = m.get(k) ?? { tons: 0, vessels: new Set() }; c.tons += s.tons; c.vessels.add(s.key); m.set(k, c); }
    return [...m].map(([name, c]) => ({ name, tons: Math.round(c.tons), vessels: c.vessels.size })).sort((a, b) => b.tons - a.tons || a.name.localeCompare(b.name));
  };
  const waitingRows = loading.filter((r) => r.status === "arrived");
  const terminalsOf = new Map<string, Set<string>>();
  for (const r of waitingRows) terminalsOf.set(r.key, (terminalsOf.get(r.key) ?? new Set()).add(`${r.port}|${r.terminal}`));

  const out = {
    arrived, alongside, expected: exp,
    // The same vessels as "arrived": at the roads, not yet alongside.
    waiting: { vessels: arrived.vessels, rows: arrived.rows },
    // What a filter without "loading only" would count alongside (a vessel discharging wheat is not part of the export line-up).
    alongside_any_operation: { vessels: uniq(anyOp.map((r) => r.key)).length, tons: sum(anyOp) },
    sailed_week: covered(week) ? { week_start: week, tons: sum(now), vessels: uniq(now.map((s) => s.key)).length, positions: now.length,
      list: now.map((s) => ({ vessel: s.vessel, port: s.port, commodity: s.commodity, tons: Math.round(s.tons), charterer: s.charterer, gone_by: s.on })) } : null,
    sailed_previous_week: covered(previous) ? { week_start: previous, tons: sum(prev), vs_previous_pct: sum(prev) ? Math.round(((sum(now) - sum(prev)) / sum(prev)) * 100) : null } : null,
    top_commodities: group(now, (s) => s.commodity).slice(0, 4),
    top_shippers: group(now, (s) => s.charterer).slice(0, 3).map(({ name, tons }) => ({ name, tons })),
  };
  const gap = n ? (Date.parse(ed.as_of) - Date.parse(editions[n - 1].as_of)) / 86400000 : 0;
  let missedWeekdays = 0;
  for (let d = 1; d < gap; d++) if (new Date(Date.parse(editions[n - 1].as_of) + d * 86400000).getUTCDay() % 6) missedWeekdays++;
  const tags = [
    n === 0 && "first_edition",
    !out.sailed_previous_week && "one_week_of_history",
    missedWeekdays > 0 && "after_holidays",
    out.sailed_week?.tons === 0 && "no_sailings_this_week",
    arrived.vessels === 0 && "no_vessels_waiting",
    (arrived.rows > arrived.vessels || alongside.rows > alongside.vessels) && "vessel_with_two_cargoes",
    [...terminalsOf.values()].some((t) => t.size > 1) && "vessel_at_two_terminals",
    waitingRows.some((r) => r.eta && r.eta > ed.as_of) && "arrival_date_after_report",
    out.alongside_any_operation.vessels > alongside.vessels && "vessel_discharging",
  ].filter(Boolean) as string[];
  return { tags: tags.length ? tags : ["typical"], expected: out };
}

const cases = editions.flatMap((ed, n) => Object.entries(ZONES).map(([zone, ports]) => {
  const id = `c${ed.label.match(/\d+/)![0]}-${zone}`;
  return { id, circular: ed.label, as_of: ed.as_of, zone, ports, smoke: SMOKE.includes(id), hand_check: HAND_CHECK.includes(id), ...expected(n, ports) };
}));

if (import.meta.main) {
  writeFileSync(new URL("../evals/golden.json", import.meta.url), JSON.stringify({
    about: "Expected answers of the weekly-note eval, computed from fixtures/derived by scripts/build-golden.ts. Do not edit by hand.",
    // The one thing this script shares with the app is the cargo classifier (src/core.ts normCommodity). A cargo it does
    // not know is in neither count, so it is listed here: a new entry shows in the diff and is a cargo to classify.
    unclassified_loading_cargo: editions.flatMap((ed) => ed.rows.filter((r) => r.unclassified && r.operation === "load")
      .map((r) => ({ circular: ed.label, port: r.port, vessel: r.vessel, commodity_raw: r.commodity_raw, tons: r.tons }))),
    cases,
  }, null, 1) + "\n");
  const tally: Record<string, number> = {};
  for (const c of cases) for (const t of c.tags) tally[t] = (tally[t] ?? 0) + 1;
  console.log(`${cases.length} cases from ${editions.length} circulars`, tally);
  for (const c of cases) console.log(c.id, c.as_of, `arr ${c.expected.arrived.vessels}/${c.expected.arrived.rows}`, `along ${c.expected.alongside.vessels}/${c.expected.alongside.rows}`, `exp ${c.expected.expected.vessels}`,
    `sailed ${c.expected.sailed_week ? `${c.expected.sailed_week.tons} t on ${c.expected.sailed_week.vessels}` : "-"}`, `prev ${c.expected.sailed_previous_week?.tons ?? "-"}`, c.tags.join(","));
}
