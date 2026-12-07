# Demo video script (≈ 60 s)

Recorded with the voice over the screen. English, about 140 words.

**Set-up before recording**
- Browser at https://grain-lineups.joanduarte.workers.dev (live data), light mode, zoom 110 %.
- Claude Code with the live MCP: `claude mcp add --transport http grain-lineups https://grain-lineups.joanduarte.workers.dev/mcp --header "Authorization: Bearer $(security find-generic-password -s grain-lineups-mcp -a joan -w)"`. A new chat with the prompt typed, not sent.

| Time | Screen | Voice |
|---|---|---|
| 0:00–0:08 | The river band: "San Lorenzo · Rosario", 19 alongside, 6 arrived, 114 expected | "Every morning, grain desks in Argentina re-type the shipping agencies' line-up PDFs into spreadsheets. This does it for them." |
| 0:08–0:20 | Click the "11 sailed" chip, then "ETA moved"; hover RICHMOND PARK's "month typo?" | "Every edition is kept as a version, so what changed is a diff: which ships sailed, which arrived, whose ETA slipped. A jump of exactly one month is flagged as a likely typo." |
| 0:20–0:30 | River tab: Timbúes down to Arroyo Seco, a card with "Days of line-up" and who is waiting | "Terminals in river order, each with its queue in days of loading and the ships waiting at anchorage." |
| 0:30–0:38 | Week tab, then Weekly note with a citation hovered | "Week by week, tonnes sailed against the government's own figure. And a weekly note where every number is checked against the data before it is stored." |
| 0:38–0:52 | Claude: **"Which vessels load soybean meal in Gran Rosario in the next 7 days, compared with last week?"** | "The same data is an MCP server, so you can ask Claude. It calls the line-up window tool and answers with the vessels and the change." |
| 0:52–0:60 | README architecture block | "A private Cloudflare cron collects the history every weekday; the code is on GitHub, and adding Santos or Paranaguá is one adapter." |

**Notes for the take**
- `compare_to: previous_week` needs a report from a week earlier; before that the tool says so plainly. Record after a week of cron runs, or use "next 7 days" alone.
- Do not show the second agency (ANTARES) or `source_discrepancies` with real data: those rows are not publishable.
