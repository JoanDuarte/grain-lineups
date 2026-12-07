# grain-lineups

**Argentina's grain vessel line-ups as one versioned dataset: which ships are loading in Gran Rosario today, what changed since the last report, and where the sources disagree. As a web app and as an MCP server for Claude.**

[![CI](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml/badge.svg)](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-grain--lineups.joanduarte.workers.dev-1f6f4a)](https://grain-lineups.joanduarte.workers.dev)
[![MCP](https://img.shields.io/badge/MCP-OAuth_2.1-555)](docs/auth.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JoanDuarte/grain-lineups)

[![Demo: the San Lorenzo and Rosario line-up with vessels alongside, arrived and expected, then the What changed tab filtered to the vessels that sailed and the ETAs that moved since the previous NABSA report](docs/grain-lineups-demo.gif)](https://grain-lineups.joanduarte.workers.dev)

▶ [Watch the 1-minute demo](docs/grain-lineups-demo.mp4) (web app, river view, weekly note, and Claude Code querying the live MCP server).

## Contents

[Why this exists](#why-this-exists) · [Try it](#try-it) · [Use it from Claude](#use-it-from-claude) · [Architecture](#architecture) · [Evaluation](#evaluation) · [Security](#security) · [Observability](#observability) · [What you get](#what-you-get) · [Sources](#sources) · [What the data taught us](#what-the-data-taught-us) · [Development](#development) · [Limits](#limits)

## Why this exists

Every weekday, grain desks trading Argentine origin get the shipping agency's line-up as a PDF of about 290 vessel positions. Someone re-types it into a spreadsheet and compares it with yesterday's by eye, looking for what sailed, what arrived, whose ETA slipped and whose tonnage was cut.

A miss is expensive. If you don't see a terminal's queue growing, you commit a cargo to a loading window the ship can't make, and the vessel waits at anchorage on demurrage, which for a bulk carrier typically runs to tens of thousands of dollars a day.

This keeps every edition as an immutable version, so "what changed" is a computed diff, not a judgement call, and anyone can ask about it in plain language.

## Try it

**Locally, in about 2 minutes, with no Cloudflare account:**

```sh
npm install
npm run db:migrate && cp .dev.vars.example .dev.vars
npm run dev                                   # builds web/ and serves everything on http://localhost:8787
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest   # fetch today's NABSA + MAGyP (live)
open http://localhost:8787
```

**With Docker** (no Node needed): `docker build -t grain-lineups . && docker run --rm -p 8787:8787 grain-lineups`, then run the same `curl` to fill it.

**On your own Cloudflare account:** use the *Deploy to Cloudflare* button above. It creates the D1 database, the R2 bucket and the KV namespace, and applies the migrations. It deploys the app only, not the cron, so the copy starts empty: fill it with the `run_ingest` tool as an admin. [docs/deploy.md](docs/deploy.md) has the details.

## Use it from Claude

`/mcp` is a remote MCP server (streamable HTTP) behind **OAuth 2.1**. You sign in with your company identity (Microsoft Entra ID or any OIDC provider), and your role there decides what you can do:

| Role in the IdP | Can |
|---|---|
| `Lineups.Read` | Use all 13 query tools below |
| `Lineups.Admin` | Also `run_ingest` (fetch the publications now) and `generate_weekly_note` |

- **claude.ai:** Settings → Connectors → *Add custom connector*, URL `https://<host>/mcp`.
- **Claude Code:** `claude mcp add --transport http grain-lineups https://<host>/mcp`, then `/mcp` to sign in.
- **Locally:** the consent page has *Allow as read* and *Allow as admin* buttons instead of an IdP, and `Authorization: Bearer local-mcp-token` works for `curl`. Both work on localhost only.

Setup, Entra ID step by step and the security model: [docs/auth.md](docs/auth.md).

> **Live demo vs. this code:** company sign-in (OAuth 2.1 / Entra ID) is in the code and tested locally. The live demo still runs the previous version, where `/mcp` takes a static Bearer token; it switches to company sign-in once the app is registered in Entra.

Then ask:
- *"What changed in Rosario since yesterday? Only vessels that sailed or whose ETA slipped."*
- *"Which vessels load soybean meal in the next 7 days, compared with last week?"*
- *"Which terminals have the longest queue in days of loading, and who is waiting?"*
- *"Does MAGyP's 15-day corn figure for San Lorenzo match the vessel line-up? Which vessels explain the gap?"*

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

## Architecture

```mermaid
flowchart LR
  subgraph src[Publishers]
    N[NABSA<br/>daily PDF]
    M[MAGyP<br/>xlsx]
  end
  subgraph cf[Cloudflare]
    C["grain-lineups-cron<br/>private Worker, no HTTP<br/>weekdays 21:00 UTC"]
    D[(D1<br/>versioned reports,<br/>rows, events, notes)]
    R[(R2<br/>MAGyP originals)]
    A["grain-lineups<br/>web app · /api · /mcp"]
    K[(KV<br/>OAuth grants)]
  end
  G[AI Gateway<br/>Claude]
  I[Company IdP<br/>Entra ID / OIDC]
  U[Desk<br/>browser]
  L[Claude<br/>MCP client]

  N & M -->|fetch, parse, normalise| C
  C -->|new version if content changed| D
  C --> R
  C -->|Fridays: facts| G -->|note, every number checked| D
  D --> A
  A --- K
  I -.->|sign-in, roles| A
  A -->|web app, /api| U
  A -->|MCP, OAuth 2.1| L
```

- **Two Workers, one database.** The cron Worker writes and has no HTTP surface at all. The app Worker serves the page, the JSON API and the MCP server.
- **Versions, not overwrites.** Each distinct content (sha256 of the normalised rows) is a new `report_id`. A diff between two stored versions answers "what changed". Each new version is also turned into events (sailed, arrived, ETA moved), and the weekly flows and congestion come from those events.
- **One adapter per source.** Adapters map their format onto one `LineupRow` schema in `src/core.ts`. Adding Santos or Paranaguá is one adapter ([how](#adding-a-port)).

More detail: [Architecture notes](#architecture-notes) below, and the schema in [migrations/](migrations/).

## Evaluation

All of these are tests (`npm test`, inside the Workers runtime). The parser comparison needs the raw files, so it runs locally, not in CI.

- **The PDF parser is checked against an independent copy.** On two editions, our parse of NABSA's PDF matches an Excel copy of the same line-up on **568 of 569 rows** (vessel, cargo, tonnes). The test fails below 99 %.
- **The weekly note can't invent numbers.** A model writes the note from numbered facts `[F1]…[Fn]`, and a validator rejects it if any number is missing from the fact it cites. It gets one retry with the problems listed; if it fails again, nothing is stored. Tests cover a note that passes, one that is fixed on retry, and one that keeps inventing.
- **The diff is pinned to real editions.** The NABSA snapshots from 30 Nov to 4 Dec 2026 are committed. Ingest, diff, history, API and MCP tests run on them.
- **The suite:** 63 tests. 7 of them need the non-redistributable raw files, so they skip on a clean clone and in CI.

## Security

These were found by attacking the live app (abuse pass, 7 Dec 2026). Each fix has a test in [test/abuse.test.ts](test/abuse.test.ts) or [test/auth.test.ts](test/auth.test.ts).

| Attack | Before | Now |
|---|---|---|
| `/api/week?group_by=__proto__` (or any non-key) | Reached the SQL: 500 | 400; only known keys reach the query |
| 150 ports in one request | 500 in production (D1 bind limit) | Deduplicated and capped at 10 |
| `LIMIT -1` and 100,000-character strings on MCP tools | Unbounded query | Validation error before D1 (limits ≥ 1, strings ≤ 100, lists ≤ 10) |
| A vessel or charterer named `=HYPERLINK(…)` | Ran as a formula when the CSV was opened in Excel | Neutralised |
| Corrupt NABSA PDF (parses to 9 of 292 rows) | Would have recorded ~280 vessels as sailed | Refused, recorded, and flagged on the page |
| Request flood | Unlimited | 60/min per IP on `/api`, 30/min on `/mcp` and OAuth (429) |
| Shared Bearer token on `/mcp` | One static secret for everyone | OAuth 2.1 + company IdP. The id_token is checked (signature, `iss`, `aud`, `exp`, `nonce`). The role comes from the IdP, never from the client |

Uncaught errors answer `{"error":"internal error"}`, never a stack trace. The page has a CSP with no inline scripts and no framing. The deployed bundles don't contain the code of sources we may not republish ([docs/sources.md](docs/sources.md)).

## Observability

Both Workers write one JSON line per event to **Workers Logs**, where every field can be queried:

Example lines:

```json
{"event":"request","req_id":"8f3a…","method":"GET","route":"/api/today","status":200,"ms":34,"outcome":"ok"}
{"event":"tool","req_id":"9c21…","tool":"lineup_window","ms":41,"outcome":"ok","admin":false}
{"event":"cron","cron":"0 21 * * 1-5","new":2,"duplicate":5,"rejected":0,"failed":0,"outcome":"ok","ms":8120,"ingest":[…]}
```

- **What gets logged.** For each request: the path (never the query string, which carries OAuth codes), the status, the latency, and an outcome (`ok`, `client_error`, `denied`, `rate_limited`, `error`). For each MCP tool call: the tool name, never its arguments. For each cron run: how many reports were new, duplicate, rejected or failed.
- **What never gets logged.** Tokens, IP addresses or headers. `test/observability.test.ts` checks this.
- **Request ids.** Every response carries `x-request-id`, so a user's report can be matched to its log lines.

**Alerts worth having.** Push the logs to the team's log tool with Logpush and set:

| Alert | Rule | Why |
|---|---|---|
| Source broke | `event=cron AND outcome=error` | A refused or unreadable publication: the history has a hole until it is fixed |
| Data went stale | No `event=cron` with `new>0` for NABSA in 2 weekdays | NABSA keeps only 5 editions online, so each missed day is lost for good |
| App failing | `outcome=error` above 1 % of `/api` or `/mcp` requests over 10 min | |
| Sign-in broken | `route=/authorize AND status=503`, or a spike in `denied` on `/mcp` | IdP misconfigured, or a client hammering with bad tokens |
| Slow | p95 `ms` on `/api/today` above 1 s | |

**What an incident looks like.** This is a replay of the real corrupt-file case, run against the committed 3 and 4 Dec editions. The cron logs:

```json
{"event":"cron","cron":"0 21 * * 1-5","new":0,"duplicate":0,"rejected":1,"failed":0,"outcome":"error",
 "ingest":[{"adapter":"nabsa","as_of":"2026-12-04","rows":9,"error":"rejected: only 9 rows vs 292 in the previous report"}]}
```

1. *Source broke* fires.
2. The page keeps showing the 3 Dec line-up, with a banner saying the 4 Dec report was rejected and why.
3. The broken file's URL is in `rejected_reports`. Fix the parser, or wait for NABSA to re-issue the file.
4. An admin runs `run_ingest`. The banner clears once a good version is stored.

## What you get

**Web app (`/`):** React with shadcn/ui-style components (`web/`), served as static assets by the same Worker.
- **River band:** vessels and tonnes alongside, arrived and expected, the changes since the previous report as chips you can click, and the cargo mix.
- **What changed:** sailed, arrived or berthed, new, ETA/ETB slips in days (one-month jumps flagged as likely typos), tonnage changes, vessels dropped before berthing.
- **Line-up:** every position with terminal, timing, cargo, tonnes, destination and shipper, plus MAGyP's 15-day programme. Filter, *Download CSV*, and a link to the NABSA original.
- **River:** terminals in river order from Timbúes to Arroyo Seco, each with its vessels, cargo mix, days of line-up and who is waiting.
- **Week:** tonnes sailed per week by terminal, commodity, shipper or destination, with MAGyP's own figure under it.
- **Weekly note:** each number is a citation you can hover.

<img src="docs/img/river.png" alt="River view: terminals from Timbúes downstream, each with vessels, cargo mix and days of line-up" width="49%"> <img src="docs/img/note.png" alt="Weekly note with a citation on every number and the facts it may use" width="49%">

## Sources

| Source | Format | Ingested as | Published here |
|---|---|---|---|
| **NABSA** (Agencia Marítima NABSA) | Daily PDF; the latest plus 4 prior editions online | `nabsa`, vessel level | Normalised rows with attribution. The PDF itself is never stored or republished |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios) | xlsx + HTML | `magyp` (15-day port totals, plus the vessel list when it adds up to them), `magyp_weekly` (loaded and announced per terminal) | Rows, and the original files in R2, with attribution |
| ANTARES, via Williams Agroservicios | Daily xlsx | `antares` | **No.** A local-only internal cross-check, never scheduled or published |
| BCR (Bolsa de Comercio de Rosario) | xls | Not ingested | Built from NABSA's data, and "Todos los derechos reservados" |

Terms, robots.txt and the decisions behind each row: [docs/sources.md](docs/sources.md).

## What the data taught us

Each of these is kept as a test.

- **ETAs refer to different points.**
  - NABSA mixes `ETA REC` (the Recalada pilot station), `ETA … ROADS` and a bare `ETA` (the port), and a second agency adds `ETREADY` and `AT FARO`.
  - Each ETA carries an `eta_ref`. A move from "ETA Recalada 04/12" to "ETA port 05/12" is progress, not a one-day slip.
- **One-month jumps are flagged.** *RICHMOND PARK* (29/11 → 29/12) and *GINGA THRESHER* (04/12 → 04/01) moved exactly one month between two editions. The diff flags `possible_month_typo`.
- **Terminal names differ by source.** "RENOVA NORTH" and "RENOVA-NORTH", "DREYFUS TIMBUES" and "LDC TIMBUES" each map to one canonical name per port. The source's own spelling is kept in `terminal_raw`.
- **MAGyP's 15-day workbook can pair current totals with a stale vessel sheet.**
  - In the 2 Dec file, the vessel sheet adds up to 99,500 t of wheat at San Lorenzo, against 1,239,205 t in the totals sheet of the same file. Only 10 of its 166 vessels appear in NABSA.
  - The adapter now keeps the vessels only when they add up to the totals (within 25 %).
- **Agencies disagree** on tonnage, ETA and destination for the same vessels. `source_discrepancies` shows where.

## Development

```sh
npm test              # build web/, then vitest inside workerd (@cloudflare/vitest-plugin)
npm run typecheck     # Worker and web/
npm run lint          # oxlint, correctness rules
npm run fixtures:fetch && npm run fixtures:derive   # optional: today's raw files → fixtures/derived/
```

- **CI.** [GitHub Actions](.github/workflows/ci.yml) runs lint, the typecheck and the tests on every push and pull request. It never deploys.
- **Deploying.** Deploys are manual: [docs/deploy.md](docs/deploy.md).
- **Demo.** [docs/demo-script.md](docs/demo-script.md).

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

Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). No warranty; check with the agencies before operational use.
