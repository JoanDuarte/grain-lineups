#!/usr/bin/env node
// PreToolUse(Bash|mcp__.*): what an agent must never do here. Denies with exit 2 and the reason on stderr.
// Reads the hook JSON on stdin. Unreadable input is denied too.
import { execFileSync } from 'node:child_process';

const MAIN = /^(?:main|master)$/;
const MCP_DENY = /deploy|delete|apply|submit|buy/i;

// Split a shell line into simple commands; drop quotes, leading env assignments and `sudo`.
export function segments(command) {
  return command
    .replace(/["'`]/g, ' ')
    .split(/&&|\|\||[;|\n&()]/)
    .map((s) => s.trim().replace(/^(?:\w+=\S*\s+)*(?:sudo\s+|command\s+|exec\s+)*/, ''))
    .filter(Boolean);
}

// `git push` arguments: is it forced, and does it land on main/master?
function checkPush(args, branch) {
  const flags = args.filter((a) => a.startsWith('-'));
  const [, ...refspecs] = args.filter((a) => !a.startsWith('-'));
  const forced = refspecs.some((r) => r.startsWith('+')) ||
    flags.some((f) => f === '--force' || /^-[a-zA-Z]*f/.test(f));
  if (forced) return 'No force push from an agent (--force-with-lease is allowed on a non-main branch).';
  if (flags.some((f) => f === '--all' || f === '--mirror')) return 'No `git push --all/--mirror`: it pushes main.';
  const targets = refspecs.length ? refspecs.map((r) => r.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, ''))
    : [branch];
  if (targets.some((t) => MAIN.test(t) || (t === 'HEAD' && MAIN.test(branch)))) {
    return 'Never push to main/master: open a pull request from a branch.';
  }
  return null;
}

export function decide(input, branch = '') {
  const tool = input.tool_name ?? '';
  if (tool.startsWith('mcp__')) {
    return MCP_DENY.test(tool) ? `MCP tool ${tool} can deploy, delete, apply, submit or buy: that needs a person's yes.` : null;
  }
  if (tool !== 'Bash') return null;
  const command = input.tool_input?.command ?? '';
  if (/(?:^|[\s"'])--no-verify\b/.test(command)) return 'Do not skip git hooks (--no-verify).';
  for (const seg of segments(command)) {
    // `git commit -n` is the short form of the flag above (on push, -n means dry run).
    if (/(?:^|[\s/])git\s+(?:.*\s)?commit\s+(?:.*\s)?-[a-zA-Z]*n[a-zA-Z]*(?:\s|$)/.test(seg)) return 'Do not skip git hooks (git commit -n).';
    if (/(?:^|[\s/])wrangler(?:@\S*)?\s+(?:.*\s)?(?:deploy|publish|secret)\b/.test(seg)) {
      return 'Production: `wrangler deploy/publish/secret` needs a person\'s yes, every time.';
    }
    if (/^(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:deploy|cron:deploy)\b/.test(seg)) {
      return 'Production: `npm run deploy` / `cron:deploy` runs wrangler deploy and needs a person\'s yes, every time.';
    }
    // `git [-C dir | -c k=v | --opt] push <args>`, also inside `bash -c "..."`.
    const push = seg.match(/(?:^|[\s/])git(?:\s+(?:-C|-c)\s+\S+|\s+--[\w-]+(?:=\S+)?)*\s+push\b(.*)$/);
    if (push) {
      const reason = checkPush(push[1].split(/\s+/).filter(Boolean), branch);
      if (reason) return reason;
    }
  }
  return null;
}

function currentBranch(cwd) {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.stderr.write('guard.mjs: could not read the hook input, so the tool call is refused.\n');
    process.exit(2);
  }
  const reason = decide(input, currentBranch(input.cwd || process.cwd()));
  if (reason) {
    process.stderr.write(`Blocked by scripts/hooks/guard.mjs: ${reason}\n`);
    process.exit(2);
  }
  process.exit(0);
}
