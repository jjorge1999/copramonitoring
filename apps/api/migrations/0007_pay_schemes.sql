-- Loader pay schemes and same-day extra pay.
-- Loaders can be paid per day (as before), per day with half days, per truck,
-- or per kilo loaded; haulers stay per kilo hauled. Extra pay for a day (the
-- truck turned out heavier than estimated) is kept with its reason and, when
-- the manager asks, an owner's approval.
-- SQLite cannot change a CHECK, so worker_rate and request are rebuilt; every row is copied.
PRAGMA defer_foreign_keys = true;

CREATE TABLE worker_rate_new (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker(id),
  pay_type TEXT NOT NULL CHECK (pay_type IN ('daily', 'half_day', 'per_truck', 'per_kg_loaded', 'per_kg')),
  rate_cents INTEGER NOT NULL CHECK (rate_cents > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'offered', 'accepted', 'declined')),
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL,
  decided_by TEXT,
  accepted_at TEXT,
  acceptance_signature TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO worker_rate_new (id, worker_id, pay_type, rate_cents, status, set_by, set_at, decided_by, accepted_at, acceptance_signature, created_at)
  SELECT id, worker_id, pay_type, rate_cents, status, set_by, set_at, decided_by, accepted_at, acceptance_signature, created_at FROM worker_rate;
DROP TABLE worker_rate;
ALTER TABLE worker_rate_new RENAME TO worker_rate;
CREATE INDEX worker_rate_worker ON worker_rate (worker_id);

CREATE TABLE request_new (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('buy_price', 'advance', 'worker_rate', 'pay_adjust')),
  ref_id TEXT,
  cents_per_kg INTEGER,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT
);
INSERT INTO request_new (id, type, ref_id, cents_per_kg, note, status, requested_by, requested_at, decided_by, decided_at)
  SELECT id, type, ref_id, cents_per_kg, note, status, requested_by, requested_at, decided_by, decided_at FROM request;
DROP TABLE request;
ALTER TABLE request_new RENAME TO request;

PRAGMA defer_foreign_keys = false;

CREATE TABLE pay_adjustment (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker(id),
  date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason TEXT NOT NULL,
  estimate_kg INTEGER,
  actual_kg INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
CREATE INDEX pay_adjustment_worker ON pay_adjustment (worker_id, date);
