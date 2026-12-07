-- What happened between two consecutive reports of a source, derived from their diff (queries.ts diffReports).
-- Rebuilt per pair, so a back-filled report in the middle replaces the pair it splits.
CREATE TABLE diff_pairs (
  source      TEXT NOT NULL,
  from_report TEXT NOT NULL REFERENCES reports(report_id),
  to_report   TEXT NOT NULL REFERENCES reports(report_id),
  PRIMARY KEY (from_report, to_report)
);

CREATE TABLE lineup_events (
  from_report   TEXT NOT NULL,
  to_report     TEXT NOT NULL,
  source        TEXT NOT NULL,
  on_date       TEXT NOT NULL,          -- as_of of to_report: the event happened between the two reports
  kind          TEXT NOT NULL,          -- sailed | dropped | added | arrived | berthed | eta_shift | tons_change
  vessel        TEXT NOT NULL,
  vessel_key    TEXT NOT NULL,
  port          TEXT NOT NULL,
  terminal      TEXT,
  commodity     TEXT NOT NULL,
  commodity_group TEXT NOT NULL,
  tons          REAL,                   -- position tonnage (after the change for tons_change)
  tons_before   REAL,
  charterer     TEXT,
  destinations  TEXT,                   -- comma-separated
  eta_before    TEXT,
  eta_after     TEXT,
  eta_ref       TEXT,
  shift_days    INTEGER,
  FOREIGN KEY (from_report, to_report) REFERENCES diff_pairs(from_report, to_report)
);
CREATE INDEX events_kind_date ON lineup_events (kind, on_date);
CREATE INDEX events_pair ON lineup_events (from_report, to_report);

-- Weekly notes written by a model from a fact sheet; every number in `body` cites a fact id and was checked.
CREATE TABLE weekly_notes (
  note_id     TEXT PRIMARY KEY,         -- {week_start}:{sha12 of facts}
  week_start  TEXT NOT NULL,            -- Monday, YYYY-MM-DD
  model       TEXT NOT NULL,
  facts_json  TEXT NOT NULL,            -- the fact sheet the model saw
  body        TEXT NOT NULL,            -- markdown with [F#] citations
  created_at  TEXT NOT NULL
);
