/** One JSON object per line: Workers Logs indexes every field (observability in wrangler.jsonc). Never pass secrets, tokens, headers or query strings. */
export const log = (fields: Record<string, unknown>) => console.log(JSON.stringify(fields));

export const outcome = (status: number) =>
  status === 401 || status === 403 ? "denied" : status === 429 ? "rate_limited" : status >= 500 ? "error" : status >= 400 ? "client_error" : "ok";

/** The cron's line: counts first (what an alert filters on), then the detail. outcome "error" when anything was refused or failed. */
export function cronSummary(ingest: ({ status?: string; error?: string })[]) {
  const n = (f: (r: { status?: string; error?: string }) => boolean) => ingest.filter(f).length;
  const counts = { new: n((r) => r.status === "new"), duplicate: n((r) => r.status === "duplicate"), rejected: n((r) => !!r.error?.startsWith("rejected")), failed: n((r) => !!r.error && !r.error.startsWith("rejected")) };
  return { ...counts, outcome: counts.rejected || counts.failed ? "error" : "ok" };
}
