# grain-lineups

**Live demo: [grain-lineups.joanduarte.workers.dev](https://grain-lineups.joanduarte.workers.dev)** · MCP at `https://grain-lineups.joanduarte.workers.dev/mcp` (Bearer token)

**Which ships are loading grain in Gran Rosario today, what changed since the last report, and where the sources disagree.** One versioned table built from the shipping agencies' daily PDFs and the government's Excel files, served as a web app and as an MCP server you can query from Claude. Each run adds to a history the agencies do not keep online: tonnes sailed per week, congestion per terminal, and a weekly note whose every number is checked against the data.

- **For:** grain operations, freight/chartering and trading desks with Argentine origination (Up-River Paraná, Bahía Blanca, Necochea).
- **Problem:** Argentine line-ups arrive as a daily agency PDF and weekly government spreadsheets. Each desk re-keys them every morning, and finds what changed (sailed, arrived, ETA slipped, tonnage cut) by comparing yesterday's PDF by eye.
- **What it does:** a Cloudflare Worker fetches the publications on a cron and normalises ports, terminals and commodities. Every publication becomes an immutable version, so "what changed" is a diff between two stored snapshots, not a guess.

![Gran Rosario: vessels alongside, arrived and expected, the changes since the previous NABSA report, and the cargo mix](docs/img/page.png)

## Try it locally (2 minutes, no Cloudflare account)

```sh
npm install
npm run db:migrate && cp .dev.vars.example .dev.vars
npm run dev                                   # builds web/ and serves everything on http://localhost:8787
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest   # fetch today's NABSA + MAGyP (live)
open http://localhost:8787                    # the app above; the port tabs switch to Bahía Blanca or Necochea
```

MCP: connect a client to `http://localhost:8787/mcp` with header `Authorization: Bearer local-mcp-token`, for example `npx @modelcontextprotocol/inspector`. Then ask:

- *"What changed in Rosario since yesterday? Only vessels that sailed or whose ETA slipped."*
- *"How much soybean meal is lined up at San Lorenzo for Vietnam, and on which vessels?"*
- *"Total wheat by destination for Bahía Blanca in the latest report."*
- *"Does MAGyP's 15-day corn figure for San Lorenzo match the vessel line-up? Which vessels explain the gap?"*
- *"Show me BOCHEM MUMBAI's history: terminals, cargo, and how its ETA moved."*
- *"Which vessels load soybean meal in the next 7 days, compared with last week?"*
- *"Which terminals have the longest queue in days of loading, and who is waiting?"*
- *"Which vessels does MAGyP list that NABSA does not?"*

Tests: `npm test` (Workers runtime, real published files as fixtures). Deploying: [docs/deploy.md](docs/deploy.md). Demo script: [docs/demo-script.md](docs/demo-script.md).

---

## What you get

**Web app (`/`)**: React with shadcn/ui-style components (`web/`), served as static assets by the same Worker over JSON endpoints (`/api/today`, `/api/river`, `/api/week`, `/api/note`).
- **River band:** vessels and tonnes alongside, arrived and expected for the chosen ports, the changes since the previous report as counts you can click, and the cargo mix. Its percentages are computed from the tonnes in the line-up, not fixed.
- **What changed:** sailed (gone while alongside), arrived or berthed, new, ETA/ETB slips in days (month typos flagged), tonnage changes, and vessels dropped before berthing.
- **Line-up:** every position with terminal, timing, cargo, tonnes, destination and shipper, plus MAGyP's 15-day programme. Filter box and **Download CSV**; **Open source PDF** links to the NABSA original.
- **River:** terminals upstream → downstream (Timbúes to Arroyo Seco, grouped by town), each with its vessels, cargo mix, days of line-up and who is waiting. A schematic, not a map.
- **Week:** tonnes sailed per week by terminal, commodity, shipper or destination, with MAGyP's own "loaded" figure under it.
- **Weekly note:** written by a model from a numbered fact sheet; each number is a citation you can hover.
- Port tabs for San Lorenzo · Rosario (Gran Rosario: Timbúes, PGSM, Arroyo Seco, Gral. Lagos and VGG are filed under those two ports by NABSA), Bahía Blanca and Necochea.

<img src="docs/img/river.png" alt="River view: terminals from Timbúes downstream, each with vessels, cargo mix and days of line-up" width="49%"> <img src="docs/img/note.png" alt="Weekly note with a citation on every number and the facts it may use" width="49%">

**History** (`src/history.ts`): each new report is diffed with the previous one and the result kept as events (`lineup_events`: sailed, arrived, berthed, ETA shift, tonnage change…). From them:
- *weekly flows*: tonnes sailed per Monday week, against MAGyP's "loaded" per terminal (MAGyP's weeks run Tuesday–Monday);
- *congestion*: who is waiting and since when, observed waits arrival → berth, days of line-up (tonnes due in 7 days ÷ last week's MAGyP pace) and ETA reliability per terminal.

**Weekly note** (`src/note.ts`): the Worker builds facts `[F1] … [Fn]` from the data, a Claude model (Vercel AI Gateway, AI SDK) writes a short note citing them, and a validator rejects it if any number is not in a cited fact. It gets one retry with the problems listed; if it still fails, nothing is stored.

**MCP server (`/mcp`)**, streamable HTTP with a Bearer token:

| Tool | What it answers |
|---|---|
| `changes_since_last_report` | Added/removed vessels (removed while alongside = likely sailed), ETA/ETB/ETF, tonnage, terminal, status and destination changes. Optional `ports` filter, e.g. Gran Rosario |
| `search_lineup` | Rows from the latest report, filtered by port, commodity, vessel, destination, status and ETA window |
| `totals` | Tonnes and vessel counts by commodity, destination, port, charterer, terminal or status (two levels) |
| `reconcile_with_magyp` | MAGyP's 15-day port totals vs the vessel-level line-up |
| `vessel_history` | A vessel across every stored report (by name, or IMO if registered) |
| `source_discrepancies` | Two agencies compared per vessel+port+commodity: tonnage, ETA (same reference point), terminal and destination |
| `list_reports` | Stored versions |
| `lineup_window` | Vessels alongside, at anchorage or due within N days for a commodity; `compare_to: previous_week` |
| `weekly_flows` | Tonnes sailed per week by terminal, commodity, shipper, destination or port, with MAGyP's loaded figure |
| `congestion` | Waiting vessels, observed waits, days of line-up and ETA reliability per terminal |
| `shippers` | Tonnes sailed per shipper, and what each has in the line-up by destination |
| `nabsa_vs_magyp` | MAGyP's 15-day vessel list vs NABSA, vessel by vessel: only in one, tonnage and terminal differences |
| `weekly_note` | The latest verified weekly note with its facts |

## Sources

| Source | Format | Ingested as | Published here |
|---|---|---|---|
| **NABSA** (Agencia Marítima NABSA) | daily PDF, latest + 4 prior editions online | `nabsa`, vessel level | Normalised rows with attribution. The PDF itself is never stored or republished |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios) | xlsx + HTML | `magyp` (15-day port totals, plus the vessel list when it adds up to them), `magyp_weekly` (loaded/announced per terminal) | Rows, and the original files in R2, with attribution |
| ANTARES, via Williams Agroservicios | daily xlsx | `antares` | **No.** Local-only internal cross-check, never scheduled or published |
| BCR (Bolsa de Comercio de Rosario) | xls | not ingested | Its line-up is "elaborado sobre la base de datos de NABSA" (a duplicate of NABSA) and is "Todos los derechos reservados" |

Terms, robots and the decisions behind each row: [docs/sources.md](docs/sources.md).

## What we learned from the data (kept as tests)

- **ETAs refer to different points.** NABSA mixes `ETA REC` (Recalada pilot station), `ETA … ROADS` and bare `ETA` (port), and a second agency adds `ETREADY` and `AT FARO`. Each ETA carries an `eta_ref`. A vessel moving from "ETA Recalada 04/12" to "ETA port 05/12" is progress, not a one-day slip. The page and the diff report it that way.
- **One-month jumps get flagged.** *RICHMOND PARK* (ETA 29/11 → 29/12) and *GINGA THRESHER* (04/12 → 04/01) moved exactly one month between two NABSA editions. The diff flags `possible_month_typo` so someone checks it.
- **Terminal names differ by source** ("RENOVA NORTH" / "RENOVA-NORTH", "DREYFUS TIMBUES" / "LDC TIMBUES", "BERTH 6" / "PIER 6 - QQN TERMINAL"). They are mapped to one canonical name per port, and the source's own spelling is kept in `terminal_raw`.
- **Agencies disagree.** On the same vessels, two independent agencies differ materially on tonnage, ETA and destination. That is what `source_discrepancies` is for. The second agency's rows are not published (see Sources).
- **MAGyP's 15-day workbook can pair current totals with a stale vessel sheet.** In the file dated 02/12 the vessel sheet adds up to 99,500 t of wheat at San Lorenzo against 1,239,205 t in the totals sheet of the same file, and it is corn-heavy, as an off-season list would be. Only 10 of its 166 vessels appear in NABSA's line-up. The adapter now keeps the vessels only when they add up to the totals (within 25 %); otherwise it stores the totals alone and says so in the label, and `nabsa_vs_magyp` reports that there is no usable vessel list.
- **The NABSA PDF parser is checked row by row** against an Excel copy of the same line-up (≥ 99 % identical rows). pdf.js sometimes merges neighbouring cells ("UNITED KINGDOM ARGENTINA"), and the parser splits them at the column boundary.

## Architecture

```
          Cron 0 21 * * 1-5 (18:00 ART)               POST /ingest (INGEST_TOKEN, backfill)
                         │                                         │
                         ▼                                         ▼
     ┌────────────────────────── runAdapters(env, ids) ───────────────────────────┐
     │   adapters/nabsa.ts (PDF, pdf.js)    adapters/magyp.ts (xlsx)   (+ santos.ts…) │
     │      fetch → parse → ParsedReport { source, as_of, label, rows[], totals[] }   │
     └──────────────────────────────────┬──────────────────────────────────────────┘
                                        │ ingest.ts: content sha256 → skip if seen; canonical terminal
                    ┌───────────────────┴────────────────────┐
                    ▼                                        ▼
        R2  raw/{channel}/{as_of}/{sha256}.{ext}      D1  reports      (1 row = 1 published version)
        only where redistribution is allowed (MAGyP)       lineup_rows  (immutable snapshot per version)
                                                           port_totals  (aggregates)
                                                           vessels      (IMO registry)
                                                             │
                                  queries.ts: search · diff · totals · discrepancies · reconcile
                                         │                                        │
                    history.ts (events, weekly flows, congestion) · note.ts (facts → model → validator)
                                         │                                        │
                     /api/* (api.ts) + web/ (React, static assets)      /mcp  (Agents SDK createMcpHandler, Bearer)
```

Two Workers share the code and one D1 database. `grain-lineups-cron` (`src/cron.ts`, `wrangler.cron.jsonc`) writes: it runs the cron for NABSA and MAGyP, writes the note on Fridays, and has no HTTP surface (no workers.dev, no routes, every request 404). `grain-lineups` (`src/index.ts`, `wrangler.jsonc`) reads: the public page, the JSON API and the MCP. Both bundles contain only the NABSA and MAGyP adapters; `src/local.ts` adds the local-only Williams cross-check for `npm run dev`.

- **Generic core** (`src/core.ts`): the `LineupRow` schema, the `Adapter` interface, and normalisation of ports, terminals, commodity codes, vessel keys, and `dd/mm` dates with year inference. Adapters only map their format onto it. A new port (Santos, Paranaguá) is one adapter.
- **Versioning:** each distinct *content* (sha256 of the normalised rows) gets `report_id = {source}:{as_of}:{sha12}`. The original file's sha256, URL and fetch time are kept even when the file is not. Re-running the cron stores nothing new.
- **Diff key:** a *position* is `vessel + port + commodity`, with parcels summed. A terminal change is reported as a change, not as a new vessel.
- **Status** (`expected | arrived | berthed`) is inferred from which timing cells are filled. NABSA publishes ETF (finish of operations), so it is stored as `etf`, not relabelled as ETS.
- **IMO:** none of these sources publish it. The `vessels` table maps a vessel name to an IMO from a source you are licensed to use, and every query joins it (see `migrations/0002_terminals_vessels.sql`). Matching across reports is still by name.
- **Schema:** [migrations/](migrations/). The raw text (`commodity_raw`, `terminal_raw`, `timing_raw`) is kept next to every normalised value.

## Tests

```sh
npm test                  # vitest inside workerd via @cloudflare/vitest-plugin
npm run typecheck
npm run fixtures:fetch    # optional: download today's raw files into fixtures/raw/ (git-ignored)
npm run fixtures:derive   # re-parse fixtures/raw/ into fixtures/derived/*.json
```

Tests run in the Workers runtime against real published files, served from disk through a service binding:
- `fixtures/magyp/`: the original MAGyP files (committed).
- `fixtures/derived/`: parsed NABSA snapshots, 30 Nov – 4 Dec 2026 (committed, normalised facts only). Ingest, diff, history, API, note and MCP tests run from these (the note test uses a mock model).
- `fixtures/raw/`: original NABSA PDFs (not redistributable, so git-ignored). When present, the parser tests re-parse them and must reproduce `fixtures/derived/` exactly.
- A clean clone runs the suite with the raw-file and second-agency tests skipped.

## Adding a port (e.g. Santos)

1. Create `src/adapters/santos.ts` exporting an `Adapter` (`id`, `channel`, `redistributeRaw`, `fetch(fetchFn, now)`). Map columns to `LineupRow` with `normPort`, `parseDayMonth` and `clean` from `core.ts`, and set `country: "BR"`.
2. Add port, terminal and commodity spellings to the alias tables in `core.ts`.
3. Register it in `ADAPTERS` (`src/adapters/index.ts`), and import it in `src/cron.ts` (and `src/index.ts`) if it should run when deployed. Add it to `ENABLED_SOURCES` once its terms are reviewed in `docs/sources.md`.
4. Add a parser test with a real fixture.

## Limits

- Matching across reports and sources is by vessel name. The IMO registry starts empty, and you fill it from a licensed source.
- Terminal aliases cover the ports in the fixtures; unknown names pass through cleaned. NABSA's "COFCO INTL. NORTH/SOUTH BERTH" is COFCO Timbúes, confirmed against BCR's table (same vessel, same 210,000 t).
- Status is inferred from timing cells. The page and MCP show the agency's line-up; they do not confirm positions with AIS.
- History starts with the first stored report: week-on-week comparisons and congestion signals improve as the cron accumulates days.
- Rate limit: Cloudflare's native Rate Limiting binding (`ratelimits` in `wrangler.jsonc`) limits each IP to 60 requests a minute on `/api/*` and 30 on `/mcp` (429 past it). In local `wrangler dev` it cuts off exactly; in production the count is approximate (per location), and a burst of ~250 requests was not seen to be cut off. A firm limit needs a custom domain with a WAF rate-limiting rule.
- The public app has no ingest endpoint and no cron; only the private cron Worker writes ([docs/deploy.md](docs/deploy.md)). `npm run db:pull` copies the deployed history into a local database.

Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). No warranty; check with the agencies before operational use.
