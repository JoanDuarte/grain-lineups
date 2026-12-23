import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { currentApiState, startApiRequest } from "../web/src/lib/use-api.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED_DEPLOY_SOURCES = new Set(["nabsa", "magyp"]);

export function parseJsonc(raw) {
  const noComments = raw.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ""));
  const noTrailing = noComments.replace(/"(?:\\.|[^"\\])*"|,\s*([}\]])/g, (m, close) => (m[0] === '"' ? m : close));
  return JSON.parse(noTrailing);
}

function stripJsComments(source) {
  return source.replace(/`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) =>
    m.startsWith("//") || m.startsWith("/*") ? " " : m,
  );
}

function walkFiles(dir, exts) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

function resolveRelativeImport(root, fromRel, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, `${base}/index.ts`]) {
    if (existsSync(path.join(root, cand)) && statSync(path.join(root, cand)).isFile()) return cand;
  }
  return base;
}

export function reachableImports(root, entryRel) {
  const seen = new Set();
  const stack = [entryRel.replace(/^\.\//, "")];
  const importRe = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g;
  while (stack.length) {
    const cur = stack.pop();
    if (seen.has(cur)) continue;
    seen.add(cur);
    const full = path.join(root, cur);
    if (!existsSync(full)) continue;
    const text = stripJsComments(readFileSync(full, "utf8"));
    for (const m of text.matchAll(importRe)) {
      const next = resolveRelativeImport(root, cur, m[1] ?? m[2]);
      if (!seen.has(next)) stack.push(next);
    }
  }
  return seen;
}

export function checkWranglerConfigs(root) {
  const errors = [];
  const appPath = path.join(root, "wrangler.jsonc");
  const cronPath = path.join(root, "wrangler.cron.jsonc");

  if (existsSync(appPath)) {
    const app = parseJsonc(readFileSync(appPath, "utf8"));
    if (app.main !== "src/index.ts") {
      errors.push(`wrangler.jsonc main must be "src/index.ts" (got ${JSON.stringify(app.main)}); keep local adapters in src/local.ts.`);
    }
    if (app.triggers?.crons?.length) {
      errors.push(`wrangler.jsonc must not define triggers.crons; schedule cron runs only in wrangler.cron.jsonc.`);
    }
    const sources = String(app.vars?.ENABLED_SOURCES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const bad = sources.filter((s) => !ALLOWED_DEPLOY_SOURCES.has(s));
    if (!sources.length || bad.length) {
      errors.push(`wrangler.jsonc ENABLED_SOURCES must only include nabsa and magyp (found ${JSON.stringify(sources)}); Williams/ANTARES is local-only and BCR is never ingested (docs/sources.md).`);
    }
  }

  if (existsSync(cronPath)) {
    const cron = parseJsonc(readFileSync(cronPath, "utf8"));
    if (cron.main !== "src/cron.ts") {
      errors.push(`wrangler.cron.jsonc main must be "src/cron.ts" (got ${JSON.stringify(cron.main)}).`);
    }
    if (cron.workers_dev !== false) {
      errors.push(`wrangler.cron.jsonc must set "workers_dev": false so the cron Worker stays private (docs/deploy.md).`);
    }
    if (cron.preview_urls !== false) {
      errors.push(`wrangler.cron.jsonc must set "preview_urls": false so the cron Worker stays private (docs/deploy.md).`);
    }
    if (cron.routes || cron.route) {
      errors.push(`wrangler.cron.jsonc must not define routes or route so the cron Worker stays private (docs/deploy.md).`);
    }
    const sources = String(cron.vars?.ENABLED_SOURCES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const bad = sources.filter((s) => !ALLOWED_DEPLOY_SOURCES.has(s));
    if (!sources.length || bad.length) {
      errors.push(`wrangler.cron.jsonc ENABLED_SOURCES must only include nabsa and magyp (found ${JSON.stringify(sources)}); see docs/sources.md.`);
    }
    const crons = cron.triggers?.crons ?? [];
    if (!crons.length) errors.push(`wrangler.cron.jsonc must define triggers.crons.`);
    for (const expr of crons) {
      const dow = String(expr).trim().split(/\s+/)[4] ?? "";
      if (/\d/.test(dow)) {
        errors.push(`wrangler.cron.jsonc cron "${expr}" uses numeric weekday "${dow}"; use day names like "mon-fri" because Cloudflare counts 1 = Sunday.`);
      }
    }
  }
  return errors;
}

function deployEntries(root) {
  const entries = [];
  for (const cfg of ["wrangler.jsonc", "wrangler.cron.jsonc"]) {
    const p = path.join(root, cfg);
    if (!existsSync(p)) continue;
    const parsed = parseJsonc(readFileSync(p, "utf8"));
    if (parsed.main) entries.push({ cfg, entry: parsed.main });
  }
  if (existsSync(path.join(root, "aws/cron.ts"))) entries.push({ cfg: "aws/carga.json", entry: "aws/cron.ts" });
  return entries;
}

export function checkNoBedrock(root) {
  const errors = [];
  const files = new Set([
    ...deployEntries(root).flatMap(({ entry }) => [...reachableImports(root, entry)]),
    ...walkFiles(path.join(root, ".github/workflows"), [".yml", ".yaml"]).map((f) => path.relative(root, f).replace(/\\/g, "/")),
  ]);
  for (const rel of files) {
    const full = path.join(root, rel);
    if (existsSync(full) && /bedrock|amazon\.ergo/i.test(readFileSync(full, "utf8"))) {
      errors.push(`${rel} mentions Bedrock; the site, the daily load and CI never call a Bedrock model, only \`scripts/eval.ts --models amazon.ergo-1.0\` run by hand (docs/evals.md).`);
    }
  }
  return errors;
}

export function checkDeployBoundaries(root) {
  const errors = [];
  const forbidden = /(?:^|\/)(?:adapters\/williams|adapters\/index|local)\.(?:ts|js|mjs)$|(?:^|\/|[_-])bcr(?:[_.-]|$)/i;
  for (const { cfg, entry } of deployEntries(root)) {
    const graph = reachableImports(root, entry);
    for (const file of graph) {
      if (forbidden.test(file)) {
        errors.push(`${cfg} entrypoint ${entry} transitively imports forbidden module ${file}; import only src/adapters/nabsa.ts and src/adapters/magyp.ts in deployed bundles and use src/local.ts for Williams/ANTARES (docs/sources.md).`);
      }
    }
  }
  for (const file of walkFiles(path.join(root, "src/adapters"), [".ts", ".js", ".mjs"])) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    if (/(?:^|\/|[_-])bcr(?:[_.-]|$)/i.test(rel)) {
      errors.push(`Forbidden BCR adapter ${rel}; BCR is never ingested (docs/sources.md).`);
    }
  }
  return errors;
}

export function checkAdapterRedistribution(root) {
  const errors = [];
  for (const name of ["nabsa.ts", "williams.ts"]) {
    const rel = `src/adapters/${name}`;
    const full = path.join(root, rel);
    if (!existsSync(full)) continue;
    const text = stripJsComments(readFileSync(full, "utf8"));
    if (!/\bredistributeRaw\s*:\s*false\b/.test(text)) {
      errors.push(`${rel} must set redistributeRaw: false so non-redistributable originals are never written to R2 (docs/sources.md).`);
    }
  }
  return errors;
}

export function checkTrackedFixtures(trackedPaths) {
  const errors = [];
  for (const p of trackedPaths) {
    if (p.startsWith("fixtures/raw/") || p.startsWith("fixtures/derived/williams_")) {
      errors.push(`Tracked non-redistributable fixture ${p}; remove it with \`git rm --cached ${p}\` (docs/sources.md).`);
    }
  }
  return errors;
}

export function checkReportImmutability(root) {
  const errors = [];
  const re = /\b(?:UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM|INSERT\s+OR\s+REPLACE\s+INTO|REPLACE\s+INTO)\s+(?:reports|lineup_rows|port_totals)\b/i;
  for (const file of walkFiles(path.join(root, "src"), [".ts", ".js", ".mjs"])) {
    const text = stripJsComments(readFileSync(file, "utf8"));
    const m = text.match(re);
    if (m) {
      const rel = path.relative(root, file).replace(/\\/g, "/");
      errors.push(`${rel} mutates stored report tables (${m[0]}); store a new versioned report_id in src/ingest.ts instead of overwriting existing versions.`);
    }
  }
  return errors;
}

export function checkWorkflowDeploys(root) {
  const errors = [];
  const re = /\b(?:wrangler\s+(?:deploy|publish|secret|rollback|delete)\b|wrangler\s+d1\b[^\n]*--remote\b|npm\s+run\s+(?:[\w-]+:)*deploy\b|aws-actions\/configure-aws-credentials\b|aws\s+[a-z][\w-]*\s+[a-z]|(?:sam|cdk|terraform|tofu|pulumi|sst|serverless)\s+(?:deploy|sync|apply|up|destroy)\b)/i;
  for (const file of walkFiles(path.join(root, ".github/workflows"), [".yml", ".yaml"])) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const code = line.replace(/#.*$/, "");
      const m = code.match(re);
      if (m) errors.push(`${rel}:${i + 1} invokes production command (${m[0]}); deploys and secrets must stay manual (AGENTS.md, docs/deploy.md).`);
    });
  }
  return errors;
}

export function checkSkillsSymlink(root) {
  const errors = [];
  const link = path.join(root, ".claude/skills");
  if (!existsSync(link)) return [`.claude/skills is missing; symlink it to ../.agents/skills.`];
  if (!lstatSync(link).isSymbolicLink() || readlinkSync(link) !== "../.agents/skills") {
    errors.push(`.claude/skills must be a symlink to ../.agents/skills.`);
  }
  if (!statSync(link).isDirectory()) {
    errors.push(`.claude/skills must resolve to a directory.`);
  }
  return errors;
}

export function checkWebApiUsage(root) {
  const errors = [];
  for (const file of walkFiles(path.join(root, "web/src"), [".ts", ".tsx"])) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    if (rel === "web/src/lib/use-api.ts") continue;
    const text = stripJsComments(readFileSync(file, "utf8"));
    if (/\bfetch\s*\(/.test(text) || /\bapi\s*\(\s*["'`]\/api\//.test(text)) {
      errors.push(`${rel} calls fetch() or raw api() directly; use useApi() from @/lib/use-api so URL changes clear stale rows and abort superseded responses.`);
    }
  }
  return errors;
}

function githubSlug(heading) {
  return heading
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /g, "-");
}

function markdownAnchors(file) {
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  const counts = new Map();
  const anchors = new Set();
  for (const m of text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const base = githubSlug(m[1]);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

export function checkMarkdownLinks(root) {
  const errors = [];
  const docFiles = [
    ...["README.md", "AGENTS.md", "REVIEW.md"].map((f) => path.join(root, f)).filter(existsSync),
    ...walkFiles(path.join(root, "docs"), [".md"]),
    ...walkFiles(path.join(root, ".agents/skills/verify-grain-lineups"), [".md"]),
  ];
  const anchorCache = new Map();
  const getAnchors = (f) => {
    if (!anchorCache.has(f)) anchorCache.set(f, markdownAnchors(f));
    return anchorCache.get(f);
  };

  for (const file of docFiles) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    const body = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");
    const targets = [
      ...[...body.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
      ...[...body.matchAll(/<(?:a|img)\b[^>]*(?:href|src)="([^"]+)"/g)].map((m) => m[1]),
    ];
    for (const raw of targets) {
      if (!raw || /^(?:https?:|mailto:|data:)/i.test(raw)) continue;
      const [filePart, anchor] = raw.split("#");
      const target = filePart ? path.resolve(path.dirname(file), filePart) : file;
      if (!existsSync(target)) {
        errors.push(`${rel} links to missing target "${raw}"; update or remove the link.`);
        continue;
      }
      if (anchor && target.endsWith(".md") && !getAnchors(target).has(anchor)) {
        errors.push(`${rel} links to missing heading "#${anchor}" in ${path.relative(root, target).replace(/\\/g, "/")}.`);
      }
    }
  }
  return errors;
}

export function checkMcpToolsDocs(root) {
  const mcpFile = path.join(root, "src/mcp.ts");
  const docFile = path.join(root, "docs/engineering.md");
  if (!existsSync(mcpFile) || !existsSync(docFile)) return [];
  const mcpText = stripJsComments(readFileSync(mcpFile, "utf8")).split("if (opts.admin")[0];
  const codeTools = [...mcpText.matchAll(/server\.registerTool\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
  const docText = readFileSync(docFile, "utf8");
  const section = docText.match(/## MCP tools\s*\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? "";
  const docTools = [...section.matchAll(/^\|\s*`([a-z0-9_]+)`\s*\|/gm)].map((m) => m[1]);
  const errors = [];
  for (const t of codeTools) {
    if (!docTools.includes(t)) errors.push(`src/mcp.ts registers read tool "${t}" missing from docs/engineering.md#mcp-tools.`);
  }
  for (const t of docTools) {
    if (!codeTools.includes(t)) errors.push(`docs/engineering.md#mcp-tools lists "${t}", which is not registered as a read tool in src/mcp.ts.`);
  }
  return errors;
}

const FORBIDDEN_LOG_KEYS = /\b(?:headers|authorization|token|secret|client_secret|password|cookie|query|search|args|arguments|ip|cf_connecting_ip)\s*:/i;
const FORBIDDEN_LOG_EXPRS = /\b(?:req\.url|request\.url|url\.search|url\.href|req\.headers|request\.headers)\b/;

export function checkLogSource(rel, source) {
  const errors = [];
  const code = stripJsComments(source);
  for (const m of code.matchAll(/\blog\s*\(\s*\{([\s\S]*?)\}\s*\)/g)) {
    const body = m[1];
    const keyMatch = body.match(FORBIDDEN_LOG_KEYS);
    if (keyMatch) {
      errors.push(`${rel} passes sensitive field (${keyMatch[0].replace(/:$/, "")}) to log(); omit secrets, tokens, headers, IPs, query strings, and tool arguments.`);
    }
    const exprMatch = body.match(FORBIDDEN_LOG_EXPRS);
    if (exprMatch) {
      errors.push(`${rel} logs raw request/URL data (${exprMatch[0]}); log only pathname/route so OAuth codes, tokens, and query strings stay out of Workers Logs.`);
    }
  }
  return errors;
}

export function checkLogFieldSafety(root) {
  const errors = [];
  for (const file of walkFiles(path.join(root, "src"), [".ts", ".js", ".mjs"])) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    errors.push(...checkLogSource(rel, readFileSync(file, "utf8")));
  }
  return errors;
}

if (import.meta.main !== false) {
  test("wrangler configs enforce source boundaries, private cron, and named weekdays", () => {
    assert.deepEqual(checkWranglerConfigs(REPO_ROOT), []);
  });

  test("deployed entrypoints never import Williams/ANTARES, adapters/index, local.ts, or BCR", () => {
    assert.deepEqual(checkDeployBoundaries(REPO_ROOT), []);
    assert.deepEqual(checkAdapterRedistribution(REPO_ROOT), []);
    assert.ok(reachableImports(REPO_ROOT, "aws/cron.ts").has("src/adapters/nabsa.ts"), "the AWS load is covered too");
  });

  test("deployed Workers and CI workflows never mention Bedrock", (t) => {
    assert.deepEqual(checkNoBedrock(REPO_ROOT), []);
    const root = mkdtempSync(path.join(tmpdir(), "no-bedrock-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (rel, text) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), text);
    };
    write("wrangler.jsonc", '{ "main": "src/index.ts" }');
    write("src/index.ts", 'import "./note.ts";');
    write("src/note.ts", 'import "@ai-sdk/amazon-bedrock";');
    write("src/unused.ts", "bedrock");
    write("aws/cron.ts", 'import "../src/judge.ts";');
    write("src/judge.ts", "amazon.ergo");
    write(".github/workflows/eval.yml", "run: node scripts/eval.ts smoke --models amazon.ergo-1.0");
    assert.deepEqual(checkNoBedrock(root).map((e) => e.split(" ")[0]), ["src/note.ts", "src/judge.ts", ".github/workflows/eval.yml"]);
  });

  test("git tracks no raw fixtures or Williams/ANTARES derived snapshots", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: REPO_ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    assert.deepEqual(checkTrackedFixtures(tracked), []);
    assert.ok(checkTrackedFixtures(["fixtures/raw/nabsa.pdf"]).length > 0);
    assert.ok(checkTrackedFixtures(["fixtures/derived/williams_vapores_2026-12-01.json"]).length > 0);
  });

  test("stored report versions are never rewritten in src/", () => {
    assert.deepEqual(checkReportImmutability(REPO_ROOT), []);
  });

  test("CI workflows never deploy to Cloudflare or AWS, or touch production secrets", (t) => {
    assert.deepEqual(checkWorkflowDeploys(REPO_ROOT), []);
    const root = mkdtempSync(path.join(tmpdir(), "workflow-deploys-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, ".github/workflows"), { recursive: true });
    const lines = ["uses: aws-actions/configure-aws-credentials@v6", "run: aws cloudformation deploy --stack-name x", "run: npx cdk deploy", "run: npm run aws:deploy", "run: npm run check"];
    writeFileSync(path.join(root, ".github/workflows/x.yml"), lines.join("\n"));
    assert.deepEqual(checkWorkflowDeploys(root).map((e) => e.split(" ")[0]), [1, 2, 3, 4].map((n) => `.github/workflows/x.yml:${n}`));
  });

  test(".claude/skills symlink resolves to ../.agents/skills", () => {
    assert.deepEqual(checkSkillsSymlink(REPO_ROOT), []);
  });

  test("web/src/ reads /api/* only through useApi(), which clears stale data and ignores aborted responses", async () => {
    assert.deepEqual(checkWebApiUsage(REPO_ROOT), []);
    const stale = currentApiState({ path: "/api/week?group_by=terminal", data: { rows: [1] }, error: null }, "/api/week?group_by=commodity");
    assert.deepEqual(stale, { data: null, error: null, loading: true });

    const pending = [];
    const fakeFetch = (url, init) => new Promise((resolve) => pending.push({ url, signal: init.signal, resolve }));
    const updates = [];
    const cancelA = startApiRequest("/api/week?group_by=terminal", (s) => updates.push(s), fakeFetch);
    const cancelB = startApiRequest("/api/week?group_by=commodity", (s) => updates.push(s), fakeFetch);
    cancelA();
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].signal.aborted, false);
    pending[1].resolve({ ok: true, json: async () => ({ group: "commodity" }) });
    pending[0].resolve({ ok: true, json: async () => ({ group: "terminal" }) });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(updates, [{ path: "/api/week?group_by=commodity", data: { group: "commodity" }, error: null }]);
    cancelB();
  });

  test("repo-owned docs have no broken relative links or missing anchors", () => {
    assert.deepEqual(checkMarkdownLinks(REPO_ROOT), []);
  });

  test("docs/engineering.md MCP tools table stays in sync with src/mcp.ts", () => {
    assert.deepEqual(checkMcpToolsDocs(REPO_ROOT), []);
  });

  test("src/ log() calls never log secrets, tokens, headers, query strings, IPs, or tool arguments", () => {
    assert.deepEqual(checkLogFieldSafety(REPO_ROOT), []);
    assert.ok(checkLogSource("src/example.ts", 'log({ event: "request", route: req.url });').length > 0);
    assert.ok(checkLogSource("src/example.ts", 'log({ event: "tool", args: input });').length > 0);
    assert.ok(checkLogSource("src/example.ts", 'log({ event: "auth", token: t });').length > 0);
  });
}
