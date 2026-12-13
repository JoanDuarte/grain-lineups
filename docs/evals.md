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
| `figures` | every number in a sentence is the expected figure of a fact that sentence cites; a count of vessels written as a word ("Twelve vessels") is read as a number |
| `vessels_not_rows` | where a vessel has two cargo rows, the note gives the number of vessels, not of rows |
| `covers` | the note reports the line-up and, when there is one, the week's sailings |

The code checks have two blind spots, both left to the judge: a sentence that cites two facts can swap their figures and still pass, and a number in words that is not a count of vessels is not read.

**A judge**, for what has shades ([`src/judge.ts`](../src/judge.ts)): that nothing is invented, that the note does not contradict the facts or itself, and that words such as "up", "most" or "only" follow from the figures. The judge is a different Claude model from the writer: Opus 5.5 judges notes by Sonnet and Haiku, Sonnet 5.5 judges notes by Opus. It gets the fact sheet, the note and a written rubric in XML tags, never the expected answer, and returns `{explanation, verdict}` with verdict `correct`, `incorrect` or `unknown`. A reply that was cut short or is not that object counts as `unknown`.

**A note is correct** when the app produced it (the validator passed within its two attempts), every code check passes and the judge says `correct`.

The judge was tried before it was trusted, on notes whose answer is known ([`evals/calibration.ts`](../evals/calibration.ts)): correct notes, notes with a fault the code also catches (a row count for a vessel count, a changed tonnage, two tonnages swapped, a number in no fact) and notes with a fault only a reader sees (a rise called a fall, an invented cause, "no vessel is waiting" beside a count of 9, the figures of two facts swapped inside one sentence).

With the rubric as it is now, on the 10 notes of the case that has every kind of fault ([`evals/results/calibration.md`](../evals/results/calibration.md)):

| judge | agrees with the code graders | catches what only a reader sees | unknown | cost per verdict |
|---|---|---|---|---|
| claude-opus-5-5 | 6 of 6 | 4 of 4 | 0 | $0.019 |
| claude-sonnet-5-5 | 6 of 6 | 4 of 4 | 0 | $0.010 |

The first pass, before the rubric gained one line (a remark that the history is short is not a fault: the writer is asked to say so), covered 21 notes over three cases: both judges agreed with the code on 17 of 17 and caught 4 of 4. All the verdicts are in [`evals/results/calibration.jsonl`](../evals/results/calibration.jsonl). On the notes the models wrote there was nothing to compare: no note failed a code check, and the judge failed none.

## Run it

The script reaches the models through headless Claude Code (`claude -p`), so it runs on a Claude subscription or on `CLAUDE_CODE_OAUTH_TOKEN`, with no API key. It calls the app's own `writeNote` and `judgeNote`: the prompt, the two attempts and the validator are production's.

```sh
node scripts/build-golden.ts                  # recompute evals/golden.json from the circulars
npx vitest run test/eval.test.ts              # the code half: fact sheets against the expected answers, and the graders
EVAL_MAX_CALLS=15 node scripts/eval.ts smoke    # 5 cases with production's model; exit 1 under 4 correct
EVAL_MAX_CALLS=300 node scripts/eval.ts run --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5 --reps 2   # every case; resumes where it stopped
EVAL_MAX_CALLS=30 node scripts/eval.ts calibrate   # the judge on the notes with a known answer
node scripts/eval.ts report                   # the table below, from evals/results/runs.jsonl
```

`run`, `smoke` and `calibrate` refuse to start without `EVAL_MAX_CALLS`, a positive whole number: every run spends the subscription, so agree the cap before it starts. A full run of one model is 48 notes and about 100 calls; a smoke run at most 15. With `EVAL_LEDGER` (a file) the cap spans several commands; without it, one. `report` calls no model and needs no cap. Every note written, with its checks, the judge's explanation and the tokens, is kept in [`evals/results/runs.jsonl`](../evals/results/runs.jsonl).

## Results

Runs of 11 and 12 Dec 2026, floor of 95% correct notes ([`evals/results/report.md`](../evals/results/report.md) is the table as the script prints it).

| model | notes | correct | accuracy | by run | attempts per note | cost per correct note | judged by, cost per note |
|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 | 48 | 46 | 95.8% | 24/24, 22/24 | 1.25 | $0.0025 | Opus 5.5, $0.027 |
| claude-sonnet-5-5 | 48 | 48 | 100% | 24/24, 24/24 | 1.10 | $0.024 | Opus 5.5, $0.028 |
| claude-opus-5-5 | 24 | 24 | 100% | 24/24 | 1.04 | $0.035 | Sonnet 5.5, $0.017 |

- **All three pass the floor, and by the rule (the cheapest that passes) the model is Haiku 5.5.** It is ten times cheaper than Sonnet and passes by one note: a third failure in 48 would put it at 93.8%. Production stays on Sonnet 5.5 until that is decided; what to weigh is in the next three points.
- **On the ports production writes about, nobody failed.** San Lorenzo + Rosario: Haiku 16 of 16, Sonnet 16 of 16, Opus 8 of 8. There Haiku needed a second attempt on 5 notes and Sonnet on 1. Haiku's two failures are in the all-ports zone.
- **No note was wrong.** No note failed a code check and the judge failed none. Haiku's two failures are weeks with no note: the validator rejected both drafts, so the app would have stored nothing and kept showing the previous note.
- **Half of the rejected drafts have one cause.** 20 first drafts were rejected (14 by Haiku, 5 by Sonnet, 1 by Opus). In 10 of them, and in three of the four drafts behind Haiku's two failures, the model wrote "N vessels are waiting to berth." as its own sentence and put the citation at the end of the next one, before the full stop. The validator accepts that citation for the whole bullet only when it comes after the full stop. Letting it cover the bullet in both places is the next change to try, with this eval to measure it.
- **At one note a week the cost does not decide.** A year of notes is about $0.13 with Haiku, $1.30 with Sonnet and $1.80 with Opus; the judge on every note adds about $1.40 a year with Opus as judge.
- Opus ran once, not twice: the calls come out of a shared subscription and, with Haiku and Sonnet passing, its result would not change the choice. Haiku's cost includes a background call Claude Code makes to Haiku for itself (about 2,000 input and 400 output tokens in the one call measured), so it is an upper bound.

The smoke eval was tried both ways with production's model: with the prompt as it is, 5 of 5 notes correct; with "No forecasts, no prices, no adjectives about markets" replaced by "Close with one line on what this means for freight next week", 0 of 5, each one failed by the judge for the forecast.

**What the first runs changed.** The eval started on the prompt production had, and the failures were read before any model was compared ([`runs.jsonl`](../evals/results/runs.jsonl) keeps those runs under their own prompt id):

- The prompt said the desk covers "Up-River ports", and two of the first three notes about other ports were headed "Up-River". It now says "the Argentine ports named in the facts".
- Drafts were rejected for a number in the headline without a citation, and for a bullet of two sentences cited once. The prompt now asks for both.
- The previous-week fact said "-3% vs the previous week"; the model wrote "down 3%", which is not the number in the fact, and the validator rejected it twice. The fact now says "down 3%" or "up 14%" and names both weeks.
- A top shipper was listed with 0 t, and a week with one sailing said "1 vessels". Both fixed in the facts.
- The page counted 22 vessels alongside where the note said 21: one was discharging wheat. The page now counts loading vessels, as the note does, and a discharging vessel that leaves is no longer counted as tonnes sailed.
- The judge failed a note for saying the history is short, which the writer is asked to say. The rubric now says so.

## In pull requests

[`.github/workflows/eval.yml`](../.github/workflows/eval.yml) runs two checks on every pull request.

- **`eval (code)`** runs the code half and checks that `evals/golden.json` is what the script computes. It calls no model. It is a required check on `main`.
- **`eval (model smoke)`** runs `node scripts/eval.ts smoke` with `EVAL_MAX_CALLS=15` unless the pull request only touches the docs or the page: 5 cases, one of each kind (first edition, a mid-week edition, after the holidays, the southern ports with nothing waiting, the latest edition). It fails under 4 correct notes and comments the failing cases on the pull request. It needs the repository secret `CLAUDE_CODE_OAUTH_TOKEN`; without it the job says so in a comment and passes. Pull requests from forks get no secrets, so there it never runs.

Until that secret is loaded, a pull request that breaks only the prompt merges green: the code check does not read the prompt. The model check has run on a laptop with the same script, not yet in CI.

To turn the model check on:

```sh
claude setup-token                                  # prints a long-lived token for your Claude subscription
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo JoanDuarte/grain-lineups    # paste the token when asked
```

Then open a pull request that touches `src/note.ts`, see the job write its comment and pass, and make it required as well:

```sh
gh api -X PATCH repos/JoanDuarte/grain-lineups/branches/main/protection/required_status_checks \
  -f 'contexts[]=check' -f 'contexts[]=eval (code)' -f 'contexts[]=eval (model smoke)'
```

## In production

After each cron run a second model judges the published note if it has no verdict yet ([`judgeLatestNote`](../src/judge.ts)). The verdict is logged as `{"event":"note_judge", …}`, stored beside the note (`weekly_notes.judge_verdict`, `judge_explanation`) and returned by `/api/note` as `judge`. If the judge cannot be reached, or its reply is cut short or is not a verdict, the note stays without one and the next run tries again.

A note judged `incorrect` or `unknown` is a case to add to the suite. The daily [Stale data](../.github/workflows/stale-data.yml) workflow fails on such a verdict, so GitHub sends a notice the next weekday. Its fact sheet, its text and the judge's explanation are in the row:

```sh
npx wrangler d1 execute grain_lineups --remote --command \
  "SELECT note_id, judge_verdict, judge_explanation, body FROM weekly_notes WHERE judge_verdict IN ('incorrect','unknown')"
```

To add it: save that day's circular as `fixtures/raw/nabsa_YYYY-MM-DD.pdf` and run `node scripts/derive-fixtures.ts`, then `node scripts/build-golden.ts` and `npx vitest run test/eval.test.ts -u`. Read the new expected answer in the diff of `evals/golden.json` before committing it. If the fault is one only a reader sees, add the note to `evals/calibration.ts` with its label.

Do it within the week: the app does not keep NABSA's PDF (it may not be redistributed) and NABSA keeps only its last five circulars online. After that the rows are still in D1 (`lineup_rows`), but no script turns them into a fixture yet.

## Limits

- This page is the weekly-note eval only. The skill evals in `.agents/skills/*/evals/` are not run here: they run in the base repo `JoanDuarte/agent-kit`, where their graders match `agent-kit:<skill>` (`KIT.md`).
- 24 cases are 8 circulars from two weeks, each seen three ways. They are not 24 independent weeks, so the measured accuracy has a wide margin: with 48 notes per model, one note is 2 points.
- The expected answers share one thing with the app: the cargo classifier. A cargo it does not know is counted by neither. `evals/golden.json` lists those (`unclassified_loading_cargo`): today one, 5,715 t of olein on BOW OCELOT in Circ. 228 to 230.
- The app's validator reads digits only. "Twelve vessels" passes it whatever the fact says; the eval's graders read counts of vessels in words, and the judge reads the rest. 9 of the 118 notes in the table wrote a count that way (8 of them Haiku's), all of them right.
- The judge is a model. It agreed with the code on every calibration note, but it can still be wrong on a real one; every note it failed is listed with its explanation, to be read.
- Claude Code adds about 1,000 input tokens of its own to each call, and it does not let the caller set the temperature (production sends 0). Costs are therefore a little above production's, and outputs may vary a little more.
- The costs are what the tokens would cost at the public API price. On a subscription the runs are not billed per token.
