// Formatting per the design system voice: thousands separators, unit, day/month dates.
export const t = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("en-US"));
export const tons = (n: number | null | undefined) => (n == null ? "—" : `${t(n)} t`);
export const dm = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");
export const dmy = (d: string) => `${dm(d)}/${d.slice(0, 4)}`;
export const cargoLabel = (c: string) => c.replace(/_/g, " ");

export const CARGO_VAR: Record<string, string> = { wheat: "wheat", corn: "corn", soybean_meal: "soymeal", soy_hulls: "soymeal", soybean_oil: "soyoil" };
/** CSS colour of a commodity's dot (cargo-* tokens); `band` = the shade used on the dark river band. */
export const cargoColor = (c: string, band = false) => `var(--${band ? "band" : "cargo"}-${CARGO_VAR[c] ?? "other"})`;
export const CARGO_BIN_LABEL: Record<string, string> = { wheat: "Wheat", corn: "Corn", soybean_meal: "Soybean meal", soybean_oil: "Soybean oil", other: "Other" };

export async function api<T = any>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Line-up rows as CSV. Text that a spreadsheet would run as a formula (=, +, -, @) gets a leading ' (CSV injection). */
export function csv(rows: Record<string, unknown>[]) {
  const cols = ["port", "terminal", "vessel", "status", "commodity", "commodity_raw", "tons", "eta", "eta_ref", "etb", "etf", "destination", "charterer"];
  const cell = (v: unknown) => {
    if (v == null) return "";
    const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}
