#!/usr/bin/env node
// The AWS commands a person runs, in the order of docs/proposals/aws-pasos.md:
//   npm run aws:deploy:base   administrator, once: checks the permissions, then creates buckets, roles and the deploy user
//   npm run aws:deploy:db     administrator, once: copies the Cloudflare database to S3
//   npm run aws:deploy        deploy user: uploads the code, creates or updates the Lambda and its schedule
//   npm run aws:compare       deploy user, read only: how many days in a row both sides stored the same editions
// Add `-- --profile NAME` to use another AWS profile.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { DAYS_NEEDED, progress } from "./compare.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, ".wrangler/aws"); // git-ignored
const REGION = "us-east-1";
const DEPLOY_USER = "user/grain-lineups-deploy";
const readTemplate = (name) => JSON.parse(readFileSync(path.join(ROOT, "aws", `${name}.json`), "utf8"));

/** Every permission in base.json, with the account filled in, as AWS's validator wants it. */
export function policies(template, account) {
  const fill = (x) =>
    Array.isArray(x) ? x.map(fill)
    : x && typeof x === "object" ? (typeof x["Fn::Sub"] === "string" ? x["Fn::Sub"].replaceAll("${AWS::AccountId}", account) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fill(v)])))
    : x;
  return Object.values(template.Resources).flatMap(({ Type, Properties: p }) =>
    Type === "AWS::IAM::ManagedPolicy" ? [{ name: p.ManagedPolicyName, type: "IDENTITY_POLICY", document: fill(p.PolicyDocument) }]
    : Type === "AWS::IAM::Role" ? [
      { name: `${p.RoleName}-quien-lo-usa`, type: "RESOURCE_POLICY", document: fill(p.AssumeRolePolicyDocument) },
      ...p.Policies.map((q) => ({ name: q.PolicyName, type: "IDENTITY_POLICY", document: fill(q.PolicyDocument) })),
    ]
    : []);
}

export async function bundle(outfile) {
  await build({
    entryPoints: [path.join(ROOT, "aws/cron.ts")], outfile, bundle: true, platform: "node", target: "node26", format: "esm", logLevel: "warning",
    // Some bundled CommonJS code calls require() for Node's own modules.
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  });
}

/** Loads a `wrangler d1 export` file into a new SQLite file and returns its reports per source. */
export function loadDump(sqlFile, dbFile) {
  rmSync(dbFile, { force: true });
  const db = new DatabaseSync(dbFile, { enableForeignKeyConstraints: false }); // the export does not order tables by reference
  try {
    db.exec(readFileSync(sqlFile, "utf8"));
    const check = db.prepare("PRAGMA quick_check").get().quick_check;
    const orphans = db.prepare("PRAGMA foreign_key_check").all().length;
    if (check !== "ok" || orphans) throw new Error(`La copia no está sana: ${check}, ${orphans} filas sueltas.`);
    const counts = db.prepare("SELECT source, COUNT(*) AS ediciones, MAX(as_of) AS ultima FROM reports GROUP BY source ORDER BY source").all();
    if (!counts.some((c) => c.source === "nabsa")) throw new Error("La copia no tiene ediciones de NABSA.");
    return counts.map((c) => ({ ...c }));
  } finally {
    db.close();
  }
}

/** Our own log lines in `aws logs filter-log-events` output, oldest first; Lambda puts its own text before the JSON. */
export const logLines = (events, name) => events
  .toSorted((a, b) => a.timestamp - b.timestamp)
  .filter((e) => e.message.includes('{"event"'))
  .map((e) => ({ ...JSON.parse(e.message.slice(e.message.indexOf('{"event"'))), at: new Date(e.timestamp).toISOString().slice(0, 16) }))
  .filter((e) => e.event === name);

export function report(comparisons, failures, now) {
  const { days, streak, open, ready } = progress(comparisons, now), latest = comparisons.at(-1);
  const show = (d) => `${d.source} ${d.as_of}: AWS ${d.aws ?? "no la tiene"}, Cloudflare ${d.site ?? "no la tiene"}`;
  const label = { same: "igual", different: "distinta", missing: "sin comparación" };
  return [
    ...days.flatMap((d) => [`${d.date}  ${label[d.result]}`, ...d.fresh.map((f) => `            ${show(f)}`)]),
    latest ? `Última comparación, ${latest.at} UTC: ${latest.same} iguales, ${latest.pending.length} pendientes, ${latest.different.length} distintas.` : "Todavía no hay ninguna comparación.",
    ...failures.slice(-3).map((f) => `Falló ${f.at} UTC: ${f.error}`),
    `Días hábiles seguidos iguales: ${streak} de ${DAYS_NEEDED}.`,
    ...(open.length ? ["Diferencias que siguen abiertas:", ...open.map((d) => `  ${show(d)}`)] : []),
    ready ? "Listo: se puede pedir el sí para el paso 3." : "Todavía no.",
  ].join("\n");
}

function aws(profile, args, { json = false } = {}) {
  const all = [...args, "--profile", profile, "--region", REGION, "--no-cli-pager", ...(json ? ["--output", "json"] : [])];
  if (!json) console.log(`\n> aws ${all.join(" ")}`);
  const out = execFileSync("aws", all, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", json ? "pipe" : "inherit", "inherit"] });
  return json ? JSON.parse(out) : undefined;
}

/** Shows who is signed in and asks. Changes need a person at a terminal; there is no flag to skip this. */
async function confirm(profile, what, mustBe) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Este comando cambia AWS y lo corre una persona, en su terminal.");
  const { Account, Arn } = aws(profile, ["sts", "get-caller-identity"], { json: true });
  if (mustBe && !Arn.endsWith(mustBe)) throw new Error(`Entraste como ${Arn} y este comando se corre con ${mustBe}.`);
  console.log(`Cuenta: ${Account}\nUsuario: ${Arn}\nQué hace: ${what}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Escribe "si" para seguir: ');
  rl.close();
  if (!/^s[ií]$/i.test(answer.trim())) throw new Error("No se hizo nada.");
  return Account;
}

const COMMANDS = {
  async base(profile) {
    const account = await confirm(profile, "revisa los permisos y crea los buckets, los tres roles y el usuario grain-lineups-deploy.");
    const serious = [];
    for (const { name, type, document } of policies(readTemplate("base"), account)) {
      const { findings } = aws(profile, ["accessanalyzer", "validate-policy", "--policy-type", type, "--policy-document", JSON.stringify(document),
        ...(type === "RESOURCE_POLICY" ? ["--validate-policy-resource-type", "AWS::IAM::AssumeRolePolicyDocument"] : [])], { json: true });
      console.log(`${name}: ${findings.length ? "" : "sin avisos"}`);
      for (const f of findings) console.log(`  ${f.findingType} ${f.issueCode}: ${f.findingDetails}`);
      serious.push(...findings.filter((f) => f.findingType === "ERROR" || f.findingType === "SECURITY_WARNING"));
    }
    if (serious.length) throw new Error("AWS encontró errores o avisos de seguridad en los permisos. No se creó nada. Avisa con ese texto.");
    aws(profile, ["cloudformation", "deploy", "--stack-name", "base-grain-lineups", "--template-file", "aws/base.json", "--capabilities", "CAPABILITY_NAMED_IAM", "--no-fail-on-empty-changeset"]);
  },
  async db(profile) {
    const account = await confirm(profile, "baja una copia de la base de Cloudflare y la sube a S3. No cambia nada en Cloudflare y no pisa una copia que ya exista.");
    const sql = path.join(OUT, "d1.sql"), file = path.join(OUT, "grain_lineups.sqlite");
    execFileSync("npx", ["wrangler", "d1", "export", "grain_lineups", "--remote", "-c", "wrangler.cron.jsonc", "--output", sql], { cwd: ROOT, stdio: "inherit" });
    console.table(loadDump(sql, file));
    aws(profile, ["s3api", "put-object", "--bucket", `grain-lineups-${account}-datos`, "--key", "grain_lineups.sqlite", "--body", file, "--if-none-match", "*"]);
  },
  async cron(profile) {
    const account = await confirm(profile, "sube el código y crea o actualiza la carga diaria y su horario.", DEPLOY_USER);
    const file = path.join(OUT, "index.mjs"), zip = path.join(OUT, "cron.zip");
    await bundle(file);
    rmSync(zip, { force: true });
    execFileSync("zip", ["-qj", zip, file]);
    // The name changes with the code; with the same name CloudFormation would keep the old code.
    const key = `cron/${createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16)}.zip`;
    aws(profile, ["s3api", "put-object", "--bucket", `grain-lineups-${account}-codigo`, "--key", key, "--body", zip]);
    aws(profile, ["cloudformation", "deploy", "--stack-name", "grain-lineups-carga", "--template-file", "aws/carga.json", "--parameter-overrides", `CodigoKey=${key}`, "--no-fail-on-empty-changeset"]);
  },
  async compare(profile) {
    const since = Date.now() - 60 * 86_400_000;
    const { events } = aws(profile, ["logs", "filter-log-events", "--log-group-name", "/aws/lambda/grain-lineups-cron", "--filter-pattern", '?"compare" ?"cron_failed"', "--start-time", String(since)], { json: true });
    console.log(report(logLines(events, "compare"), logLines(events, "cron_failed"), new Date()));
  },
};

if (import.meta.main) {
  const [name, ...rest] = process.argv.slice(2);
  const flag = rest.indexOf("--profile");
  const profile = flag >= 0 ? rest[flag + 1] : name === "base" || name === "db" ? "grain-admin" : "grain-lineups-deploy";
  if (!Object.hasOwn(COMMANDS, name) || !profile) {
    console.error(`Uso: node aws/run.mjs ${Object.keys(COMMANDS).join("|")} [--profile NOMBRE]`);
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  try {
    await COMMANDS[name](profile);
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exit(1);
  }
}
