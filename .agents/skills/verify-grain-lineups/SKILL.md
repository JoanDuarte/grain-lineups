---
name: verify-grain-lineups
description: "Verify grain-lineups end to end against an isolated local Wrangler instance using Orca's embedded browser (`orca`) for the React web UI and `curl` for the JSON API and `/mcp`. Use after editing `web/`, `src/`, `migrations/`, or verification tooling, or whenever a task needs proof of real grain-lineups behavior."
---

# Verify grain-lineups

Launches an isolated local `grain-lineups` instance (`src/local.ts` + `web/dist/`), drives the UI with Orca's embedded browser and checks `/api/*` and `/mcp` with `curl`, saves proof artifacts outside the disposable run directory, and tears down only its own PID.

## Boundaries and CLI

- **Never touch production:** never pass `--remote`, run `npm run deploy`, or send `POST /ingest` / `POST /api/note/generate` / admin MCP calls to `grain-lineups.joanduarte.workers.dev`. For live-site inspection, skip `verify-env.mjs start` and run read-only browser/`GET` checks only.
- **Isolation:** `verify-env.mjs` allocates a free `127.0.0.1` port, fresh `--persist-to`, and temp `--env-file` under `--run-dir`. Avoid concurrent `start` calls because `npm run build:web` writes `web/dist/`.
- **Orca CLI:** resolve `ORCA` per [`.agents/harness/orca.md`](../../harness/orca.md) and confirm `ORCA status --json` reports `result.runtime.reachable: true`. Outside Orca, drive the same URLs and ARIA roles with Playwright/CDP.

## Launch

Ensure `node_modules/` exists (`npm ci`). Keep `RUN_DIR` and `EVIDENCE_DIR` as sibling directories so teardown never deletes proof files:

```sh
RUN_ID="verify-$(date +%s)"
RUN_DIR="/tmp/grain-lineups-run-${RUN_ID}"
EVIDENCE_DIR="/tmp/grain-lineups-evidence-${RUN_ID}"

.agents/skills/verify-grain-lineups/scripts/verify-env.mjs start \
  --run-dir "$RUN_DIR" \
  --evidence-dir "$EVIDENCE_DIR"
```

`start` builds `web/dist/`, migrates and seeds an isolated D1/R2 store from committed NABSA (`Circ. 223`–`230`) and MAGyP fixtures plus a `validateNote`-checked weekly note, launches `wrangler dev src/local.ts` in its own process group, and waits until `/api/today`, `/api/river`, `/api/week`, and `/api/note` are ready.

Open a dedicated tab and keep its `browserPageId` as `PAGE_ID` (pass `--headless` on headless hosts and pass `--page "$PAGE_ID"` on every browser command):

```sh
BASE_URL="$(node -p "JSON.parse(require('fs').readFileSync('$RUN_DIR/instance.json','utf8')).baseUrl")"
ORCA tab create --url "$BASE_URL" --json
ORCA wait --page "$PAGE_ID" --text "Circ. 230" --json
```

## Doctor

Run before driving and whenever UI/API state looks unexpected (`verify-env.mjs doctor` checks process liveness, `web/dist/index.html` hash parity, seeded `Circ. 230`/10 reports/note data, `/api/health` 200+503 thresholds, and `/mcp` 401+200 auth boundary):

```sh
.agents/skills/verify-grain-lineups/scripts/verify-env.mjs doctor --run-dir "$RUN_DIR"
ORCA tab list --json
```

## Drive

Read [`features/README.md`](features/README.md) and follow the matching feature file. Browser conventions beyond [`.agents/harness/orca.md`](../../harness/orca.md):

- Use `--selector header` or `--selector section` for compact interactive snapshots (an unfiltered Line-up snapshot dumps >1,600 table cells).
- Orca does not support Playwright `:has-text`; use standard CSS or XPath (for example `'xpath=//button[@role="tab" and normalize-space()="Line-up"]'`).
- Keep quoted UI text verbatim, including accents and middots (`"San Lorenzo · Rosario"`, `"Bahía Blanca"`).
- Exercise real browser actions or HTTP calls; never mutate React state with `eval`.

## Evidence

Save proof under `$EVIDENCE_DIR/<feature>/`:

- Record both the action receipt (`effects`) and the resulting state (accessibility snapshot or targeted `eval` plus PNG copied from `ORCA screenshot`).
- Confirm zero uncaught errors in `ORCA console --page "$PAGE_ID" --limit 50 --json` and HTTP `200` API calls in `ORCA network --page "$PAGE_ID" --limit 50 --json`.
- Verify side effects: `effects.downloads[0].filename` for CSV export, `location.search` after `ORCA reload` for URL-synced tabs, HTTP status + key JSON fields for `/api/*` and `/mcp`.
- Report any unreachable path with the attempted command and missing precondition; never weaken an assertion to pass.

## Cleanup

Always tear down after both passing and failing runs (never kill by process name such as `pkill wrangler`):

```sh
ORCA tab close --page "$PAGE_ID" --json
.agents/skills/verify-grain-lineups/scripts/verify-env.mjs stop --run-dir "$RUN_DIR"
test ! -e "$RUN_DIR" && ls -la "$EVIDENCE_DIR"
```

## Upkeep

See [`scripts/verify-env.mjs`](scripts/verify-env.mjs) for CLI flags (`start`, `doctor`, `stop`) and [`features/README.md`](features/README.md) for the feature index. Use `/maintain-verification-skill` when routes, controls, API contracts, or fixtures change.
