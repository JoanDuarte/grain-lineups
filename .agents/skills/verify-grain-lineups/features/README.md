# Grain Line-ups verification map

This directory is the maintained source for verifying the user-facing behavior of `grain-lineups`. Read this index before driving the app, then follow the matching feature file.

## Baseline preconditions

- Dependencies are installed (`node_modules/` exists via `npm ci`).
- Start an isolated local instance with `.agents/skills/verify-grain-lineups/scripts/verify-env.mjs start --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"` so concurrent runs do not share ports or D1 state.
- Confirm `$EVIDENCE_DIR` sits outside `$RUN_DIR`.
- The disposable D1 database holds the 8 committed NABSA circulars (`Circ. 223` of `30/11/2026` through `Circ. 230` of `11/12/2026`), the 2 committed MAGyP workbooks (`02/12/2026` 15-day totals and `30/11/2026` weekly loadings), consecutive diff events across two weeks (`2026-11-30` and `2026-12-07`), and one citation-validated weekly note.
- Run `.agents/skills/verify-grain-lineups/scripts/verify-env.mjs doctor --run-dir "$RUN_DIR"` and require `ok: true` across all five checks.
- Resolve `ORCA` per `.agents/harness/orca.md`, confirm `ORCA status --json` reports `result.runtime.reachable: true`, open a tab with `ORCA tab create --url "$BASE_URL" --json`, and keep its `browserPageId` as `PAGE_ID`.
- Never drive a server instance that this run did not start, and never send writes to production.

## Driving conventions

- Start each feature recipe from the baseline state unless its preconditions state otherwise.
- Always pass `--page "$PAGE_ID"` to Orca browser commands.
- Prefer ARIA roles, accessible names, and `aria-label` selectors over layout classes, coordinates, or DOM index positions.
- Keep quoted UI text verbatim, including accents and middots (`"San Lorenzo · Rosario"`, `"Bahía Blanca"`).
- Reset filters and return to `San Lorenzo · Rosario` when moving between feature checks, or navigate directly via `ORCA goto --page "$PAGE_ID" --url "$BASE_URL/?..."`.
- Run browser actions through `ORCA` and API or MCP HTTP checks through `curl`.
- Run `ORCA tab close --page "$PAGE_ID" --json` and `verify-env.mjs stop --run-dir "$RUN_DIR"` at teardown, and keep `$EVIDENCE_DIR` intact.

## Proof and skip reporting

- Capture both the action receipt and the resulting rendered state, not only the final screenshot.
- UI proof includes an accessibility snapshot (or targeted `eval` assertion plus snapshot), a PNG screenshot copied into `$EVIDENCE_DIR/<feature>/`, and a zero-error check from `ORCA console --page "$PAGE_ID" --limit 50 --json`.
- API and MCP proof includes the request URL or method, HTTP status code, and key JSON response fields saved under `$EVIDENCE_DIR/<feature>/`.
- Download and URL-state proofs verify the side effect (`effects.downloads` filename for CSV, `location.search` after reload for query params).
- Record the feature ID and entry point used with each artifact.
- Report any unreachable path with the attempted command and the missing precondition. Never report a skipped entry point as verified through another path.

## Feature entry contract

Each feature file begins with an H1 title and one paragraph describing the user-visible behavior. It then uses four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with <tool>` starts with `Preconditions:` and pairs each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Hero summary, port switcher, and What changed](./hero-and-changes.md) covers landing KPIs, cargo mix, port tabs, URL sync, change-category filter chips, source PDF link, and CSV export.
- [Line-up table, live filter, and MAGyP summary](./lineup-and-search.md) covers the full vessel table, substring search across columns, empty and clear states, and MAGyP 15-day totals.
- [River terminal schematic and congestion signals](./river-schematic.md) covers upstream-to-downstream town groups, per-terminal vessel counts, days of line-up, waiting vessels, and port switching.
- [Weekly sailings table and cited weekly note](./weekly-flows-and-note.md) covers the two-week sailings table, `Group by` tabs, week-on-week deltas, MAGyP loaded comparison, and the cited weekly note with fact anchors.
- [JSON API, staleness health check, and MCP server](./api-health-and-mcp.md) covers `/api/*` endpoints, input guards, `/api/health` fresh and stale responses, `/mcp` auth boundaries, MCP tool calls, and the local OAuth dev consent flow.
