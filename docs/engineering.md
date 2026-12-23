# Engineering notes

How grain-lineups is built, tested, secured, and run. The [README](../README.md) is the short version.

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

- **A parallel load on AWS, being tested.** `aws/` runs the same ingest as a Lambda over a SQLite file in S3 and compares its editions with the live site after each run. It serves nothing. A person deploys it ([steps, in Spanish](proposals/aws-pasos.md#paso-12-crea-la-base-en-aws)).
- **Two Workers, one database.** The private cron Worker (`src/cron.ts`) writes; the public app Worker (`src/index.ts`) serves the page, `/api/*`, and `/mcp`.
- **Versions, not overwrites.** Distinct normalised content creates a new `report_id` (`{source}:{as_of}:{sha12}`). Consecutive diffs produce `lineup_events` (sailed, arrived, ETA moves) that feed weekly flows and congestion.
- **One adapter per source.** Adapters map raw agency formats onto `LineupRow` in `src/core.ts` ([how to add a port](#adding-a-port)). Schema lives in [migrations/](../migrations/).

## Run it

**Locally, in about 2 minutes, with no Cloudflare account:**

```sh
npm install
npm run db:migrate && cp .dev.vars.example .dev.vars
npm run dev                                   # builds web/ and serves http://localhost:8787
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest   # fetch live NABSA + MAGyP
open http://localhost:8787
```

**With Docker** (no Node needed): `docker build -t grain-lineups . && docker run --rm -p 8787:8787 grain-lineups`, then run the same `curl` to populate D1.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JoanDuarte/grain-lineups)

**On your own Cloudflare account:** click *Deploy to Cloudflare* above to provision D1, R2, and KV and deploy the public app. Populate it with the `run_ingest` admin MCP tool or deploy the cron Worker separately ([deploy.md](deploy.md)).

## Evaluation

Tests run inside the Workers runtime (`npm run check`). Tests needing non-redistributable raw files (`fixtures/raw/`) skip on a clean clone and in CI.

- **PDF parser oracle.** Locally against an independent Excel copy of two NABSA editions, the PDF parser matches **568 of 569 rows** (vessel, cargo, tonnes); the test fails below 99 %.
- **Weekly note validation and eval.** `validateNote` (`src/note.ts`) rejects any note whose numbers are not in a cited fact; [evals.md](evals.md) covers the 24-case golden dataset, code graders, judge calibration, and model accuracy table.
- **Pinned snapshots.** Committed NABSA snapshots (`fixtures/derived/`) pin ingest, diff, history, API, and MCP tests to real editions.

## Weekly note

On Fridays the cron builds numbered facts `[F1]…[Fn]` from D1, asks a model for a short desk note, and validates every digit against the cited facts with one retry (`src/note.ts`, `test/note.test.ts`). Rejected drafts are logged and unvalidated notes are never stored.

After storage, a second model judges the note against its fact sheet (`src/judge.ts`). The verdict is stored beside the note and returned by `/api/note`; an `incorrect` or `unknown` verdict fails the daily alert workflow so it can be turned into an eval case ([evals.md#in-production](evals.md#in-production)).

<img src="gif/note.gif" alt="The Weekly note tab: the cursor goes over the citations F5, F13 and F16 and the fact each one points to is outlined, such as 980,065 t sailed in the week of 30/11 and LADY SACHA waiting 11 days at Cargill VGG" width="100%">

<sub>Each citation shows its fact as a tooltip and links to it; the green outline is added by the recording because headless browsers do not draw native tooltips.</sub>

## MCP tools

Sign-in, roles, and Entra ID setup: [auth.md](auth.md).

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

Findings from attacking the live app (abuse pass, 7 Dec 2026), each pinned in [test/abuse.test.ts](../test/abuse.test.ts) or [test/auth.test.ts](../test/auth.test.ts):

| Attack | Before | Now |
|---|---|---|
| `/api/week?group_by=__proto__` (or any non-key) | Reached the SQL: 500 | 400; only known keys reach the query |
| 150 ports in one request | 500 in production (D1 bind limit) | Deduplicated and capped at 10 |
| `LIMIT -1` and 100,000-character strings on MCP tools | Unbounded query | Validation error before D1 (limits ≥ 1, strings ≤ 100, lists ≤ 10) |
| A vessel or charterer named `=HYPERLINK(…)` | Ran as a formula when the CSV was opened in Excel | Neutralised |
| Corrupt NABSA PDF (parses to 9 of 292 rows) | Would have recorded ~280 vessels as sailed | Refused, recorded, and flagged on the page |
| Request flood | Unlimited | 60/min per IP on `/api`, 30/min on `/mcp` and OAuth (429) |
| Shared Bearer token on `/mcp` | One static secret for everyone | OAuth 2.1 + company IdP ([auth.md](auth.md)) |

## Observability

Both Workers emit one JSON line per event to **Workers Logs** (no tokens, IP addresses, headers, query strings, or tool arguments; verified in `test/observability.test.ts`), and every HTTP response carries `x-request-id`:

```json
{"event":"request","req_id":"8f3a…","method":"GET","route":"/api/today","status":200,"ms":34,"outcome":"ok"}
{"event":"tool","req_id":"9c21…","tool":"lineup_window","ms":41,"outcome":"ok","admin":false}
{"event":"cron","cron":"0 21 * * mon-fri","new":2,"duplicate":5,"rejected":0,"failed":0,"outcome":"ok","ms":8120,"ingest":[…]}
```

**Wired alert (stale data and bad note verdict).** [`/api/health`](https://grain-lineups.joanduarte.workers.dev/api/health) returns 503 after three missed weekday runs without a new NABSA edition (one or two can be public holidays). [stale-data.yml](../.github/workflows/stale-data.yml) polls `/api/health` and `/api/note` on weekdays at 22:37 UTC from GitHub (because a silent cron cannot report itself); GitHub notifies whoever last changed its schedule.

- Test the alert manually with `gh workflow run stale-data.yml -f at=2030-01-01T00:00:00Z` (must fail).
- There is no holiday calendar: three consecutive weekday holidays (such as 24 to 26 March 2027) raise the alert.
- GitHub disables scheduled workflows in public repos after 60 days without activity; re-enable with `gh workflow enable stale-data.yml`.

**Recommended Logpush alerts:**

| Alert | Rule | Why |
|---|---|---|
| Source broke | `event=cron AND outcome=error` | Refused or unreadable publication leaves a gap in history |
| App failing | `outcome=error` above 1 % of `/api` or `/mcp` requests over 10 min | |
| Sign-in broken | `route=/authorize AND status=503`, or a spike in `denied` on `/mcp` | IdP misconfigured or bad-token flood |
| Slow | p95 `ms` on `/api/today` above 1 s | |

**Corrupt-file incident replay** (committed 3 and 4 Dec editions):

```json
{"event":"cron","cron":"0 21 * * mon-fri","new":0,"duplicate":0,"rejected":1,"failed":0,"outcome":"error",
 "ingest":[{"adapter":"nabsa","as_of":"2026-12-04","rows":9,"error":"rejected: only 9 rows vs 292 in the previous report"}]}
```

1. *Source broke* fires while the page keeps showing the 3 Dec line-up with a rejection banner.
2. Inspect the broken file URL in `rejected_reports`, fix the parser or wait for NABSA to re-issue, then run `run_ingest` as an admin to clear the banner.

## Development

Run `npm run check` (the same command [ci.yml](../.github/workflows/ci.yml) runs on every push and PR; see [package.json](../package.json) for sub-scripts and fixture helpers). Deploys stay manual ([deploy.md](deploy.md)); demo narration notes are in [demo-script.md](demo-script.md).

Fixtures are served to `workerd` through a service binding (`vitest.config.ts`): committed originals in `fixtures/magyp/`, committed normalised NABSA snapshots in `fixtures/derived/`, and git-ignored raw PDFs/workbooks in `fixtures/raw/` (re-parsed when present to verify exact parity with `fixtures/derived/`).

### Adding a port

1. Add an `Adapter` (`src/core.ts`) under `src/adapters/` and extend the port/terminal/commodity alias tables in `src/core.ts` (and `src/terminals.ts` for river ordering).
2. Register it in `src/adapters/index.ts`. Review its terms in [sources.md](sources.md) before importing it in `src/cron.ts` / `src/index.ts` and adding it to `ENABLED_SOURCES`.
3. Add a parser test with a real fixture.

## Limits

- **Matching is by vessel name.** The `vessels` IMO registry starts empty.
- **Status is inferred** from agency timing cells, not confirmed with AIS.
- **History starts with the first stored report.** Week-on-week comparisons and congestion signals improve as daily editions accumulate.
- **Rate limits are approximate in production.** Cloudflare's Rate Limiting binding (`wrangler.jsonc`) counts per location; a burst of ~70 requests (65 parallel) produced no 429. A hard limit requires a custom domain with a WAF rule.
- **IdP role revocation waits for the next sign-in** (up to the 7-day refresh-token lifetime unless grants are deleted in `OAUTH_KV`).
