# River terminal schematic and congestion signals

The River tab orders terminals downstream by town along the Paraná, showing each terminal's vessels alongside, arrived, and expected, its cargo-mix bar, its days of line-up against MAGyP loading pace, and any vessels waiting at anchorage.

## Sub-features

- `river-open` loads `/api/river` and renders the ordered list of town groups from the `View` tablist or `?view=river`.
- `river-town-order` places upstream towns before downstream towns (`Timbúes` through `Gral. Lagos – Arroyo Seco`).
- `river-terminal-metrics` displays alongside, arrived, and expected vessel counts, tonnes, cargo bar, and `Days of line-up` on each terminal card.
- `river-waiting-ships` lists waiting vessel names with observed wait days (or doubtful future arrival marker).
- `river-port-scope` updates the terminal schematic when the user switches to `Bahía Blanca` or `Necochea`.

## How to get to it (user POV)

- Click the `River` tab in the `View` tablist.
- Navigate directly to `/?view=river` (or `/?ports=<PORTS>&view=river`).
- Switch ports in the `Port` tablist while `River` is active.

## Driving it with orca browser

Preconditions:

- `verify-env.mjs doctor --run-dir "$RUN_DIR"` returned `ok: true`.
- `$PAGE_ID` is on `San Lorenzo · Rosario` at `$BASE_URL/`.

- **Open River tab.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and normalize-space()="River"]' --json` and `ORCA wait --page "$PAGE_ID" --text "upstream → downstream" --json`. Confirm heading `River upstream → downstream, Circ. 230` appears.
- **Verify town ordering and terminal count.** Run `ORCA eval --page "$PAGE_ID" --expression "({towns: [...document.querySelectorAll('[role=tabpanel] ol > li > h3')].map(h => h.textContent), cards: document.querySelectorAll('[role=tabpanel] ol > li > div > div').length, firstTerminal: document.querySelector('[role=tabpanel] ol > li > div > div')?.textContent})" --json`. Confirm `towns` is `["Timbúes", "Puerto Gral. San Martín", "San Lorenzo", "Rosario", "Villa Gdor. Gálvez – Alvear", "Gral. Lagos – Arroyo Seco"]`, `cards` is `26`, and `firstTerminal` contains `RENOVA NORTH` and `Days of line-up: 5.2`.
- **Verify waiting vessels and days of line-up.** Run `ORCA eval --page "$PAGE_ID" --expression "[...document.querySelectorAll('[role=tabpanel] ol > li > div > div')].map(c => c.textContent).filter(t => t.includes('LADY SACHA') || t.includes('COFCO TIMBUES SOUTH') || t.includes('FYNBOS GALAXY'))" --json`. Confirm `CARGILL VGG` shows `Days of line-up: 13.5` and `Waiting: LADY SACHA 18 d`, `COFCO TIMBUES SOUTH` shows `Days of line-up: 4.2` and `DEANA 2 d, EKATERINI 1 d`, and `RENOVA SOUTH` flags `FYNBOS GALAXY (arrival 20/12?)`.
- **Switch port while on River.** Run `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and contains(., "Bahía Blanca")]' --json` and `ORCA wait --page "$PAGE_ID" --text "BAHIA BLANCA" --json`. Confirm `ORCA eval --page "$PAGE_ID" --expression "({towns: [...document.querySelectorAll('[role=tabpanel] ol > li > h3')].map(h => h.textContent), cards: document.querySelectorAll('[role=tabpanel] ol > li > div > div').length})" --json` returns `towns: ["BAHIA BLANCA"]` and `cards: 4`. Return to `San Lorenzo · Rosario` with `ORCA click --page "$PAGE_ID" --selector 'xpath=//button[@role="tab" and contains(., "San Lorenzo")]' --json` and wait for `ORCA wait --page "$PAGE_ID" --text "RENOVA NORTH" --json`.
- **Proof.** Run `ORCA screenshot --page "$PAGE_ID"` and copy the PNG to `$EVIDENCE_DIR/river-schematic/river.png`. Save the `ORCA eval` ordering output and `ORCA network --page "$PAGE_ID" --limit 50 --json` showing HTTP `200` for `/api/river` into `$EVIDENCE_DIR/river-schematic/`.

## Gotchas

- `River` fetches `/api/river?ports=...` lazily on mount and renders `Loading…` briefly. Wait for `"upstream → downstream"` or an uppercase terminal name such as `"RENOVA NORTH"`. Town headings use CSS `uppercase` (`TIMBÚES` in rendered `innerText`), so `wait --text "Timbúes"` times out even when `textContent` is `"Timbúes"`.
- Terminals without a MAGyP weekly loading figure display `Days of line-up: —`. Do not treat a dash on a single terminal as broken unless every terminal is blank.
- `River` is a schematic ordered downstream by town, not a geographic map. Assert town and terminal sequence, not pixel coordinates.
