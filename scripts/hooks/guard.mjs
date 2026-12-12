#!/usr/bin/env node
// PreToolUse(Bash|mcp__.*): local commands that reach production, and merging a PR. wrangler is logged in on the machine, so these
// would deploy, and they have too many spellings for a deny rule. Denies with exit 2 and the reason on stderr.
// Reads the hook JSON on stdin. Unreadable input is denied too.

// Cloudflare's MCP server (mcp__plugin_cloudflare_cloudflare__*, or mcp__cloudflare__*) can write production through
// tools with any name (execute, d1_database_query, worker_put...). There only reads are allowed.
const CLOUDFLARE_SERVER = /cloudflare/i;
const READ_WORDS = new Set(['list', 'get', 'search', 'read', 'describe']);
const WRITE_WORDS = /^(?:put|post|patch|update|create|add|set|write|upload|edit|execute|exec|run|delete|remove|purge|deploy|apply|migrate|rollback|send|trash|submit|buy)$/;
function cloudflareReads(tool) {
  const words = tool.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const reads = words.some((w) => READ_WORDS.has(w)) || (words.includes('docs') && words.includes('query'));
  return reads && !words.some((w) => WRITE_WORDS.test(w));
}
const HINT = ' If you only mention this text (a commit message, a PR body, a search), pass it through a file: `git commit -F`, `gh pr create --body-file`.';

// Split a shell line into simple commands; drop quotes, leading env assignments and `sudo`.
export function segments(command) {
  return command
    .replace(/["'`]/g, ' ')
    .split(/&&|\|\||[;|\n&()]/)
    .map((s) => s.trim().replace(/^(?:\w+=\S*\s+)*(?:sudo\s+|command\s+|exec\s+)*/, ''))
    .filter(Boolean);
}

// gh flags that take a value as the next word. Written as `--flag=value` (or `-Rvalue`) they are one word.
const GH_VALUED = new Set(['-R', '--repo', '--hostname', '-t', '--title', '-b', '--body', '-F', '--body-file', '-B', '--base',
  '-H', '--head', '-s', '--search', '-S', '-l', '--label', '-a', '--assignee', '-m', '--milestone', '-A', '--author',
  '--state', '-L', '--limit', '-q', '--jq', '-T', '--template', '--json']);

// `gh ... pr ... merge`, with flags anywhere: drop every flag (and the value of a flag in GH_VALUED), then the first two
// words left must be `pr merge`. So `gh -R o/x --repo o/y pr merge 3` is a merge and `gh pr list --search merge` is not.
// Accepted limit: a valued flag missing from GH_VALUED, placed before `merge`, leaves its value in the way
// (`gh pr --unknown v merge` passes). Add the flag to the set when one turns up.
export function ghPrMerge(seg) {
  const words = seg.split(/\s+/).filter(Boolean);
  const gh = words.findIndex((w) => /(?:^|\/)gh$/.test(w));
  if (gh < 0) return false;
  const rest = [];
  for (let i = gh + 1; i < words.length; i++) {
    const w = words[i];
    if (!w.startsWith('-')) rest.push(w);
    else if (!w.includes('=') && GH_VALUED.has(w)) i++;
  }
  return rest[0] === 'pr' && rest[1] === 'merge';
}

function rule(raw) {
  // A command split over lines with a trailing backslash is one command; a leading backslash skips aliases.
  const command = raw.replace(/\\\r?\n/g, ' ').replace(/(^|[\s;&|(])\\(?=[a-zA-Z])/g, '$1');
  for (const seg of segments(command)) {
    if (/(?:^|[\s/])wrangler(?:@\S*)?\s+(?:.*\s)?(?:deploy|publish|secret|delete|rollback)\b/.test(seg)) {
      return 'Production: `wrangler deploy/publish/secret/delete/rollback` needs a person\'s yes, every time.';
    }
    // These act on Cloudflare whatever the flags: D1 time travel, R2 buckets, KV namespaces.
    if (/(?:^|[\s/])wrangler(?:@\S*)?\s+(?:.*\s)?(?:d1\s+time-travel|r2\s+bucket|kv(?::|\s+)namespace)\s+(?:.*\s)?(?:restore|create|update|set|add|remove|rename|put|enable|disable)\b/.test(seg)) {
      return 'Production: this wrangler command changes a production database, bucket or namespace and needs a person\'s yes, every time.';
    }
    if (/(?:^|[\s/])wrangler(?:@\S*)?\s+(?:.*\s)?d1\s+(?:migrations\s+apply|execute)\b(?=.*\s--remote\b)/.test(seg)) {
      return 'Production: `wrangler d1 ... --remote` writes the production database and needs a person\'s yes, every time.';
    }
    if (/(?:^|[\s/])wrangler(?:@\S*)?\s+(?:.*\s)?(?:kv(?::\w+)?|r2)\s(?=.*\s--remote\b)/.test(seg)) {
      return 'Production: `wrangler kv/r2 ... --remote` touches production storage and needs a person\'s yes, every time.';
    }
    if (/(?:^|[\s/])(?:(?:npm|pnpm|yarn|bun)(?:\s+-\S+)*(?:\s+(?:run|run-script|rum|urn))?|node(?:\s+-\S+)*\s+--run(?==))(?:\s+-\S+)*[\s=]+(?:deploy|cron:deploy)\b/.test(seg) ||
        /(?:^|[\s/])(?:npm|pnpm|yarn|bun)\s(?:.*\s)?(?:run|run-script|rum|urn)\s+(?:.*\s)?(?:deploy|cron:deploy)(?:\s|$)/.test(seg) ||
        /(?:^|[\s/])node(?:\s+-\S+)*\s+--run\s+(?:-\S+\s+)*(?:deploy|cron:deploy)\b/.test(seg)) {
      return 'Production: `npm run deploy` / `cron:deploy` runs wrangler deploy and needs a person\'s yes, every time.';
    }
    // Merging: `gh pr merge`, or the API (REST pulls/<n>/merge, GraphQL mergePullRequest / enablePullRequestAutoMerge).
    if (ghPrMerge(seg) ||
        /(?:^|[\s/])gh\s+(?:.*\s)?api\b.*(?:pulls\/[^/\s]+\/merge\b|mergePullRequest|enablePullRequestAutoMerge)/i.test(seg) ||
        /(?:^|[\s/])curl\b.*api\.github\.com\/repos\/.*\/pulls\/[^/\s]+\/merge\b/.test(seg)) {
      return 'Agents never merge: a person merges in GitHub.';
    }
  }
  return null;
}

export function decide(input) {
  const tool = input.tool_name ?? '';
  if (tool.startsWith('mcp__')) {
    const [, server = '', ...rest] = tool.split('__');
    if (!CLOUDFLARE_SERVER.test(server)) return null;
    return cloudflareReads(rest.join('__')) ? null : `Cloudflare MCP tool ${tool} is not a read (list, get, search, read, describe, docs): writes to Cloudflare need a person's yes.`;
  }
  if (tool !== 'Bash') return null;
  const reason = rule(input.tool_input?.command ?? '');
  return reason && reason + HINT;
}

// Run unless imported. `!== false`, not a path comparison: a path with a space or a symlink must never skip the check.
if (import.meta.main !== false) {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.stderr.write('guard.mjs: could not read the hook input, so the tool call is refused.\n');
    process.exit(2);
  }
  const reason = decide(input);
  if (reason) {
    process.stderr.write(`Blocked by scripts/hooks/guard.mjs: ${reason}\n`);
    process.exit(2);
  }
  process.exit(0);
}
