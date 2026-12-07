// Server-rendered operations page: today's line-up for a set of ports and what changed since the previous report.
import { changesSinceLast, latestReport } from "./queries.ts";

type Row = Record<string, any>;
export const GRAN_ROSARIO = ["SAN LORENZO", "ROSARIO"]; // NABSA files Timbúes/PGSM under San Lorenzo, Arroyo Seco/Gral. Lagos/VGG under Rosario

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const t = (n: number | null) => (n == null ? "" : Math.round(n).toLocaleString("en-US"));
const REF: Record<string, string> = { recalada: "Recalada", roads: "roads", port: "port", ready: "ready" };
const STATUS: Record<string, [number, string]> = { berthed: [0, "Alongside"], arrived: [1, "Arrived"], expected: [2, "Expected"], unknown: [3, "—"] };
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const delta = (n: number) => `<span class="${n > 0 ? "late" : "early"}">${n > 0 ? "+" : ""}${n} d</span>`;
const AGRI = "commodity_group IN ('grain','oilseed_product','other_agri')";

function table(head: string[], rows: string[][], numeric: number[] = []) {
  if (!rows.length) return `<p class="none">None.</p>`;
  const th = head.map((h, i) => `<th${numeric.includes(i) ? ' class="n"' : ""}>${h}</th>`).join("");
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td${numeric.includes(i) ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`).join("\n");
  return `<div class="scroll"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

export async function renderPage(db: D1Database, url: URL): Promise<Response> {
  const ports = (url.searchParams.get("ports") ?? GRAN_ROSARIO.join(",")).split(",").map((p) => p.trim().toUpperCase()).filter(Boolean);
  const all = url.searchParams.get("all") === "1";
  const rep = await latestReport(db, "nabsa");
  const title = ports.join(" · ");
  if (!rep) return html(title, `<p class="none">No NABSA report stored yet. Run the ingest (see README).</p>`);

  const inPorts = `port IN (${ports.map(() => "?").join(",")})`;
  const rows = (await db.prepare(`SELECT * FROM lineup_rows WHERE report_id = ? AND ${inPorts} ${all ? "" : `AND ${AGRI}`}`)
    .bind(rep.report_id, ...ports).all<Row>()).results
    .sort((a, b) => STATUS[a.status][0] - STATUS[b.status][0] || a.port.localeCompare(b.port) || String(a.terminal).localeCompare(String(b.terminal)) || String(a.eta ?? a.etb ?? "").localeCompare(String(b.eta ?? b.etb ?? "")));

  const byStatus = (s: string) => rows.filter((r) => r.status === s);
  const tons = (xs: Row[]) => xs.reduce((s, r) => s + (r.tons ?? 0), 0);
  const kpi = ["berthed", "arrived", "expected"].map((s) => {
    const xs = byStatus(s);
    return `<div><b>${new Set(xs.map((r) => r.vessel_key)).size}</b> ${STATUS[s][1].toLowerCase()} <span>${t(tons(xs))} t</span></div>`;
  }).join("");

  const lineup = table(
    ["Status", "Port", "Terminal", "Vessel", "Timing", "Cargo", "Tons", "Destination", "Shipper/charterer"],
    rows.map((r) => [
      `<span class="st ${r.status}">${STATUS[r.status][1]}</span>`, esc(r.port), esc(r.terminal), `<b>${esc(r.vessel)}</b>`,
      [r.eta && `ETA ${dm(r.eta)}${r.eta_ref && r.eta_ref !== "port" ? ` <small>${REF[r.eta_ref]}</small>` : ""}`, r.etb && `ETB ${dm(r.etb)}`, r.etf && `ETF ${dm(r.etf)}`].filter(Boolean).join(" · "),
      `${esc(r.commodity.replace(/_/g, " "))}${r.commodity_raw && r.commodity_raw !== r.commodity.toUpperCase() ? ` <small>${esc(r.commodity_raw)}</small>` : ""}`,
      t(r.tons), esc(r.destination), esc(r.charterer),
    ]),
    [6],
  );

  // What changed since the previous NABSA report, restricted to these ports.
  const d: Row = await changesSinceLast(db, "nabsa", undefined, undefined, ports);
  let changes = `<p class="none">${esc(d.error ?? "")}</p>`;
  if (!d.error) {
    const here = (p: Row) => ports.includes(p.port) && (all || p.group !== "non_agri");
    const agri = new Set(rows.map((r) => `${r.vessel_key}|${r.port}|${r.commodity}`));
    const keep = (c: Row) => ports.includes(c.port) && (all || agri.has(`${c.vessel.toUpperCase().replace(/[^A-Z0-9]/g, "")}|${c.port}|${c.commodity}`));
    const sailed = d.removed.filter((p: Row) => here(p) && p.likely === "sailed");
    const dropped = d.removed.filter((p: Row) => here(p) && p.likely !== "sailed");
    const added = d.added.filter(here);
    const changed = d.changed.filter(keep);
    const arrived = changed.filter((c: Row) => c.changes.status && ["arrived", "berthed"].includes(c.changes.status[1]));
    // A new reference point (ETA at Recalada -> ETA at port) is the agency updating the vessel's progress, not a slip.
    const refOnly = changed.filter((c: Row) => c.changes.eta && c.changes.eta_ref && !c.changes.etb);
    const eta = changed.filter((c: Row) => (c.changes.eta || c.changes.etb) && !refOnly.includes(c));
    const qty = changed.filter((c: Row) => c.changes.tons);
    const pos = (p: Row) => [`<b>${esc(p.vessel)}</b>`, esc(p.port), esc(p.terminal), esc(p.commodity.replace(/_/g, " ")), t(p.tons)];
    const shift = (c: Row) => {
      const x = c.changes;
      if (!x.eta_shift_days) return x.etb && x.etb[0] && x.etb[1] ? delta(days(x.etb[0], x.etb[1])) : "";
      return delta(x.eta_shift_days[1]) + (x.possible_month_typo ? ' <small class="warn">month typo?</small>' : "");
    };
    changes = `
      <p class="sum">${d.from_report.label ?? ""} ${dm(d.from_report.as_of)} → ${d.to_report.label ?? ""} ${dm(d.to_report.as_of)}:
        <b>${sailed.length}</b> sailed · <b>${arrived.length}</b> arrived/berthed · <b>${added.length}</b> new · <b>${eta.length}</b> ETA/ETB moved · <b>${qty.length}</b> tonnage changed${dropped.length ? ` · <b>${dropped.length}</b> dropped` : ""}</p>
      <h3>Sailed <small>(gone from the line-up while alongside)</small></h3>${table(["Vessel", "Port", "Terminal", "Cargo", "Tons"], sailed.map(pos), [4])}
      <h3>Arrived / berthed</h3>${table(["Vessel", "Port", "Cargo", "Status"], arrived.map((c: Row) => [`<b>${esc(c.vessel)}</b>`, esc(c.port), esc(c.commodity.replace(/_/g, " ")), `${STATUS[c.changes.status[0]][1]} → <b>${STATUS[c.changes.status[1]][1]}</b>`]))}
      <h3>New in the line-up</h3>${table(["Vessel", "Port", "Terminal", "Cargo", "Tons", "ETA"], added.map((p: Row) => [...pos(p), p.eta ? dm(p.eta) : p.etb ? `ETB ${dm(p.etb)}` : ""]), [4])}
      <h3>ETA / ETB moved${refOnly.length ? ` <small>(${refOnly.length} more updated their ETA reference point, e.g. Recalada → port, not listed)</small>` : ""}</h3>${table(["Vessel", "Port", "Cargo", "Was", "Now", "Shift"], eta.map((c: Row) => {
        const f = c.changes.eta ? "eta" : "etb";
        return [`<b>${esc(c.vessel)}</b>`, esc(c.port), esc(c.commodity.replace(/_/g, " ")), `${f.toUpperCase()} ${dm(c.changes[f][0])}`, `${f.toUpperCase()} ${dm(c.changes[f][1])}`, shift(c)];
      }))}
      <h3>Tonnage changed</h3>${table(["Vessel", "Port", "Cargo", "Was", "Now", "Δ t"], qty.map((c: Row) => {
        const [a, b] = c.changes.tons;
        return [`<b>${esc(c.vessel)}</b>`, esc(c.port), esc(c.commodity.replace(/_/g, " ")), t(a), t(b), `${b > a ? "+" : ""}${t(b - a)}`];
      }), [3, 4, 5])}
      ${dropped.length ? `<h3>Dropped <small>(gone before berthing: cancelled, moved, or renamed)</small></h3>${table(["Vessel", "Port", "Terminal", "Cargo", "Tons"], dropped.map(pos), [4])}` : ""}`;
  }

  // Government 15-day programme for the same ports, as a cross-check of the vessel-level totals.
  const mg = await latestReport(db, "magyp");
  let magyp = "";
  if (mg) {
    const tot = (await db.prepare(`SELECT port, commodity_raw, tons FROM port_totals WHERE report_id = ? AND kind = 'next_15_days' AND ${inPorts} AND commodity <> 'total'`)
      .bind(mg.report_id, ...ports).all<Row>()).results;
    const cols = [...new Set(tot.map((r) => r.commodity_raw))];
    const ps = [...new Set(tot.map((r) => r.port))];
    magyp = tot.length ? `<h2>MAGyP: to load in the next 15 days <small>as of ${dm(mg.as_of)}</small></h2>${table(
      ["Port", ...cols.map(esc)],
      ps.map((p) => [esc(p), ...cols.map((c) => t(tot.find((r) => r.port === p && r.commodity_raw === c)?.tons ?? null))]),
      cols.map((_, i) => i + 1),
    )}` : "";
  }

  const other = all ? `<a href="?ports=${encodeURIComponent(ports.join(","))}">grains &amp; oilseeds only</a>` : `<a href="?ports=${encodeURIComponent(ports.join(","))}&amp;all=1">include non-agri cargo</a>`;
  return html(title, `
    <header>
      <h1>${esc(title)} <small>vessel line-up</small></h1>
      <p class="meta">NABSA ${esc(rep.label ?? "")} · ${dm(rep.as_of)}/${rep.as_of.slice(0, 4)} · ${all ? "all cargo" : "grains &amp; oilseed products"} · ${other} ·
        <a href="?ports=BAHIA%20BLANCA">Bahía Blanca</a> · <a href="?ports=NECOCHEA">Necochea</a></p>
      <div class="kpi">${kpi}</div>
    </header>
    <h2>Changes since the previous report</h2>${changes}
    <h2>Line-up <small>${rows.length} rows</small></h2>${lineup}
    ${magyp}
    <footer>Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). Normalised by grain-lineups.
      No warranty; check with the agencies before operational use. MCP endpoint: <code>/mcp</code>.</footer>`);
}

function html(title: string, body: string) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} line-up</title>
<style>
:root{--bg:#fbfbfa;--fg:#1d1f21;--mute:#6b6f76;--line:#e3e3e0;--head:#f1f1ee;--ok:#1f7a4a;--warn:#a85a00;--late:#b3261e;--early:#1f5fa8}
@media (prefers-color-scheme:dark){:root{--bg:#141517;--fg:#e6e6e3;--mute:#9a9ea5;--line:#2b2d31;--head:#1c1e21;--ok:#5cc28c;--warn:#e0a050;--late:#f28b82;--early:#8ab4f8}}
*{box-sizing:border-box}body{margin:0 auto;max-width:1280px;padding:16px;background:var(--bg);color:var(--fg);font:13px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{font-size:13px;margin:16px 0 6px}
small,.meta,.none,footer{color:var(--mute)}small{font-weight:normal}a{color:inherit}
.kpi{display:flex;gap:24px;flex-wrap:wrap;margin-top:12px}.kpi b{font-size:18px}.kpi span{color:var(--mute);margin-left:4px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:top}th{background:var(--head);font-weight:600;position:sticky;top:0}
td.n,th.n{text-align:right}.st{font-size:12px}.st.berthed{color:var(--ok);font-weight:600}.st.arrived{color:var(--warn)}
.late{color:var(--late);font-weight:600}.early{color:var(--early);font-weight:600}.warn{color:var(--warn)}.sum{margin:0 0 4px}
footer{margin-top:32px;border-top:1px solid var(--line);padding-top:8px;font-size:12px}
</style></head><body>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}
