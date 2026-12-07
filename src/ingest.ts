import { type Adapter, type FetchFn, type Fetched, normCommodity, normTerminal, sha256, vesselKey } from "./core.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { williams } from "./adapters/williams.ts";
import { magyp } from "./adapters/magyp.ts";
import { buildEvents } from "./history.ts";

export interface Env {
  DB: D1Database;
  RAW: R2Bucket;
  ENABLED_SOURCES: string;
  INGEST_TOKEN?: string;
  MCP_TOKEN?: string;
  AI_GATEWAY_API_KEY?: string;
  NOTE_MODEL?: string;
}

export const ADAPTERS: Record<string, Adapter> = { nabsa, williams, magyp };

export interface IngestResult { adapter: string; report_id: string; as_of: string; rows: number; status: "new" | "duplicate" }

/**
 * Store each parsed report as a new version in D1, idempotent per (source, content hash).
 * The original file goes to R2 only when the source allows redistribution; otherwise only its hash, URL and date are kept.
 */
export async function store(env: Env, adapter: Adapter, fetched: Fetched[], now = new Date()): Promise<IngestResult[]> {
  const out: IngestResult[] = [];
  for (const { file, reports } of fetched) {
    const fileHash = await sha256(file.bytes);
    for (const rep of reports) {
      const contentHash = await sha256(new TextEncoder().encode(JSON.stringify([rep.label, rep.rows, rep.totals ?? []])));
      const reportId = `${rep.source}:${rep.as_of}:${contentHash.slice(0, 12)}`;
      const seen = await env.DB.prepare("SELECT report_id FROM reports WHERE source = ? AND content_sha256 = ?").bind(rep.source, contentHash).first<{ report_id: string }>();
      if (seen) { out.push({ adapter: adapter.id, report_id: seen.report_id, as_of: rep.as_of, rows: rep.rows.length, status: "duplicate" }); continue; }
      let rawKey: string | null = null;
      if (adapter.redistributeRaw) {
        rawKey = `raw/${adapter.channel}/${rep.as_of}/${fileHash}.${file.ext}`;
        await env.RAW.put(rawKey, file.bytes, {
          httpMetadata: { contentType: file.contentType },
          customMetadata: { url: file.url, sha256: fileHash, fetched_at: now.toISOString() },
        });
      }
      const stmts = [
        env.DB.prepare(
          "INSERT INTO reports (report_id, source, channel, as_of, label, content_sha256, file_sha256, raw_key, source_url, fetched_at, row_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        ).bind(reportId, rep.source, adapter.channel, rep.as_of, rep.label, contentHash, fileHash, rawKey, file.url, now.toISOString(), rep.rows.length),
        ...rep.rows.map((r, i) => {
          const c = normCommodity(r.commodity_raw);
          return env.DB.prepare(
            `INSERT INTO lineup_rows (report_id, seq, country, port, terminal, terminal_raw, vessel, vessel_key, imo, commodity, commodity_group, commodity_raw,
              operation, tons, status, eta, eta_ref, etb, etf, ets, destination, origin, charterer, timing_raw)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).bind(reportId, i, r.country, r.port, normTerminal(r.port, r.terminal), r.terminal, r.vessel, vesselKey(r.vessel), r.imo ?? null, c.commodity, c.group, r.commodity_raw,
            r.operation, r.tons, r.status, r.eta, r.eta_ref ?? null, r.etb, r.etf, r.ets ?? null, r.destination, r.origin, r.charterer, r.timing_raw);
        }),
        ...(rep.totals ?? []).map((t) =>
          env.DB.prepare("INSERT INTO port_totals (report_id, kind, period, port, terminal, terminal_raw, commodity, commodity_raw, tons, vessels) VALUES (?,?,?,?,?,?,?,?,?,?)")
            .bind(reportId, t.kind, t.period, t.port, normTerminal(t.port, t.terminal), t.terminal, t.commodity_raw === "TOTAL" ? "total" : normCommodity(t.commodity_raw).commodity, t.commodity_raw, t.tons, t.vessels ?? null),
        ),
      ];
      await env.DB.batch(stmts); // one transaction: a report is either fully stored or not at all
      out.push({ adapter: adapter.id, report_id: reportId, as_of: rep.as_of, rows: rep.rows.length, status: "new" });
    }
  }
  return out;
}

export async function runAdapters(env: Env, ids: string[], fetchFn: FetchFn = fetch, now = new Date()) {
  const results: (IngestResult | { adapter: string; error: string })[] = [];
  for (const id of ids) {
    const adapter = ADAPTERS[id];
    if (!adapter) { results.push({ adapter: id, error: "unknown adapter" }); continue; }
    try {
      results.push(...(await store(env, adapter, await adapter.fetch(fetchFn, now), now)));
    } catch (e) {
      results.push({ adapter: id, error: String(e) }); // one broken source must not stop the others
    }
  }
  // Events (sailed, arrived, ETA moves…) between consecutive reports feed the weekly history and congestion views.
  // Incremental (diff_pairs), so running it on every ingest is cheap and also catches reports stored before migration 0003.
  for (const [adapter, source] of [["nabsa", "nabsa"], ["williams", "antares"]]) if (ids.includes(adapter)) await buildEvents(env.DB, source);
  return results;
}
