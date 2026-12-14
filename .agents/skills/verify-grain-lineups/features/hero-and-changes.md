# Hero summary, port switcher, and What changed

The landing screen shows the latest NABSA vessel counts, tonnage, cargo mix, and edition-to-edition diff for the chosen port group, lets the user filter changes by category, switches between Gran Rosario, Bahía Blanca, and Necochea with URL query persistence, links to the source PDF, and downloads the current line-up as CSV.

## Sub-features

- `hero-stats` renders the port heading, report label (`Circ. 230`), loading counts for Alongside, Arrived, and Expected, and a 100% cargo-mix bar.
- `changes-filter-chips` filters the What changed table by clicking a change chip and shows the `Show all` reset button.
- `changes-clear-filter` restores the full change list from the `Show all` button or by toggling the active chip.
- `port-switch` switches the hero, cargo mix, and table between `San Lorenzo · Rosario`, `Bahía Blanca`, and `Necochea`.
- `port-query-sync` updates `?ports=` and `?view=` in the URL and keeps the selected port after a page reload.
- `source-pdf-link` exposes an enabled `Open source PDF` anchor pointing to the stored NABSA `source_url`.
- `csv-download` generates and downloads a CSV named `lineup_<ports>_<as_of>.csv` for the active port group.

## How to get to it (user POV)

- Open `/` in the browser (defaults to `San Lorenzo · Rosario` and the `What changed` view).
- Open a direct URL with query parameters such as `/?ports=BAHIA%20BLANCA&view=changes`.
- Click a tab in the `Port` tablist (`San Lorenzo · Rosario`, `Bahía Blanca`, `Necochea`).
- Click any of the six change chips in the hero band (`sailed`, `arrived`, `new`, `ETA moved`, `tonnage changed`, `dropped`), even when viewing another tab.
- Click `Open source PDF` or `Download CSV` in the top header.

## Driving it with orca browser

Preconditions:

- `verify-env.mjs doctor --run-dir "$RUN_DIR"` returned `ok: true`.
- `$PAGE_ID` is open at `$BASE_URL/` and `ORCA wait --page "$PAGE_ID" --text "Circ. 230" --json` succeeded.

- **Inspect hero and header.** Run `ORCA snapshot --page "$PAGE_ID" --interactive --selector header --urls` and `ORCA snapshot --page "$PAGE_ID" --selector section`. Confirm `heading "San Lorenzo · Rosario"`, `NABSA Circ. 230 · 11/12/2026`, counts `21` Alongside (`571,950 t`), `9` Arrived (`331,000 t`), and `101` Expected (`3,217,575 t`), `image "wheat 33%, corn 17%, soybean meal 39%, soybean oil 9%, other 2%"`, and `link "Open source PDF"` with `url=https://www.nabsa.com.ar/assets/vessel_update.pdf`.
- **Inspect unfiltered What changed table.** Run `ORCA eval --page "$PAGE_ID" --expression "({heading: document.querySelector('[role=tabpanel] h2')?.textContent, rows: document.querySelectorAll('[role=tabpanel] tbody tr').length, footnote: document.querySelector('[role=tabpanel] p')?.textContent})" --json`. Confirm heading reads `What changed Circ. 229 → Circ. 230`, `rows` is `76`, and `footnote` states `11 positions only changed their ETA reference`.
- **Filter by sailed chip.** Click the `10 sailed` chip using its ref from the section snapshot or run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[contains(., "sailed")]' --json`. Confirm `button[aria-pressed="true"]` matches `10 sailed`, button `Show all 76` appears, and `ORCA eval --page "$PAGE_ID" --expression "({badges: [...document.querySelectorAll('[role=tabpanel] tbody tr')].map(r => r.cells[6].textContent.trim()), vessels: [...new Set([...document.querySelectorAll('[role=tabpanel] tbody tr')].map(r => r.cells[0].textContent.trim()))]})" --json` returns 14 `"Sailed"` rows across 10 vessels (including `AFRICAN JUNIPER`).
- **Clear the change filter.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[starts-with(normalize-space(), "Show all")]' --json`. Confirm `Show all 76` disappears and row count returns to `76`.
- **Download CSV.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[normalize-space()="Download CSV"]' --json`. Confirm `result.effects.downloads[0].filename` starts with `lineup_san-lorenzo-rosario_2026-12-11` and ends with `.csv`.
- **Switch port and verify URL sync.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and contains(., "Bahía Blanca")]' --json` and `ORCA wait --page "$PAGE_ID" --text "104,000 t" --json`. Confirm `heading "Bahía Blanca"`, counts `5` Alongside (`104,000 t`), `0` Arrived, `26` Expected (`543,600 t`), and `ORCA eval --page "$PAGE_ID" --expression "location.search" --json` includes `ports=BAHIA+BLANCA`.
- **Verify reload persistence and Necochea.** Run `ORCA reload --page "$PAGE_ID" --json` and `ORCA wait --page "$PAGE_ID" --text "104,000 t" --json` to prove `Bahía Blanca` persists. Then run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="Necochea"]' --json` and `ORCA wait --page "$PAGE_ID" --text "50,285 t" --json` to confirm `2` Alongside and `6` Expected. Return to Gran Rosario with `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and contains(., "San Lorenzo")]' --json` and `ORCA wait --page "$PAGE_ID" --text "571,950 t" --json`.
- **Proof.** Run `ORCA screenshot --page "$PAGE_ID"` and copy the printed PNG path to `$EVIDENCE_DIR/hero-and-changes/landing.png`. Save the `section` snapshot text and `ORCA console --page "$PAGE_ID" --limit 50 --json` output into `$EVIDENCE_DIR/hero-and-changes/`.

## Gotchas

- Clicking a change chip while on `Line-up`, `River`, `Week`, or `Weekly note` switches `view` back to `changes` and applies that filter.
- Chip numbers count distinct vessels (`10 sailed`), while the table lists one row per vessel, port, and commodity position (`14` sailed rows because multi-cargo ships like `AFRICAN JUNIPER` have two parcels).
- Repeated CSV downloads in the same browser session receive Chromium deduplication suffixes such as `lineup_san-lorenzo-rosario_2026-12-11 (1).csv`. Match the prefix and `.csv` extension instead of assuming no suffix.
- On runs executed more than three weekdays after `2026-12-11`, `/api/today` computes `stale` against the current wall clock and renders a `role="status"` banner above the hero band (`No new NABSA edition for N weekdays`). That banner is expected behavior for historical fixtures, not an error.
- Avoid clicking `Open source PDF` during offline local runs because it opens an external `nabsa.com.ar` tab. Verify its `url` via `snapshot --urls` instead.
