# Engineering notes

How grain-lineups is built, tested, secured and run. The [README](../README.md) is the short version.

[Pipeline](#pipeline) · [Run it](#run-it) · [Evaluation](#evaluation) · [Weekly note](#weekly-note) · [MCP tools](#mcp-tools) · [Security](#security) · [Observability](#observability) · [Development](#development) · [Limits](#limits)

## Pipeline

```mermaid
flowchart LR
  subgraph SRC[Sources]
    N[NABSA<br/>daily PDF, ~290 positions]
    M[MAGyP<br/>15-day + weekly xlsx]
  end
  C["cron Worker<br/>weekdays 21:00 UTC<br/>fetch · parse · normalise"]
  R[(R2<br/>MAGyP originals)]
  D[(D1<br/>versions · rows · events<br/>weekly notes)]
  G[AI Gateway<br/>Claude]
  P[Page + /api<br/>desk browser]
  X["/mcp<br/>OAuth 2.1, 13 query tools"]

  N -->|rows only, PDF not kept| C
  M --> C
  C -->|original file| R
  C -->|new version if content changed| D
  C -->|Fridays: facts| G -->|note, every number checked| D
  D --> P
  D --> X
```

- **Two Workers, one database.** The cron Worker writes and has no HTTP surface at all. The app Worker serves the page, the JSON API and the MCP server.
- **Versions, not overwrites.** Each distinct content (sha256 of the normalised rows) is a new `report_id`. A diff between two stored versions answers "what changed". Each new version is also turned into events (sailed, arrived, ETA moved), and the weekly flows and congestion come from those events.
- **One adapter per source.** Adapters map their format onto one `LineupRow` schema in `src/core.ts`. Adding Santos or Paranaguá is one adapter ([how](#adding-a-port)).

More detail: [Architecture notes](#architecture-notes) below, and the schema in [migrations/](../migrations/).

## Run it

**Locally, in about 2 minutes, with no Cloudflare account:**

```sh
npm install
npm run db:migrate && cp .dev.vars.example .dev.vars
npm run dev                                   # builds web/ and serves everything on http://localhost:8787
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest   # fetch today's NABSA + MAGyP (live)
open http://localhost:8787
```

**With Docker** (no Node needed): `docker build -t grain-lineups . && docker run --rm -p 8787:8787 grain-lineups`, then run the same `curl` to fill it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JoanDuarte/grain-lineups)

**On your own Cloudflare account:** use the *Deploy to Cloudflare* button above. It creates the D1 database, the R2 bucket and the KV namespace, and applies the migrations. It deploys the app only, not the cron, so the copy starts empty: fill it with the `run_ingest` tool as an admin. [docs/deploy.md](deploy.md) has the details.

## Evaluation

All of these are tests (`npm test`, inside the Workers runtime). The parser comparison needs the raw files, so it runs locally, not in CI.

- **The PDF parser is checked against an independent copy.** On two editions, our parse of NABSA's PDF matches an Excel copy of the same line-up on **568 of 569 rows** (vessel, cargo, tonnes). The test fails below 99 %.
- **The weekly note can't invent numbers.** A model writes the note from numbered facts `[F1]…[Fn]`, and a validator rejects it if any number is missing from the fact it cites. It gets one retry with the problems listed; if it fails again, nothing is stored. Tests cover a note that passes, one that is fixed on retry, and one that keeps inventing.
- **The weekly note is measured.** 24 cases with expected answers worked out from the circulars, code graders for every figure, a second model as judge for what has shades, and a table of models by accuracy and cost per correct note: [evals.md](evals.md). The code half runs on every pull request and is required to merge.
- **The diff is pinned to real editions.** The NABSA snapshots from 30 Nov to 4 Dec 2026 are committed. Ingest, diff, history, API and MCP tests run on them.
- **The suite:** 88 tests. 7 of them need the non-redistributable raw files, so they skip on a clean clone and in CI.

## Weekly note

On Fridays a model writes a short note from numbered facts `[F1]…[Fn]` computed from the data. A validator rejects the note if any number in it is missing from the fact it cites. It gets one retry with the problems listed; if it fails again, nothing is stored. The cron logs every rejected draft.

After it is stored, a second model judges the note against its fact sheet (nothing invented, nothing contradicted, the wording agrees with the figures). The verdict is logged, kept beside the note and returned by `/api/note`; a note judged incorrect becomes a case of the eval ([evals.md](evals.md#in-production)).

A number must be in a fact cited in its own sentence. One exception: citations written after the end of a sentence (`A. B. [F1][F2]`) also cover the uncited sentences before them on that line, back to the previous cited sentence, because the model often writes two sentences and cites once at the end. Citations do not carry from one line to another, except a line that holds only citations, which belongs to the sentence above it. The check matches numbers, not meaning: a number passes if the covering facts contain it.

<img src="gif/note.gif" alt="The Weekly note tab: the cursor goes over the citations F5, F13 and F16 and the fact each one points to is outlined, such as 980,065 t sailed in the week of 30/11 and LADY SACHA waiting 11 days at Cargill VGG" width="100%">

<sub>In the app each citation shows its fact as a tooltip and links to it; the green outline is added by the recording, because headless browsers do not draw native tooltips.</sub>

## MCP tools

Sign-in, roles and the Entra ID setup: [auth.md](auth.md).

| Tool | What it answers |
|---|---|
| `changes_since_last_report` | Vessels added and removed (removed while alongside = likely sailed); ETA/ETB/ETF, tonnage, terminal, status and destination changes |
| `search_lineup` | Rows from the latest report, filtered by port, commodity, vessel, destination, status and ETA window |
| `lineup_window` | Vessels alongside, at anchorage or due within N days for a commodity; `compare_to: previous_week` |
| `totals` | Tonnes and vessel counts by commodity, destination, port, charterer, terminal or status |
| `weekly_flows` | Tonnes sailed per week by terminal, commodity, shipper, destination or port, against MAGyP's "loaded" |
| `congestion` | Waiting vessels, observed waits, days of line-up and ETA reliability per terminal |
| `shippers` | Tonnes sailed per shipper, and what each has in the line-up by destination |
| `nabsa_vs_magyp` | MAGyP's 15-day vessel list against NABSA, vessel by vessel |
| `reconcile_with_magyp` | MAGyP's 15-day port totals against the vessel-level line-up |
| `source_discrepancies` | Two agencies compared per vessel, port and commodity |
| `vessel_history` | One vessel across every stored report |
| `list_reports` | The stored versions |
| `weekly_note` | The latest verified weekly note, with its facts |

## Security

These were found by attacking the live app (abuse pass, 7 Dec 2026). Each fix has a test in [test/abuse.test.ts](../test/abuse.test.ts) or [test/auth.test.ts](../test/auth.test.ts).

| Attack | Before | Now |
|---|---|---|
| `/api/week?group_by=__proto__` (or any non-key) | Reached the SQL: 500 | 400; only known keys reach the query |
| 150 ports in one request | 500 in production (D1 bind limit) | Deduplicated and capped at 10 |
| `LIMIT -1` and 100,000-character strings on MCP tools | Unbounded query | Validation error before D1 (limits ≥ 1, strings ≤ 100, lists ≤ 10) |
| A vessel or charterer named `=HYPERLINK(…)` | Ran as a formula when the CSV was opened in Excel | Neutralised |
| Corrupt NABSA PDF (parses to 9 of 292 rows) | Would have recorded ~280 vessels as sailed | Refused, recorded, and flagged on the page |
| Request flood | Unlimited | 60/min per IP on `/api`, 30/min on `/mcp` and OAuth (429) |
| Shared Bearer token on `/mcp` | One static secret for everyone | OAuth 2.1 + company IdP. The id_token is checked (signature, `iss`, `aud`, `exp`, `nonce`). The role comes from the IdP, never from the client |

Compatibility mode: while the `OIDC_*` secrets are unset, `/mcp` accepts the static `MCP_TOKEN` Bearer token (read role) as before; once they are set, only OAuth ([docs/auth.md](auth.md)).

Uncaught errors answer `{"error":"internal error"}`, never a stack trace. The page has a CSP with no inline scripts and no framing. The deployed bundles don't contain the code of sources we may not republish ([docs/sources.md](sources.md)).

## Observability

Both Workers write one JSON line per event to **Workers Logs**, where every field can be queried:

Example lines:

```json
{"event":"request","req_id":"8f3a…","method":"GET","route":"/api/today","status":200,"ms":34,"outcome":"ok"}
{"event":"tool","req_id":"9c21…","tool":"lineup_window","ms":41,"outcome":"ok","admin":false}
{"event":"cron","cron":"0 21 * * mon-fri","new":2,"duplicate":5,"rejected":0,"failed":0,"outcome":"ok","ms":8120,"ingest":[…]}
```

- **What gets logged.** For each request: the path (never the query string, which carries OAuth codes), the status, the latency, and an outcome (`ok`, `client_error`, `denied`, `rate_limited`, `error`). For each MCP tool call: the tool name, never its arguments. For each cron run: how many reports were new, duplicate, rejected or failed.
- **What never gets logged.** Tokens, IP addresses or headers. `test/observability.test.ts` checks this.
- **Request ids.** Every response carries `x-request-id`, so a user's report can be matched to its log lines.

**The alert that is wired: data went stale.** [`/api/health`](https://grain-lineups.joanduarte.workers.dev/api/health) answers 503 once three weekday runs have passed without a new NABSA edition (one or two missed days can be public holidays). The [Stale data workflow](../.github/workflows/stale-data.yml) calls it on weekdays at 22:37 UTC and fails on a 503, and GitHub notifies whoever last changed the workflow's schedule (or re-enabled the workflow) of the failed run. The page shows the same warning above the line-up. The check runs on GitHub, not in the cron Worker, because a cron that does not run cannot report its own silence.

- To test it, run the workflow by hand with `at` set to a future time (`gh workflow run stale-data.yml -f at=2030-01-01T00:00:00Z`): the run must fail.
- The notification depends on that person's GitHub settings for Actions (Settings, Notifications, Actions: email or web, failed runs only or all).
- There is no holiday calendar. Three weekdays in a row without an edition raise the alert even when all three are holidays, as 24, 25 and 26 March 2027 will be.
- GitHub disables scheduled workflows in a public repository after 60 days without repository activity; re-enable it with `gh workflow enable stale-data.yml`.

**Other alerts worth having.** Push the logs to the team's log tool with Logpush and set:

| Alert | Rule | Why |
|---|---|---|
| Source broke | `event=cron AND outcome=error` | A refused or unreadable publication: the history has a hole until it is fixed |
| App failing | `outcome=error` above 1 % of `/api` or `/mcp` requests over 10 min | |
| Sign-in broken | `route=/authorize AND status=503`, or a spike in `denied` on `/mcp` | IdP misconfigured, or a client hammering with bad tokens |
| Slow | p95 `ms` on `/api/today` above 1 s | |

**What an incident looks like.** This is a replay of the real corrupt-file case, run against the committed 3 and 4 Dec editions. The cron logs:

```json
{"event":"cron","cron":"0 21 * * mon-fri","new":0,"duplicate":0,"rejected":1,"failed":0,"outcome":"error",
 "ingest":[{"adapter":"nabsa","as_of":"2026-12-04","rows":9,"error":"rejected: only 9 rows vs 292 in the previous report"}]}
```

1. *Source broke* fires.
2. The page keeps showing the 3 Dec line-up, with a banner saying the 4 Dec report was rejected and why.
3. The broken file's URL is in `rejected_reports`. Fix the parser, or wait for NABSA to re-issue the file.
4. An admin runs `run_ingest`. The banner clears once a good version is stored.

## Development

```sh
npm test              # build web/, then vitest inside workerd (@cloudflare/vitest-plugin)
npm run typecheck     # Worker and web/
npm run lint          # oxlint, correctness rules
npm run fixtures:fetch && npm run fixtures:derive   # optional: today's raw files → fixtures/derived/
```

- **CI.** [GitHub Actions](../.github/workflows/ci.yml) runs lint, the typecheck and the tests on every push and pull request. It never deploys.
- **Deploying.** Deploys are manual: [docs/deploy.md](deploy.md).
- **Demo.** [docs/demo-script.md](demo-script.md).

**Fixtures** are served to the Workers runtime from disk through a service binding:
- `fixtures/magyp/`: the original MAGyP files (committed).
- `fixtures/derived/`: the parsed NABSA snapshots (committed, normalised facts only).
- `fixtures/raw/`: the NABSA PDFs. These are git-ignored because they are not redistributable. When present, the parser tests re-parse them and must reproduce `fixtures/derived/` exactly.

### Architecture notes

- **Generic core** (`src/core.ts`): the `LineupRow` schema, the `Adapter` interface, and normalisation of ports, terminals, commodities, vessel keys and `dd/mm` dates (with the year inferred).
- **Versioning:** `report_id = {source}:{as_of}:{sha12}`. The original file's sha256, URL and fetch time are kept even when the file itself is not. Re-running the cron stores nothing new.
- **Diff key:** a *position* is `vessel + port + commodity`, with parcels summed. A terminal change is reported as a change, not as a new vessel.
- **Status** (`expected | arrived | berthed`) is inferred from which timing cells are filled. NABSA's ETF (finish of operations) is stored as `etf`.
- **IMO:** none of these sources publish it. The `vessels` table maps names to IMOs from a source you are licensed to use.
- **Raw text** (`commodity_raw`, `terminal_raw`, `timing_raw`) is kept next to every normalised value.

### Adding a port

1. Create `src/adapters/santos.ts` exporting an `Adapter` (`id`, `channel`, `redistributeRaw`, `fetch(fetchFn, now)`). Map the columns to `LineupRow` with `normPort`, `parseDayMonth` and `clean` from `core.ts`.
2. Add the port, terminal and commodity spellings to the alias tables in `core.ts`.
3. Register it in `src/adapters/index.ts`. Import it in `src/cron.ts` if it should run when deployed, and add it to `ENABLED_SOURCES` once its terms are reviewed in `docs/sources.md`.
4. Add a parser test with a real fixture.

## Limits

- **Matching is by vessel name.** The IMO registry starts empty.
- **Status is inferred** from the agency's timing cells and not confirmed with AIS.
- **History starts with the first stored report.** Week-on-week comparisons and congestion signals improve as the cron accumulates days.
- **The rate limit is approximate in production.** Cloudflare's Rate Limiting binding counts per location, and a burst of about 70 requests got no 429. A firm limit needs a custom domain with a WAF rule.
- **A role change in the IdP waits for the next sign-in** (7 days at most, the refresh-token lifetime).

---
