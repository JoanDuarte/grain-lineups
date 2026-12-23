import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ERGO, openLedger } from './bedrock.ts';

const script = new URL('./eval.ts', import.meta.url).pathname;
const CAP = 5_000_000;
const KEYS = { Version: 1, AccessKeyId: 'FAKE-KEY-ID', SecretAccessKey: 'FAKE-SECRET-VALUE', SessionToken: 'FAKE-SESSION-VALUE' };
const USAGE = { inputTokens: 100, cacheReadInputTokens: 200, cacheWriteInputTokens: 700, outputTokens: 100, totalTokens: 1100 };
const VERDICT = { is_error: false, stop_reason: 'tool_use', structured_output: { explanation: 'Every figure matches its fact.', verdict: 'correct' }, usage: { input_tokens: 1000, output_tokens: 100 }, modelUsage: { 'claude-opus-5-5': {} } };
const SMOKE = ['smoke', '--models', ERGO];
const ONE_NOTE = ['run', '--models', ERGO, '--cases', 'c223-upriver', '--reps', '1'];
const maxCost = ({ body }) => (Buffer.byteLength(body.system[0].text + body.messages[0].content[0].text) + 2000) * 1.25 + 16384 * 3;
const count = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0);

function answer({ body }) {
  const facts = [...body.messages[0].content[0].text.matchAll(/^\[(F\d+)\] (.+?)\.?$/gm)];
  const text = facts.map(([, id, fact]) => `${fact} [${id}].`).join('\n');
  return { json: { output: { message: { role: 'assistant', content: [{ reasoningContent: { redactedContent: 'RkFLRQ==' } }, { text }] } }, stopReason: 'end_turn', usage: USAGE } };
}

async function sandbox(t, respond = answer) {
  const home = mkdtempSync(join(tmpdir(), 'eval-bedrock-'));
  const at = (name) => resolvePath(home, name);
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const path = decodeURIComponent(req.url);
    const request = { path, headers: req.headers, body: JSON.parse(raw) };
    requests.push(request);
    const r = await respond(request, requests.length);
    if (r === 'hang up') return req.socket.destroy();
    res.writeHead(r.status ?? 200, { 'content-type': 'application/json', 'retry-after-ms': '0' }).end(JSON.stringify(r.json));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const db = openLedger(home);
  t.after(() => { db.close(); server.closeAllConnections(); server.close(); rmSync(home, { recursive: true, force: true }); });

  const tool = (name, sh) => { writeFileSync(at(name), `#!/bin/sh\nprintf '%s\\n' "$(echo "$*" | tr '\\n' ' ')" >> "${at(`${name}.log`)}"\n${sh}\n`); chmodSync(at(name), 0o755); };
  const login = (keys) => { writeFileSync(at('keys.json'), JSON.stringify(keys)); tool('aws', `cat "${at('keys.json')}"`); };
  login(KEYS);
  writeFileSync(at('verdict.json'), JSON.stringify(VERDICT));
  tool('claude', `cat >/dev/null; cat "${at('verdict.json')}"`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AWS_|EVAL_)/.test(k)));
  Object.assign(env, { HOME: home, PATH: `${home}:${process.env.PATH}`, EVAL_MAX_CALLS: '100', AWS_ENDPOINT_URL_BEDROCK_RUNTIME: `http://127.0.0.1:${server.address().port}` });

  return {
    requests, tool, login, db, at,
    calls: (name) => count(at(`${name}.log`)),
    seed: (micro, when = new Date().toISOString()) => db.prepare('INSERT INTO calls (at, model, micro_usd) VALUES (?, ?, ?)').run(when, ERGO, micro),
    rows: () => db.prepare('SELECT model, micro_usd FROM calls ORDER BY id').all().map((r) => ({ ...r })),
    run: (args, extra = {}, out = 'out.jsonl') => new Promise((resolve, reject) => {
      const childEnv = { ...env, ...extra };
      for (const k of Object.keys(childEnv)) if (childEnv[k] === undefined) delete childEnv[k];
      const p = spawn(process.execPath, [script, ...args, '--out', at(out), '--summary', at('summary.md')], { env: childEnv, timeout: 60_000 });
      let output = '';
      p.stdout.on('data', (d) => (output += d)); p.stderr.on('data', (d) => (output += d));
      p.on('error', reject);
      p.on('close', (status) => resolve({ status, output }));
    }),
    results: () => (existsSync(at('out.jsonl')) ? readFileSync(at('out.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

describe('eval with Ergo on Bedrock', { concurrency: 8 }, () => {
  test('the smoke of the docs passes: Ergo writes, claude -p judges, and the month is printed', async (t) => {
    const s = await sandbox(t);
    const r = await s.run(SMOKE, { EVAL_MAX_CALLS: '15' });
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /smoke eval passed: 5 of 5/);
    assert.equal(s.requests.length, 5);
    assert.equal(s.calls('claude'), 5);
    assert.match(readFileSync(s.at('claude.log'), 'utf8'), /^-p --model claude-opus-5-5 /);
    const total = s.rows().reduce((a, x) => a + x.micro_usd, 0);
    assert.match(r.output, new RegExp(`5 calls, at most \\$${(total / 1e6).toFixed(4)} of \\$5\\.0000`));
    assert.doesNotMatch(r.output, /warning/i);
    assert.equal(readFileSync(s.at('aws.log'), 'utf8').split('\n')[0].trimEnd(), 'configure export-credentials --profile grain-lineups-eval --format process');
  });

  test('the request goes to Converse on the global profile, with an output limit and no setting Ergo rejects', async (t) => {
    const s = await sandbox(t);
    await s.run(ONE_NOTE);
    const [{ path, body, headers }] = s.requests;
    assert.equal(path, '/model/global.amazon.ergo-1.0/converse');
    assert.deepEqual(body.inferenceConfig, { maxTokens: 16384 });
    assert.deepEqual(Object.keys(body).sort(), ['inferenceConfig', 'messages', 'system']);
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 .*FAKE-KEY-ID\/\d+\/us-east-1\/bedrock/);
    assert.equal(headers['x-amz-security-token'], KEYS.SessionToken);
  });

  test('every call counts at its maximum, also after a cheap reply', async (t) => {
    const s = await sandbox(t);
    await s.run(ONE_NOTE);
    const [{ micro_usd }] = s.rows();
    assert.ok(micro_usd >= maxCost(s.requests[0]), `${micro_usd} is under the worst case`);
    assert.ok(micro_usd < 80_000, `${micro_usd} is far over the worst case`);
  });

  test('the report puts Ergo in the same table, at its public price', async (t) => {
    const s = await sandbox(t);
    await s.run(ONE_NOTE);
    const r = await s.run(['report']);
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /\| amazon\.ergo-1\.0 \| 1 \| 1 \| 100% .*\| 1000 \/ 100 \| \$0\.00130 \|/);
  });

  test('a writer reply cut at the output limit is set apart', async (t) => {
    const s = await sandbox(t, (q) => { const r = answer(q); r.json.stopReason = 'max_tokens'; return r; });
    await s.run(ONE_NOTE);
    assert.deepEqual(s.results().map((r) => [r.outcome, r.error]), [['cut_short', 'the writer stopped with max_tokens']]);
  });

  test('a call that could pass the cap is not sent, and one that fits is', async (t) => {
    const s = await sandbox(t);
    s.seed(CAP - 50_000);
    const full = await s.run(ONE_NOTE);
    assert.equal(full.status, 2);
    assert.match(full.output, /spend cap reached/);
    assert.match(full.output, /Bedrock in \d{4}-\d\d/);
    assert.equal(s.requests.length, 0);
    assert.equal(s.rows().length, 1);
    assert.deepEqual(s.results(), []);

    s.db.exec(`UPDATE calls SET micro_usd = ${CAP - 300_000}`);
    const fits = await s.run(ONE_NOTE);
    assert.equal(fits.status, 0, fits.output);
    assert.equal(s.requests.length, 1);
    assert.deepEqual(s.results().map((r) => r.outcome), ['correct']);
  });

  test('two processes at once cannot pass the cap', async (t) => {
    const s = await sandbox(t, () => ({ status: 500, json: {} }));
    s.seed(CAP - 100_000);
    const runs = await Promise.all(['a.jsonl', 'b.jsonl'].map((out) => s.run(SMOKE, {}, out)));
    for (const r of runs) assert.match(r.output, /spend cap reached/);
    assert.equal(s.requests.length, 1);
    assert.ok(s.rows().reduce((a, r) => a + r.micro_usd, 0) <= CAP);
  });

  for (const [what, taken, sent] of [['fills the cap', CAP, 0], ['leaves room', 0, 1]]) {
    test(`a process waits for another one's reservation, which ${what}`, async (t) => {
      const s = await sandbox(t);
      s.db.exec('BEGIN IMMEDIATE');
      const run = s.run(ONE_NOTE);
      while (!s.calls('aws')) await sleep(20);
      await sleep(1000);
      assert.equal(s.requests.length, 0, 'sent a request while the ledger was locked');
      s.seed(taken);
      s.db.exec('COMMIT');
      const r = await run;
      assert.equal(s.requests.length, sent, r.output);
      assert.equal(/spend cap reached/.test(r.output), sent === 0);
    });
  }

  test('a new month starts from zero', async (t) => {
    const s = await sandbox(t);
    const now = new Date();
    s.seed(CAP, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999)).toISOString());
    const r = await s.run(ONE_NOTE);
    assert.equal(r.status, 0, r.output);
    assert.equal(s.requests.length, 1);
    s.seed(CAP, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString());
    assert.match((await s.run(SMOKE)).output, /spend cap reached/);
    assert.equal(s.requests.length, 1);
  });

  test('a request AWS rejects gives its reservation back and stores no account number', async (t) => {
    const s = await sandbox(t, () => ({ status: 403, json: { message: 'User: arn:aws:iam::123456789012:user/x is not authorized' } }));
    await s.run(ONE_NOTE);
    assert.equal(s.requests.length, 1);
    assert.deepEqual(s.rows(), []);
    assert.match(s.results()[0].error, /is not authorized/);
    assert.doesNotMatch(JSON.stringify(s.results()), /123456789012/);
  });

  for (const [what, reply, sent] of [
    ['500', () => ({ status: 500, json: {} }), 3],
    ['408, a model timeout', () => ({ status: 408, json: {} }), 3],
    ['424, a model error', () => ({ status: 424, json: {} }), 1],
    ['a dropped connection', () => 'hang up', 3],
    ['a reply without usage', (q) => ({ json: { ...answer(q).json, usage: undefined } }), 1],
  ]) {
    test(`${what} keeps the full reservation of each attempt`, async (t) => {
      const s = await sandbox(t, reply);
      await s.run(ONE_NOTE);
      assert.equal(s.requests.length, sent);
      assert.equal(s.rows().length, sent);
      for (const r of s.rows()) assert.ok(r.micro_usd >= maxCost(s.requests[0]), `${r.micro_usd} is under the worst case`);
    });
  }

  test('a cap reached on a retry stops the run instead of storing an error', async (t) => {
    const s = await sandbox(t, () => ({ status: 500, json: {} }));
    s.seed(CAP - 100_000);
    const r = await s.run(ONE_NOTE);
    assert.equal(r.status, 2);
    assert.match(r.output, /spend cap reached/);
    assert.equal(s.requests.length, 1);
    assert.deepEqual(s.results(), []);
  });

  test('long-lived keys and a missing login are refused without printing them', async (t) => {
    const s = await sandbox(t);
    s.login({ ...KEYS, SessionToken: undefined });
    const longLived = await s.run(ONE_NOTE);
    s.tool('aws', `echo '${KEYS.SecretAccessKey}'; echo '${KEYS.SecretAccessKey}' >&2; exit 1`);
    const noLogin = await s.run(ONE_NOTE);
    for (const r of [longLived, noLogin]) {
      assert.equal(r.status, 2);
      assert.match(r.output, /aws login --profile grain-lineups-eval/);
      assert.doesNotMatch(r.output, /FAKE-/);
    }
    assert.equal(s.requests.length, 0);
    assert.deepEqual(s.rows(), []);
  });

  for (const [what, args, env, error] of [
    ['a bearer token', SMOKE, { AWS_BEARER_TOKEN_BEDROCK: 'FAKE-BEARER' }, /AWS_BEARER_TOKEN_BEDROCK is set/],
    ['no EVAL_MAX_CALLS', SMOKE, { EVAL_MAX_CALLS: undefined }, /EVAL_MAX_CALLS must be a positive whole number/],
  ]) {
    test(`${what} is refused before any call`, async (t) => {
      const s = await sandbox(t);
      s.tool('aws', 'exit 1');
      const r = await s.run(args, env);
      assert.equal(r.status, 2);
      assert.match(r.output, error);
      assert.doesNotMatch(r.output, /FAKE-/);
      assert.equal(s.calls('aws') + s.requests.length, 0);
    });
  }

  test('EVAL_MAX_CALLS and EVAL_LEDGER count the calls to Ergo and to the judge', async (t) => {
    const s = await sandbox(t);
    const alone = await s.run(SMOKE, { EVAL_MAX_CALLS: '3' });
    assert.match(alone.output, /call cap reached: 3 calls/);
    assert.equal(s.requests.length + s.calls('claude'), 3);
    const ledger = s.at('shared.jsonl');
    writeFileSync(ledger, '{}\n{}\n');
    const shared = await s.run(SMOKE, { EVAL_MAX_CALLS: '3', EVAL_LEDGER: ledger });
    assert.match(shared.output, /call cap reached: 3 calls in/);
    assert.equal(s.requests.length + s.calls('claude'), 4);
    assert.equal(count(ledger), 3);
  });

  test('without Ergo the eval uses claude -p and never AWS', async (t) => {
    const s = await sandbox(t);
    await s.run(['run', '--cases', 'c223-upriver', '--reps', '1']);
    assert.equal(s.calls('claude'), 1);
    assert.equal(s.calls('aws') + s.requests.length, 0);
    assert.deepEqual(s.rows(), []);
  });
});
