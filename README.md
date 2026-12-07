# grain-lineups

Normalised, versioned **vessel line-ups for grain ports**, with a remote **MCP server** that answers the questions an operations or freight desk asks every morning:

- What is loading at San Lorenzo / Bahía Blanca, for which destination, and when?
- **What changed since the last report?** New vessels, vessels gone, ETA slips, tonnage changes.
- **Where do two agencies disagree** about the same vessel?
- How does the vessel-level picture compare with the government's 15-day totals?

It starts with Argentina (Up-River Paraná / Gran Rosario, Bahía Blanca, Necochea) and is built so other ports (Santos, Paranaguá…) are one adapter each.
It runs entirely on Cloudflare: Workers, Cron Triggers, R2, D1, and an MCP endpoint built with the Agents SDK.
It does not predict prices. It turns three messy publications into one queryable history.

## What's in it

| Source | Format | Ingested as | Notes |
|---|---|---|---|
| **NABSA** (Agencia Marítima NABSA) | daily PDF, latest + 4 prior editions online | `nabsa`, vessel level | Parsed with pdf.js (`unpdf`) inside workerd, using text positions, so wrapped cells are handled |
| **ANTARES**, via **Williams Agroservicios** | daily xlsx | `antares`, vessel level | Independent second agency. **Local-only internal cross-check**: never run by the cron, never published, see [docs/sources.md](docs/sources.md) |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios) | xlsx + HTML | `magyp` (15-day vessel list + port totals), `magyp_weekly` (loaded/announced per terminal) | Government aggregates for reconciliation |

Findings from building it, kept in the tests:

- Williams' workbook has a `NABSA` sheet: it is the **previous business day's NABSA line-up**. The NABSA-PDF parser is checked row by row against it (≥ 99 % identical rows), but it is not ingested, because comparing NABSA with a copy of NABSA would make the discrepancy tool report agreement that isn't there.
- **ANTARES lags and is re-issued.** Williams puts the same ANTARES sheet into two consecutive dated files (1–2 Dec, 3–4 Dec), and its berthed/arrived vessels match NABSA from about two days earlier. Versions are therefore keyed on content, not file bytes. `source_discrepancies` pairs ANTARES with the NABSA edition whose berthed/arrived set overlaps most (the 3 Dec ANTARES sheet pairs with the 1 Dec NABSA, overlap 0.5), not with the same date.
- **The two agencies really do disagree.** Comparing that pair per vessel, port and commodity, a material share of the matched positions differ on tonnage (often by a whole parcel), on ETA (even at the same reference point, by several days) or on destination. That is why the discrepancy tool exists. Run it locally to see the details; ANTARES rows are not published (see [docs/sources.md](docs/sources.md)).
- **ETAs refer to different points.** NABSA mixes `ETA REC` (Recalada pilot station), `ETA … ROADS` and bare `ETA` (port), and ANTARES adds `ETREADY` and `AT FARO`. Each ETA gets an `eta_ref`. A change of reference (BOCHEM MUMBAI `ETA REC 04/12` → `ETA 05/12`) is reported as such, not as a one-day slip.
- **One-month jumps get flagged.** *RICHMOND PARK* (ETA 29/11 → 29/12) and *GINGA THRESHER* (04/12 → 04/01) moved exactly one month between two NABSA editions. The diff reports the shift and flags `possible_month_typo` so someone checks it. It may also be a real re-schedule.
- **pdf.js sometimes merges neighbouring cells** ("UNITED KINGDOM ARGENTINA"). The parser places cells by header x position and splits at the column boundary, and a test guards it.

## Architecture

```
            Cron 0 21 * * 1-5 (18:00 ART)              POST /ingest (token, for backfill)
                         │                                         │
                         ▼                                         ▼
     ┌────────────────────────── runAdapters(env, ids) ───────────────────────────┐
     │  adapters/nabsa.ts     adapters/williams.ts     adapters/magyp.ts   (+ santos.ts…) │
     │     fetch → parse → ParsedReport { source, as_of, label, rows[], totals[] }       │
     └──────────────────────────────────┬──────────────────────────────────────────┘
                                        │ ingest.ts: sha256 → skip if seen
                    ┌───────────────────┴────────────────────┐
                    ▼                                        ▼
        R2  raw/{channel}/{as_of}/{sha256}.{ext}      D1  reports (1 row = 1 published version,
        only for sources that allow it (MAGyP);            content + file sha256, url, fetched_at)
        NABSA/Williams: hash + url + date only             lineup_rows (snapshot per version)
                                                           port_totals (aggregates)
                                                             │
                                  queries.ts: search · diff · totals · discrepancies · reconcile
                                                             │
                                   /mcp  (createMcpHandler, stateless streamable HTTP)
```

- **Generic core** (`src/core.ts`): the `LineupRow` schema, the `Adapter` interface, and normalisation of ports, commodity codes, vessel keys, `dd/mm` dates with year inference, and Excel dates. Adapters only map their format onto it.
- **Versioning**: every distinct *content* (sha256 of label + normalised rows + totals) produces a new `report_id = {source}:{as_of}:{sha12}`, and its rows are an immutable snapshot. The original file's sha256, URL and fetch time are kept on the report. Re-running the cron, or re-receiving the same sheet in a new file, stores nothing new. Diffs compare two snapshots, so the history accumulates from the first day.
- **Diff key**: there is no IMO in these sources, so a *position* is `vessel_key + port + commodity`, with parcels to several destinations summed. A change of terminal is reported as a change, not as a new vessel.
- **Status** (`expected | arrived | berthed | unknown`) is inferred from which timing cells are filled: `ETA …` means expected, `AT REC/ROADS` means arrived, a bare `ETB` or `ETF` only means berthed. NABSA publishes **ETF** (finish of operations), so it is stored as `etf`, not relabelled as ETS.
- Tonnage units are normalised per source: the NABSA PDF prints `49.500` for 49,500 t, the Williams NABSA sheet stores `49.5` in kt, and ANTARES/MAGyP store tonnes.

### Schema (D1)

`lineup_rows`: `report_id, seq, country, port, terminal, vessel, vessel_key, imo, commodity, commodity_group, commodity_raw, operation, tons, status, eta, etb, etf, ets, destination, origin, charterer, timing_raw`. See [migrations/0001_init.sql](migrations/0001_init.sql).
The raw text (`commodity_raw`, `timing_raw`) is kept next to every normalised value.

## MCP tools

| Tool | What it answers |
|---|---|
| `search_lineup` | Rows from the latest report of each source, filtered by port, commodity, vessel, destination, status and ETA window |
| `changes_since_last_report` | Added/removed vessels (removed while alongside means likely sailed), plus ETA/ETB/ETF, tonnage, terminal, status and destination changes |
| `totals` | Tonnes and vessel counts by commodity, destination, port, charterer, terminal or status (two levels) |
| `source_discrepancies` | NABSA vs ANTARES, snapshot-aligned, per vessel+port+commodity: tonnage, ETA (same reference) and destination disagreements, and grain positions only one agency lists |
| `vessel_history` | A vessel across every stored report and source |
| `reconcile_with_magyp` | MAGyP's 15-day port totals vs the vessel-level NABSA line-up |
| `list_reports` | Stored versions |

### Example prompts

- *"How much soybean meal is lined up at San Lorenzo for Vietnam, and on which vessels?"*
- *"What changed in the NABSA line-up since yesterday? Only the vessels whose ETA slipped more than 3 days."*
- *"Total wheat by destination for Bahía Blanca in the latest report."*
- *"Which vessels do NABSA and Antares disagree on at San Lorenzo, and by how many tonnes?"*
- *"Show me BOCHEM MUMBAI's history: ports, cargo, and how its ETA moved."*
- *"Does MAGyP's 15-day corn figure for San Lorenzo match the vessel line-up? If not, which vessels explain the gap?"*

## Run it locally

Everything runs locally: no Cloudflare account, no deploy.

```sh
npm install
npm run db:migrate                     # local D1 (.wrangler/state)
cp .dev.vars.example .dev.vars         # INGEST_TOKEN for the manual ingest endpoint
npm run dev                            # wrangler dev --test-scheduled  → http://localhost:8787

# fetch live NABSA + MAGyP now (backfills NABSA's 5 editions online)
curl -X POST -H "authorization: Bearer local-dev-token" "localhost:8787/ingest?sources=nabsa,magyp"
# or trigger the cron handler
curl "localhost:8787/__scheduled?cron=0+21+*+*+1-5"

curl localhost:8787/reports
```

Connect an MCP client to `http://localhost:8787/mcp` (streamable HTTP), for example `npx @modelcontextprotocol/inspector`, or add it as a remote MCP server in Claude.
Raw call:

```sh
curl -s localhost:8787/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"totals","arguments":{"group_by":"commodity","then_by":"destination","port":"BAHIA BLANCA"}}}'
```

## Tests

```sh
npm test                  # vitest inside workerd via @cloudflare/vitest-plugin
npm run typecheck
npm run fixtures:fetch    # optional: download current NABSA/Williams raw files into fixtures/raw/ (git-ignored)
npm run fixtures:derive   # re-parse fixtures/raw/ into fixtures/derived/*.json
```

Tests run in the Workers runtime against **real downloaded files**, served from disk through a service binding, so the PDF and xlsx parsers are exercised in workerd itself.
- `fixtures/magyp/`: original MAGyP files (committed).
- `fixtures/derived/`: the parsed NABSA snapshots, 30 Nov – 4 Dec 2026 (committed, normalised facts only). Ingest, diff and MCP tests run from these. The ANTARES snapshots (1–4 Dec) are git-ignored and kept local, so in a clean clone the cross-agency tests (`source_discrepancies`) skip.
- `fixtures/raw/`: original NABSA PDFs and Williams workbooks. They cannot be redistributed, so they are git-ignored. When present, the parser tests also check the PDF against Williams' copy of the same line-up, and check that today's parser reproduces `fixtures/derived/` exactly. Without them those tests skip.

## Adding a port (e.g. Santos)

1. Create `src/adapters/santos.ts` exporting an `Adapter` (`id`, `channel`, `redistributeRaw`, and `fetch(fetchFn, now) → { file, reports[] }[]`). Map columns to `LineupRow`, using `normPort`, `parseDayMonth` and `clean` from `core.ts`. Set `country: "BR"`.
2. Add any new port or commodity spellings to the alias tables in `core.ts`.
3. Register it in `ADAPTERS` (`src/ingest.ts`) and add it to `ENABLED_SOURCES` once its terms are reviewed in `docs/sources.md`.
4. Add a parser test with a real fixture.

The core, the schema and the MCP tools need no change.

## Data terms

See [docs/sources.md](docs/sources.md). In short: only normalised facts with attribution are served, original NABSA/Williams files are never republished, and Williams/ANTARES is a local-only cross-check that is never published.

## Not done yet

- Not deployed. `wrangler.jsonc` uses a placeholder D1 id, and the MCP endpoint has no auth (add Cloudflare Access or OAuth before exposing it).
- Terminal names are not unified across agencies (`RENOVA NORTH` vs `RENOVA-NORTH`, `DREYFUS TIMBUES` vs `LDC TIMBUES`), so terminal mismatches are not reported.
- Snapshot alignment between agencies is a heuristic (overlap of berthed/arrived vessels within ±5 days), and the chosen pair is returned with its overlap score. `search_lineup` shows the latest of each source side by side without aligning them.
- No IMO numbers, so matching is by name. Two vessels with the same name would collide.
- BCR's programme, a daily summary note, and AIS confirmation of arrivals are not included.
