-- Farmers and workers can be removed from lists and pickers. Nothing is
-- erased: their tickets, advances, time logs and pay stay in the books and in
-- every report, and the remove (who, when) is in command_log and audit_log.
ALTER TABLE farmer ADD COLUMN removed_at TEXT;
ALTER TABLE farmer ADD COLUMN removed_by TEXT;
ALTER TABLE worker ADD COLUMN removed_at TEXT;
ALTER TABLE worker ADD COLUMN removed_by TEXT;
