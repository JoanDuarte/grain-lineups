// Used by the suite inside workerd and by the plain Node tests (aws/aws.check.mjs): nothing from cloudflare:* here.

/** What the committed MAGyP files (fixtures/magyp) must become, on Cloudflare and on AWS. */
export const MAGYP_FIXTURE_IDS = ["magyp:2026-12-02:7a5ef41c067a", "magyp_weekly:2026-11-30:ac3ff7c2bb3e"];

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
