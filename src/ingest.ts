import { type Adapter, type FetchFn, type Fetched, type ParsedReport, normCommodity, normTerminal, sha256, vesselKey } from "./core.ts";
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

export interface IngestResult { adapter: string; report_id: string; as_of: string; rows: number; status: "new" | "duplicate" }
export interface Rejected { adapter: string; as_of: string | null; rows: number; error: string }

/**
 * A broken file must not become the latest version: a corrupt PDF still parses to a handful of rows, and diffing that
 * against yesterday would record every other vessel as sailed. Rejects empty reports, and row lists (sources without
 * totals) that shrink below half of the source's previous report.
 */
async function implausible(db: D1Database, rep: ParsedReport): Promise<string | null> {
  if (!rep.rows.length && !rep.totals?.length) return "empty report";
  if (rep.totals?.length) return null;
  const prev = await db.prepare("SELECT row_count FROM reports WHERE source = ? AND as_of <= ? ORDER BY as_of DESC, fetched_at DESC LIMIT 1").bind(rep.source, rep.as_of).first<{ row_count: number }>();
  return prev && rep.rows.length < prev.row_count / 2 ? `only ${rep.rows.length} rows vs ${prev.row_count} in the previous report` : null;
}

/** The latest rejection of a source newer than its latest stored report (the page warns about it), or null. */
export async function pendingRejection(db: D1Database, source: string, latest: { as_of: string; fetched_at: string } | null) {
  return db.prepare(`SELECT as_of, reason, rejected_at, file_url FROM rejected_reports WHERE source = ?1 AND rejected_at > ?2 AND (as_of IS NULL OR ?3 IS NULL OR as_of >= ?3)
      ORDER BY rejected_at DESC LIMIT 1`).bind(source, latest?.fetched_at ?? "", latest?.as_of ?? null).first<{ as_of: string | null; reason: string; rejected_at: string; file_url: string }>();
}

/**
 * Store each parsed report as a new version in D1, idempotent per (source, content hash).
 * The original file goes to R2 only when the source allows redistribution; otherwise only its hash, URL and date are kept.
 */
export async function store(env: Env, adapter: Adapter, fetched: Fetched[], now = new Date()): Promise<(IngestResult | Rejected)[]> {
  const out: (IngestResult | Rejected)[] = [];
  for (const { file, reports, error } of fetched) {
    const fileHash = await sha256(file.bytes);
    const reject = async (source: string, as_of: string | null, rows: number, reason: string) => {
      await env.DB.prepare("INSERT OR IGNORE INTO rejected_reports (source, file_sha256, file_url, as_of, row_count, reason, rejected_at) VALUES (?,?,?,?,?,?,?)")
        .bind(source, fileHash, file.url, as_of, rows, reason, now.toISOString()).run();
      out.push({ adapter: adapter.id, as_of, rows, error: `rejected: ${reason}` });
    };
    if (error) await reject(adapter.id, null, 0, error);
    for (const rep of reports) {
      const contentHash = await sha256(new TextEncoder().encode(JSON.stringify([rep.label, rep.rows, rep.totals ?? []])));
      const reportId = `${rep.source}:${rep.as_of}:${contentHash.slice(0, 12)}`;
      const seen = await env.DB.prepare("SELECT report_id FROM reports WHERE source = ? AND content_sha256 = ?").bind(rep.source, contentHash).first<{ report_id: string }>();
      if (seen) { out.push({ adapter: adapter.id, report_id: seen.report_id, as_of: rep.as_of, rows: rep.rows.length, status: "duplicate" }); continue; }
      const bad = await implausible(env.DB, rep);
      if (bad) { await reject(rep.source, rep.as_of, rep.rows.length, bad); continue; }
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

/** Runs the given adapters (objects, not ids: callers decide which code is even loaded, see src/cron.ts). */
export async function runAdapters(env: Env, adapters: Adapter[], fetchFn: FetchFn = fetch, now = new Date()) {
  const results: (IngestResult | Rejected | { adapter: string; error: string })[] = [];
  const ids = adapters.map((a) => a.id);
  for (const adapter of adapters) {
    const id = adapter.id;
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
