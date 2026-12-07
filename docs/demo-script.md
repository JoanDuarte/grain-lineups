# Demo video script (≈ 60 s)

Recorded with the voice over the screen. Language: English (the README audience), at an unhurried pace of about 140 words.

**Set-up before recording**
- `npm run dev`, then `curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest` so at least two NABSA reports are stored.
- Browser at `http://localhost:8787`, zoom 110 %, light mode.
- Claude (Desktop or Code) with the MCP added: `claude mcp add --transport http grain-lineups http://localhost:8787/mcp --header "Authorization: Bearer local-mcp-token"`.
- A new chat ready, with the prompt typed but not sent.

| Time | Screen | Voice |
|---|---|---|
| 0:00–0:08 | The page, top: "SAN LORENZO · ROSARIO vessel line-up" and the three counts | "Every morning, grain desks in Argentina re-type the shipping agencies' line-up PDFs into spreadsheets. This does it for them." |
| 0:08–0:20 | Slow scroll through "Changes since the previous report": the summary line, then Sailed and New | "It fetches the NABSA PDF and the government's files every evening, keeps every edition as a version, and shows what changed: which ships sailed, which arrived, which are new." |
| 0:20–0:28 | Stop on "ETA / ETB moved". Hover over RICHMOND PARK's "+30 d month typo?" | "ETA slips are measured against the same reference point, and a jump of exactly one month gets flagged as a likely typo instead of a real delay." |
| 0:28–0:33 | Scroll to the line-up table, then the MAGyP 15-day table | "Below, today's vessels by terminal, and the official 15-day programme as a cross-check." |
| 0:33–0:50 | Switch to Claude. Send: **"What changed in Rosario since yesterday?"** Let the `changes_since_last_report` call show, then the answer | "The same data is an MCP server, so you can just ask Claude. What changed in Rosario since yesterday? It calls the diff tool for the Rosario ports and answers with the vessels that sailed, the new ones and the ETA moves." |
| 0:50–0:60 | Back to the README top with the screenshot, or the architecture block | "It runs on one Cloudflare Worker, with D1, R2 and a cron. Adding Santos or Paranaguá is one adapter. The code is on GitHub." |

**Notes for the take**
- "Yesterday" means the previous NABSA edition. On a Monday that is Friday's, so say "since the last report" if recording on a Monday.
- If Claude asks which ports count as Rosario, the tool description says Gran Rosario = San Lorenzo + Rosario. You can also send "…in Gran Rosario (San Lorenzo and Rosario)…".
- Do not show the second agency (ANTARES) or `source_discrepancies` with real data: those rows are not publishable.
- Only say "The code is on GitHub" once the repo is public; otherwise end at "one adapter".
