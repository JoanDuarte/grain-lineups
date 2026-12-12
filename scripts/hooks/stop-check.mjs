#!/usr/bin/env node
// Stop hook: lint and typecheck must pass before the agent finishes (not the tests or the eval: too slow).
// First stop with a failure: exit 2, the failing check on stderr, so the agent fixes it.
// Second stop in a row (stop_hook_active): checked first, before any check runs, so it can never loop.
import { spawnSync } from 'node:child_process';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;
let input = {};
try { input = JSON.parse(raw); } catch { /* run the checks anyway */ }

if (input.stop_hook_active) {
  process.stdout.write(JSON.stringify({ systemMessage: 'Stop hook: lint or typecheck failed on the last stop (the agent was told which). Ending without running them again; tell the user.' }));
  process.exit(0);
}

const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const failures = [];
for (const name of ['lint', 'typecheck']) {
  const r = spawnSync('npm', ['run', name, '--silent'], { cwd, encoding: 'utf8', timeout: 120_000 });
  if (r.status !== 0) {
    const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`.trim();
    failures.push(`npm run ${name} fails:\n${out.split('\n').slice(-20).join('\n')}`);
  }
}
if (failures.length === 0) process.exit(0);
process.stderr.write(`Fix these before you finish (scripts/hooks/stop-check.mjs):\n\n${failures.join('\n\n')}\n`);
process.exit(2);
