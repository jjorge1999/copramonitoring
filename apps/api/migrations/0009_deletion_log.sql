-- Owners erase entries for good (Jomz: "no trace at all"), but each deletion
-- is logged with its reason (Jomz: "Deletions should be logged"). The erased
-- rows themselves are deleted; this keeps who, when, what and why.
CREATE TABLE deletion_log (
  id TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  amount_cents INTEGER,
  entry_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  deleted_by TEXT NOT NULL,
  deleted_at TEXT NOT NULL
);
CREATE INDEX deletion_log_at ON deletion_log (deleted_at);
