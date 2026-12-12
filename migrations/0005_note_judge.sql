-- The judge's verdict on a stored note (src/judge.ts). NULL until the cron has judged it.
-- A note judged 'incorrect' or 'unknown' is a case to add to the eval suite (docs/evals.md).
ALTER TABLE weekly_notes ADD COLUMN judge_model TEXT;
ALTER TABLE weekly_notes ADD COLUMN judge_verdict TEXT;       -- correct | incorrect | unknown
ALTER TABLE weekly_notes ADD COLUMN judge_explanation TEXT;
ALTER TABLE weekly_notes ADD COLUMN judged_at TEXT;
