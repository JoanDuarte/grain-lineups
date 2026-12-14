# Line-up table, live filter, and MAGyP summary

The Line-up tab lists every agricultural vessel position for the active port group, filters rows live across vessel, terminal, cargo, destination, and shipper fields, and displays the MAGyP 15-day loading totals underneath.

## Sub-features

- `lineup-open` opens the full vessel line-up table from the `View` tablist or `?view=lineup`.
- `lineup-filter-match` narrows rows by vessel name, terminal, commodity, destination, or shipper and updates the `<N> positions` counter.
- `lineup-filter-empty` shows `0 positions` and an empty table body for a non-matching query without crashing.
- `lineup-filter-clear` restores all positions when the searchbox is cleared.
- `lineup-magyp-summary` renders the `MAGyP: to load in the next 15 days` breakdown below the table.

## How to get to it (user POV)

- Click the `Line-up` tab in the `View` tablist.
- Navigate directly to `/?view=lineup` (or `/?ports=<PORTS>&view=lineup`).
- Type into the `Filter line-up` searchbox above the table.

## Driving it with orca browser

Preconditions:

- `verify-env.mjs doctor --run-dir "$RUN_DIR"` returned `ok: true`.
- `$PAGE_ID` is on `San Lorenzo · Rosario` at `$BASE_URL/`.

- **Open Line-up tab.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="Line-up"]' --json` and `ORCA wait --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --json`. Confirm `ORCA eval --page "$PAGE_ID" --expression "({heading: document.querySelector('[role=tabpanel] h2')?.textContent, rows: document.querySelectorAll('[role=tabpanel] tbody tr').length, search: location.search})" --json` returns `Line-up 181 positions`, `rows: 181`, and `view=lineup` in `search`.
- **Filter by vessel name.** Run `ORCA fill --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --value "LADY SACHA" --json`. Confirm the effect tree shows `heading "Line-up 1 positions"`, status `Arrived`, terminal `ROSARIO / CARGILL VGG`, vessel `LADY SACHA`, cargo `soybean meal`, tons `24,000`, ETA `23/11`, and destination `LIBYA`.
- **Filter by destination.** Run `ORCA fill --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --value "VIETNAM" --json`. Confirm `ORCA eval --page "$PAGE_ID" --expression "({heading: document.querySelector('[role=tabpanel] h2')?.textContent, rows: document.querySelectorAll('[role=tabpanel] tbody tr').length, allMatch: [...document.querySelectorAll('[role=tabpanel] tbody tr')].every(r => r.textContent.toUpperCase().includes('VIETNAM'))})" --json` reports `rows > 0` and `allMatch: true`.
- **Check empty filter state.** Run `ORCA fill --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --value "NONEXISTENTVESSEL999" --json`. Confirm `heading` reads `Line-up 0 positions` and `tbody tr` count is `0`.
- **Clear filter and check MAGyP summary.** Run `ORCA fill --page "$PAGE_ID" --selector 'input[aria-label="Filter line-up"]' --value "" --json` and `ORCA eval --page "$PAGE_ID" --expression "({rows: document.querySelectorAll('[role=tabpanel] tbody tr').length, magypHeading: document.querySelector('[role=tabpanel] h3')?.textContent, magypText: document.querySelector('[role=tabpanel] h3')?.nextElementSibling?.textContent})" --json`. Confirm `rows` returns to `181`, `magypHeading` reads `MAGyP: to load in the next 15 days as of 02/12`, and `magypText` includes `SAN LORENZO · TRIGO: 1,239,205 t` and `ROSARIO · TRIGO: 379,000 t`.
- **Verify direct URL entry.** Run `ORCA goto --page "$PAGE_ID" --url "$BASE_URL/?ports=SAN%20LORENZO,ROSARIO&view=lineup" --json` and `ORCA wait --page "$PAGE_ID" --text "Line-up 181 positions" --json`. Confirm the `Line-up` tab is selected on cold load.
- **Proof.** Refilter to `LADY SACHA` or keep the full view, run `ORCA screenshot --page "$PAGE_ID"`, and copy the PNG to `$EVIDENCE_DIR/lineup-and-search/lineup.png`. Save the filtered snapshot showing `LADY SACHA` and the `MAGyP` summary into `$EVIDENCE_DIR/lineup-and-search/`.

## Gotchas

- `ORCA snapshot --page "$PAGE_ID" --interactive` on the unfiltered 181-row table emits over 1,600 table cells. Use `ORCA eval` for row-count checks or capture snapshots after filtering to a small result set.
- `Filter line-up` matches uppercase substrings against `vessel`, `terminal`, `commodity`, `destination`, and `charterer`. It does not match formatted `status` strings (`Alongside`) or `port`.
- Switching ports in the header refetches `/api/today` and updates the rows while preserving the `Line-up` tab selection, but the `Filter line-up` input keeps its local text until cleared.
