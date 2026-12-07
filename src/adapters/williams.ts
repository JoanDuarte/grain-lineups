// Williams Agroservicios daily "Posición de buques" workbook. It bundles two agencies' line-ups:
//  - sheet NABSA: the previous business day's NABSA line-up (same data as the NABSA PDF, so NOT ingested again;
//    the test suite uses it as an oracle for the PDF parser);
//  - sheet ANTARES: an independent agency line-up. This is what we ingest, as source "antares".
import * as XLSX from "xlsx";
import { type Adapter, type LineupRow, type ParsedReport, type Status, clean, country as place, etaRef, excelDate, getBytes, normPort, parseDayMonth } from "../core.ts";

const BASE = "https://www1.williamsagroservicios.com.ar/files/vapores/";

export function parseAntares(bytes: Uint8Array): ParsedReport {
  const wb = XLSX.read(bytes, { type: "array" });
  const sheet = wb.Sheets["ANTARES"];
  if (!sheet) throw new Error("Williams: ANTARES sheet not found");
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: false });
  const serial = grid.slice(0, 5).flat().find((v) => typeof v === "number");
  if (typeof serial !== "number") throw new Error("Williams: report date not found");
  const asOf = excelDate(serial);
  const hdr = grid.findIndex((r) => String(r[0] ?? "").trim() === "PORT");
  const rows: LineupRow[] = [];
  for (const r of grid.slice(hdr + 1)) {
    const [portC, berth, vesselC, etaC, act, cargo, _tonnage, destOrig, charterer, obs] = r.map((c) => (c == null ? null : String(c).trim()));
    if (!portC || !vesselC || /^NIL$/i.test(vesselC)) continue;
    const timingText = (etaC ?? "").toUpperCase();
    const obsU = (obs ?? "").toUpperCase();
    const status: Status =
      obsU === "ALONGSIDE" || timingText === "ALONGSIDE" ? "berthed"
      : timingText.startsWith("AT ") || obsU === "AT ROADS" ? "arrived"
      : timingText.startsWith("ANNOUNCED") ? "expected" : "unknown";
    const op = /^LOAD$/i.test(act ?? "") ? "load" : /^DISCH/i.test(act ?? "") ? "discharge" : null;
    const { port, country } = normPort(portC);
    rows.push({
      country, port, terminal: clean(berth), vessel: vesselC.toUpperCase(),
      commodity_raw: (cargo ?? "").toUpperCase(),
      operation: op,
      tons: typeof r[6] === "number" ? (r[6] as number) : null,
      status,
      eta: status === "berthed" ? null : parseDayMonth(timingText, asOf),
      eta_ref: status === "berthed" ? null : etaRef(timingText),
      etb: null, etf: null,
      destination: op === "discharge" ? null : place(destOrig),
      origin: op === "discharge" ? place(destOrig) : null,
      charterer: clean(charterer),
      timing_raw: etaC || null,
    });
  }
  return { source: "antares", as_of: asOf, label: null, rows };
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const williams: Adapter = {
  id: "williams",
  channel: "williamsagroservicios.com.ar",
  redistributeRaw: false, // terms §5/§6: no mass automated extraction or reproduction without written permission
  async fetch(fetchFn, now) {
    // Files are published per business day and 404 until then; walk back to the latest one.
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getTime() - i * 86400000);
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const url = `${BASE}${ymd(d)}.xlsx`;
      const got = await getBytes(fetchFn, url);
      if (got) return [{ file: { url, ext: "xlsx", ...got }, reports: [parseAntares(got.bytes)] }];
    }
    return [];
  },
};
