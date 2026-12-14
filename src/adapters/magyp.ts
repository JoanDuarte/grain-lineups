import * as XLSX from "xlsx";
import { type Adapter, type Fetched, type LineupRow, type ParsedReport, type PortTotal, clean, country as place, getBytes, isoDate, monthNumber, normPort } from "../core.ts";

const DIR = "https://www.magyp.gob.ar/sitio/areas/ss_mercados_agropecuarios/logistica/_archivos/000022_Posici%C3%B3n%20de%20Buques%20en%20Puertos%20y%20Anunciados%20(Line%20up)/";
export const MAGYP = {
  next15Page: DIR + "000052_Buques%20Anunciados,%20Pr%C3%B3ximos%2015%20D%C3%ADas.php",
  next15Xlsx: DIR + "volumen_a_embarcar_15_dias.xlsx",
  weeklyXlsx: DIR + "buques_cargados_y_anunciados.xlsx",
};

const grid = (wb: XLSX.WorkBook, name: string) =>
  XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, blankrows: false });
const str = (v: unknown) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
const dmy = (s: string) =>
  (s.match(/(\d{2})-(\d{2})-(\d{4})/g) ?? [])
    .map((x) => { const [dd, mm, yyyy] = x.split("-").map(Number); return isoDate(yyyy, mm, dd); })
    .filter((x): x is string => x !== null);

/** The 15-day workbook carries no date; the HTML page shows it ("02 Diciembre 2026"). */
export function parseNext15Date(html: string): string {
  const m = html.match(/(\d{1,2})\s+(Enero|Febrero|Marzo|Abril|Mayo|Junio|Julio|Agosto|Septiembre|Setiembre|Octubre|Noviembre|Diciembre)\s+(\d{4})/i);
  const mo = m ? monthNumber(m[2]) : undefined;
  const asOf = m && mo ? isoDate(+m[3], mo, +m[1]) : null;
  if (!asOf) throw new Error("MAGyP: date not found on 15-day page");
  return asOf;
}

export function parseNext15(bytes: Uint8Array, asOf: string): ParsedReport {
  const wb = XLSX.read(bytes, { type: "array" });
  const rows: LineupRow[] = [];
  const totals: PortTotal[] = [];
  for (const name of wb.SheetNames) {
    const g = grid(wb, name);
    const hdrIdx = g.findIndex((r) => r.map(str).includes("Vessel"));
    if (hdrIdx >= 0) {
      const h = g[hdrIdx].map(str);
      const col = (k: string) => h.indexOf(k);
      for (const r of g.slice(hdrIdx + 1)) {
        const vessel = str(r[col("Vessel")]);
        if (!vessel) continue;
        const { port, country } = normPort(str(r[col("Port")]));
        rows.push({
          country, port, terminal: clean(r[col("Terminal")]), vessel: vessel.toUpperCase(),
          commodity_raw: str(r[col("Cargo")]).toUpperCase(), operation: "load",
          tons: typeof r[col("Tons")] === "number" ? (r[col("Tons")] as number) : null,
          status: "expected", eta: null, etb: null, etf: null,
          destination: place(r[col("Destination")]), origin: place(r[col("Origin")]), charterer: clean(r[col("Charterer")]),
          timing_raw: null,
        });
      }
    }
    const totIdx = g.findIndex((r) => str(r[0]).startsWith("CANT. DE BARCOS"));
    if (totIdx >= 0) {
      const h = g[totIdx].map(str);
      const totCol = h.indexOf("TOTALES");
      if (totCol < 0) throw new Error("MAGyP: TOTALES column missing in the 15-day totals sheet");
      for (const r of g.slice(totIdx + 1)) {
        const portRaw = str(r[1]);
        const rowTotal = r[totCol];
        if (!portRaw || portRaw === "TOTALES" || typeof rowTotal !== "number" || !Number.isFinite(rowTotal)) continue;
        h.forEach((c, i) => {
          if (i < 2 || i === totCol || typeof r[i] !== "number" || !Number.isFinite(r[i])) return;
          totals.push({ kind: "next_15_days", period: null, port: normPort(portRaw).port, terminal: null, commodity_raw: c, tons: r[i] as number, vessels: null });
        });
        totals.push({ kind: "next_15_days", period: null, port: normPort(portRaw).port, terminal: null, commodity_raw: "TOTAL", tons: rowTotal, vessels: typeof r[0] === "number" && Number.isFinite(r[0]) && r[0] > 0 ? r[0] : null });
      }
    }
  }
  if (!rows.length && !totals.length) throw new Error("MAGyP: no vessel or totals sheet in the 15-day file");
  // The workbook's vessel sheet is not always refreshed with its totals sheet (the 02/12 file pairs current totals
  // with an older, corn-heavy vessel list). Keep the vessels only when they add up to the totals.
  const mismatch = next15Mismatch(rows, totals);
  if (mismatch > 0.25) return { source: "magyp", as_of: asOf, label: `Próximos 15 días (totals only: vessel sheet off by ${Math.round(mismatch * 100)}%)`, rows: [], totals };
  return { source: "magyp", as_of: asOf, label: "Próximos 15 días", rows, totals };
}

export function next15Mismatch(rows: LineupRow[], totals: PortTotal[]) {
  const fold = (c: string) => (c.startsWith("SUBPROD") ? "SUBPROD" : c);
  const want = new Map<string, number>(), got = new Map<string, number>();
  for (const t of totals) if (t.commodity_raw !== "TOTAL") { const k = `${t.port}|${fold(t.commodity_raw)}`; want.set(k, (want.get(k) ?? 0) + t.tons); }
  for (const r of rows) { const k = `${r.port}|${fold(r.commodity_raw ?? "")}`; if (want.has(k)) got.set(k, (got.get(k) ?? 0) + (r.tons ?? 0)); }
  const all = [...want.values()].reduce((s, x) => s + x, 0);
  return all ? [...want].reduce((s, [k, t]) => s + Math.abs((got.get(k) ?? 0) - t), 0) / all : 0;
}

export function parseWeekly(bytes: Uint8Array): ParsedReport {
  const wb = XLSX.read(bytes, { type: "array" });
  const totals: PortTotal[] = [];
  let asOf = "";
  for (const name of wb.SheetNames) {
    const g = grid(wb, name);
    const title = str(g[0]?.[0]);
    const dates = dmy(title);
    const kind = /cargados/i.test(title) ? "loaded" : /anunciados/i.test(title) ? "announced" : null;
    if (!kind || !dates.length) continue;
    asOf = dates.at(-1)! > asOf ? dates.at(-1)! : asOf;
    const h = g[1].map(str);
    let port = "";
    for (const r of g.slice(2)) {
      const first = str(r[0]);
      if (first.startsWith("Total")) continue;
      if (first) port = normPort(first).port;
      const terminal = clean(r[1]);
      if (!port || !terminal) continue;
      h.forEach((c, i) => {
        if (i < 2 || c === "Total general" || typeof r[i] !== "number" || !Number.isFinite(r[i])) return;
        totals.push({ kind, period: dates.join("/"), port, terminal, commodity_raw: c, tons: r[i] as number });
      });
    }
  }
  if (!asOf) throw new Error("MAGyP weekly: no dated sheet found");
  return { source: "magyp_weekly", as_of: asOf, label: "Anunciados y cargados", rows: [], totals };
}

export const magyp: Adapter = {
  id: "magyp",
  channel: "magyp.gob.ar",
  redistributeRaw: true, // public government data; attribute "MAGyP / agencias marítimas" (docs/sources.md)
  async fetch(fetchFn, now) {
    const out: Fetched[] = [];
    const day = now.toISOString().slice(0, 10);
    try {
      const page = await fetchFn(MAGYP.next15Page);
      if (!page.ok) throw new Error(`MAGyP page: HTTP ${page.status}`);
      const asOf = parseNext15Date(await page.text());
      const n15 = await getBytes(fetchFn, MAGYP.next15Xlsx);
      if (n15) {
        const file = { url: MAGYP.next15Xlsx, ext: "xlsx", ...n15 };
        try {
          out.push({ file, reports: [parseNext15(n15.bytes, asOf)] });
        } catch (e) {
          out.push({ file, reports: [], error: `unreadable 15-day xlsx: ${String(e).slice(0, 200)}` });
        }
      }
    } catch (e) {
      const msg = String(e).slice(0, 200);
      out.push({ file: { url: MAGYP.next15Page, ext: "html", bytes: new TextEncoder().encode(`${day}:${msg}`), contentType: "text/plain" }, reports: [], error: `15-day fetch failed: ${msg}` });
    }
    try {
      const wk = await getBytes(fetchFn, MAGYP.weeklyXlsx);
      if (wk) {
        const file = { url: MAGYP.weeklyXlsx, ext: "xlsx", ...wk };
        try {
          out.push({ file, reports: [parseWeekly(wk.bytes)] });
        } catch (e) {
          out.push({ file, reports: [], source: "magyp_weekly", error: `unreadable weekly xlsx: ${String(e).slice(0, 200)}` });
        }
      }
    } catch (e) {
      const msg = String(e).slice(0, 200);
      out.push({ file: { url: MAGYP.weeklyXlsx, ext: "xlsx", bytes: new TextEncoder().encode(`${day}:${msg}`), contentType: "text/plain" }, reports: [], source: "magyp_weekly", error: `weekly fetch failed: ${msg}` });
    }
    return out;
  },
};
