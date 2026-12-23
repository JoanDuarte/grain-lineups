// The daily load on AWS: a Lambda started by EventBridge Scheduler, next to the Cloudflare cron (docs/proposals/aws-pasos.md).
// The database is one SQLite file in S3: download it, run the same ingest as src/cron.ts, upload it. No note and no judge yet.
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";
import { magyp } from "../src/adapters/magyp.ts";
import { nabsa } from "../src/adapters/nabsa.ts";
import type { FetchFn } from "../src/core.ts";
import { type Env, runAdapters } from "../src/ingest.ts";
import { cronSummary, log } from "../src/log.ts";
import { listReports } from "../src/queries.ts";
import { type Edition, compareEditions } from "./compare.ts";
import { openD1 } from "./d1.ts";

const DATABASE = "grain_lineups.sqlite";
const SITE = "https://grain-lineups.joanduarte.workers.dev";
const REPORT_SOURCES = ["nabsa", "magyp", "magyp_weekly"];

type S3 = (key: string, init?: RequestInit) => Promise<Response>;
interface Options { s3: S3; fetchFn: FetchFn; now: Date; dir: string }

/** The bucket as the R2 binding src/ingest.ts writes the MAGyP originals to. */
const rawBucket = (s3: S3) => ({
  async put(key: string, body: Uint8Array<ArrayBuffer>, opts: { httpMetadata: { contentType: string }; customMetadata: Record<string, string> }) {
    const meta = Object.fromEntries(Object.entries(opts.customMetadata).map(([k, v]) => [`x-amz-meta-${k}`, v]));
    const res = await s3(key, { method: "PUT", body, headers: { "content-type": opts.httpMetadata.contentType, ...meta } });
    if (!res.ok) throw new Error(`S3 PUT ${key}: HTTP ${res.status}`);
  },
}) as unknown as R2Bucket;

export async function load({ s3, fetchFn, now, dir }: Options) {
  const t0 = Date.now();
  const file = path.join(dir, DATABASE);
  const got = await s3(DATABASE);
  // Never start from an empty database: without the copy, history would be lost and the comparison would mean nothing.
  if (!got.ok) throw new Error(`S3 GET ${DATABASE}: HTTP ${got.status}. Is the database copied (aws-pasos.md, step 14)?`);
  const etag = got.headers.get("etag");
  if (!etag) throw new Error(`S3 GET ${DATABASE}: no ETag`);
  await writeFile(file, new Uint8Array(await got.arrayBuffer()));

  const db = openD1(file);
  let ingest, changed, health;
  const editions: Edition[] = [];
  try {
    if (!(await listReports(db.d1, "nabsa", 1)).length) throw new Error(`${DATABASE} has no NABSA reports`);
    ingest = await runAdapters({ DB: db.d1, RAW: rawBucket(s3), ENABLED_SOURCES: "nabsa,magyp" } satisfies Env, [nabsa, magyp], fetchFn, now, true);
    for (const source of REPORT_SOURCES) editions.push(...((await listReports(db.d1, source)) as unknown as Edition[]));
    changed = db.changes() > 0;
    health = db.check();
  } finally {
    db.close();
  }
  if (health !== "ok") throw new Error(`${DATABASE} is damaged, not uploaded: ${health}`);
  if (changed) {
    const put = await s3(DATABASE, { method: "PUT", body: await readFile(file), headers: { "if-match": etag, "content-type": "application/vnd.sqlite3" } });
    if (!put.ok) throw new Error(`S3 PUT ${DATABASE}: HTTP ${put.status}${put.status === 412 ? " (another run changed it first)" : ""}`);
  }
  await rm(file, { force: true });
  log({ event: "cron", ...cronSummary(ingest), saved: changed, ms: Date.now() - t0, ingest });
  return editions;
}

export async function compareWithSite(editions: Edition[], fetchFn: FetchFn, now: Date) {
  const site: Edition[][] = await Promise.all(REPORT_SOURCES.map(async (source) => {
    const res = await fetchFn(`${SITE}/api/reports?source=${source}`);
    if (!res.ok) throw new Error(`${SITE}/api/reports: HTTP ${res.status}`);
    return res.json() as Promise<Edition[]>;
  }));
  const bySource = REPORT_SOURCES.map((source, i) => compareEditions(editions.filter((e) => e.source === source), site[i], now.toISOString().slice(0, 10)));
  log({
    event: "compare", date: bySource[0].date, same: bySource.reduce((n, c) => n + c.same, 0),
    pending: bySource.flatMap((c) => c.pending), different: bySource.flatMap((c) => c.different),
  });
}

export async function main(opts: Options) {
  try {
    await compareWithSite(await load(opts), opts.fetchFn, opts.now);
  } catch (e) {
    // Logged, not thrown: Lambda runs a failed scheduled call twice more, and each run downloads from the sources again.
    // The day shows as missing in `npm run aws:compare`.
    log({ event: "cron_failed", outcome: "error", error: String(e) });
  }
}

export function s3Client(base: string, credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }): S3 {
  const client = new AwsClient({ ...credentials, service: "s3", region: "us-east-1" });
  return (key, init) => client.fetch(`${base}/${key}`, init);
}

export async function handler() {
  const { BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN } = process.env;
  await main({
    s3: s3Client(`https://${BUCKET}.s3.us-east-1.amazonaws.com`, { accessKeyId: AWS_ACCESS_KEY_ID!, secretAccessKey: AWS_SECRET_ACCESS_KEY!, sessionToken: AWS_SESSION_TOKEN }),
    fetchFn: (url) => fetch(url, { signal: AbortSignal.timeout(60_000) }),
    now: new Date(),
    dir: "/tmp",
  });
}
