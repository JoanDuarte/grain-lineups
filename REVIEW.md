# Review instructions

If the PR links or contains a spec, answer for each numbered requirement: met / not met / could not see.

Review the PR's diff, kit skill files in `.agents/skills/` included, and anything the diff can break outside it: callers, docs, and numbers quoted elsewhere. A kit base update (`KIT.md` moves a skill to a newer base version with no Variant reason, and the skill's text changes to match) is not a finding.

## This repo

grain-lineups ingests the NABSA and MAGyP line-ups into D1 (two Cloudflare Workers: a private cron and the app with
the page, `/api` and `/mcp`) and writes a weekly note with a model. CI already runs lint, typecheck, the vitest suite,
the guard and eval checks (`npm run check`) and `eval (code)`: do not report what those catch.

Look at:

- **Sources.** Williams/ANTARES is an internal cross-check only and BCR is never ingested: nothing may wire either into
  the cron, the app or their bundles (`src/cron.ts` and `src/index.ts` import only the NABSA and MAGyP adapters;
  `docs/sources.md`). Raw NABSA and Williams files are not redistributable: nothing under `fixtures/raw/` or
  `fixtures/derived/williams_*` may be committed.
- **The number check.** A change to the weekly note's prompt or facts (`src/note.ts`) keeps the validator as strict as
  before; a PR that loosens the validator, the graders (`evals/grade.ts`) or the golden answers (`evals/golden.json`)
  to get green is a finding. Say whether the PR touches the prompt and whether a model read it: `eval (model smoke)` only runs
  when its secret is set, otherwise the PR needs a local smoke run's output (`docs/evals.md`).
- **Versions, not overwrites.** A new content is a new `report_id`; stored versions and events are never rewritten.
- **Production.** Nothing in the PR deploys, sets a secret or runs the cron. The
  cron Worker stays private (`workers_dev: false`, no routes; `docs/deploy.md`).
- **Guard and settings.** A change to `scripts/hooks/` or `.claude/settings.json` must not weaken any deny; the guard
  still fails closed and still denies a PR merge.
- **Proof.** The PR's Proof shows each requirement met: a screenshot for the page, a model smoke run for the prompt, test names or output for the rest.
- **Kit skills.** A change above `## This repo` in a kit skill (`.agents/skills/*/SKILL.md`) without a Noted variant row
  in `KIT.md` saying why is a finding.

Do not report: generated files (`web/dist/`, `package-lock.json`), style oxlint accepts, and the kit skills' `evals/`.
