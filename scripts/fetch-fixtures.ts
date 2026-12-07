// Downloads raw NABSA / Williams files into fixtures/raw/ (git-ignored: these sources do not allow redistribution).
// NABSA editions are saved by line-up date, so new downloads sit next to the pinned 2026-11-30..12-04 set instead of
// replacing it. Then `node scripts/derive-fixtures.ts` to refresh fixtures/derived/.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { parseNabsaPdf } from "../src/adapters/nabsa.ts";

const out = new URL("../fixtures/raw/", import.meta.url);
mkdirSync(out, { recursive: true });
const get = async (url, name) => {
  const res = await fetch(url);
  if (!res.ok) return console.log(`skip ${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  name ??= `nabsa_${(await parseNabsaPdf(bytes.slice())).as_of}.pdf`;
  if (existsSync(new URL(name, out))) return console.log(`keep ${name}`);
  writeFileSync(new URL(name, out), bytes);
  console.log(`saved ${name}`);
};
for (const n of ["vessel_update", "vessel_prior1", "vessel_prior2", "vessel_prior3", "vessel_prior4"])
  await get(`https://www.nabsa.com.ar/assets/${n}.pdf`);
for (let i = 0, got = 0; i < 10 && got < 4; i++) {
  const d = new Date(Date.now() - i * 86400000);
  if (d.getDay() === 0 || d.getDay() === 6) continue;
  const ymd = d.toISOString().slice(0, 10);
  await get(`https://www1.williamsagroservicios.com.ar/files/vapores/${ymd}.xlsx`, `williams_vapores_${ymd}.xlsx`);
  got++;
}
