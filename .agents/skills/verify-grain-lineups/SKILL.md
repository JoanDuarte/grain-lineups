---
name: verify-grain-lineups
description: "Verify grain-lineups end to end against an isolated local Wrangler instance using Orca's embedded browser (`orca`) for the React web UI and `curl` for the JSON API and `/mcp`. Use after editing `web/`, `src/`, `migrations/`, or verification tooling, or whenever a task needs proof of real grain-lineups behavior."
---

# Verify grain-lineups

This skill launches an isolated local copy of `grain-lineups`, drives the web UI through Orca's embedded browser, checks the JSON API and `/mcp` endpoints, saves proof artifacts outside the disposable runtime directory, and tears down only the instance it started.

## Scope and isolation

- Primary UI: React app in `web/` built to `web/dist/` and served by `src/local.ts` via Cloudflare Workers Static Assets at `http://127.0.0.1:<port>/`.
- Secondary HTTP interfaces: read-only JSON endpoints under `/api/*` and the OAuth-protected streamable HTTP MCP endpoint at `/mcp` plus `/.well-known/oauth-protected-resource/mcp`.
- Side-by-side runs: `.agents/skills/verify-grain-lineups/scripts/verify-env.mjs` allocates a free loopback port, a fresh `--persist-to` directory, and a temporary `--env-file` inside `--run-dir`. Two running servers do not share ports, D1 databases, R2 buckets, KV namespaces, or `.dev.vars`. Avoid running `start` concurrently from two shells because `npm run build:web` writes to `web/dist/`.
- Production and source boundaries: never pass `--remote` to Wrangler, never run `npm run deploy`, and never modify production data. The seed step loads only the 8 committed NABSA circulars in `fixtures/derived/` (`nabsa_*.json`, `circ*.json`) and the committed MAGyP workbooks in `fixtures/magyp/`. It never loads Williams/ANTARES or BCR (`docs/sources.md`).
- Read-only live site checks: to inspect `https://grain-lineups.joanduarte.workers.dev` instead of a local build, skip `verify-env.mjs start` and run only read-only `orca` browser reads and HTTP `GET` checks. Never send `POST /ingest`, `POST /api/note/generate`, or admin MCP calls to production.

## Resolve the Orca CLI

Resolve the Orca executable once per session and substitute that literal path for `ORCA` in every command below (`.agents/harness/orca.md`):

1. `$ORCA_CLI_COMMAND` when set (for example `/Applications/Orca.app/Contents/Resources/bin/orca`).
2. `orca-dev` when `ORCA_DEV_REPO_ROOT` is set.
3. `orca-ide` on Linux outside an Orca-managed terminal.
4. Otherwise `orca`.

Check runtime readiness before opening a tab:

```sh
ORCA status --json
```

Require `result.runtime.reachable` to be `true`. Outside Orca, drive the same URLs and ARIA roles with Playwright or a headless CDP browser and keep the same `verify-env.mjs` lifecycle commands.

## Launch

Ensure dependencies exist first (`npm ci` if `node_modules/` is missing). Pick a unique `RUN_ID`, keep `RUN_DIR` and `EVIDENCE_DIR` as sibling directories so teardown never touches proof files, and start an isolated instance:

```sh
RUN_ID="verify-$(date +%s)"
RUN_DIR="/tmp/grain-lineups-run-${RUN_ID}"
EVIDENCE_DIR="/tmp/grain-lineups-evidence-${RUN_ID}"

.agents/skills/verify-grain-lineups/scripts/verify-env.mjs start \
  --run-dir "$RUN_DIR" \
  --evidence-dir "$EVIDENCE_DIR"
```

What `start` does from an empty data directory:

1. Runs `npm run build:web` and hashes `web/dist/index.html`.
2. Applies all D1 migrations in `migrations/` into `$RUN_DIR/persist` with `--local --persist-to`.
3. Seeds the disposable D1 and R2 stores through Wrangler's `getPlatformProxy` using the app's own `store`, `runAdapters`, `buildEvents`, `buildFacts`, and `validateNote` functions on the committed NABSA (`Circ. 223` through `Circ. 230`) and MAGyP fixtures.
4. Inserts one deterministic weekly note built verbatim from `buildFacts` and checked by `validateNote`.
5. Starts `wrangler dev src/local.ts --ip 127.0.0.1 --port <free-port> --inspector-port 0 --persist-to "$RUN_DIR/persist" --env-file "$RUN_DIR/verify.vars"` in its own process group.
6. Polls `/api/today`, `/api/river`, `/api/week`, and `/api/note` until the server returns `Circ. 230`, 26 terminals, 2 sailing weeks (`2026-11-30` and `2026-12-07`), and the seeded weekly note.

Read `BASE_URL` from `$RUN_DIR/instance.json`, then open one dedicated Orca browser tab and keep its `browserPageId` as `PAGE_ID`:

```sh
BASE_URL="$(node -p "JSON.parse(require('fs').readFileSync('$RUN_DIR/instance.json','utf8')).baseUrl")"
ORCA tab create --url "$BASE_URL" --json
ORCA wait --page "$PAGE_ID" --text "Circ. 230" --json
```

Pass `--headless` to `tab create` on headless servers with no Orca desktop window. Always pass `--page "$PAGE_ID"` on every subsequent browser command so concurrent tabs do not collide.

## Doctor

Run this read-only check before the first drive and again whenever the UI or API behaves unexpectedly:

```sh
.agents/skills/verify-grain-lineups/scripts/verify-env.mjs doctor --run-dir "$RUN_DIR"
ORCA tab list --json
```

`doctor` exits `0` only when all five checks pass:

1. `process_alive` confirms the recorded Wrangler PID is running.
2. `web_build_matches` confirms `GET /` serves the exact `web/dist/index.html` hash built at launch and currently on disk.
3. `seeded_data_ready` confirms `/api/today` serves `Circ. 230` (`2026-12-11`), `/api/reports` lists 10 stored versions, and `/api/note` returns a non-empty note body.
4. `health_fresh_and_stale` confirms `/api/health?at=2026-12-14T12:00:00Z` returns HTTP `200` with `ok: true` and `/api/health?at=2026-12-20T00:00:00Z` returns HTTP `503` with `ok: false`.
5. `mcp_auth_boundary` confirms anonymous `POST /mcp` returns HTTP `401` and `Authorization: Bearer verify-mcp-token` returns HTTP `200` with at least 13 tools.

## Drive

Read [`features/README.md`](features/README.md) first, then follow the feature file for each journey you verify. Prefer accessible names and semantic selectors from `web/src/` over coordinates or DOM indices:

- Port tabs (`tablist "Port"`): `San Lorenzo · Rosario`, `Bahía Blanca`, `Necochea`.
- Header actions: link `Open source PDF`, button `Download CSV`.
- Hero change filter buttons (`aria-pressed`): `10 sailed`, `7 arrived`, `24 new`, `14 ETA moved`, `5 tonnage changed`, `4 dropped` (counts reflect the seeded `Circ. 229` to `Circ. 230` diff).
- View tabs (`tablist "View"`): `What changed`, `Line-up`, `River`, `Week`, `Weekly note`.
- Line-up search input: `input[aria-label="Filter line-up"]` (role `searchbox`, accessible name `Filter line-up`).
- Week grouping tabs (`tablist "Group by"`): `terminal`, `commodity`, `shipper`, `destination`.
- Weekly note citations: links `#F1` through `#F18` inside `article`, paired with `<li id="F#">` items inside `aside`.

Core Orca browser commands:

```sh
# Compact interactive tree for header and hero controls without dumping 1,600 table cells
ORCA snapshot --page "$PAGE_ID" --interactive --selector header --urls
ORCA snapshot --page "$PAGE_ID" --interactive --selector section

# Full interactive tree or cheap diff after an action or wait
ORCA snapshot --page "$PAGE_ID" --interactive
ORCA snapshot --page "$PAGE_ID" --interactive --delta

# Drive by snapshot ref, standard CSS selector, or XPath (Orca does not support Playwright :has-text)
ORCA click --page "$PAGE_ID" --element @e7 --json
ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="Line-up"]' --json
ORCA fill --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --value "LADY SACHA" --json
ORCA goto --page "$PAGE_ID" --url "$BASE_URL/?ports=BAHIA%20BLANCA&view=river" --json
ORCA wait --page "$PAGE_ID" --text "BAHIA BLANCA" --json

# Inspect rendered DOM values, console errors, and API requests
ORCA eval --page "$PAGE_ID" --expression "document.querySelectorAll('tbody tr').length" --json
ORCA console --page "$PAGE_ID" --limit 50 --json
ORCA network --page "$PAGE_ID" --limit 50 --json

# Capture visual proof (prints the saved PNG path; copy into $EVIDENCE_DIR)
ORCA screenshot --page "$PAGE_ID"
ORCA full-screenshot --page "$PAGE_ID"
```

## Evidence

Store all proof artifacts in `$EVIDENCE_DIR` (outside `$RUN_DIR`) organized by feature ID, for example `$EVIDENCE_DIR/hero-and-changes/`. Follow these proof standards:

- Exercise the real user path through browser clicks, text entry, URL navigation, or HTTP calls. Never mutate React state directly with `eval`.
- Record both the action and the resulting state, not only the final screen. Save action JSON receipts (`effects`), targeted accessibility snapshots, and PNG screenshots copied from the path `ORCA screenshot` prints.
- Check `ORCA console --page "$PAGE_ID" --limit 50 --json` and `ORCA network --page "$PAGE_ID" --limit 50 --json` to confirm zero uncaught console errors and HTTP `200` API responses.
- Verify side effects alongside visible UI state. For `Download CSV`, confirm `result.effects.downloads[0].filename` matches `lineup_<ports>_2026-12-11.csv` (Chromium may append ` (1)` on repeated runs). For URL-synced port and view tabs, confirm `location.search` updates and survives a full `ORCA reload`.
- Record HTTP status codes and response JSON snippets for `/api/*` and `/mcp` checks.
- If a feature cannot be reached because a precondition is missing, report the attempted command and the missing precondition. Never weaken an assertion to make a check pass.

## Cleanup

Always run teardown after both passing and failed runs so no server process, port, or browser tab is stranded:

```sh
ORCA tab close --page "$PAGE_ID" --json
.agents/skills/verify-grain-lineups/scripts/verify-env.mjs stop --run-dir "$RUN_DIR"
```

`stop` sends `SIGTERM` (then `SIGKILL` after 5 seconds if still alive) only to the process group PID recorded in `$RUN_DIR/instance.json` and deletes `$RUN_DIR`. Never kill processes by name (`pkill wrangler`, `killall node`).

After cleanup, verify that proof artifacts survived at `$EVIDENCE_DIR` and `$RUN_DIR` is gone:

```sh
test ! -e "$RUN_DIR" && ls -la "$EVIDENCE_DIR"
```

## Helpers

- [`.agents/skills/verify-grain-lineups/scripts/verify-env.mjs`](scripts/verify-env.mjs) is executable and supports three subcommands:
  - `start [--run-dir <dir>] [--port <port>] [--evidence-dir <dir>]` builds `web/dist/`, migrates and seeds an isolated local D1 and R2 persist directory from committed NABSA and MAGyP fixtures, launches `wrangler dev src/local.ts` on `127.0.0.1`, waits until all four views are ready, and prints the instance JSON.
  - `doctor --run-dir <dir>` runs the five read-only health and build checks against the recorded instance and exits `0` on pass or `1` on failure.
  - `stop --run-dir <dir>` stops only the recorded Wrangler process group, removes `--run-dir`, and leaves `--evidence-dir` intact.

## Feature map and upkeep

The maintained user-facing feature map lives in [`features/README.md`](features/README.md). Use `/maintain-verification-skill` to keep this skill and its feature files aligned when routes, controls, API contracts, or fixtures change.
