-- Phase 3: drying batches and physical stock counts.

-- Copra dried at the warehouse. When done, the weight that dried off leaves the stock; the cost stays.
CREATE TABLE drying (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  in_g INTEGER NOT NULL CHECK (in_g > 0),
  in_moisture_tenths INTEGER NOT NULL,
  out_g INTEGER,
  out_moisture_tenths INTEGER,
  done_at TEXT,
  done_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  CHECK (out_g IS NULL OR out_g <= in_g)
);

-- A physical count of the copra, with what the records said at that moment.
-- An owner can use it (accepted_at) to set the stock to what was counted.
CREATE TABLE stock_count (
  id TEXT PRIMARY KEY,
  counted_at TEXT NOT NULL,
  counted_g INTEGER NOT NULL CHECK (counted_g >= 0),
  system_g INTEGER NOT NULL,
  note TEXT,
  accepted_at TEXT,
  accepted_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
