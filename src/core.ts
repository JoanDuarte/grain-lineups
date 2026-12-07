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

const PORT_ALIASES: Record<string, string> = {
  "B. BLANCA": "BAHIA BLANCA",
  "NECOCHEA / QUEQUEN": "NECOCHEA",
  QUEQUEN: "NECOCHEA",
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
  const m = text?.match(/(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{4}|\d{2}))?/);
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
