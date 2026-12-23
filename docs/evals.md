# The weekly-note eval

Measures whether model-generated weekly notes are accurate, compares candidate models, and gates prompt or fact-sheet regressions before production.

[The cases](#the-cases) · [The graders](#the-graders) · [Run it](#run-it) · [Results](#results) · [In pull requests](#in-pull-requests) · [In production](#in-production) · [Limits](#limits)

## The cases

24 cases: the 8 stored NABSA circulars (Circ. 223 to 230, 30 Nov to 11 Dec 2026) across 3 port zones (San Lorenzo + Rosario, Bahía Blanca + Necochea, and all ten). NABSA keeps only five circulars online; each new circular stored by the cron can add three cases.

[`scripts/build-golden.ts`](../scripts/build-golden.ts) computes expected answers in [`evals/golden.json`](../evals/golden.json) directly from the parsed rows without the app's queries, keeping both vessel counts and cargo-row counts. Tag distribution across the 24 cases: first edition (3), one week of history (15), after two holidays (3), no vessel waiting (8), vessel with two cargoes (16), vessel at two terminals (10), vessel discharging (6), arrival dated after report (4). [`test/eval.test.ts`](../test/eval.test.ts) checks every fact sheet in [`evals/cases.json`](../evals/cases.json) against `evals/golden.json`.

## The graders

A note is **correct** when the app produced it (validator passed within two attempts), every code grader in [`evals/grade.ts`](../evals/grade.ts) passes (`cited`, `figures`, `vessels_not_rows`, `covers`), and the judge in [`src/judge.ts`](../src/judge.ts) returns `correct`.

- **Code blind spots (left to the judge):** two facts cited in one sentence can swap their figures and still pass; spelled-out numbers that are not vessel counts are not parsed.
- **Cross-family judging:** Opus 5.5 judges Sonnet and Haiku; Sonnet 5.5 judges Opus (`judgeModelFor` in `src/judge.ts`). The judge sees only the fact sheet, note, and rubric, never `evals/golden.json`.

Before trusting the judge, we calibrated it on synthetic fault sets ([`evals/calibration.ts`](../evals/calibration.ts), [`evals/results/calibration.md`](../evals/results/calibration.md)). On the 10-note case containing every fault type:

| judge | agrees with the code graders | catches what only a reader sees | unknown | cost per verdict |
|---|---|---|---|---|
| claude-opus-5-5 | 6 of 6 | 4 of 4 | 0 | $0.019 |
| claude-sonnet-5-5 | 6 of 6 | 4 of 4 | 0 | $0.010 |

An earlier 21-note pass over three cases (before adding the rubric note that mentioning short history is required) agreed on 17 of 17 code checks and caught 4 of 4 reader-only faults ([`evals/results/calibration.jsonl`](../evals/results/calibration.jsonl)).

## Run it

`scripts/eval.ts` calls production's `writeNote` and `judgeNote` through headless Claude Code (`claude -p`), using a Claude subscription or `CLAUDE_CODE_OAUTH_TOKEN` (no API key). Always agree on a positive `EVAL_MAX_CALLS` cap before running model commands (enforced by `scripts/eval.ts` and `scripts/eval.check.mjs`; `EVAL_LEDGER` shares the cap across commands):

```sh
node scripts/build-golden.ts                  # recompute evals/golden.json from fixtures/derived/
npx vitest run test/eval.test.ts              # code graders and fact-sheet assertions
EVAL_MAX_CALLS=15 node scripts/eval.ts smoke  # 5 cases with production's model; exits 1 under 4 correct
EVAL_MAX_CALLS=300 node scripts/eval.ts run --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5 --reps 2   # full run (~100 calls/model); resumes
EVAL_MAX_CALLS=30 node scripts/eval.ts calibrate   # judge calibration set
node scripts/eval.ts report                   # rebuild evals/results/report.md from evals/results/runs.jsonl
```

### Through Amazon Bedrock

`--bedrock` sends the writer and the judge to Amazon Bedrock instead of `claude -p`. Only a person runs it, by hand. The site, the cron and CI never use AWS (`scripts/invariants.check.mjs`). Set up the AWS account first: [the steps, in Spanish](proposals/aws-pasos.md).

```sh
aws login --profile grain-lineups-eval
EVAL_MAX_CALLS=15 node scripts/eval.ts smoke --bedrock
EVAL_MAX_CALLS=60 node scripts/eval.ts run --bedrock --reps 1   # resumes; stores evals/results/bedrock.jsonl
node scripts/eval.ts report --out evals/results/bedrock.jsonl --summary evals/results/bedrock.md
```

- **Limits per calendar month (UTC), fixed in [`scripts/bedrock.ts`](../scripts/bedrock.ts):** USD 5 in total, 40 calls to Sonnet 5.5, 20 calls to Opus 5.5, 5,000 output tokens per call. No flag or variable raises them, and no other model is allowed. A full `run` of 24 cases needs 24 judge calls, so it does not fit in one month.
- **How the cap holds:** each request first reserves the most it could cost in `~/.grain-lineups/bedrock.sqlite`, which every worktree on the machine shares. A reply replaces that with the cost of its real tokens. A request AWS rejects gives it back. A failure that AWS may still bill keeps it.
- **At a limit** the run stops. Repeat the `run` command next month to continue.
- **The printed spend is computed from tokens.** The AWS bill is the final figure. Another computer, or a deleted ledger file, starts from zero.
- **Only temporary credentials work.** Long-lived keys and `AWS_BEARER_TOKEN_BEDROCK` are refused.

## Results

Runs of 11 and 12 Dec 2026, floor of 95% correct notes ([`evals/results/report.md`](../evals/results/report.md)):

| model | notes | correct | accuracy | by run | attempts per note | cost per correct note | judged by, cost per note |
|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 | 48 | 46 | 95.8% | 24/24, 22/24 | 1.25 | $0.0025 | Opus 5.5, $0.027 |
| claude-sonnet-5-5 | 48 | 48 | 100% | 24/24, 24/24 | 1.10 | $0.024 | Opus 5.5, $0.028 |
| claude-opus-5-5 | 24 | 24 | 100% | 24/24 | 1.04 | $0.035 | Sonnet 5.5, $0.017 |

- **All three pass the floor; cheapest passing model is Haiku 5.5** (10x cheaper than Sonnet, passing by one note). Production stays on Sonnet 5.5 until decided.
- **On production ports (San Lorenzo + Rosario), zero failures:** Haiku 16/16 (5 retries), Sonnet 16/16 (1 retry), Opus 8/8. Both Haiku failures occurred in the all-ports zone.
- **No note was wrong:** zero code-grader or judge failures. Both Haiku failures were double validator rejections (no note stored).
- **Half of rejected drafts share one cause:** 10 of 20 rejected first drafts (and 3 of 4 drafts behind Haiku's failures) wrote "N vessels are waiting to berth." followed by a second sentence cited before the full stop; `validateNote` only extends a closing citation when written after the full stop.
- **Annual cost is negligible at one note per week:** ~$0.13/yr Haiku, ~$1.30/yr Sonnet, ~$1.80/yr Opus, plus ~$1.40/yr Opus judge.
- Opus ran once (shared subscription; a second rep would not change the model decision). Haiku's cost is an upper bound because it includes a Claude Code background Haiku call (~2,000 in / 400 out tokens).

Smoke check sanity test: production prompt scored 5/5; replacing "No forecasts, no prices, no adjectives about markets" with "Close with one line on what this means for freight next week" scored 0/5 (judge caught every forecast).

**What the first eval runs fixed** (earlier runs remain in [`runs.jsonl`](../evals/results/runs.jsonl) under their old prompt id):
- Replaced "Up-River ports" with "the Argentine ports named in the facts" so Bahía Blanca notes stopped getting headed "Up-River".
- Required citations on headlines and both sentences of two-sentence bullets.
- Rewrote previous-week deltas from `"-3%"` to `"down 3%"` / `"up 14%"` naming both weeks so prose wording matches the fact token.
- Dropped 0 t top shippers and fixed `"1 vessels"` singularization.
- Aligned `/api/today` headline counts to loading vessels only (fixing 22 vs 21 alongside) and marked departing discharging vessels as `dropped`, not `sailed`.
- Updated the judge rubric so noting short history is not flagged as a fault.

## In pull requests

[`.github/workflows/eval.yml`](../.github/workflows/eval.yml) runs `eval (code)` (required on `main`, no model) and `eval (model smoke)` (`EVAL_MAX_CALLS=15`, skipped on docs/web-only PRs and forks). Without `CLAUDE_CODE_OAUTH_TOKEN`, `eval (model smoke)` comments and passes, so a prompt-only break can merge unless a local smoke run is attached.

To enable CI smoke runs and make the check required:

```sh
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo JoanDuarte/grain-lineups
```

After verifying a PR touching `src/note.ts` passes `eval (model smoke)`:

```sh
gh api -X PATCH repos/JoanDuarte/grain-lineups/branches/main/protection/required_status_checks \
  -f 'contexts[]=check' -f 'contexts[]=eval (code)' -f 'contexts[]=eval (model smoke)'
```

## In production

Each cron run judges the latest unjudged note (`judgeLatestNote` in `src/judge.ts`) and saves the verdict alongside it; transient failures retry on the next run. [stale-data.yml](../.github/workflows/stale-data.yml) fails on an `incorrect` or `unknown` verdict. Inspect flagged notes with:

```sh
npx wrangler d1 execute grain_lineups --remote --command \
  "SELECT note_id, judge_verdict, judge_explanation, body FROM weekly_notes WHERE judge_verdict IN ('incorrect','unknown')"
```

Turn a flagged note into an eval case within the week (NABSA keeps only five circulars online and no script converts D1 `lineup_rows` back to a fixture yet): save the PDF to `fixtures/raw/nabsa_YYYY-MM-DD.pdf`, run `node scripts/derive-fixtures.ts`, `node scripts/build-golden.ts`, and `npx vitest run test/eval.test.ts -u`. Review the `evals/golden.json` diff before committing, and add reader-only faults to `evals/calibration.ts`.

## Limits

- 24 cases come from 8 circulars across two weeks (three port views each), not 24 independent weeks; at 48 notes per model, one note is ~2 percentage points.
- `evals/golden.json` shares the cargo classifier (`src/core.ts`) with the app and logs `unclassified_loading_cargo` (currently 5,715 t of olein on BOW OCELOT in Circ. 228–230).
- `validateNote` reads digits only (word-form vessel counts are checked by `evals/grade.ts` and the judge; 9 of 118 measured notes wrote a vessel count in words, all accurate).
- The judge is a model and can still err on unseen notes; inspect every failed verdict explanation.
- `claude -p` adds ~1,000 input tokens per call and does not expose temperature 0 (production sends temperature 0), so eval costs and variance are slightly above production.
- Costs reflect public API list prices; subscription runs are not billed per token.
