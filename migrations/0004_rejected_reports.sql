-- Source files the ingest refused (unparseable, empty, or far fewer rows than the previous report), so a rejection is
-- visible on the page instead of only in the cron logs. One row per distinct file; later runs on the same file are ignored.
CREATE TABLE rejected_reports (
  source       TEXT NOT NULL,
  file_sha256  TEXT NOT NULL,
  file_url     TEXT NOT NULL,
  as_of        TEXT,                   -- NULL when the file could not be parsed at all
  row_count    INTEGER,
  reason       TEXT NOT NULL,
  rejected_at  TEXT NOT NULL,
  PRIMARY KEY (source, file_sha256)
);
