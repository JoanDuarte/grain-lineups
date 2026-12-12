# grain-lineups

**See which Paraná terminal queue is growing before you commit a cargo to a loading window.** Every weekday NABSA publishes Gran Rosario's vessel line-up as a PDF; grain-lineups stores each edition as a version, computes what changed, and serves it as a web page, a JSON API and an MCP server for Claude.

[![CI](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml/badge.svg)](https://github.com/JoanDuarte/grain-lineups/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-grain--lineups.joanduarte.workers.dev-1f6f4a)](https://grain-lineups.joanduarte.workers.dev)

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

<a href="#river"><img src="docs/img/parana.svg" alt="Schematic of the Paraná River from Timbúes down to Arroyo Seco, one square per vessel call at a terminal: Timbúes 41 calls, Puerto General San Martín 57, San Lorenzo 27, Rosario 4, Villa Gobernador Gálvez to Alvear 19, General Lagos to Arroyo Seco 11 (a ship loading at two terminals counts twice), coloured by alongside, arrived and expected (NABSA Circ. 227, 4 Dec 2026)" width="100%"></a>

▶ [Watch the 1-minute demo](docs/grain-lineups-demo.mp4): the day's numbers, a week of changes edition by edition, the river, the weekly note, and Claude asking the live MCP server.<br>
<sub>Narrated by Joan Duarte (AI voice clone).</sub>

## Today

Every weekday, NABSA (a shipping agency) publishes Gran Rosario's line-up as a PDF of about 290 vessel positions: who is alongside which terminal, who has arrived and waits at anchorage, and who is expected, with cargo, tonnes, destination and shipper. Grain desks re-type it into a spreadsheet and compare it with yesterday's by eye. A miss is expensive. If you don't see a terminal's queue growing, you commit a cargo to a loading window the ship can't make, and the vessel waits at anchorage on demurrage, which for a bulk carrier typically runs to tens of thousands of dollars a day.

grain-lineups reads it instead. Each edition becomes an immutable version (`nabsa:2026-12-04:f19b48062aef`), next to MAGyP's 15-day port totals and weekly loadings. The page opens on the numbers above, with the full line-up under them: filter it, *Download CSV*, or open the NABSA original.

| Endpoint | Returns |
|---|---|
| [`/api/today`](https://grain-lineups.joanduarte.workers.dev/api/today) | The latest line-up, counts by status, cargo mix, and the changes since the previous report |
| [`/api/river`](https://grain-lineups.joanduarte.workers.dev/api/river) | Terminals in river order with their vessels, days of line-up and who is waiting |
| [`/api/week`](https://grain-lineups.joanduarte.workers.dev/api/week) | Tonnes sailed per week and the congestion signals |
| [`/api/health`](https://grain-lineups.joanduarte.workers.dev/api/health) | Whether the data is current: 503 after three weekday runs without a new NABSA edition |
| [`/api/note`](https://grain-lineups.joanduarte.workers.dev/api/note) · [`/api/reports`](https://grain-lineups.joanduarte.workers.dev/api/reports) | The weekly note with its facts · every stored version |

## What changed

Two stored versions give a diff, not a judgement call. A *position* is `vessel + port + commodity`; a position removed while it was alongside counts as *sailed*, one removed before it berthed as *dropped*. ETA moves count only when the reference point stays the same (an "ETA Recalada" that becomes an "ETA port" is progress, not a slip). A jump of exactly one month is flagged as a likely typo.

<img src="docs/gif/changes.gif" alt="The live page: clicking the 11 sailed chip filters the What changed table to the vessels that sailed since Circ. 226, then the 12 ETA moved chip shows each slip in days, with RICHMOND PARK and GINGA THRESHER flagged as month typos" width="100%">

<img src="docs/img/pulse.svg" alt="What changed edition by edition, San Lorenzo and Rosario: 1 Dec 5 sailed, 11 new, 18 ETA moved; 2 Dec 13 sailed, 18 new, 11 ETA moved; 3 Dec 9 sailed, 23 new, 20 ETA moved; 4 Dec 11 sailed, 12 new, 12 ETA moved; sailed tonnes 160,600, 262,787, 264,000 and 292,678" width="100%">

Each new version is also written as events (sailed, arrived, ETA moved), and the weekly flows and congestion below are computed from those events.

<img src="docs/gif/week.gif" alt="The Week tab: tonnes sailed in the week of 30/11 per terminal, from Renova South 105,600 t down, total 980,065 t, and a vs prev. column that is still empty because only one week is stored" width="100%">

In the week of 30 Nov, **980,065 t** left the Gran Rosario line-up from alongside. History starts with the first stored report (30 Nov 2026), so week-on-week comparisons fill in from the second week.

## River

The River view puts the terminals in the order a ship meets them going downstream, from Timbúes to Arroyo Seco. Each card has its vessels alongside, arrived and expected, the cargo mix, the days of line-up, and who is waiting and since when.

<img src="docs/gif/river.gif" alt="The River tab scrolling from Timbúes (Renova North, Renova South, LDC Timbúes) through Puerto General San Martín and San Lorenzo down to General Lagos, each terminal card with its vessel counts, cargo bar, days of line-up and waiting ships" width="100%">

Days of line-up = tonnes due in the next 7 days ÷ the terminal's daily loading pace last week (MAGyP). Waiting = arrived at the roads or the pilot station, not yet alongside.

| Terminal | Days of line-up | Due in 7 d | MAGyP loaded, last week | Waiting now |
|---|---|---:|---:|---|
| Rosario / Cargill VGG | `██████▊ 13.4` | 127,800 t | 66,908 t | LADY SACHA, 11 days |
| San Lorenzo / San Benito | `██████▍ 12.7` | 207,500 t | 114,645 t | |
| San Lorenzo / Terminal 6 South | `████▊ 9.4` | 175,500 t | 130,416 t | STAR EVELINA, 3 days |
| Rosario / TPR Unit 7 | `████▋ 9.2` | 100,000 t | 76,340 t | |
| Rosario / LDC General Lagos | `████▋ 9.2` | 223,300 t | 169,664 t | JERA, 2 days |

NABSA Circ. 227, 4 Dec 2026. The same table, with ETA reliability per terminal, is the `congestion` tool and [`/api/week`](https://grain-lineups.joanduarte.workers.dev/api/week).

Terminal names differ between sources; each maps to one canonical name ([`src/core.ts`](src/core.ts)) placed in a town and in river order ([`src/terminals.ts`](src/terminals.ts)).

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

## Ask Claude (MCP)

<img src="docs/gif/mcp.gif" alt="Claude Code asked which vessels load soybean meal in Gran Rosario in the next 7 days: it calls the lineup_window tool on the live MCP server and answers with a table of the top 10 of 29 vessels, 735,150 t in total, from the NABSA line-up of 4 Dec" width="100%">

<sub>Re-rendered from a real `claude -p` run against the live `/mcp` on 7 Dec 2026: the prompt, the tool call and the answer are verbatim, the terminal window is drawn. No credentials appear in the recording or in its files.</sub>

`/mcp` is a remote MCP server with 13 query tools ([list](docs/engineering.md#mcp-tools)). Add it with `claude mcp add --transport http grain-lineups https://<host>/mcp`, or as a custom connector in claude.ai; sign-in and roles are in [docs/auth.md](docs/auth.md). Then ask:
- *"What changed in Rosario since yesterday? Only vessels that sailed or whose ETA slipped."*
- *"Which terminals have the longest queue in days of loading, and who is waiting?"*
- *"Does MAGyP's 15-day corn figure for San Lorenzo match the vessel line-up? Which vessels explain the gap?"*

## Engineering

Each NABSA edition is an immutable version (`report_id = {source}:{as_of}:{sha12}`); the diff between two versions answers "what changed", and the real NABSA editions of 30 Nov to 4 Dec 2026 are committed: the ingest, diff, history, API and MCP tests run on them. On Fridays a model writes a weekly note from numbered facts, and a validator rejects it if any number is missing from the fact it cites. An eval of 24 cases measures the note and compares the models that can write it ([docs/evals.md](docs/evals.md)). The PDF parser matches an independent Excel copy on 568 of 569 rows.
Pipeline, [Run it](docs/engineering.md#run-it), evaluation, security, [Observability](docs/engineering.md#observability), development and limits: [docs/engineering.md](docs/engineering.md). Sources and what we may republish: [docs/sources.md](docs/sources.md). Deploying: [docs/deploy.md](docs/deploy.md).

## How this was built

Built with Claude Code over 7 to 10 Dec 2026: 39 of the 41 commits before this section are co-authored by Claude. The history is compressed: work was committed in large steps rather than as it happened (most commits land on 7 Dec, minutes apart), and it was rewritten once before the repo went public, to take third-party ANTARES figures out of a test and move authorship to a noreply address. It is left as is.
- **Joan decided** the open questions Claude raised: deploy the cron as a private Worker so history accumulates daily (NABSA keeps only 5 editions online) and keep BCR's 2009–2026 archive out rather than use it without permission. Joan also approved the design system and mockup the web app follows.
- **Rejected:** ingesting BCR (built from NABSA's own data, "all rights reserved"), publishing anything from Williams/ANTARES (its terms forbid it; local cross-check only), MAGyP's 15-day vessel sheet when it doesn't add up to its own totals, and price or freight prediction.
- **Validated** by tests on the real NABSA editions of 30 Nov to 4 Dec, the PDF parser against an independent Excel copy (568 of 569 rows), a validator that rejects any weekly-note number not in its cited fact, and CI (oxlint, typecheck, tests) on every push.

---

Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). No warranty; check with the agencies before operational use. Code: [MIT](LICENSE).
