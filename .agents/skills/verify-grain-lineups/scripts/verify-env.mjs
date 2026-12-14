#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const FIXTURE_NOW = new Date("2026-12-11T21:05:00Z");
const FRESH_AT = "2026-12-14T12:00:00Z";
const STALE_AT = "2026-12-20T00:00:00Z";
const MCP_TOKEN = "verify-mcp-token";
const INGEST_TOKEN = "verify-ingest-token";

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const val = rest[i + 1];
    if (!val || val.startsWith("--")) throw new Error(`Missing value for --${key}`);
    opts[key] = val;
    i++;
  }
  return { cmd, opts };
}

function usage() {
  console.error(
    [
      "Usage:",
      "  verify-env.mjs start [--run-dir <dir>] [--port <port>] [--evidence-dir <dir>]",
      "  verify-env.mjs doctor --run-dir <dir>",
      "  verify-env.mjs stop --run-dir <dir>",
    ].join("\n"),
  );
  process.exit(2);
}

function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function gitHead() {
  const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

function runChecked(cmd, args, extraEnv = {}) {
  const r = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, CI: "true", WRANGLER_HIDE_BANNER: "true", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
  }
  return r.stdout;
}

function buildSeedNoteBody(facts) {
  const byId = new Map(facts.map((f) => [f.id, f.text]));
  const take = (...ids) => ids.filter((id) => byId.has(id));
  const f1 = byId.get("F1");
  const lines = [`${f1} [F1]`];
  const groups = [
    ["F2", "F3", "F4"],
    ["F5", "F6"],
    ["F7", "F8"],
    ["F11", "F12"],
    ["F13", "F14", "F15"],
    ["F16"],
    ["F17", "F18"],
  ];
  for (const g of groups) {
    const present = take(...g);
    if (!present.length) continue;
    const text = present.map((id) => byId.get(id)).join(" ");
    const cites = present.map((id) => `[${id}]`).join("");
    lines.push(`- ${text} ${cites}`);
  }
  return lines.join("\n");
}

async function seedDatabase(persistDir) {
  const wranglerCli = path.join(REPO_ROOT, "node_modules/wrangler/wrangler-dist/cli.js");
  const { getPlatformProxy } = await import(pathToFileURL(wranglerCli).href);
  const { store, runAdapters } = await import(pathToFileURL(path.join(REPO_ROOT, "src/ingest.ts")).href);
  const { nabsa } = await import(pathToFileURL(path.join(REPO_ROOT, "src/adapters/nabsa.ts")).href);
  const { magyp } = await import(pathToFileURL(path.join(REPO_ROOT, "src/adapters/magyp.ts")).href);
  const { buildEvents } = await import(pathToFileURL(path.join(REPO_ROOT, "src/history.ts")).href);
  const { buildFacts, validateNote } = await import(pathToFileURL(path.join(REPO_ROOT, "src/note.ts")).href);
  const { sha256 } = await import(pathToFileURL(path.join(REPO_ROOT, "src/core.ts")).href);

  const proxy = await getPlatformProxy({
    configPath: path.join(REPO_ROOT, "wrangler.jsonc"),
    persist: { path: path.join(persistDir, "v3") },
  });
  try {
    const env = proxy.env;

    // Seed only committed NABSA and MAGyP fixtures. Never load Williams/ANTARES or BCR (docs/sources.md).
    const derivedDir = path.join(REPO_ROOT, "fixtures/derived");
    const nabsaFiles = readdirSync(derivedDir)
      .filter((f) => /^(nabsa_|circ\d).*\.json$/.test(f))
      .sort();
    let nabsaStored = 0;
    for (const name of nabsaFiles) {
      const text = readFileSync(path.join(derivedDir, name), "utf8");
      const { file, report } = JSON.parse(text);
      const pdfName = name.startsWith("circ230") ? "vessel_update.pdf" : file.name;
      const fetched = {
        file: {
          url: `https://www.nabsa.com.ar/assets/${pdfName}`,
          bytes: new TextEncoder().encode(text),
          contentType: "application/json",
          ext: "json",
        },
        reports: [report],
      };
      const stored = await store(env, nabsa, [fetched], FIXTURE_NOW);
      nabsaStored += stored.length;
    }

    const magypDir = path.join(REPO_ROOT, "fixtures/magyp");
    const fixtureFetch = async (url) => {
      const u = decodeURIComponent(String(url));
      const fname = u.includes("Próximos 15 Días.php")
        ? "magyp_15dias.html"
        : u.endsWith("volumen_a_embarcar_15_dias.xlsx")
          ? "magyp_15dias.xlsx"
          : u.endsWith("buques_cargados_y_anunciados.xlsx")
            ? "magyp_cargados_anunciados.xlsx"
            : null;
      if (!fname) return new Response("not found", { status: 404 });
      return new Response(readFileSync(path.join(magypDir, fname)));
    };
    const magypStored = await runAdapters(env, [magyp], fixtureFetch, FIXTURE_NOW);
    const events = await buildEvents(env.DB, "nabsa");

    const built = await buildFacts(env.DB);
    if (!built) throw new Error("buildFacts returned null after seeding fixtures");
    const body = buildSeedNoteBody(built.facts);
    const problems = validateNote(body, built.facts);
    if (problems.length) throw new Error(`Seed note failed validateNote: ${problems.join("; ")}`);

    const factsJson = JSON.stringify(built.facts);
    const noteId = `${built.week_start}:${(await sha256(new TextEncoder().encode(factsJson))).slice(0, 12)}`;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO weekly_notes (note_id, week_start, model, facts_json, body, created_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(noteId, built.week_start, "fixture/verified-seed", factsJson, body, FIXTURE_NOW.toISOString())
      .run();

    return { nabsaStored, magypStored: magypStored.length, pairsAdded: events.pairs_added, noteId, factsCount: built.facts.length };
  } finally {
    await proxy.dispose();
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForReady(baseUrl, pid, logPath) {
  const deadline = Date.now() + 30_000;
  let lastError = "server did not respond";
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) {
      const log = existsSync(logPath) ? readFileSync(logPath, "utf8").slice(-2000) : "";
      throw new Error(`wrangler dev exited before becoming ready.\n${log}`);
    }
    try {
      const [todayRes, riverRes, weekRes, noteRes] = await Promise.all([
        fetch(`${baseUrl}/api/today`),
        fetch(`${baseUrl}/api/river`),
        fetch(`${baseUrl}/api/week`),
        fetch(`${baseUrl}/api/note`),
      ]);
      if (todayRes.ok && riverRes.ok && weekRes.ok && noteRes.ok) {
        const [today, river, week, note] = await Promise.all([
          todayRes.json(),
          riverRes.json(),
          weekRes.json(),
          noteRes.json(),
        ]);
        if (
          today.report?.label === "Circ. 230" &&
          Array.isArray(river.terminals) &&
          river.terminals.length > 0 &&
          Array.isArray(week.flows?.weeks) &&
          week.flows.weeks.length >= 2 &&
          typeof note.body === "string" &&
          note.body.length > 0
        ) {
          return {
            report: today.report.label,
            asOf: today.report.as_of,
            terminals: river.terminals.length,
            weeks: week.flows.weeks,
          };
        }
      }
      lastError = `HTTP statuses: today=${todayRes.status} river=${riverRes.status} week=${weekRes.status} note=${noteRes.status}`;
    } catch (e) {
      lastError = String(e);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${baseUrl} to become usable: ${lastError}`);
}

async function cmdStart(opts) {
  const runId = `${Date.now()}-${process.pid}`;
  const runDir = path.resolve(opts["run-dir"] ?? path.join(os.tmpdir(), `grain-lineups-verify-${runId}`));
  const evidenceDir = path.resolve(opts["evidence-dir"] ?? path.join(os.tmpdir(), `grain-lineups-evidence-${runId}`));
  if (evidenceDir === runDir || evidenceDir.startsWith(`${runDir}${path.sep}`)) {
    throw new Error("--evidence-dir must live outside --run-dir so cleanup never deletes proof files");
  }
  const persistDir = path.join(runDir, "persist");
  const logPath = path.join(runDir, "wrangler-dev.log");
  const envFile = path.join(runDir, "verify.vars");
  const statePath = path.join(runDir, "instance.json");

  if (existsSync(statePath)) {
    throw new Error(`${statePath} already exists. Stop that run first or pick a fresh --run-dir.`);
  }

  mkdirSync(persistDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });

  runChecked("npm", ["run", "build:web"]);
  const distIndexPath = path.join(REPO_ROOT, "web/dist/index.html");
  const distIndexHash = sha256Text(readFileSync(distIndexPath, "utf8"));

  runChecked("npx", ["wrangler", "d1", "migrations", "apply", "grain_lineups", "--local", "--persist-to", persistDir]);
  const seed = await seedDatabase(persistDir);

  writeFileSync(
    envFile,
    `DEV_LOGIN=true\nMCP_TOKEN=${MCP_TOKEN}\nINGEST_TOKEN=${INGEST_TOKEN}\nOIDC_ISSUER=\nOIDC_CLIENT_ID=\nOIDC_CLIENT_SECRET=\n`,
    "utf8",
  );

  const port = opts.port ? Number(opts.port) : await pickFreePort();
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`Invalid port: ${opts.port}`);
  const baseUrl = `http://127.0.0.1:${port}`;

  const logFd = openSync(logPath, "a");
  const wranglerBin = path.join(REPO_ROOT, "node_modules/.bin/wrangler");
  const child = spawn(
    wranglerBin,
    [
      "dev",
      "src/local.ts",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      "0",
      "--persist-to",
      persistDir,
      "--env-file",
      envFile,
    ],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, CI: "true", WRANGLER_HIDE_BANNER: "true" },
      detached: true,
      stdio: ["ignore", logFd, logFd],
    },
  );
  child.unref();

  const state = {
    pid: child.pid,
    port,
    baseUrl,
    runDir,
    persistDir,
    evidenceDir,
    logPath,
    distIndexHash,
    gitHead: gitHead(),
    mcpToken: MCP_TOKEN,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

  try {
    const ready = await waitForReady(baseUrl, child.pid, logPath);
    console.log(JSON.stringify({ ok: true, ...state, seed, ready }, null, 2));
  } catch (e) {
    await stopInstance(runDir, false);
    throw e;
  }
}

async function cmdDoctor(opts) {
  if (!opts["run-dir"]) throw new Error("doctor requires --run-dir <dir>");
  const runDir = path.resolve(opts["run-dir"]);
  const statePath = path.join(runDir, "instance.json");
  if (!existsSync(statePath)) throw new Error(`No instance.json found in ${runDir}`);
  const state = JSON.parse(readFileSync(statePath, "utf8"));

  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok, detail });

  check("process_alive", pidAlive(state.pid), { pid: state.pid });

  const distIndexPath = path.join(REPO_ROOT, "web/dist/index.html");
  const localDistHash = existsSync(distIndexPath) ? sha256Text(readFileSync(distIndexPath, "utf8")) : null;

  try {
    const htmlRes = await fetch(`${state.baseUrl}/`);
    const html = await htmlRes.text();
    const servedHash = sha256Text(html);
    check("web_build_matches", htmlRes.ok && servedHash === state.distIndexHash && servedHash === localDistHash, {
      status: htmlRes.status,
      servedHash,
      expectedHash: state.distIndexHash,
      localDistHash,
    });
  } catch (e) {
    check("web_build_matches", false, { error: String(e) });
  }

  try {
    const [todayRes, reportsRes, noteRes, freshRes, staleRes] = await Promise.all([
      fetch(`${state.baseUrl}/api/today`),
      fetch(`${state.baseUrl}/api/reports`),
      fetch(`${state.baseUrl}/api/note`),
      fetch(`${state.baseUrl}/api/health?at=${encodeURIComponent(FRESH_AT)}`),
      fetch(`${state.baseUrl}/api/health?at=${encodeURIComponent(STALE_AT)}`),
    ]);
    const [today, reports, note, fresh, stale] = await Promise.all([
      todayRes.json(),
      reportsRes.json(),
      noteRes.json(),
      freshRes.json(),
      staleRes.json(),
    ]);
    check("seeded_data_ready", today.report?.label === "Circ. 230" && reports.length === 10 && Boolean(note.body), {
      label: today.report?.label,
      asOf: today.report?.as_of,
      reports: reports.length,
      noteId: note.note_id ?? null,
    });
    check("health_fresh_and_stale", freshRes.status === 200 && fresh.ok === true && staleRes.status === 503 && stale.ok === false, {
      freshStatus: freshRes.status,
      staleStatus: staleRes.status,
    });
  } catch (e) {
    check("api_checks", false, { error: String(e) });
  }

  try {
    const anonRes = await fetch(`${state.baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const authRes = await fetch(`${state.baseUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${state.mcpToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const authText = await authRes.text();
    const payload = authText.startsWith("{")
      ? authText
      : authText.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? "{}";
    const toolsCount = JSON.parse(payload)?.result?.tools?.length ?? 0;
    check("mcp_auth_boundary", anonRes.status === 401 && authRes.status === 200 && toolsCount >= 13, {
      anonStatus: anonRes.status,
      authStatus: authRes.status,
      toolsCount,
    });
  } catch (e) {
    check("mcp_auth_boundary", false, { error: String(e) });
  }

  const ok = checks.every((c) => c.ok);
  console.log(
    JSON.stringify(
      {
        ok,
        baseUrl: state.baseUrl,
        pid: state.pid,
        gitHead: state.gitHead,
        currentGitHead: gitHead(),
        evidenceDir: state.evidenceDir,
        checks,
      },
      null,
      2,
    ),
  );
  if (!ok) process.exit(1);
}

async function stopInstance(runDir, printOutput = true) {
  const statePath = path.join(runDir, "instance.json");
  let stoppedPid = null;
  let evidenceDir = null;
  if (existsSync(statePath)) {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    stoppedPid = state.pid;
    evidenceDir = state.evidenceDir ?? null;
    if (stoppedPid && pidAlive(stoppedPid)) {
      try {
        process.kill(-stoppedPid, "SIGTERM");
      } catch {
        try {
          process.kill(stoppedPid, "SIGTERM");
        } catch {}
      }
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && pidAlive(stoppedPid)) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (pidAlive(stoppedPid)) {
        try {
          process.kill(-stoppedPid, "SIGKILL");
        } catch {
          try {
            process.kill(stoppedPid, "SIGKILL");
          } catch {}
        }
      }
    }
  }
  if (existsSync(runDir)) rmSync(runDir, { recursive: true, force: true });
  if (printOutput) {
    console.log(JSON.stringify({ ok: true, stoppedPid, removedRunDir: runDir, preservedEvidenceDir: evidenceDir }, null, 2));
  }
}

async function cmdStop(opts) {
  if (!opts["run-dir"]) throw new Error("stop requires --run-dir <dir>");
  await stopInstance(path.resolve(opts["run-dir"]), true);
}

const { cmd, opts } = parseArgs(process.argv.slice(2));
if (cmd === "start") await cmdStart(opts);
else if (cmd === "doctor") await cmdDoctor(opts);
else if (cmd === "stop") await cmdStop(opts);
else usage();
