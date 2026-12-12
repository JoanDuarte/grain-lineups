// node --test scripts/eval.check.mjs (part of `npm run check`). The eval spends the Claude subscription: it must not
// start without a call cap, and must not pass the cap. `claude` is a stub here that only counts its calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('./eval.ts', import.meta.url).pathname;

function run(args, cap) {
  const dir = mkdtempSync(join(tmpdir(), 'eval-cap-'));
  const calls = join(dir, 'calls');
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\necho call >> "${calls}"\nexit 1\n`);
  chmodSync(join(dir, 'claude'), 0o755);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
  delete env.EVAL_MAX_CALLS;
  delete env.EVAL_LEDGER;
  if (cap !== undefined) env.EVAL_MAX_CALLS = cap;
  const r = spawnSync(process.execPath, [script, ...args, '--out', join(dir, 'runs.jsonl'), '--summary', join(dir, 'summary.md')],
    { env, encoding: 'utf8', timeout: 120_000 });
  const n = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0;
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, stderr: r.stderr, calls: n };
}

test('run, smoke and calibrate refuse to start without a positive call cap', () => {
  for (const cmd of ['smoke', 'run', 'calibrate']) {
    for (const cap of [undefined, '', '0', '-3', '2.5', 'abc']) {
      const r = run([cmd], cap);
      assert.notEqual(r.status, 0, `${cmd} with EVAL_MAX_CALLS=${cap} must exit non-zero`);
      assert.match(r.stderr, /EVAL_MAX_CALLS must be a positive whole number/, `${cmd} with EVAL_MAX_CALLS=${cap}`);
      assert.equal(r.calls, 0, `${cmd} with EVAL_MAX_CALLS=${cap} called the model`);
    }
  }
});

test('with a cap and no ledger, the job starts and stops at the cap', () => {
  const r = run(['smoke'], '2');
  assert.ok(r.calls > 0, 'smoke did not start');
  assert.ok(r.calls <= 2, `smoke made ${r.calls} calls with a cap of 2`);
});

test('report calls no model and needs no cap', () => {
  const r = run(['report']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls, 0);
});
