# Demo video script (64 s, narrated)

The README video, `docs/grain-lineups-demo.mp4`: 1920x1080, H.264 + AAC, 64.1 s. Narrated by Joan Duarte (AI voice clone, ElevenLabs `eleven_multilingual_v2`). The scenes are cut to the voice: each scene lasts its voice segment plus a short pause. Subtitles are burned in (GitHub shows no separate track): the script's exact words, timed to the voice with a Whisper word-level transcript; the same cues are in `docs/grain-lineups-demo.srt`.

Data: NABSA Circ. 227 (report of Fri 4 Dec 2026), read from the live API on 7 Dec 2026. The edition-by-edition timeline is the app's own diff over the stored reports of 30 Nov – 4 Dec.

| # | Time | Screen | Voice |
|---|---|---|---|
| 1 | 0:00.00–0:09.38 | Data card: 19 alongside, 6 arrived, 114 expected count up; 4,428,117 t on 139 vessels (137 distinct). Credit line "Narrated by Joan Duarte (AI voice clone)" | Friday's line-up for San Lorenzo and Rosario, from the shipping agency NABSA: nineteen ships alongside, six arrived, a hundred and fourteen expected. Four point four million tonnes. |
| 2 | 0:10.30–0:17.26 | Data card: the six change counters since Circ. 226 (11 sailed, 1 arrived, 12 new, 12 ETA moved, 2 tonnage, 1 dropped) | Every edition is a stored version, so what changed is a diff. Since Thursday: eleven sailed, twelve new, twelve ETAs moved. |
| 3 | 0:18.17–0:22.30 | Live page: click the "sailed" chip, then "ETA moved"; cursor on RICHMOND PARK's "month typo?" | Click a number to filter. One-month jumps get flagged as likely typos. |
| 4 | 0:23.20–0:27.06 | Paraná schematic (docs/img/parana.svg), then the live River tab scrolling from Timbúes downstream | On the river, terminals run in order, from Timbúes down to Arroyo Seco. |
| 5 | 0:29.54–0:36.41 | Timeline card: 1–4 Dec, one column per circular, bars for sailed / new / ETA moved; 980,065 t left the line-up | Edition by edition: five sailed, then thirteen, nine and eleven. Nine hundred and eighty thousand tonnes left the line-up that week. |
| 6 | 0:37.33–0:43.78 | Data card: days of line-up per terminal, bars rising; Cargill VGG 13.4 d, LADY SACHA waiting 11 d | Cargill's Villa Gobernador Gálvez terminal: thirteen days of line-up, and Lady Sacha waiting eleven days at anchorage. |
| 7 | 0:44.69–0:49.43 | Live Weekly note tab: cursor over F5, F13, F16; the cited fact is outlined (outline drawn by the recording) | Every Friday, a weekly note where each number cites a fact, or it isn't stored. |
| 8 | 0:49.63–0:56.88 | Claude Code terminal re-rendered from the real run of 7 Dec: prompt, lineup_window call, table of 10 of 29 vessels, 735,150 t | And it's an MCP server. Ask Claude what loads soybean meal in the next seven days: twenty-nine vessels, seven hundred thirty-five thousand tonnes. |
| 9 | 0:59.09–1:02.10 | Closing card: demo URL, repository, /mcp; credit line again | Open source, on Cloudflare. A new port is one adapter. |

**How it is made**
- Playwright drives the live site (1280x720 at scale 1.5, CDP screencast to 1080p frames) with normal navigation: page loads, clicks on chips and tabs, scrolling. Loading pauses are cut from the timeline. The data cards are local HTML in the app's colours, filled from the live API.
- One ElevenLabs request per segment; each segment starts at its scene mark. Every number in the voice has a source listed in the production notes (`voiceover.md`, kept outside the repo with the build scripts).
- The Claude scene is drawn from a real `claude -p` run against the live `/mcp` on 7 Dec 2026; prompt, tool call and answer are verbatim, and the window says it is re-rendered. No token appears on screen or in any file.

**Re-recording notes**
- Re-record when a new circular changes the numbers: the voice says them, so regenerate the voice segments too.
- The Week "vs prev." column fills in from the second stored week; the current GIF and video show one week.
- Do not show the second agency (ANTARES) or `source_discrepancies` with real data: those rows are not publishable.
