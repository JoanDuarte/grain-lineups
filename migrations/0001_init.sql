-- One row per published report version. A version is new when its parsed CONTENT changes (not just the file bytes):
-- Williams re-issues the same ANTARES sheet inside a new dated file for several days.
CREATE TABLE reports (
  report_id   TEXT PRIMARY KEY,          -- {source}:{as_of}:{content_sha256[0:12]}
  source      TEXT NOT NULL,             -- originating agency: nabsa | antares | magyp
  channel     TEXT NOT NULL,             -- where it was fetched: nabsa.com.ar | williamsagroservicios.com.ar | magyp.gob.ar
  as_of       TEXT NOT NULL,             -- report date (YYYY-MM-DD); for re-issued content, the first file that carried it
  label       TEXT,                      -- e.g. "Circ. 227"
  content_sha256 TEXT NOT NULL,          -- hash of the normalised rows + totals
  file_sha256 TEXT NOT NULL,             -- hash of the original file, kept even when the file itself is not
  raw_key     TEXT,                      -- R2 key of the original file; NULL when the source does not allow redistribution
  source_url  TEXT,
  fetched_at  TEXT NOT NULL,
  row_count   INTEGER NOT NULL,
  UNIQUE (source, content_sha256)
);
CREATE INDEX reports_source_asof ON reports (source, as_of);

-- Normalised line-up snapshot: every row belongs to exactly one report version.
CREATE TABLE lineup_rows (
  report_id       TEXT NOT NULL REFERENCES reports(report_id),
  seq             INTEGER NOT NULL,
  country         TEXT NOT NULL,         -- ISO-2 of the port
  port            TEXT NOT NULL,         -- canonical port name
  terminal        TEXT,
  vessel          TEXT NOT NULL,         -- as published
  vessel_key      TEXT NOT NULL,         -- A-Z0-9 only, for matching across reports/sources
  imo             TEXT,                  -- none of the Argentine sources publish IMO
  commodity       TEXT NOT NULL,         -- canonical code (wheat, corn, soybean_meal, ...)
  commodity_group TEXT NOT NULL,         -- grain | oilseed_product | other_agri | non_agri | unknown
  commodity_raw   TEXT,
  operation       TEXT,                  -- load | discharge
  tons            REAL,                  -- metric tonnes; NULL when the source shows "-"
  status          TEXT NOT NULL,         -- expected | arrived | berthed | unknown
  eta             TEXT,                  -- YYYY-MM-DD
  eta_ref         TEXT,                  -- what the ETA refers to: recalada (pilot station) | roads | port | ready
  etb             TEXT,
  etf             TEXT,                  -- estimated time to finish ops (NABSA); not the same as ETS
  ets             TEXT,
  destination     TEXT,
  origin          TEXT,
  charterer       TEXT,
  timing_raw      TEXT,                  -- raw ETA/ETB/ETF text, kept for audit
  PRIMARY KEY (report_id, seq)
);
CREATE INDEX lineup_vessel ON lineup_rows (vessel_key);
CREATE INDEX lineup_port_commodity ON lineup_rows (port, commodity);

-- Aggregates that sources publish without vessel detail (MAGyP).
CREATE TABLE port_totals (
  report_id     TEXT NOT NULL REFERENCES reports(report_id),
  kind          TEXT NOT NULL,           -- loaded | announced | next_15_days
  period        TEXT,                    -- e.g. "2026-11-24/2026-11-30"
  port          TEXT NOT NULL,
  terminal      TEXT,
  commodity     TEXT NOT NULL,
  commodity_raw TEXT NOT NULL,
  tons          REAL NOT NULL,
  vessels       INTEGER
);
CREATE INDEX port_totals_report ON port_totals (report_id);
