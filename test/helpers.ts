import { env } from "cloudflare:workers";
import type { FetchFn, Fetched, ParsedReport } from "../src/core.ts";

// The raw NABSA editions in fixtures/raw/ are named by line-up date; the site serves them as update/prior1..4.
const NABSA_EDITIONS: Record<string, string> = {
  vessel_update: "2026-12-04", vessel_prior1: "2026-12-03", vessel_prior2: "2026-12-02", vessel_prior3: "2026-12-01", vessel_prior4: "2026-11-30",
};

/** Map the real source URLs to downloaded fixture files (served from disk by the FIXTURES binding). */
export const fixtureFetch: FetchFn = async (url) => {
  const u = decodeURIComponent(url);
  const last = u.split("/").pop()!;
  const name =
    u.includes("nabsa.com.ar/assets/") ? `nabsa_${NABSA_EDITIONS[last.replace(".pdf", "")]}.pdf`
    : u.includes("/files/vapores/") ? "williams_vapores_" + last
    : u.includes("Próximos 15 Días.php") ? "magyp_15dias.html"
    : u.endsWith("volumen_a_embarcar_15_dias.xlsx") ? "magyp_15dias.xlsx"
    : u.endsWith("buques_cargados_y_anunciados.xlsx") ? "magyp_cargados_anunciados.xlsx"
    : null;
  if (!name || !env.FIXTURE_NAMES.includes(name)) return new Response("not found", { status: 404 });
  return env.FIXTURES.fetch("http://fixtures/" + name);
};

export const fixture = async (name: string) => new Uint8Array(await (await env.FIXTURES.fetch("http://fixtures/" + name)).arrayBuffer());
export const hasFixture = (name: string) => env.FIXTURE_NAMES.includes(name);

/** Committed parsed snapshots (fixtures/derived/<prefix>*.json), shaped like an adapter's output. */
export async function derived(prefix: string): Promise<{ fetched: Fetched; report: ParsedReport; rawName: string }[]> {
  const names = env.FIXTURE_NAMES.filter((n) => n.startsWith(prefix) && n.endsWith(".json")).sort();
  return Promise.all(names.map(async (n) => {
    const text = await (await env.FIXTURES.fetch("http://fixtures/" + n)).text();
    const { file, report } = JSON.parse(text);
    const fetched = { file: { url: `fixture:${file.name}`, bytes: new TextEncoder().encode(text), contentType: "application/json", ext: "json" }, reports: [report] };
    return { fetched, report, rawName: file.name };
  }));
}

export function makeNabsaPdf(dateLine = "Line Up: December 4, 2026 Circ. Nbr. 999"): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const cells: [number, number, string][] = [
    [20, 760, dateLine],
    [20, 740, "Port"], [120, 740, "Terminal"], [220, 740, "Vessel"], [320, 740, "ETA"], [400, 740, "Op"],
    [460, 740, "Tons"], [530, 740, "Commodity"], [640, 740, "Destination"], [760, 740, "Origin"], [860, 740, "Charterer"],
    [20, 720, "SAN LORENZO"], [120, 720, "RENOVA NORTH"], [220, 720, "TEST VESSEL"], [320, 720, "ETA 05/12"], [400, 720, "LOAD"],
    [460, 720, "30000"], [530, 720, "WHEAT"], [640, 720, "BRAZIL"], [760, 720, "ARGENTINA"], [860, 720, "BUNGE"],
  ];
  const stream = "BT /F1 8 Tf " + cells.map(([x, y, s]) => `1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj`).join(" ") + " ET";
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    `5 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];
  let pdf = "%PDF-1.4\n";
  const offs = [0];
  for (const o of objs) { offs.push(pdf.length); pdf += o + "\n"; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.slice(1).map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("");
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
