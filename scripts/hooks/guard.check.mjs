// node --test scripts/hooks/guard.check.mjs (part of `npm run check`). Not *.test.*: vitest would run it inside workerd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from './guard.mjs';

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('denied', () => {
  const cases = [
    ['git push origin main', 'feature'],
    ['git push origin HEAD:main', 'feature'],
    ['git push origin feature:refs/heads/master', 'feature'],
    ['git push', 'main'],
    ['git push origin HEAD', 'main'],
    ['git -C . push origin main', 'feature'],
    ['git push --force origin feature', 'feature'],
    ['git push -f origin feature', 'feature'],
    ['git push -uf origin feature', 'feature'],
    ['git push origin +feature', 'feature'],
    ['git push --force-with-lease origin main', 'feature'],
    ['git push --force-with-lease', 'main'],
    ['git push --mirror origin', 'feature'],
    ['git commit --no-verify -m x', 'feature'],
    ['git push --no-verify origin feature', 'feature'],
    ['git commit -n -m x', 'feature'],
    ['git commit -anm x', 'feature'],
    ['npx wrangler deploy', 'feature'],
    ['wrangler publish', 'feature'],
    ['npx wrangler secret put OIDC_CLIENT_SECRET', 'feature'],
    ['npx wrangler deploy -c wrangler.cron.jsonc --dry-run', 'feature'],
    ['npm run deploy', 'feature'],
    ['npm run cron:deploy', 'feature'],
    ['npm test && npx wrangler deploy', 'feature'],
    ['bash -c "git push origin main"', 'feature'],
  ];
  for (const [command, branch] of cases) assert.ok(decide(bash(command), branch), `should deny: ${command} on ${branch}`);
  for (const name of ['mcp__cf__workers_deploy', 'mcp__x__delete_artifact', 'mcp__plugin_y__apply_migration', 'mcp__z__submit_form', 'mcp__s__buy'])
    assert.ok(decide({ tool_name: name, tool_input: {} }), `should deny: ${name}`);
});

test('allowed', () => {
  const cases = [
    'git status',
    'git push -u origin feature',
    'git push --force-with-lease origin feature',
    'git push --force-with-lease --force-if-includes origin feature',
    'git push -n origin feature',
    'git commit -m "fix: n"',
    'git push',
    'npx wrangler deployments list',
    'npx wrangler dev src/local.ts',
    'rm -f x && tail -f log',
    'npm run check',
  ];
  for (const command of cases) assert.equal(decide(bash(command), 'feature'), null, `should allow: ${command}`);
  assert.equal(decide({ tool_name: 'mcp__x__list_artifacts', tool_input: {} }), null);
  assert.equal(decide({ tool_name: 'Read', tool_input: {} }), null);
});
