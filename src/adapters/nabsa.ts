import { getDocumentProxy } from "unpdf";
import { type Adapter, type Fetched, type LineupRow, type ParsedReport, type Status, clean, country as place, etaRef, getBytes, isoDate, monthNumber, normPort, parseDayMonth } from "../core.ts";

const BASE = "https://www.nabsa.com.ar/assets/";
const CURRENT_EDITION_FILE = "vessel_update";
// Two in a row, not one: a prior edition that failed yesterday sits right behind yesterday's stored one.
const STORED_IN_A_ROW_TO_STOP = 2;
export const NABSA_FILES = [CURRENT_EDITION_FILE, "vessel_prior1", "vessel_prior2", "vessel_prior3", "vessel_prior4"];

type Item = { x: number; w: number; y: number; s: string };

async function pdfLines(bytes: Uint8Array): Promise<Item[][]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes)); // pdf.js detaches the buffer; keep the caller's copy
  const out: Item[][] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    const byY = new Map<number, Item[]>();
    for (const it of tc.items as { str: string; transform: number[]; width: number }[]) {
      const s = it.str.trim();
      if (!s) continue;
      const y = Math.round(it.transform[5]);
      if (!byY.has(y)) byY.set(y, []);
      byY.get(y)!.push({ x: it.transform[4], w: it.width, y, s });
    }
    for (const y of [...byY.keys()].sort((a, b) => b - a)) out.push(byY.get(y)!.sort((a, b) => a.x - b.x));
  }
  return out;
}

const TIMING = /^(ETA|AT|ETB|ETF)\b/i;

function timing(cells: string[], asOf: string) {
  let eta: string | null = null, eta_ref: LineupRow["eta_ref"] = null, etb: string | null = null, etf: string | null = null;
  let arrived = false, berthed = false, expected = false;
  for (const c of cells) {
    const u = c.toUpperCase();
    if (u.startsWith("ETB")) { etb = parseDayMonth(u, asOf); if (!etb) berthed = true; } // a bare "ETB" = alongside now
    else if (u.startsWith("ETF")) etf = parseDayMonth(u, asOf);
    else if (u.startsWith("AT")) { eta = parseDayMonth(u, asOf); eta_ref = etaRef(u); arrived = true; }
    else { eta = parseDayMonth(u, asOf); eta_ref = etaRef(u); expected = true; }
  }
  const status: Status = expected ? "expected" : arrived ? "arrived" : berthed || etf || etb ? "berthed" : "unknown";
  return { eta, eta_ref, etb, etf, status };
}

export async function parseNabsaPdf(bytes: Uint8Array): Promise<ParsedReport> {
  const lines = await pdfLines(bytes);
  const flat = lines.map((l) => l.map((i) => i.s).join(" "));
  const dateLine = flat.find((l) => /Line Up:/i.test(l)) ?? "";
  const dm = dateLine.match(/([A-Za-z]+) (\d{1,2}), (\d{4})/);
  const mo = dm ? monthNumber(dm[1]) : undefined;
  const asOf = dm && mo ? isoDate(+dm[3], mo, +dm[2]) : null;
  if (!asOf) throw new Error("NABSA: report date not found");
  const circ = dateLine.match(/Circ\.?\s*Nbr\.?:?\s*(\d+)/i)?.[1];

  const header = lines.find((l) => l[0]?.s === "Port" && l.some((i) => i.s === "Terminal"));
  if (!header) throw new Error("NABSA: header row not found");
  const hx = (name: string) => { const h = header.find((i) => i.s === name); if (!h) throw new Error(`NABSA: column ${name} missing`); return h.x; };
  const terminalX = hx("Terminal"), vesselX = hx("Vessel");
  const TAIL = [["tons", hx("Tons")], ["commodity_raw", hx("Commodity")], ["destination", hx("Destination")], ["origin", hx("Origin")], ["charterer", hx("Charterer")]] as const;
  type TailKey = (typeof TAIL)[number][0];
  const tailCells = (items: Item[]) => {
    const out: Partial<Record<TailKey, string>> = {};
    for (const it of items) {
      let i = TAIL.findLastIndex(([, x]) => x <= it.x + 6);
      if (i < 0) continue;
      let text = it.s;
      // pdf.js sometimes merges neighbouring cells ("UNITED KINGDOM ARGENTINA"): split where the text crosses
      // into the next column, at the word boundary closest to that column's x.
      while (i + 1 < TAIL.length && it.x + it.w > TAIL[i + 1][1] + 2 && text.includes(" ")) {
        const cut = ((TAIL[i + 1][1] - it.x) / it.w) * it.s.length - (it.s.length - text.length);
        const spaces = [...text.matchAll(/ /g)].map((m) => m.index!);
        const at = spaces.reduce((a, b) => (Math.abs(b - cut) < Math.abs(a - cut) ? b : a));
        const charW = it.w / it.s.length, offset = it.s.length - text.length;
        if (it.x + (offset + at + 1) * charW < TAIL[i + 1][1] - 3 * charW) break;
        out[TAIL[i][0]] = text.slice(0, at).trim();
        text = text.slice(at + 1);
        i++;
      }
      out[TAIL[i][0]] = out[TAIL[i][0]] ? `${out[TAIL[i][0]]} ${text}` : text;
    }
    return out;
  };

  const isWrappedContinuationLine = (line: Item[]) => line[0].x > vesselX + 40 && line.every((i) => i.x >= TAIL[0][1] - 10);
  const isNonRowLine = (line: Item[]) => line[0].x >= terminalX - 10 || line.length < 3;

  const rows: LineupRow[] = [];
  let last: LineupRow | null = null;
  for (const line of lines) {
    if (line === header || line.length === 0) continue;
    if (last && isWrappedContinuationLine(line)) {
      const more = tailCells(line);
      for (const [k, v] of Object.entries(more) as [TailKey, string][]) {
        if (k === "tons" || k === "commodity_raw") continue;
        if (last[k] == null) last[k] = k === "charterer" ? clean(v) : place(v);
      }
      continue;
    }
    last = null;
    if (isNonRowLine(line)) continue;
    const [portCell, terminalCell, vesselCell, ...rest] = line;
    if (/^NIL$/i.test(vesselCell.s)) continue;
    const timingCells: string[] = [];
    while (rest.length && TIMING.test(rest[0].s)) timingCells.push(rest.shift()!.s);
    const opIdx = rest.findIndex((c) => /^(load|discharge)/i.test(c.s));
    const ops = opIdx >= 0 ? rest.splice(0, opIdx + 1).pop()!.s : null;
    const tail = tailCells(rest);
    const t = timing(timingCells, asOf);
    const { port, country } = normPort(portCell.s);
    last = {
      country, port, terminal: clean(terminalCell.s), vessel: vesselCell.s.trim().toUpperCase(),
      commodity_raw: (tail.commodity_raw ?? "").trim().toUpperCase(),
      operation: ops ? (ops.toLowerCase().startsWith("load") ? "load" : "discharge") : null,
      tons: tail.tons && /\d/.test(tail.tons) ? Number(tail.tons.replace(/[.,]/g, "")) : null,
      ...t,
      destination: place(tail.destination), origin: place(tail.origin), charterer: clean(tail.charterer),
      timing_raw: timingCells.join(" | ") || null,
    };
    rows.push(last);
  }
  return { source: "nabsa", as_of: asOf, label: circ ? `Circ. ${circ}` : null, rows };
}

export const nabsa: Adapter = {
  id: "nabsa",
  channel: "nabsa.com.ar",
  redistributeRaw: false, // "All rights reserved"; free service to their clients
  async fetch(fetchFn, now, isStored) {
    const out: Fetched[] = [];
    let stored = 0;
    for (const name of NABSA_FILES) {
      if (stored === STORED_IN_A_ROW_TO_STOP) break;
      const previousStored = stored;
      stored = 0;
      const url = BASE + name + ".pdf";
      let got: { bytes: Uint8Array; contentType: string } | null;
      try {
        got = await getBytes(fetchFn, url);
      } catch (e) {
        if (name === CURRENT_EDITION_FILE) {
          const msg = String(e).slice(0, 200);
          out.push({ file: { url, ext: "pdf", bytes: new TextEncoder().encode(`${now.toISOString().slice(0, 10)}:${msg}`), contentType: "text/plain" }, reports: [], error: `fetch failed: ${msg}` });
        } else {
          console.error(`NABSA ${name}: ${e}`);
        }
        continue;
      }
      if (!got) continue;
      const file = { url, ext: "pdf", ...got };
      let rep: ParsedReport;
      try {
        rep = await parseNabsaPdf(got.bytes);
      } catch (e) {
        if (name === CURRENT_EDITION_FILE) out.push({ file, reports: [], error: `unreadable PDF: ${String(e).slice(0, 200)}` });
        else console.error(`NABSA ${name}: ${e}`);
        continue;
      }
      out.push({ file, reports: [rep] });
      if (await isStored?.(rep)) stored = previousStored + 1;
    }
    return out;
  },
};
