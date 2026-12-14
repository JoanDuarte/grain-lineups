// Port-agnostic schema and normalisation. Adapters produce these shapes; nothing here knows about a specific source.

export type Status = "expected" | "arrived" | "berthed" | "unknown";

export interface LineupRow {
  country: string;
  port: string;
  terminal: string | null;
  vessel: string;
  imo?: string | null;
  commodity_raw: string;
  operation: "load" | "discharge" | null;
  tons: number | null;
  status: Status;
  eta: string | null;
  eta_ref?: "recalada" | "roads" | "ready" | "port" | null;
  etb: string | null;
  etf: string | null;
  ets?: string | null;
  destination: string | null;
  origin: string | null;
  charterer: string | null;
  timing_raw: string | null;
}

export interface PortTotal {
  kind: "loaded" | "announced" | "next_15_days";
  period: string | null;
  port: string;
  terminal: string | null;
  commodity_raw: string;
  tons: number;
  vessels?: number | null;
}

/** One published report version, parsed. `file` points at the raw file it came from. */
export interface ParsedReport {
  source: string;
  as_of: string;
  label: string | null;
  rows: LineupRow[];
  totals?: PortTotal[];
}

export interface RawFile {
  url: string;
  bytes: Uint8Array;
  contentType: string;
  ext: string;
}

export interface Fetched {
  file: RawFile;
  reports: ParsedReport[];
  /** Set (with no reports) when the file was downloaded but could not be parsed; store() records it as rejected. */
  error?: string;
}

export type FetchFn = (url: string) => Promise<Response>;

export interface Adapter {
  id: string;
  channel: string;
  /** May we republish the original file? Only derived rows are exposed when false. */
  redistributeRaw: boolean;
  fetch(fetchFn: FetchFn, now: Date): Promise<Fetched[]>;
}

// ---------- normalisation ----------

export const clean = (s: unknown): string | null => {
  if (s === null || s === undefined) return null;
  const t = String(s).replace(/\s+/g, " ").trim();
  if (!t || /^(NIL|NOT AVAILABLE|N\/A|TBC|TBA|-)$/i.test(t)) return null;
  return t.toUpperCase();
};

const COUNTRY_ALIASES: Record<string, string> = { UK: "UNITED KINGDOM", USA: "UNITED STATES", "U.S.A.": "UNITED STATES", KSA: "SAUDI ARABIA", UAE: "UNITED ARAB EMIRATES" };
/** Destination / origin country. */
export const country = (s: unknown) => { const c = clean(s); return c ? COUNTRY_ALIASES[c] ?? c : null; };

export const vesselKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Single source of truth for agricultural commodity SQL predicates across queries, history, API and note facts. */
export const agriSql = (alias = "") => `${alias}commodity_group IN ('grain','oilseed_product','other_agri')`;

/** Deduplicate vessel display names by canonical `vessel_key`, never raw `vessel` spellings. */
export function distinctVesselNames(rows: { vessel: string; vessel_key?: string | null }[]): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const k = r.vessel_key || vesselKey(r.vessel);
    if (!seen.has(k)) seen.set(k, r.vessel);
  }
  return [...seen.values()];
}

/** Count distinct vessels by canonical `vessel_key` (never cargo rows or raw `vessel` spellings). */
export const countVessels = (rows: { vessel?: string; vessel_key?: string | null }[]) =>
  new Set(rows.map((r) => r.vessel_key || vesselKey(r.vessel ?? ""))).size;

const PORT_ALIASES: Record<string, string> = {
  "B. BLANCA": "BAHIA BLANCA",
  "NECOCHEA / QUEQUEN": "NECOCHEA",
  QUEQUEN: "NECOCHEA",
  "DEL GUAZU": "PARANA GUAZU",
  "NUEVA PALMIRA(R.O.U.)": "NUEVA PALMIRA",
  "MONTEVIDEO(R.O.U)": "MONTEVIDEO",
  "MONTEVIDEO(R.O.U.)": "MONTEVIDEO",
};
const UY_PORTS = new Set(["NUEVA PALMIRA", "MONTEVIDEO", "FRAY BENTOS"]);

export function normPort(raw: string): { port: string; country: string } {
  const p = raw.replace(/\s+/g, " ").trim().toUpperCase();
  const port = PORT_ALIASES[p] ?? p;
  return { port, country: UY_PORTS.has(port) || /R\.O\.U/.test(p) ? "UY" : "AR" };
}

// Canonical terminal names per port. Agencies spell the same berth differently ("RENOVA NORTH" / "RENOVA-NORTH",
// "DREYFUS TIMBUES" / "LDC TIMBUES", "BERTH 6" / "PIER 6 - QQN TERMINAL"). First match wins; the raw name is kept.
const TERMINALS: Record<string, [RegExp, string][]> = {
  "SAN LORENZO": [
    [/RENOVA.?NORTH/, "RENOVA NORTH"], [/RENOVA.?SOUTH/, "RENOVA SOUTH"],
    [/^A\.?C\.?A\.? TIMBUES/, "ACA TIMBUES"], [/^A\.?C\.?A\.?$/, "ACA SAN LORENZO"],
    [/^A\.?G\.?D\.? TIMBUES/, "AGD TIMBUES"], [/^(DREYFUS|LDC) TIMBUES/, "LDC TIMBUES"],
    [/COFCO.*PGSM.*NORTH/, "COFCO PGSM NORTH"], [/COFCO.*PGSM.*SOUTH/, "COFCO PGSM SOUTH"],
    [/COFCO.*TIMBUES FL/, "COFCO TIMBUES FLOATING BERTH"], [/COFCO.*TIMBUES/, "COFCO TIMBUES"],
    // NABSA's plain "COFCO INTL. NORTH/SOUTH BERTH" is COFCO Timbúes: their tonnage matches BCR's "COFCO Timbúes" row exactly.
    [/^COFCO INTL?\.? NORTH BERTH$/, "COFCO TIMBUES NORTH"], [/^COFCO INTL?\.? SOUTH BERTH$/, "COFCO TIMBUES SOUTH"],
    [/TRANSITO/, "ADM EL TRANSITO"], [/^ADM AGRO SAN LORENZO/, "ADM SAN LORENZO"],
    [/TERMINAL 6.*NORTH/, "TERMINAL 6 NORTH"], [/TERMINAL 6.*SOUTH/, "TERMINAL 6 SOUTH"], [/TERMINAL 6.*T\.?B\.?C/, "TERMINAL 6 TBC"],
    [/^NOURYON/, "NOURYON"], [/^ARAUCO/, "ARAUCO"], [/^PAMPA/, "PAMPA"], [/^DEMPA/, "DEMPA"], [/^QUEBRACHO/, "QUEBRACHO"],
    [/^VICENTIN/, "VICENTIN"], [/^SAN BENITO/, "SAN BENITO"], [/^T\.?F\.?A\.?$/, "TFA"], [/^PROFERTIL/, "PROFERTIL"],
  ],
  ROSARIO: [
    [/PUNTA ALVEAR/, "CARGILL PUNTA ALVEAR"], [/VGG/, "CARGILL VGG"],
    [/VGOIL|DREYFUS LIQUIDS/, "LDC GENERAL LAGOS LIQUIDS"], [/GRAL\.? ?LAGOS/, "LDC GENERAL LAGOS"],
    [/ARROYO SECO/, "ADM ARROYO SECO"], [/UNIT (7|VII)/, "TPR UNIT 7"],
    [/NEW MOLE SOUTH|M\.NVO-S/, "TPR NEW MOLE SOUTH"], [/NEW MOLE NORTH|M\.NVO-N/, "TPR NEW MOLE NORTH"],
  ],
  "BAHIA BLANCA": [
    [/^ADM/, "ADM AGRO"], [/^CARGILL/, "CARGILL"], [/DREYFUS|^LDC/, "LDC GALVAN"],
    [/BUNGE.*GALV|VITERRA.*GALVAN|^2\/3 PG$/, "BUNGE GALVAN 2/3"], [/BERTH 21|PURPOSE 21/, "TBB BERTH 21"], [/BERTHS? 9|^9 TBB/, "TBB BERTH 9"],
    [/^PIER N[°º]\s*(\d)/, "PIER $1"],
  ],
  NECOCHEA: [
    [/SITIO 0|^BERTH 1 OPEN|^PIER 1\b/, "BERTH 1 (SITIO 0)"], [/^(BERTH|PIER) 3\b/, "BERTH 3 ACA"], [/^(BERTH|PIER) 4 ?\/ ?5/, "BERTH 4/5"],
    [/^(BERTH|PIER) 6\b/, "BERTH 6"], [/^(BERTH|PIER) 12\b/, "BERTH 12"],
  ],
  RAMALLO: [[/^BUNGE (GRAIN|TERMINAL)/, "BUNGE RAMALLO"]],
  IBICUY: [[/^CONTINENTAL/, "CONTINENTAL"]],
  "PARANA GUAZU": [[/GUAZU.*PIER/, "TERMINAL DEL GUAZU"]],
};

export function normTerminal(port: string, raw: string | null): string | null {
  const t = clean(raw)?.replace(/\s*\(EX [^)]*\)|\s*\/EX .*$/g, "").replace(/\bTIMBÚES\b/g, "TIMBUES").trim();
  if (!t) return null;
  for (const [re, name] of TERMINALS[port] ?? []) if (re.test(t)) return t.replace(new RegExp(`^.*(?:${re.source}).*$`), name);
  return t;
}

type Group = "grain" | "oilseed_product" | "other_agri" | "non_agri" | "unknown";
// Ordered: first regex that matches wins. Keep raw text alongside the code.
const COMMODITIES: [RegExp, string, Group][] = [
  // Specific oilseed products first.
  [/HULL|^SHP$|CASCO/, "soy_hulls", "oilseed_product"],
  [/SUN ?FLOWER (MEAL|PELLET)|^SFMP?$|PELLETS DE GIRASOL/, "sunflower_meal", "oilseed_product"],
  [/SUN ?FLOWER( OIL)?|^SFO$|GIRASOL/, "sunflower_oil", "oilseed_product"],
  [/SOYBEAN ?MEAL|SOYA? ?MEAL|^SBM|^SBP|HIPRO|LOWPRO|HARINA DE SOJA/, "soybean_meal", "oilseed_product"],
  [/SOYA? ?BEAN ?OIL|SOYA OIL|^SBO|NEUTRAL(IZED)? .*OIL|ACEITE DE SOJA|^NEUTRAL OIL/, "soybean_oil", "oilseed_product"],
  [/^SOYA? ?BEANS?$|^SOYBEANS?$|^SOJA$|^SBS?$/, "soybeans", "grain"],
  [/RAPE ?SEED MEAL|CANOLA MEAL/, "rapeseed_meal", "oilseed_product"],
  [/CAMEL/, "camelina", "other_agri"],
  // Non-agri before generic product words, so CRUDE OIL / STEEL COILS do not land in veg oils.
  [/FERTILI|UREA|PHOSPHATE|SALT|IRON ORE|STEEL|COILS?\b|PIPE|PULP|LOGS|WOOD|CAUSTIC|PETROL|GASOIL|COKE|CEMENT|CLINKER|COAL|SULF?PH?URIC ACID|IRON|SLAB|PROPANE|BUTANE|OCTENE|HEXENE|PYGAS|NAPHTHA|BARIT|DOLOMITE|CONTAINER|VEHICLE|PROJECT|GENERAL CARGO|SULPHUR|SULFUR|AMSUL|^MAP$|^DAP$|CHEMICAL|LIMESTONE|GASOLINE|METHANOL|LPG|NAPHTA|CRUDE|DIESEL/, "non_agri", "non_agri"],
  // Product words before bare grain names, so CORN OIL / WHEAT PELLETS are not counted as grain.
  [/\bOIL\b|ACEITE|TALLOW|LECITHIN|GLYCERIN|BIODIESEL/, "other_veg_oil", "other_agri"],
  [/SUBPROD|BY-?PRODUCT|PELLETS?|GLUTEN|BRAN\b|AFRECHO|FLOUR|HARINA|EXPELLER|\bMEAL\b|POLARDO/, "byproducts", "oilseed_product"],
  [/WHEAT|TRIGO|^WHT$/, "wheat", "grain"],
  [/CORN|MAIZE|MAIZ/, "corn", "grain"],
  [/BARLEY|CEBADA/, "barley", "grain"],
  [/MALT|MALTA/, "malt", "other_agri"],
  [/SORGHUM|SORGO/, "sorghum", "grain"],
  [/CANOLA|RAPE ?SEED|COLZA/, "rapeseed", "grain"],
  [/RICE|ARROZ/, "rice", "grain"],
  [/PEAS|ARVEJA|BEANS|POROTO|CHICKPEA|GARBANZO/, "pulses", "grain"],
];
const CODES = new Set([...COMMODITIES.map((c) => c[1]), "other"]);

/** Accept either a canonical code ("soybean_oil") or any raw spelling ("SBO", "harina de soja"). */
export const commodityCode = (q: string) => (CODES.has(q.toLowerCase()) ? q.toLowerCase() : normCommodity(q).commodity);

export function normCommodity(raw: string | null): { commodity: string; group: Group } {
  const s = (raw ?? "").toUpperCase().trim();
  for (const [re, commodity, group] of COMMODITIES) if (re.test(s)) return { commodity, group };
  return { commodity: "other", group: "unknown" };
}

/** Which event an ETA refers to. Agencies mix pilot station (Recalada), roads, berth/port and "ready". */
export function etaRef(text: string | null): "recalada" | "roads" | "ready" | "port" | null {
  if (!text) return null;
  const u = text.toUpperCase();
  return /REC(ALADA)?\b|FARO/.test(u) ? "recalada" : /ETREADY|READY/.test(u) ? "ready" : /ROADS|CZONE/.test(u) ? "roads" : "port";
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
export const monthNumber = (name: string) => MONTHS[name.toLowerCase()];

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** "dd/mm" or "dd/mm/yyyy". Year-less dates take the year that puts them closest to the report date. */
export function parseDayMonth(text: string | null, asOf: string): string | null {
  const m = text?.match(/(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?/);
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (m[3]) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], mo, d);
  const base = new Date(asOf + "T00:00:00Z");
  let best = "", bestDist = Infinity;
  for (const y of [base.getUTCFullYear() - 1, base.getUTCFullYear(), base.getUTCFullYear() + 1]) {
    const dist = Math.abs(Date.UTC(y, mo - 1, d) - base.getTime());
    if (dist < bestDist) { bestDist = dist; best = iso(y, mo, d); }
  }
  return best;
}

/** Excel serial date (1900 system) to YYYY-MM-DD. */
export const excelDate = (serial: number) => new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);

export async function sha256(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getBytes(fetchFn: FetchFn, url: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const res = await fetchFn(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "application/octet-stream" };
}
