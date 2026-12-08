# grain-lineups

**A versioned data feed of Argentina's grain vessel line-ups.** Every weekday it reads the shipping agency's line-up for the Paraná River ports, stores it as a new version, and computes what changed. It serves the result as a web page, a JSON API and an MCP server for Claude.

[![CI](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml/badge.svg)](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-grain--lineups.joanduarte.workers.dev-1f6f4a)](https://grain-lineups.joanduarte.workers.dev)
[![MCP](https://img.shields.io/badge/MCP-OAuth_2.1-555)](docs/auth.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JoanDuarte/grain-lineups)

```text
GRAN ROSARIO LINE-UP · NABSA Circ. 227 · report of Fri 4 Dec 2026 · read from the live API on 7 Dec

  ALONGSIDE     19 vessels       599,282 t
  ARRIVED        6 vessels       196,000 t     waiting at anchorage
  EXPECTED     114 vessels     3,632,835 t
               ───            ──────────
               139 vessels     4,428,117 t     wheat 40% · soy meal 30% · corn 17% · soy oil 8% · other 5%
               137 distinct    (2 ships have parcels under two statuses)

  SINCE Circ. 226 (Thu 3 Dec)    11 sailed · 1 arrived · 12 new · 12 ETA moved · 2 tonnage changed · 1 dropped

  EDITION BY EDITION              01   02   03   04 Dec
  sailed               ▄█▆▇        5   13    9   11      980,065 t left the line-up that week
  new                  ▄▆█▅       11   18   23   12
  ETA moved            ▇▅█▅       18   11   20   12
```

<a href="#03--river-and-map"><img src="docs/img/parana.svg" alt="Schematic of the Paraná River from Timbúes down to Arroyo Seco, one square per vessel call at a terminal: Timbúes 41 calls, Puerto General San Martín 57, San Lorenzo 27, Rosario 4, Villa Gobernador Gálvez to Alvear 19, General Lagos to Arroyo Seco 11 (a ship loading at two terminals counts twice), coloured by alongside, arrived and expected (NABSA Circ. 227, 4 Dec 2026)" width="100%"></a>

▶ [Watch the 1-minute demo](docs/grain-lineups-demo.mp4): the day's numbers, a week of changes edition by edition, the river, the weekly note, and Claude asking the live MCP server.<br>
<sub>Narrated by Joan Duarte (AI voice clone).</sub>

## Contents

[01 Today](#01--today) · [02 What changed](#02--what-changed) · [03 River and map](#03--river-and-map) · [04 Weekly history](#04--weekly-history) · [05 Congestion](#05--congestion) · [06 Weekly note](#06--weekly-note) · [07 Ask Claude (MCP)](#07--ask-claude-mcp) · [Pipeline](#pipeline) · [Run it](#run-it) · [Evaluation](#evaluation) · [Security](#security) · [Observability](#observability) · [Sources](#sources) · [What the data taught us](#what-the-data-taught-us) · [Development](#development) · [Limits](#limits)

## 01 · Today

Every weekday, NABSA (a shipping agency) publishes Gran Rosario's line-up as a PDF of about 290 vessel positions: who is alongside which terminal, who has arrived and waits at anchorage, and who is expected, with cargo, tonnes, destination and shipper. Grain desks re-type it into a spreadsheet and compare it with yesterday's by eye. A miss is expensive. If you don't see a terminal's queue growing, you commit a cargo to a loading window the ship can't make, and the vessel waits at anchorage on demurrage, which for a bulk carrier typically runs to tens of thousands of dollars a day.

grain-lineups reads it instead. Each edition becomes an immutable version (`nabsa:2026-12-04:f19b48062aef`), next to MAGyP's 15-day port totals and weekly loadings. The page opens on the numbers above, with the full line-up under them: filter it, *Download CSV*, or open the NABSA original.

| Endpoint | Returns |
|---|---|
| [`/api/today`](https://grain-lineups.joanduarte.workers.dev/api/today) | The latest line-up, counts by status, cargo mix, and the changes since the previous report |
| [`/api/river`](https://grain-lineups.joanduarte.workers.dev/api/river) | Terminals in river order with their vessels, days of line-up and who is waiting |
| [`/api/week`](https://grain-lineups.joanduarte.workers.dev/api/week) | Tonnes sailed per week and the congestion signals |
| [`/api/note`](https://grain-lineups.joanduarte.workers.dev/api/note) · [`/api/reports`](https://grain-lineups.joanduarte.workers.dev/api/reports) | The weekly note with its facts · every stored version |

## 02 · What changed

Two stored versions give a diff, not a judgement call. A *position* is `vessel + port + commodity`; a position removed while it was alongside counts as *sailed*, one removed before it berthed as *dropped*. ETA moves count only when the reference point stays the same (an "ETA Recalada" that becomes an "ETA port" is progress, not a slip). A jump of exactly one month is flagged as a likely typo.

<img src="docs/gif/changes.gif" alt="The live page: clicking the 11 sailed chip filters the What changed table to the vessels that sailed since Circ. 226, then the 12 ETA moved chip shows each slip in days, with RICHMOND PARK and GINGA THRESHER flagged as month typos" width="100%">

<img src="docs/img/pulse.svg" alt="What changed edition by edition, San Lorenzo and Rosario: 1 Dec 5 sailed, 11 new, 18 ETA moved; 2 Dec 13 sailed, 18 new, 11 ETA moved; 3 Dec 9 sailed, 23 new, 20 ETA moved; 4 Dec 11 sailed, 12 new, 12 ETA moved; sailed tonnes 160,600, 262,787, 264,000 and 292,678" width="100%">

Each new version is also written as events (sailed, arrived, ETA moved), and the weekly flows and congestion below are computed from those events.

## 03 · River and map

The River view puts the terminals in the order a ship meets them going downstream, from Timbúes to Arroyo Seco. Each card has its vessels alongside, arrived and expected, the cargo mix, the days of line-up, and who is waiting and since when.

<img src="docs/gif/river.gif" alt="The River tab scrolling from Timbúes (Renova North, Renova South, LDC Timbúes) through Puerto General San Martín and San Lorenzo down to General Lagos, each terminal card with its vessel counts, cargo bar, days of line-up and waiting ships" width="100%">

Terminal names differ between sources ("RENOVA-NORTH", "DREYFUS TIMBUES"). Each maps to one canonical name ([`src/core.ts`](src/core.ts)) placed in a town and in river order ([`src/terminals.ts`](src/terminals.ts)); the source's own spelling stays in `terminal_raw`.

## 04 · Weekly history

Tonnes sailed per week by terminal, commodity, shipper or destination, next to MAGyP's own "loaded" figure for the same terminals. In the week of 30 Nov, **980,065 t** left the Gran Rosario line-up from alongside.

<img src="docs/gif/week.gif" alt="The Week tab: tonnes sailed in the week of 30/11 per terminal, from Renova South 105,600 t down, total 980,065 t, and a vs prev. column that is still empty because only one week is stored" width="100%">

History starts with the first stored report (30 Nov 2026), so the *vs prev.* column fills in from the second week. `lineup_window` takes `compare_to: previous_week` for the same reason.

## 05 · Congestion

Days of line-up = tonnes due in the next 7 days ÷ the terminal's daily loading pace last week (MAGyP). Waiting = arrived at the roads or the pilot station, not yet alongside.

| Terminal | Days of line-up | Due in 7 d | MAGyP loaded, last week | Waiting now |
|---|---|---:|---:|---|
| Rosario / Cargill VGG | `██████▊ 13.4` | 127,800 t | 66,908 t | LADY SACHA, 11 days |
| San Lorenzo / San Benito | `██████▍ 12.7` | 207,500 t | 114,645 t | |
| San Lorenzo / Terminal 6 South | `████▊ 9.4` | 175,500 t | 130,416 t | STAR EVELINA, 3 days |
| Rosario / TPR Unit 7 | `████▋ 9.2` | 100,000 t | 76,340 t | |
| Rosario / LDC General Lagos | `████▋ 9.2` | 223,300 t | 169,664 t | JERA, 2 days |

NABSA Circ. 227, 4 Dec 2026. The same table, with ETA reliability per terminal, is the `congestion` tool and [`/api/week`](https://grain-lineups.joanduarte.workers.dev/api/week).

## 06 · Weekly note

On Fridays a model writes a short note from numbered facts `[F1]…[Fn]` computed from the data. A validator rejects the note if any number in it is missing from the fact it cites. It gets one retry with the problems listed; if it fails again, nothing is stored.

<img src="docs/gif/note.gif" alt="The Weekly note tab: the cursor goes over the citations F5, F13 and F16 and the fact each one points to is outlined, such as 980,065 t sailed in the week of 30/11 and LADY SACHA waiting 11 days at Cargill VGG" width="100%">

<sub>In the app each citation shows its fact as a tooltip and links to it; the green outline is added by the recording, because headless browsers do not draw native tooltips.</sub>

## 07 · Ask Claude (MCP)

<img src="docs/gif/mcp.gif" alt="Claude Code asked which vessels load soybean meal in Gran Rosario in the next 7 days: it calls the lineup_window tool on the live MCP server and answers with a table of the top 10 of 29 vessels, 735,150 t in total, from the NABSA line-up of 4 Dec" width="100%">

<sub>Re-rendered from a real `claude -p` run against the live `/mcp` on 7 Dec 2026: the prompt, the tool call and the answer are verbatim, the terminal window is drawn. No credentials appear in the recording or in its files.</sub>

`/mcp` is a remote MCP server (streamable HTTP) behind **OAuth 2.1**. You sign in with your company identity (Microsoft Entra ID or any OIDC provider), and your role there decides what you can do:

| Role in the IdP | Can |
|---|---|
| `Lineups.Read` | Use all 13 query tools below |
| `Lineups.Admin` | Also `run_ingest` (fetch the publications now) and `generate_weekly_note` |

- **claude.ai:** Settings → Connectors → *Add custom connector*, URL `https://<host>/mcp`.
- **Claude Code:** `claude mcp add --transport http grain-lineups https://<host>/mcp`, then `/mcp` to sign in.
- **Locally:** the consent page has *Allow as read* and *Allow as admin* buttons instead of an IdP, and `Authorization: Bearer local-mcp-token` works for `curl`. Both work on localhost only.

Setup, Entra ID step by step and the security model: [docs/auth.md](docs/auth.md).

> **Live demo:** runs this code without the Entra settings, so `/mcp` takes the static Bearer token (read role). It switches to company sign-in once the app is registered in Entra and the `OIDC_*` secrets are set; no code change.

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

More detail: [Architecture notes](#architecture-notes) below, and the schema in [migrations/](migrations/).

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

**On your own Cloudflare account:** use the *Deploy to Cloudflare* button above. It creates the D1 database, the R2 bucket and the KV namespace, and applies the migrations. It deploys the app only, not the cron, so the copy starts empty: fill it with the `run_ingest` tool as an admin. [docs/deploy.md](docs/deploy.md) has the details.

## Evaluation

All of these are tests (`npm test`, inside the Workers runtime). The parser comparison needs the raw files, so it runs locally, not in CI.

- **The PDF parser is checked against an independent copy.** On two editions, our parse of NABSA's PDF matches an Excel copy of the same line-up on **568 of 569 rows** (vessel, cargo, tonnes). The test fails below 99 %.
- **The weekly note can't invent numbers.** A model writes the note from numbered facts `[F1]…[Fn]`, and a validator rejects it if any number is missing from the fact it cites. It gets one retry with the problems listed; if it fails again, nothing is stored. Tests cover a note that passes, one that is fixed on retry, and one that keeps inventing.
- **The diff is pinned to real editions.** The NABSA snapshots from 30 Nov to 4 Dec 2026 are committed. Ingest, diff, history, API and MCP tests run on them.
- **The suite:** 64 tests. 7 of them need the non-redistributable raw files, so they skip on a clean clone and in CI.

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

Compatibility mode: while the `OIDC_*` secrets are unset, `/mcp` accepts the static `MCP_TOKEN` Bearer token (read role) as before; once they are set, only OAuth ([docs/auth.md](docs/auth.md)).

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
