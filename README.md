# grain-lineups

**Which ships are loading grain in Gran Rosario today, what changed since the last report, and where the sources disagree.** One versioned table built from the shipping agencies' daily PDFs and the government's Excel files, served as a web page and as an MCP server you can query from Claude.

- **For:** grain operations, freight/chartering and trading desks with Argentine origination (Up-River Paraná, Bahía Blanca, Necochea).
- **Problem:** Argentine line-ups arrive as a daily agency PDF and weekly government spreadsheets. Each desk re-keys them every morning, and finds what changed (sailed, arrived, ETA slipped, tonnage cut) by comparing yesterday's PDF by eye.
- **What it does:** a Cloudflare Worker fetches the publications on a cron and normalises ports, terminals and commodities. Every publication becomes an immutable version, so "what changed" is a diff between two stored snapshots, not a guess.

![Gran Rosario line-up page: vessels alongside, arrived and expected, and the changes since the previous NABSA report](docs/img/page.png)

## Try it locally (2 minutes, no Cloudflare account)

```sh
npm install
npm run db:migrate && cp .dev.vars.example .dev.vars
npm run dev                                   # http://localhost:8787
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest   # fetch today's NABSA + MAGyP (live)
open http://localhost:8787                    # the page above; ?ports=BAHIA%20BLANCA for another port
```

MCP: connect a client to `http://localhost:8787/mcp` with header `Authorization: Bearer local-mcp-token`, for example `npx @modelcontextprotocol/inspector`. Then ask:

- *"What changed in Rosario since yesterday? Only vessels that sailed or whose ETA slipped."*
- *"How much soybean meal is lined up at San Lorenzo for Vietnam, and on which vessels?"*
- *"Total wheat by destination for Bahía Blanca in the latest report."*
- *"Does MAGyP's 15-day corn figure for San Lorenzo match the vessel line-up? Which vessels explain the gap?"*
- *"Show me BOCHEM MUMBAI's history: terminals, cargo, and how its ETA moved."*

Tests: `npm test` (Workers runtime, real published files as fixtures). Deploying: [docs/deploy.md](docs/deploy.md). Demo script: [docs/demo-script.md](docs/demo-script.md).

---

## What you get

**Web page (`/`)**, server-rendered by the same Worker:
- Today's line-up for Gran Rosario (San Lorenzo + Rosario; Timbúes, PGSM, Arroyo Seco, Gral. Lagos and VGG are filed under those two ports by NABSA). It shows vessels alongside, arrived and expected, with terminal, timing (ETA/ETB/ETF), cargo, tonnes, destination and shipper.
- Changes since the previous report:
  - sailed (gone while alongside);
  - arrived or berthed;
  - new in the line-up;
  - ETA/ETB slips in days, with possible month typos flagged;
  - tonnage changes;
  - vessels dropped before berthing.
- MAGyP's 15-day loading programme for the same ports, as an official cross-check.
- `?ports=BAHIA%20BLANCA`, `?ports=NECOCHEA` or any port list, and `&all=1` to include non-agri cargo.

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

## Sources

| Source | Format | Ingested as | Published here |
|---|---|---|---|
| **NABSA** (Agencia Marítima NABSA) | daily PDF, latest + 4 prior editions online | `nabsa`, vessel level | Normalised rows with attribution. The PDF itself is never stored or republished |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios) | xlsx + HTML | `magyp` (15-day vessel list + port totals), `magyp_weekly` (loaded/announced per terminal) | Rows, and the original files in R2, with attribution |
| ANTARES, via Williams Agroservicios | daily xlsx | `antares` | **No.** Local-only internal cross-check, never scheduled or published |
| BCR (Bolsa de Comercio de Rosario) | xls | not ingested | Its line-up is "elaborado sobre la base de datos de NABSA" (a duplicate of NABSA) and is "Todos los derechos reservados" |

Terms, robots and the decisions behind each row: [docs/sources.md](docs/sources.md).

## What we learned from the data (kept as tests)

- **ETAs refer to different points.** NABSA mixes `ETA REC` (Recalada pilot station), `ETA … ROADS` and bare `ETA` (port), and a second agency adds `ETREADY` and `AT FARO`. Each ETA carries an `eta_ref`. A vessel moving from "ETA Recalada 04/12" to "ETA port 05/12" is progress, not a one-day slip. The page and the diff report it that way.
- **One-month jumps get flagged.** *RICHMOND PARK* (ETA 29/11 → 29/12) and *GINGA THRESHER* (04/12 → 04/01) moved exactly one month between two NABSA editions. The diff flags `possible_month_typo` so someone checks it.
- **Terminal names differ by source** ("RENOVA NORTH" / "RENOVA-NORTH", "DREYFUS TIMBUES" / "LDC TIMBUES", "BERTH 6" / "PIER 6 - QQN TERMINAL"). They are mapped to one canonical name per port, and the source's own spelling is kept in `terminal_raw`.
- **Agencies disagree.** On the same vessels, two independent agencies differ materially on tonnage, ETA and destination. That is what `source_discrepancies` is for. The second agency's rows are not published (see Sources).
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
                              /  page.ts (HTML)                         /mcp  (Agents SDK createMcpHandler, Bearer)
```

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
- `fixtures/derived/`: parsed NABSA snapshots, 30 Nov – 4 Dec 2026 (committed, normalised facts only). Ingest, diff, page and MCP tests run from these.
- `fixtures/raw/`: original NABSA PDFs (not redistributable, so git-ignored). When present, the parser tests re-parse them and must reproduce `fixtures/derived/` exactly.
- A clean clone runs the suite with the raw-file and second-agency tests skipped.

## Adding a port (e.g. Santos)

1. Create `src/adapters/santos.ts` exporting an `Adapter` (`id`, `channel`, `redistributeRaw`, `fetch(fetchFn, now)`). Map columns to `LineupRow` with `normPort`, `parseDayMonth` and `clean` from `core.ts`, and set `country: "BR"`.
2. Add port, terminal and commodity spellings to the alias tables in `core.ts`.
3. Register it in `ADAPTERS` (`src/ingest.ts`). Add it to `ENABLED_SOURCES` once its terms are reviewed in `docs/sources.md`.
4. Add a parser test with a real fixture.

## Limits

- Matching across reports and sources is by vessel name. The IMO registry starts empty, and you fill it from a licensed source.
- Terminal aliases cover the ports in the fixtures; unknown names pass through cleaned. A few NABSA berths with no confident mapping keep their own name (e.g. "COFCO INTL. SOUTH BERTH").
- Status is inferred from timing cells. The page and MCP show the agency's line-up; they do not confirm positions with AIS.
- Not deployed. See [docs/deploy.md](docs/deploy.md) for the steps.

Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). No warranty; check with the agencies before operational use.
