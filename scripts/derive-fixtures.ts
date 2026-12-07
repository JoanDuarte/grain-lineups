// Parses the git-ignored raw files in fixtures/raw/ into fixtures/derived/*.json (normalised facts only, which
// may be committed). Tests for ingest/diff/MCP run from these, so a clean clone can run the whole suite.
// Run: node scripts/derive-fixtures.ts
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseNabsaPdf } from "../src/adapters/nabsa.ts";
import { parseAntares } from "../src/adapters/williams.ts";

const raw = new URL("../fixtures/raw/", import.meta.url), out = new URL("../fixtures/derived/", import.meta.url);
for (const name of readdirSync(raw).sort()) {
  const bytes = new Uint8Array(readFileSync(new URL(name, raw)));
  const report = name.startsWith("nabsa_") ? await parseNabsaPdf(bytes) : name.startsWith("williams_vapores_") ? parseAntares(bytes) : null;
  if (!report) continue;
  const file = { name, sha256: createHash("sha256").update(bytes).digest("hex") };
  const dest = `${name.replace(/\.(pdf|xlsx)$/, "")}.json`;
  writeFileSync(new URL(dest, out), JSON.stringify({ file, report }) + "\n");
  console.log(`${dest}: ${report.source} ${report.as_of} ${report.rows.length} rows`);
}
