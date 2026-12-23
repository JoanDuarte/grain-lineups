import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decide } from './guard.mjs';

const bash = (command, cwd = '/repo') => ({ tool_name: 'Bash', tool_input: { command }, cwd });

test('denied', () => {
  const cases = [
    'npx wrangler delete',
    'npm run -s deploy',
    'npm run --silent cron:deploy',
    'npm -s run deploy',
    'npm run-script deploy',
    'yarn deploy',
    'node --run deploy',
    'node --run=cron:deploy',
    'npx wrangler deploy',
    'wrangler publish',
    'npx wrangler secret put OIDC_CLIENT_SECRET',
    'npx wrangler deploy -c wrangler.cron.jsonc --dry-run',
    'npx wrangler d1 migrations apply DB --remote',
    'npx wrangler d1 execute grain_lineups --remote --command "DELETE FROM rows"',
    'npm run deploy',
    'npm run cron:deploy',
    'bash -c "npm run deploy"',
    'env X=1 npm run deploy',
    'npm test && npx wrangler deploy',
    'npx wrangler \\\n  deploy',
    '\\wrangler deploy',
    'bun run deploy',
    'npm --prefix . run deploy',
    'npx wrangler kv key put k v --binding SESSIONS --remote',
    'npx wrangler r2 object put grain-lineups-raw/x --file x --remote',
    'npx wrangler rollback',
    'npx wrangler rollback 1a2b3c -c wrangler.cron.jsonc',
    'npx wrangler d1 time-travel restore grain_lineups --timestamp 2026-12-01T00:00:00Z',
    'npx wrangler r2 bucket create grain-lineups-raw',
    'npx wrangler r2 bucket lifecycle add grain-lineups-raw',
    'npx wrangler kv namespace rename OAUTH_KV x',
    'npx wrangler kv namespace create OAUTH_KV',
    'gh pr merge 11 --squash',
    'gh pr merge',
    'cd sub && gh pr merge 11',
    'gh -R JoanDuarte/grain-lineups pr merge 11',
    'gh pr -R owner/x merge 3',
    'gh --repo=x pr merge 3',
    'gh pr --repo x merge 3',
    'gh --repo x pr --squash merge 3',
    'gh -R o/x --repo o/y pr merge 3',
    'gh pr -R o/x -R o/x merge 3',
    'gh pr -R o/x --body done merge 3',
    'gh pr --repo o/x -t title merge',
    'gh pr -R=o/x merge 3',
    'gh -Ro/x pr merge 3',
    'gh pr --repo=o/x merge 3',
    'gh pr --squash --admin merge 3',
    '/usr/local/bin/gh pr merge 3',
    'sudo gh pr merge 3',
    'GH_TOKEN=x gh pr merge 3',
    'gh\tpr\tmerge 3',
    'echo y | gh pr merge 3',
    'gh pr "merge" 3',
    'gh api -X PUT repos/JoanDuarte/grain-lineups/pulls/11/merge',
    'gh api --method=PUT /repos/JoanDuarte/grain-lineups/pulls/11/merge -f merge_method=squash',
    'gh api repos/{owner}/{repo}/pulls/11/merge -X PUT',
    'gh api repos/JoanDuarte/grain-lineups/pulls/11/merge',
    'gh api graphql -f query="mutation { mergePullRequest(input: {pullRequestId: \\"x\\"}) { clientMutationId } }"',
    'gh api graphql -f query=@q.graphql -F x=enablePullRequestAutoMerge',
    'curl -X PUT -H "Authorization: token $T" https://api.github.com/repos/JoanDuarte/grain-lineups/pulls/11/merge',
  ];
  for (const command of cases) assert.ok(decide(bash(command)), `should deny: ${command}`);
  for (const name of ['mcp__plugin_cloudflare_cloudflare__execute', 'mcp__plugin_cloudflare_cloudflare__d1_database_query',
    'mcp__plugin_cloudflare_cloudflare__kv_namespace_update', 'mcp__plugin_cloudflare_cloudflare__worker_put',
    'mcp__plugin_cloudflare_cloudflare__secret_put', 'mcp__cloudflare__workers_get_and_update'])
    assert.ok(decide({ tool_name: name, tool_input: {} }), `should deny: ${name}`);
  assert.match(decide(bash('npm run deploy')), /--body-file/, 'deny message carries the hint');
});

test('AWS: everything that is not a known read is denied', () => {
  for (const command of [
    'aws cloudformation deploy --stack-name grain-lineups-carga --template-file t.yml',
    'aws cloudformation deploy --no-execute-changeset --stack-name x --template-file t.yml',
    'aws --profile grain-lineups-deploy --region us-east-1 cloudformation execute-change-set --change-set-name x',
    'aws cloudformation create-change-set --stack-name x',
    'aws cloudformation delete-stack --stack-name x',
    'aws lambda update-function-code --function-name grain-lineups-cron --zip-file fileb://x.zip',
    'aws lambda invoke --function-name grain-lineups-cron out.json',
    'aws s3 sync web/dist s3://x', 'aws s3 cp a s3://x/a', 'aws s3 rm s3://x --recursive', 'aws s3api put-object --bucket x --key y',
    'aws iam attach-user-policy --user-name x --policy-arn y', 'aws iam create-access-key --user-name x',
    'aws scheduler create-schedule --name x', 'aws ssm put-parameter --name x --value y',
    'aws budgets delete-budget --account-id 1 --budget-name x',
    'aws bedrock-runtime converse --model-id global.amazon.ergo-1.0',
    'aws some-new-service launch-thing',
    'AWS_PROFILE=grain-admin aws s3 mb s3://x', 'env AWS_PROFILE=x aws s3 mb s3://x', '/opt/homebrew/bin/aws s3 mb s3://x',
    'bash -c "aws s3 mb s3://x"', 'npm test && aws s3 mb s3://x', 'echo x | xargs -n1 aws s3 rm', 'aws \\\n  s3 mb s3://x', '\\aws s3 mb s3://x',
    'find . -name x -exec aws s3 cp {} s3://x +',
    'sam deploy --guided', 'sam sync --watch', 'npx cdk deploy', 'npx aws-cdk@2 deploy --all', 'cdk destroy', 'cdk bootstrap',
    'terraform apply -auto-approve', 'terraform -chdir=infra destroy', 'tofu apply', 'pulumi up', 'npx sst deploy', 'npx serverless deploy',
    'npm run aws:deploy', 'npm run deploy:aws', 'npm run -s aws:deploy', 'yarn aws:deploy', 'node --run=aws:deploy', 'node --run aws:deploy',
  ]) assert.ok(decide(bash(command)), `should deny: ${command}`);
  for (const name of ['mcp__aws-mcp__aws___call_aws', 'mcp__aws-mcp__aws___run_script', 'mcp__plugin_aws_core__call_aws'])
    assert.ok(decide({ tool_name: name, tool_input: {} }), `should deny: ${name}`);
});

test('AWS: reads, signing in and out, and text that mentions it are allowed', () => {
  for (const command of [
    'aws --version', 'aws help', 'aws s3 help', 'aws login --profile grain-lineups-eval', 'aws logout --profile grain-lineups-deploy',
    'aws configure list-profiles', 'aws configure export-credentials --profile grain-lineups-eval',
    'aws sts get-caller-identity --profile grain-lineups-eval', 'aws --region us-east-1 cloudformation describe-stacks',
    'aws cloudformation validate-template --template-body file://t.yml', 'aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY',
    'aws s3 ls', 'aws logs tail /aws/lambda/grain-lineups-cron', 'aws lambda list-functions --output json',
    'grep -rn aws docs scripts', 'gh repo view aws/aws-cdk', 'git log --grep aws docs scripts', 'ls docs/aws x', 'cdk synth', 'npx cdk diff',
    'sam build', 'sam validate --lint', 'terraform plan', 'node scripts/eval.ts report', 'npm test', 'git switch -c feature/deploy',
  ]) assert.equal(decide(bash(command)), null, `should allow: ${command}`);
  for (const name of ['mcp__aws-mcp__aws___search_documentation', 'mcp__aws-mcp__aws___read_documentation', 'mcp__laws__write_note'])
    assert.equal(decide({ tool_name: name, tool_input: {} }), null, `should allow: ${name}`);
});

test('allowed', () => {
  const cases = [
    'git status',
    'git push -u origin feature',
    'npx wrangler deployments list',
    'npx wrangler dev src/local.ts',
    'npx wrangler d1 migrations apply DB --local',
    'npx wrangler d1 execute grain_lineups --local --file x.sql',
    'rm -f x && tail -f log',
    'npm run check',
    'npm run -s check',
    'node --run check',
    'npx wrangler deployments list && npx wrangler whoami',
    'npx wrangler kv key list --binding SESSIONS --local',
    'bun run check',
    'npm --prefix . run check',
    'npm run check -- --reporter deployment',
    'npx wrangler d1 time-travel info grain_lineups',
    'npx wrangler r2 bucket list',
    'npx wrangler kv namespace list',
    'gh pr view 11 --json mergeable,mergeStateStatus',
    'gh pr list --state merged',
    'gh pr view 3 --repo x',
    'gh pr list --repo x',
    'gh -R x pr view 3',
    'gh pr --repo x list --search merge',
    'gh pr list --search merge',
    'gh pr list -S merge',
    'gh pr list --label merge',
    'gh -R o/x pr list --search merge',
    'gh pr view merge',
    'gh pr checks merge',
    'gh pr create --title merge --body-file b',
    'gh pr create -t merge -F b',
    'gh pr create --title "merge fix" --body-file b',
    'gh pr comment --body merge 3',
    'gh pr comment 3 --body-file b',
    'gh pr view 12 --json mergeable',
    'gh pr list --search "is:open merge"',
    'gh pr edit 3 --add-label merge',
    'gh pr create --title "Fix the merge of cargo rows" --body-file body.md',
    'gh api repos/JoanDuarte/grain-lineups/pulls/11',
  ];
  for (const command of cases) assert.equal(decide(bash(command)), null, `should allow: ${command}`);
  assert.equal(decide({ tool_name: 'mcp__claude_ai_Gmail__send_message', tool_input: {} }), null);
  for (const name of ['search', 'list_workers', 'workers_list', 'kv_namespace_get', 'r2_bucket_get', 'd1_databases_list',
    'search_cloudflare_documentation', 'docs_query', 'describe_worker', 'read_logs'])
    assert.equal(decide({ tool_name: `mcp__plugin_cloudflare_cloudflare__${name}`, tool_input: {} }), null, `should allow: ${name}`);
  assert.equal(decide({ tool_name: 'Read', tool_input: {} }), null);
});

test('the hook command denies, allows, and fails closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'guard check '));
  const hook = JSON.parse(readFileSync(new URL('../../.claude/settings.json', import.meta.url), 'utf8'))
    .hooks.PreToolUse[0].hooks[0].command;
  const run = (dir, command) => spawnSync('bash', ['-c', hook],
    { input: JSON.stringify(bash(command, dir)), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  try {
    const repo = join(root, 'repo with space');
    cpSync(new URL('.', import.meta.url).pathname, join(repo, 'scripts/hooks'), { recursive: true });
    symlinkSync(repo, join(root, 'link'));
    for (const dir of [repo, join(root, 'link')]) {
      const denied = run(dir, 'npm run deploy');
      assert.equal(denied.status, 2, `deny from ${dir}: ${denied.stderr}`);
      assert.match(denied.stderr, /Blocked by scripts\/hooks\/guard\.mjs/);
      assert.equal(run(dir, 'git status').status, 0, `allow from ${dir}`);
    }
    const missing = join(root, 'missing');
    assert.equal(run(missing, 'git status').status, 2, 'blocks when guard.mjs is missing');
    writeFileSync(join(repo, 'scripts/hooks/guard.mjs'), 'process.exit(1)');
    assert.equal(run(repo, 'git status').status, 2, 'blocks when guard.mjs is broken');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
