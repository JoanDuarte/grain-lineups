// Step 2's check for moving on: AWS and Cloudflare stored the same editions 10 weekdays in a row (docs/proposals/aws-completo.md).

export interface Edition { report_id: string; source: string; as_of: string; fetched_at: string }
export interface Difference { source: string; as_of: string; aws: string | null; site: string | null }
export interface Comparison { date: string; same: number; pending: Difference[]; different: Difference[] }

export const DAYS_NEEDED = 10;
const LIST_LIMIT = 20; // src/queries.ts listReports

/**
 * Compares the newest version of each edition (source and date), by report_id, which carries the hash of its content.
 * "pending": AWS stored it today, after Cloudflare's run, so Cloudflare gets it on its next one.
 */
export function compareEditions(aws: Edition[], site: Edition[], date: string): Comparison {
  // A full list may cut its oldest date in half, so only later dates count.
  const from = [aws, site].map((l) => (l.length >= LIST_LIMIT ? l.map((e) => e.as_of).sort()[0] : "")).sort().at(-1)!;
  const newest = (list: Edition[]) => {
    const byKey = new Map<string, Edition>();
    for (const e of list) {
      const key = `${e.source}|${e.as_of}`, had = byKey.get(key);
      if (e.as_of > from && (!had || e.fetched_at > had.fetched_at)) byKey.set(key, e);
    }
    return byKey;
  };
  const a = newest(aws), s = newest(site);
  const out: Comparison = { date, same: 0, pending: [], different: [] };
  for (const key of [...new Set([...a.keys(), ...s.keys()])].sort()) {
    const onAws = a.get(key), onSite = s.get(key);
    if (onAws?.report_id === onSite?.report_id) { out.same++; continue; }
    const [source, as_of] = key.split("|");
    (onAws?.fetched_at.startsWith(date) ? out.pending : out.different).push({ source, as_of, aws: onAws?.report_id ?? null, site: onSite?.report_id ?? null });
  }
  return out;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Counts the weekdays in a row, up to the last scheduled run, with a comparison and no new difference.
 * A difference breaks the count on the day it appears; while it stays in the list it is reported in `open`, and the
 * check does not pass until it is gone. The last comparison of a day counts.
 */
export function progress(comparisons: Comparison[], now: Date) {
  const byDate = new Map(comparisons.map((c) => [c.date, c]));
  const first = [...byDate.keys()].sort()[0];
  const lastRun = day(new Date(now.getTime() - (21 * 60 + 30) * 60_000)); // today counts from 21:30 UTC
  const seen = new Set<string>();
  const days: { date: string; result: "same" | "different" | "missing"; fresh: Difference[] }[] = [];
  let streak = 0, last: Comparison | undefined;
  for (let t = Date.parse(first ?? "9999-12-31"); day(new Date(t)) <= lastRun; t += 86_400_000) {
    const date = day(new Date(t));
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    last = byDate.get(date);
    const fresh = (last?.different ?? []).filter((d) => !seen.has(JSON.stringify(d)));
    for (const d of fresh) seen.add(JSON.stringify(d));
    const result = !last ? "missing" : fresh.length ? "different" : "same";
    streak = result === "same" ? streak + 1 : 0;
    days.push({ date, result, fresh });
  }
  const open = last ? [...last.different, ...last.pending] : [];
  return { days, streak, open, ready: streak >= DAYS_NEEDED && !open.length };
}
