// The AWS daily load without AWS: the real bundle in plain Node, against a small S3 stand-in on localhost.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAGYP_FIXTURE_IDS, makeNabsaPdf } from "../test/shared.ts";
import { compareEditions, progress } from "./compare.ts";
import { bundle, loadDump, logLines, policies, report } from "./run.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(path.join(tmpdir(), "grain-aws-"));
const template = (name) => JSON.parse(readFileSync(path.join(ROOT, "aws", `${name}.json`), "utf8"));
const migrations = readdirSync(path.join(ROOT, "migrations")).sort().map((f) => readFileSync(path.join(ROOT, "migrations", f), "utf8")).join("\n");
const DB = "grain_lineups.sqlite";
const STORED = "nabsa:2026-11-27:000000000000";

let lambda, server, s3;
const objects = new Map(); // key -> { body, etag, headers }
let puts = [], onPut;
const putObject = (key, body, headers = {}) => objects.set(key, { body, headers, etag: `"${createHash("md5").update(body).digest("hex")}"` });

function withDatabase(use, body) {
  const file = path.join(dir, `test-${Math.random()}.sqlite`);
  if (body) writeFileSync(file, body);
  const db = new DatabaseSync(file);
  try { use(db); } finally { db.close(); }
  return readFileSync(file);
}
function rows(sql) {
  let out;
  withDatabase((db) => { out = db.prepare(sql).all().map((r) => ({ ...r })); }, objects.get(DB).body);
  return out;
}

before(async () => {
  const file = path.join(dir, "index.mjs");
  await bundle(file);
  lambda = await import(file);
  server = createServer(async (req, res) => {
    const key = req.url.slice(1), chunks = [];
    for await (const c of req) chunks.push(c);
    if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256")) return res.writeHead(403).end();
    if (req.method === "PUT") {
      onPut?.(key);
      if (req.headers["if-match"] && req.headers["if-match"] !== objects.get(key)?.etag) return res.writeHead(412).end();
      puts.push(key);
      putObject(key, Buffer.concat(chunks), req.headers);
      return res.end();
    }
    const o = objects.get(key);
    return o ? res.writeHead(200, { etag: o.etag }).end(o.body) : res.writeHead(403).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  s3 = lambda.s3Client(`http://127.0.0.1:${server.address().port}`, { accessKeyId: "test", secretAccessKey: "test" });
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  objects.clear(); puts = []; onPut = undefined;
  putObject(DB, withDatabase((db) => {
    db.exec(migrations);
    db.prepare("INSERT INTO reports (report_id, source, channel, as_of, content_sha256, file_sha256, fetched_at, row_count) VALUES (?, 'nabsa', 'nabsa.com.ar', '2026-11-27', 'x', 'x', '2026-11-27T21:00:00Z', 1)").run(STORED);
  }));
});

const EDITION = (d, circ) => makeNabsaPdf(`Line Up: December ${d}, 2026 Circ. Nbr. ${circ}`);
/** The internet: NABSA's five files newest first (a number is an HTTP error), MAGyP's committed files, and the live site. */
function web(nabsa, site = {}) {
  const asked = [];
  const fetchFn = async (url) => {
    const last = decodeURIComponent(url).split("/").pop();
    asked.push(last);
    if (url.includes("nabsa.com.ar")) {
      const got = nabsa[["vessel_update.pdf", "vessel_prior1.pdf", "vessel_prior2.pdf", "vessel_prior3.pdf", "vessel_prior4.pdf"].indexOf(last)] ?? 404;
      return typeof got === "number" ? new Response("no", { status: got }) : new Response(got, { headers: { "content-type": "application/pdf" } });
    }
    const magyp = { "volumen_a_embarcar_15_dias.xlsx": "magyp_15dias.xlsx", "buques_cargados_y_anunciados.xlsx": "magyp_cargados_anunciados.xlsx" }[last] ?? (last.endsWith("15 Días.php") ? "magyp_15dias.html" : null);
    if (magyp) return new Response(readFileSync(path.join(ROOT, "fixtures/magyp", magyp)));
    const source = new URL(url).searchParams.get("source");
    return site === "down" ? new Response("no", { status: 500 }) : Response.json(site[source] ?? []);
  };
  return { fetchFn, nabsaAsked: () => asked.filter((f) => f.startsWith("vessel_")) };
}
async function run(internet, now) {
  const lines = [], real = console.log;
  console.log = (l) => lines.push(JSON.parse(l));
  try { await lambda.main({ s3, fetchFn: internet.fetchFn, now: new Date(now), dir }); } finally { console.log = real; }
  return Object.fromEntries(lines.map((l) => [l.event, l]));
}

test("the bundled Lambda stores the same MAGyP ids as Cloudflare, keeps its originals and never keeps NABSA's", async () => {
  const out = await run(web([EDITION(4, 5)]), "2026-12-04T21:15:00Z");
  assert.equal(out.cron.outcome, "ok");
  assert.deepEqual(rows("SELECT report_id FROM reports WHERE source LIKE 'magyp%' ORDER BY 1").map((r) => r.report_id), MAGYP_FIXTURE_IDS);
  assert.deepEqual(puts.filter((k) => k !== DB).map((k) => k.split("/")[1]), ["magyp.gob.ar", "magyp.gob.ar"]);
  assert.match(objects.get(puts[0]).headers["x-amz-meta-url"], /^https:\/\/www\.magyp\.gob\.ar\//);
  assert.equal(rows("SELECT COUNT(*) AS n FROM diff_pairs")[0].n, 1, "events between editions are built too");
});

test("downloads 5 NABSA files on an empty history, 2 when nothing is new, 3 on a day with a new edition", async () => {
  const week = [EDITION(4, 5), EDITION(3, 4), EDITION(2, 3), EDITION(1, 2), makeNabsaPdf("Line Up: November 30, 2026 Circ. Nbr. 1")];
  const first = web(week);
  await run(first, "2026-12-04T21:15:00Z");
  assert.equal(first.nabsaAsked().length, 5);

  puts = [];
  const same = web(week);
  assert.equal((await run(same, "2026-12-07T21:15:00Z")).cron.saved, false);
  assert.equal(same.nabsaAsked().length, 2);
  assert.deepEqual(puts, [], "an unchanged database is not uploaded");

  const next = web([EDITION(7, 6), ...week.slice(0, 4)]);
  await run(next, "2026-12-07T21:15:00Z");
  assert.equal(next.nabsaAsked().length, 3);
  assert.equal(rows("SELECT COUNT(*) AS n FROM reports WHERE source = 'nabsa'")[0].n, 7);
});

test("a prior edition that failed one day is stored the next day", async () => {
  await run(web([EDITION(4, 5), 503, EDITION(2, 3), EDITION(1, 2)]), "2026-12-04T21:15:00Z");
  await run(web([EDITION(7, 6), EDITION(4, 5), EDITION(3, 4), EDITION(2, 3), EDITION(1, 2)]), "2026-12-07T21:15:00Z");
  assert.deepEqual(rows("SELECT as_of FROM reports WHERE source = 'nabsa' ORDER BY 1").map((r) => r.as_of), ["2026-11-27", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"]);
});

test("never starts without a database, never overwrites another run's, and logs instead of throwing", async () => {
  onPut = (key) => { if (key === DB) putObject(DB, Buffer.from("another run")); };
  assert.match((await run(web([EDITION(4, 5)]), "2026-12-04T21:15:00Z")).cron_failed.error, /412/);
  assert.equal(objects.get(DB).body.toString(), "another run");

  onPut = undefined; puts = [];
  putObject(DB, withDatabase((db) => db.exec(migrations)));
  assert.match((await run(web([]), "2026-12-04T21:15:00Z")).cron_failed.error, /no NABSA reports/);
  objects.delete(DB);
  assert.match((await run(web([]), "2026-12-04T21:15:00Z")).cron_failed.error, /HTTP 403.*copied/);
  assert.deepEqual(puts, []);
});

test("compares with the live site after saving; if the site is down the load is kept and the day has no comparison", async () => {
  const magyp = MAGYP_FIXTURE_IDS.map((report_id) => ({ report_id, source: report_id.split(":")[0], as_of: report_id.split(":")[1], fetched_at: "2026-12-04T21:00:30Z" }));
  const site = { nabsa: [{ report_id: STORED, source: "nabsa", as_of: "2026-11-27", fetched_at: "2026-11-27T21:00:00Z" }], magyp: [magyp[0]], magyp_weekly: [magyp[1]] };
  const out = await run(web([EDITION(4, 5)], site), "2026-12-04T21:15:00Z");
  assert.equal(out.compare.same, 3);
  assert.deepEqual(out.compare.different, []);
  assert.deepEqual(out.compare.pending.map((d) => [d.as_of, d.site]), [["2026-12-04", null]]);

  const down = await run(web([EDITION(7, 6), EDITION(4, 5)], "down"), "2026-12-07T21:15:00Z");
  assert.equal(down.cron.saved, true);
  assert.equal(down.compare, undefined);
  assert.match(down.cron_failed.error, /HTTP 500/);
});

const ed = (as_of, hash = "a", fetched = as_of) => ({ report_id: `nabsa:${as_of}:${hash}`, source: "nabsa", as_of, fetched_at: `${fetched}T21:00:30Z` });

test("compareEditions: today's extra edition on AWS is pending, anything else on one side is a difference", () => {
  const c = compareEditions([ed("2026-12-07"), ed("2026-12-04", "b")], [ed("2026-12-04"), ed("2026-12-03")], "2026-12-07");
  assert.deepEqual([c.same, c.pending.map((d) => d.as_of), c.different.map((d) => d.as_of)], [0, ["2026-12-07"], ["2026-12-03", "2026-12-04"]]);
  // Only the newest version of a date counts, and dates older than a full 20-row list are not comparable.
  assert.equal(compareEditions([ed("2026-12-04", "b", "2026-12-05"), ed("2026-12-04")], [ed("2026-12-04", "b", "2026-12-05")], "2026-12-07").same, 1);
  const dates = Array.from({ length: 25 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const full = compareEditions(dates.slice(5).map((d) => ed(d)), dates.map((d) => ed(d)), "2026-12-07");
  assert.deepEqual([full.same, full.different], [19, []]);
});

test("progress: 10 weekdays in a row; a new difference or a missing day starts over", () => {
  const weekdays = ["07", "08", "09", "10", "11", "14", "15", "16", "17", "18"].map((d) => `2026-12-${d}`);
  const day = (date, different = [], pending = []) => ({ date, same: 9, different, pending });
  const evening = new Date("2026-12-18T22:00:00Z");
  const diff = { source: "nabsa", as_of: "2026-12-08", aws: null, site: "nabsa:2026-12-08:a" };

  const good = progress(weekdays.map((d) => day(d)), evening);
  assert.deepEqual([good.streak, good.ready], [10, true]);
  assert.equal(progress(weekdays.map((d) => day(d)), new Date("2026-12-21T22:00:00Z")).streak, 0, "Monday's run is missing");
  assert.equal(progress(weekdays.map((d) => day(d)), new Date("2026-12-21T20:00:00Z")).ready, true, "Monday's run is not due yet");
  assert.equal(progress(weekdays.slice(0, 9).map((d) => day(d)), new Date("2026-12-17T22:00:00Z")).ready, false);
  assert.equal(progress(weekdays.filter((d) => d !== "2026-12-09").map((d) => day(d)), evening).streak, 7);

  const lateDays = weekdays.map((d, i) => day(d, i >= 1 ? [diff] : []));
  const late = progress(lateDays, evening);
  assert.deepEqual([late.streak, late.ready, late.open.length], [8, false, 1]);
  const stuck = progress([...weekdays, "2026-12-21"].map((d) => day(d, [diff])), new Date("2026-12-21T22:00:00Z"));
  assert.deepEqual([stuck.streak, stuck.ready], [10, false], "an open difference blocks the check whatever the count");
  assert.equal(progress(weekdays.map((d, i) => day(d, [], i === 9 ? [diff] : [])), evening).ready, false, "a pending edition on the last day waits");
  assert.equal(progress([], evening).streak, 0);

  const line = (event, timestamp) => ({ timestamp: Date.parse(timestamp), message: `${timestamp}\tabc\tINFO\t${JSON.stringify(event)}\n` });
  const events = [
    ...lateDays.map((d) => line({ event: "compare", ...d }, `${d.date}T21:15:20.000Z`)).reverse(),
    line({ event: "cron_failed", error: "S3 GET: HTTP 403" }, "2026-12-07T14:00:00.000Z"),
    { timestamp: 0, message: "START compare" },
  ];
  const text = report(logLines(events, "compare"), logLines(events, "cron_failed"), evening);
  assert.match(text, /2026-12-08 {2}distinta\n +nabsa 2026-12-08: AWS no la tiene/);
  assert.match(text, /Última comparación, 2026-12-18T21:15 UTC: 9 iguales, 0 pendientes, 1 distintas/);
  assert.match(text, /Falló 2026-12-07T14:00 UTC: S3 GET: HTTP 403/);
  assert.match(text, /8 de 10/);
  assert.match(report([], [], evening), /Todavía no hay ninguna comparación/);
});

test("the copy of the database loads whatever the table order, and a copy without NABSA is refused", () => {
  const sql = path.join(dir, "dump.sql"), file = path.join(dir, "dump.sqlite");
  const child = `CREATE TABLE diff_pairs (a TEXT REFERENCES reports(report_id)); INSERT INTO diff_pairs VALUES ('r');`;
  const parent = (source) => `PRAGMA defer_foreign_keys=TRUE; ${child} CREATE TABLE reports (report_id TEXT PRIMARY KEY, source TEXT, as_of TEXT); INSERT INTO reports VALUES ('r', '${source}', '2026-12-04');`;
  writeFileSync(sql, parent("nabsa"));
  assert.deepEqual(loadDump(sql, file), [{ source: "nabsa", ediciones: 1, ultima: "2026-12-04" }]);
  writeFileSync(sql, parent("magyp"));
  assert.throws(() => loadDump(sql, file), /NABSA/);
});

test("the permissions stay minimal: no IAM changes, no billing, no database for the deploy user, one function for the schedule", () => {
  const all = Object.fromEntries(policies(template("base"), "123456789012").map((p) => [p.name, p.document]));
  assert.deepEqual(Object.keys(all).sort(), ["grain-lineups-app", "grain-lineups-app-quien-lo-usa", "grain-lineups-cron", "grain-lineups-cron-quien-lo-usa", "grain-lineups-deploy", "grain-lineups-scheduler", "grain-lineups-scheduler-quien-lo-usa"]);
  assert.doesNotMatch(JSON.stringify(all), /AWS::|Fn::/, "every value is filled in for the validator");
  const actions = (name) => all[name].Statement.flatMap((s) => [s.Action].flat());
  const deploy = JSON.stringify(all["grain-lineups-deploy"]);
  assert.deepEqual(actions("grain-lineups-deploy").filter((a) => /^(iam|sts|budgets|ce|billing|organizations|account|bedrock|\*)/.test(a) && a !== "iam:PassRole"), []);
  assert.ok(actions("grain-lineups-deploy").every((a) => !a.endsWith(":*")));
  assert.doesNotMatch(deploy, /-datos/);
  assert.ok(deploy.length < 6144, "AWS's limit for a managed policy");
  assert.deepEqual(actions("grain-lineups-cron").sort(), ["logs:CreateLogStream", "logs:PutLogEvents", "s3:GetObject", "s3:PutObject", "s3:PutObject"]);
  assert.ok(!actions("grain-lineups-app").includes("s3:PutObject"));
  assert.deepEqual(all["grain-lineups-scheduler"].Statement.map((s) => [s.Action, s.Resource]), [["lambda:InvokeFunction", "arn:aws:lambda:us-east-1:123456789012:function:grain-lineups-cron"]]);

  // The names the second template uses are the ones the first creates and the deploy user may touch.
  const { Carga, Horario } = template("carga").Resources;
  const roles = all["grain-lineups-deploy"].Statement.filter((s) => s.Action === "iam:PassRole").flatMap((s) => s.Resource);
  for (const role of [Carga.Properties.Role, Horario.Properties.Target.RoleArn]) assert.ok(roles.includes(role["Fn::Sub"].replace("${AWS::AccountId}", "123456789012")));
  assert.match(Horario.Properties.ScheduleExpression, /MON-FRI/);
});

test("commands that change AWS refuse to run without a person at a terminal", () => {
  for (const command of ["base", "db", "cron"]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "aws/run.mjs"), command], { encoding: "utf8", env: { ...process.env, PATH: "" } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /lo corre una persona/);
  }
});
