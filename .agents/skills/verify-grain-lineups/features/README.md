# Grain Line-ups verification map

Follow [`../SKILL.md`](../SKILL.md) for Launch, Doctor, Evidence, and Cleanup, then run the matching feature recipe from the baseline state (`San Lorenzo · Rosario`, `Circ. 230`, `doctor` passing). Reset filters or navigate to `$BASE_URL/?...` between features.

## Features

- [Hero summary, port switcher, and What changed](./hero-and-changes.md) covers landing KPIs, cargo mix, port tabs, URL sync, change filter chips, source PDF link, and CSV export.
- [Line-up table, live filter, and MAGyP summary](./lineup-and-search.md) covers the full vessel table, substring search, empty/clear states, and MAGyP 15-day totals.
- [River terminal schematic and congestion signals](./river-schematic.md) covers downstream town groups, per-terminal vessel counts, days of line-up, waiting ships, and port switching.
- [Weekly sailings table and cited weekly note](./weekly-flows-and-note.md) covers the two-week sailings table, `Group by` tabs, week-on-week deltas, MAGyP loaded comparison, and the cited weekly note with `#F#` anchors.
- [JSON API, staleness health check, and MCP server](./api-health-and-mcp.md) covers `/api/*` endpoints, input guards, `/api/health` fresh/stale thresholds, `/mcp` auth boundaries and tool calls, and the local OAuth dev consent UI.
