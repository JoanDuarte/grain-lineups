# The weekly-note eval

The weekly note is written by a model. This eval says, with a number, whether the notes are right; it is how the model is chosen, and it makes a change to the prompt or to the facts show up in a check before it reaches production.

[The cases](#the-cases) · [The graders](#the-graders) · [Run it](#run-it) · [Results](#results) · [In pull requests](#in-pull-requests) · [In production](#in-production) · [Limits](#limits)

## The cases

24 cases: the 8 NABSA circulars stored so far (Circ. 223 to 230, 30 Nov to 11 Dec 2026) seen for 3 groups of ports (San Lorenzo + Rosario, Bahía Blanca + Necochea, and all ten). NABSA keeps only its last five circulars online, so there are no more to take; every new circular the cron stores can become three more cases.

For each case [`evals/golden.json`](../evals/golden.json) holds the expected answer: vessels arrived, alongside and expected with their tonnes, vessels waiting, the week's sailings, the previous week, the top products and the top shippers. [`scripts/build-golden.ts`](../scripts/build-golden.ts) works it out from the parsed rows of the circulars. It does not use the app's queries, so the two can disagree, and no model is involved. Beside each count of vessels it keeps the count of cargo rows, because a vessel loading two cargoes has two rows and the note must count it once.

The odd cases are there in the proportion the circulars have them. Each case is tagged from its data: first edition with nothing to compare (3), only one week of history (15), after two holidays (3), no vessel waiting (8), a vessel with two cargoes (16) or at two terminals (10), a vessel discharging (6), an arrival dated after the report (4).

The fact sheet the app builds for each case is stored in [`evals/cases.json`](../evals/cases.json). [`test/eval.test.ts`](../test/eval.test.ts) rebuilds it from the circulars and fails if a figure differs from the expected answer.

## The graders

**Code**, for everything exact ([`evals/grade.ts`](../evals/grade.ts)):

| check | passes when |
|---|---|
| `cited` | every number is copied from a fact cited in its sentence (the app's own validator) |
| `figures` | every number in a sentence is the expected figure of a fact that sentence cites |
| `vessels_not_rows` | where a vessel has two cargo rows, the note gives the number of vessels, not of rows |
| `covers` | the note reports the line-up and, when there is one, the week's sailings |

**A judge**, for what has shades ([`src/judge.ts`](../src/judge.ts)): that nothing is invented, that the note does not contradict the facts or itself, and that words such as "up", "most" or "only" follow from the figures. The judge is a different Claude model from the writer: Opus 5.5 judges notes by Sonnet and Haiku, Sonnet 5.5 judges notes by Opus. It gets the fact sheet, the note and a written rubric in XML tags, never the expected answer, and returns `{explanation, verdict}` with verdict `correct`, `incorrect` or `unknown`. A reply that was cut short or is not that object counts as `unknown`.

**A note is correct** when the app produced it (the validator passed within its two attempts), every code check passes and the judge says `correct`.

The judge was tried before it was trusted, on notes whose answer is known ([`evals/calibration.ts`](../evals/calibration.ts)): correct notes, notes with a fault the code also catches (a row count for a vessel count, a changed tonnage, two tonnages swapped, a number in no fact) and notes with a fault only a reader sees (a rise called a fall, an invented cause, "no vessel is waiting" beside a count of 9).

CALIBRATION

## Run it

The script reaches the models through headless Claude Code (`claude -p`), so it runs on a Claude subscription or on `CLAUDE_CODE_OAUTH_TOKEN`, with no API key. It calls the app's own `writeNote` and `judgeNote`: the prompt, the two attempts and the validator are production's.

```sh
node scripts/build-golden.ts                  # recompute evals/golden.json from the circulars
npx vitest run test/eval.test.ts              # the code half: fact sheets against the expected answers, and the graders
node scripts/eval.ts smoke                    # 5 cases with production's model; exit 1 under 4 correct
node scripts/eval.ts run --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5 --reps 2   # every case; resumes where it stopped
node scripts/eval.ts calibrate                # the judge on the notes with a known answer
node scripts/eval.ts report                   # the table below, from evals/results/runs.jsonl
```

A full run of one model is 48 notes and about 100 calls. Set `EVAL_LEDGER` (a file) and `EVAL_MAX_CALLS` to cap the calls of a job. Every note written, with its checks, the judge's explanation and the tokens, is kept in [`evals/results/runs.jsonl`](../evals/results/runs.jsonl).

## Results

RESULTS

## In pull requests

[`.github/workflows/eval.yml`](../.github/workflows/eval.yml) runs two checks on every pull request.

- **`eval (code)`** runs the code half and checks that `evals/golden.json` is what the script computes. It calls no model. It is a required check on `main`.
- **`eval (model smoke)`** runs `node scripts/eval.ts smoke` when the pull request touches the prompt, the facts or the eval: 5 cases, one of each kind (first edition, a mid-week edition, after the holidays, the southern ports with nothing waiting, the latest edition). It fails under 4 correct notes and comments the failing cases on the pull request. It needs the repository secret `CLAUDE_CODE_OAUTH_TOKEN`; without it the job says so and passes. Pull requests from forks get no secrets, so there it never runs.

To turn the model check on:

```sh
claude setup-token                                  # prints a long-lived token for your Claude subscription
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo JoanDuarte/grain-lineups    # paste the token when asked
```

Once a pull request has run it, make it required as well:

```sh
gh api -X PATCH repos/JoanDuarte/grain-lineups/branches/main/protection/required_status_checks \
  -f 'contexts[]=eval (code)' -f 'contexts[]=eval (model smoke)'
```

## In production

After each cron run a second model judges the published note if it has no verdict yet ([`judgeLatestNote`](../src/judge.ts)). The verdict is logged as `{"event":"note_judge", …}`, stored beside the note (`weekly_notes.judge_verdict`, `judge_explanation`) and returned by `/api/note` as `judge`. If the judge cannot be reached the note stays without a verdict and the next run tries again.

A note judged `incorrect` or `unknown` is a case to add to the suite. Its fact sheet, its text and the judge's explanation are in the row:

```sh
npx wrangler d1 execute grain_lineups --remote --command \
  "SELECT note_id, judge_verdict, judge_explanation, body FROM weekly_notes WHERE judge_verdict IN ('incorrect','unknown')"
```

To add it: put that day's circular in `fixtures/raw/` and run `node scripts/derive-fixtures.ts`, then `node scripts/build-golden.ts` and `npx vitest run test/eval.test.ts -u`. Read the new expected answer in the diff of `evals/golden.json` before committing it. If the fault is one only a reader sees, add the note to `evals/calibration.ts` with its label.

## Limits

- 24 cases are 8 circulars from two weeks, each seen three ways. They are not 24 independent weeks, so the measured accuracy has a wide margin: with 48 notes per model, one note is 2 points.
- The judge is a model. It agreed with the code on every calibration note, but it can still be wrong on a real one; every note it failed is listed with its explanation, to be read.
- Claude Code adds about 1,000 input tokens of its own to each call, and it does not let the caller set the temperature (production sends 0). Costs are therefore a little above production's, and outputs may vary a little more.
- The costs are what the tokens would cost at the public API price. On a subscription the runs are not billed per token.
