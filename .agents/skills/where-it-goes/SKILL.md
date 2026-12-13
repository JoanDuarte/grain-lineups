---
name: where-it-goes
description: >-
  Decides where a rule, a correction or a repeated task should live (code, test or
  lint, GitHub protection, permission deny, hook, script, skill, or one line of text)
  before anyone writes it down. Use it when someone says "write this down", "remember
  this rule", "don't let this happen again", "add a rule to AGENTS.md", "make sure
  agents never do X" (in Spanish: "anotá esta regla", "que no vuelva a pasar",
  "agregá una regla"); when the same correction is given a second time; and always
  before adding a rule to an AGENTS.md or CLAUDE.md. Not for saving a fact (a date, a
  link, a decision): that is not a rule. Once the piece is chosen, writing a skill,
  hook, subagent or AGENTS.md is write-agent-piece; trimming an existing AGENTS.md is
  agent-text-audit.
---

# Where does it go?

A rule written as text gets forgotten, costs context in every session, and binds only
the agents that read it. Before writing one down, walk this ladder from the top. The
first rung that fits wins: it is the firmest piece that can hold the rule.

## Step 0. Fact or rule?

A fact (a date, a link, a decision, a status) is not a rule: it goes to the document or
memory where facts live, dated. Stop. A rule (how to do or not do something): go on.

## Step 1. The eight questions, in order

Stop at the first "yes".

1. **Can the code make the mistake impossible?** (a type, one function everything
   passes through, the folder structure)
   → **Code.** Change it. No rule is written.
2. **Can a machine check it by reading the repo?**
   → **Test, lint or CI step.** It must fail on the original mistake and pass on the
   fix. Its error says which rule broke and how to fix the cause. Never loosen a
   check, skip a test or add retries to get green.
3. **Must it hold for everyone, whatever tool they use, and does it pass through
   GitHub?** (merging, pushing to main, deploying from a workflow)
   → **GitHub protection**: PR required, required checks by name, no force push, an
   approval in front of the deploy. A red check is only a notice unless it is required.
4. **Is it an action the agent should simply not have?**
   → **Permission**: a deny rule in the committed settings with the tool's real name,
   a shorter tool list for a subagent, or a credential that cannot do the action. Deny,
   never "ask": an agent with nobody in front of it cannot get a yes. A deny on a shell
   command only matches the text as written; for shell commands, a credential that
   cannot do it is what really stops them.
5. **Must an action be blocked that a permission cannot describe (a command with many
   spellings), or must something run on every matching event, and GitHub cannot see
   it?**
   → **Hook.** Before a tool to block; after an edit for a fast lint; before stopping
   for the quick checks. It fails closed and it denies. Never a hook for what GitHub
   already enforces (protecting main, force push). An edit hook does not see edits
   made by a shell command, so the same check also runs in CI: the hook warns early,
   CI is the gate.
6. **Must the result come out the same every time?** (a format, a report, a release)
   → **Script**, tested, kept in the repo or inside a skill. It fails when its
   condition is not met. A script nobody calls is text in another format.
7. **Is it a multi-step way of doing a kind of task, explained twice?**
   → **Skill.** First look for a skill that already covers the task: if there is one,
   add one line to it. Otherwise write one with write-agent-piece. A skill advises; it
   does not force.
8. **None of the above: judgment no machine can check?**
   → **One line of text** in AGENTS.md. First the line test: "if this line were
   deleted, would any agent do something different?" If not, do not write it.

## Step 2. The level

- If another person joining the repo would need it, it is the repo's: committed in
  the repo (code, tests, CI, `.claude/settings.json`, `.agents/skills/`, AGENTS.md).
- If it only matters for one person's taste, it is that person's, outside the repo.
- Repo settings, hooks and skills only reach sessions that **start at the repo root**.
  Anything that must hold even if a session starts elsewhere goes to GitHub or to the
  credential.

## Step 3. Answer before writing anything

1. The rule in one sentence.
2. Which question said "yes", and why the ones above said "no".
3. Where it goes: the exact file path.
4. How you prove it stops the original mistake (run the new check on the code from
   before the fix: it must go red).
5. Which old text is deleted in the same change (the note or line that said the same).
6. Whether a person must say yes first: always when it touches production, GitHub
   settings or a shared file others rely on.

## One rule, one place

- When a firmer piece takes over a rule, the old text is deleted in the same change.
  Check first, then delete the text: the other way round, the rule disappears.
- Two defenses for one rule only if they are of different kinds and it is clear which
  one is the gate.
- Do not write a rule as text "for now" to turn it into a check later.
- Before deleting a line that looks useless, find out why it was added.

## This repo

- Checks: `npm run check` runs them all: `npm run lint` (oxlint), `npm run typecheck`, `npm test` (vitest inside workerd; tests that need `fixtures/raw/` skip on a clean clone) and `node --test scripts/hooks/guard.check.mjs scripts/eval.check.mjs`. CI runs the same command (`.github/workflows/ci.yml`, check `check`); `eval (code)` (`.github/workflows/eval.yml`) is the other required check on main.
- Hooks: `.claude/settings.json` (PreToolUse on `Bash|mcp__.*`), script `scripts/hooks/guard.mjs`, test `scripts/hooks/guard.check.mjs`. It fails closed (missing or broken guard: deny) and denies exactly these, nothing else: in Bash, `wrangler deploy|publish|secret|delete|rollback`; `wrangler d1 time-travel`, `r2 bucket` or `kv namespace` with `restore|create|update|set|add|remove|rename|put|enable|disable`; `wrangler d1 migrations apply|execute --remote`; `wrangler kv|r2 ... --remote`; `npm|pnpm|yarn|bun run deploy|cron:deploy` and `node --run deploy|cron:deploy`; a PR merge (`gh pr merge` with flags anywhere, `gh api` on `pulls/<n>/merge`, `mergePullRequest` or `enablePullRequestAutoMerge`, `curl` to `api.github.com/.../pulls/<n>/merge`); and any Cloudflare MCP tool that is not a read (list, get, search, read, describe, docs). Anything else that reaches production is not blocked, for example `wrangler d1 create`, `wrangler queues create` or `curl` to the Cloudflare API. Deny rules: `permissions.deny` in `.claude/settings.json`. Agents' Edit and Write tools are denied on `.claude/settings.json`, `.claude/settings.local.json` and `scripts/hooks/**` (`permissions.deny`); a shell write to them (`sed -i`, `cat >`) is not blocked: the guard has no path rule. So the limit is a habit for the shell, not a wall: a change there is proposed in the PR, and a person checks it does not weaken a deny.
- GitHub settings (branch protection, required checks, secrets) and production: Joan says yes, each time. A rule that must bind every merge goes in branch protection: today main requires the checks `check` and `eval (code)` and 0 approvals.
- Proof that a new check, deny or hook works: a test that fails on the original mistake (a case in `scripts/hooks/guard.check.mjs` for the guard), shown in the PR's Proof.
- Who merges: the person whose GitHub account opened the PR (also when an agent opened it with that person's login), in GitHub. No person has to review or approve (main requires 0 approvals). The clean review is an agent review (`/code-review`), launched by whoever commissioned the work. Agents never merge.
