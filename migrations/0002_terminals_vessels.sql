-- Canonical terminal names (core.ts normTerminal); the agency's own spelling is kept next to it.
ALTER TABLE lineup_rows ADD COLUMN terminal_raw TEXT;
ALTER TABLE port_totals ADD COLUMN terminal_raw TEXT;

-- IMO registry. None of the Argentine line-ups publish IMO numbers, so they are resolved here, keyed by the
-- normalised vessel name, and joined at query time (a registry fix applies to every stored report).
-- Fill it from a source you are licensed to use (charter party, agency nomination, Equasis lookup by hand):
--   wrangler d1 execute grain_lineups --local --command "INSERT INTO vessels (vessel_key, imo, name, source) VALUES ('BOCHEMMUMBAI', '9xxxxxx', 'BOCHEM MUMBAI', 'manual')"
CREATE TABLE vessels (
  vessel_key TEXT PRIMARY KEY,   -- core.ts vesselKey(name): A-Z0-9 only
  imo        TEXT NOT NULL CHECK (length(imo) = 7),
  name       TEXT NOT NULL,
  source     TEXT NOT NULL,      -- where the IMO came from
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
