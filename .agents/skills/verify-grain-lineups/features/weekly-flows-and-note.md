# Weekly sailings table and cited weekly note

The Week tab totals tonnes sailed per Monday week by terminal, commodity, shipper, or destination alongside week-on-week percent changes and MAGyP loaded figures, and the Weekly note tab renders the generated desk summary with clickable `[F#]` citations linked to the underlying fact list.

## Sub-features

- `week-open` loads `/api/week?group_by=terminal` and renders the two seeded weeks (`30/11` and `07/12`) plus the `vs prev.` column.
- `week-group-by` switches grouping across `terminal`, `commodity`, `shipper`, and `destination` and updates the first column header and row labels.
- `week-totals-and-magyp` displays the `Total sailed` row (`980,065` and `1,138,657`) and the `MAGyP loaded` comparison row.
- `note-open` loads `/api/note` and displays the weekly note headline, bullets, and `Facts the note may use` sidebar.
- `note-citations-and-facts` renders clickable `F#` citation links with fact-text tooltips that point to matching `#F#` list items.

## How to get to it (user POV)

- Click the `Week` tab in the `View` tablist or open `/?view=week`.
- Click `terminal`, `commodity`, `shipper`, or `destination` in the `Group by` tablist inside the `Week` view.
- Click the `Weekly note` tab in the `View` tablist or open `/?view=note`.
- Hover or click any superscript citation link (`F1`, `F5`, `F16`) in the weekly note to inspect or jump to its fact in `Facts the note may use`.

## Driving it with orca browser

Preconditions:

- `verify-env.mjs doctor --run-dir "$RUN_DIR"` returned `ok: true`.
- `$PAGE_ID` is on `San Lorenzo · Rosario` at `$BASE_URL/`.

- **Open Week tab (terminal grouping).** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="Week"]' --json` and `ORCA wait --page "$PAGE_ID" --text "Total sailed" --json`. Run `ORCA eval --page "$PAGE_ID" --expression "({headers: [...document.querySelectorAll('[role=tabpanel] th')].map(x => x.textContent), firstRow: [...document.querySelectorAll('[role=tabpanel] tbody tr')[0].cells].map(c => c.textContent), totalRow: [...document.querySelectorAll('[role=tabpanel] tbody tr')].at(-2)?.textContent, magypRow: [...document.querySelectorAll('[role=tabpanel] tbody tr')].at(-1)?.textContent})" --json`. Confirm headers are `["Terminal", "30/11", "07/12", "vs prev."]`, `firstRow` starts with `SAN LORENZO / QUEBRACHO` (`80,000`, `112,500`, `+41%`), `totalRow` includes `980,065` and `1,138,657`, and `magypRow` starts with `MAGyP loaded`.
- **Switch Group by to commodity, shipper, and destination.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="commodity"]' --json` and `ORCA wait --page "$PAGE_ID" --text "wheat" --json`. Confirm the first column header reads `Commodity` and top rows include `wheat` (`423,405` in `07/12`) and `corn` (`281,077`). Repeat for `shipper` (`xpath=//button[@role="tab" and normalize-space()="shipper"]`, wait for `BUNGE`, header `Shipper`) and `destination` (`xpath=//button[@role="tab" and normalize-space()="destination"]`, wait for `INDONESIA`, header `Destination`).
- **Capture Week proof.** Run `ORCA screenshot --page "$PAGE_ID"` and copy the PNG to `$EVIDENCE_DIR/weekly-flows-and-note/week.png`.
- **Open Weekly note tab.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="Weekly note"]' --json` and `ORCA wait --page "$PAGE_ID" --text "Facts the note may use" --json`.
- **Verify citations and linked facts.** Run `ORCA eval --page "$PAGE_ID" --expression "({meta: document.querySelector('[role=tabpanel] article > div')?.textContent, headline: document.querySelector('[role=tabpanel] article h2')?.textContent, bullets: document.querySelectorAll('[role=tabpanel] article li').length, facts: document.querySelectorAll('[role=tabpanel] aside li').length, brokenCites: [...document.querySelectorAll('[role=tabpanel] article a[href^=\"#F\"]')].filter(a => !document.getElementById(a.getAttribute('href').slice(1)) || !a.title).map(a => a.textContent)})" --json`. Confirm `meta` starts with `Week of 07/12`, `bullets >= 6`, `facts === 18`, and `brokenCites` is `[]`.
- **Click a citation link.** Run `ORCA click --page "$PAGE_ID" --selector 'article a[href="#F16"]' --json`. Confirm `ORCA eval --page "$PAGE_ID" --expression "({hash: location.hash, targetText: document.getElementById('F16')?.textContent})" --json` returns `hash: "#F16"` and `targetText` mentioning `LADY SACHA` and `18 days`.
- **Proof.** Run `ORCA screenshot --page "$PAGE_ID"` and copy the PNG to `$EVIDENCE_DIR/weekly-flows-and-note/note.png`. Save the `Week` and `Weekly note` `eval` JSON results and `ORCA console --page "$PAGE_ID" --limit 50 --json` into `$EVIDENCE_DIR/weekly-flows-and-note/`.

## Gotchas

- `Week` clears its table to `Loading…` on every `Group by` change to ignore out-of-order responses. Wait for a known value from the target grouping (`wheat`, `BUNGE`, `INDONESIA`) instead of sleeping.
- `MAGyP loaded` shows `·` for weeks where the committed MAGyP weekly workbook (`2026-11-24/2026-11-30`) falls in an earlier ISO week (`2026-11-23`) than the displayed NABSA columns (`30/11`, `07/12`). That is expected for the committed fixtures.
- `Weekly note` is global to Gran Rosario and does not vary when you change the header `Port` tab.
