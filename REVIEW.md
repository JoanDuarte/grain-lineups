# Review instructions

If the PR links or contains a spec, answer for each numbered requirement: met / not met / could not see.

Review the PR's diff and anything the diff can break outside it: callers, docs, and numbers quoted elsewhere. A synced upstream update to vendored `jdstack` skills (`.agents/skills/`, `skills-lock.json`) or harness adapters (`.agents/harness/`) is not a finding.

Do not report what CI already catches (`npm run check` and `eval (code)`), generated lockfiles (`package-lock.json`, `skills-lock.json`), or style `oxlint` accepts.

## Judgment checks

- **Sources.** No third-party ANTARES figures appear in tests or docs, and no new source is added without terms reviewed in `docs/sources.md`.
- **The number check.** Flag any PR that loosens `validateNote` (`src/note.ts`), the graders (`evals/grade.ts`), or `evals/golden.json` to get green. State whether the PR touches the prompt and whether a model read it (`eval (model smoke)` skips without `CLAUDE_CODE_OAUTH_TOKEN`, so prompt edits need local smoke output; `docs/evals.md`).
- **Production.** Nothing in the PR deploys, sets a secret, or triggers the cron.
- **Guard and settings.** Any change to `scripts/hooks/` or `.claude/settings.json` must not weaken a deny; the guard must stay fail-closed and still deny a PR merge.
- **Proof.** Verification shows each requirement met (screenshot for UI changes, model smoke run for prompt changes, test output for the rest).
