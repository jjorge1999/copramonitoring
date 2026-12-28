-- Phase 2: interest on advances, the site tablet for loaders, and the weekly pay sheet.

-- The site tablet signs in as its own kind of user, which can only use the loader screens.
-- SQLite cannot change a CHECK, so the table is rebuilt (devices and setup codes keep pointing at it).
PRAGMA defer_foreign_keys = true;
CREATE TABLE app_user_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'site')),
  disabled_at TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO app_user_new (id, name, role, disabled_at, created_at) SELECT id, name, role, disabled_at, created_at FROM app_user;
DROP TABLE app_user;
ALTER TABLE app_user_new RENAME TO app_user;
PRAGMA defer_foreign_keys = false;

-- Optional simple interest, set by an owner when the agreement is signed, and stopping at the due date.
ALTER TABLE advance ADD COLUMN interest_type TEXT NOT NULL DEFAULT 'none' CHECK (interest_type IN ('none', 'month', 'year'));
ALTER TABLE advance ADD COLUMN interest_rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (interest_rate_bp >= 0);
ALTER TABLE advance ADD COLUMN interest_start TEXT;
ALTER TABLE advance ADD COLUMN interest_cents INTEGER NOT NULL DEFAULT 0 CHECK (interest_cents >= 0);

-- Loaders' taps on the site tablet, and taps the manager or an owner added for a missed one (added_by, note).
CREATE TABLE time_log (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker(id),
  type TEXT NOT NULL CHECK (type IN ('in', 'lunch', 'break', 'back', 'out')),
  at TEXT NOT NULL,
  added_by TEXT,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
CREATE INDEX time_log_worker ON time_log (worker_id, at);

-- Loading work: one per planned or loaded truck (made automatically), plus any other loading the manager sets up.
CREATE TABLE loading_job (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  delivery_id TEXT REFERENCES delivery(id),
  target_kg INTEGER,
  sacks INTEGER,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
CREATE INDEX loading_job_date ON loading_job (date);

CREATE TABLE loading_job_crew (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES loading_job(id),
  worker_id TEXT NOT NULL REFERENCES worker(id),
  done_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (job_id, worker_id)
);

-- One week's pay to one worker. gross = net (cash) + advance taken off.
CREATE TABLE payslip (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker(id),
  week_start TEXT NOT NULL,
  week_end TEXT NOT NULL,
  days INTEGER NOT NULL,
  hauled_g INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
  advance_cents INTEGER NOT NULL CHECK (advance_cents >= 0),
  net_cents INTEGER NOT NULL CHECK (net_cents >= 0),
  paid_by TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  CHECK (gross_cents = net_cents + advance_cents)
);
CREATE INDEX payslip_worker ON payslip (worker_id, week_start);

-- Tablet PINs as PBKDF2 hashes made on the device. Sent only to the site tablet.
CREATE TABLE pin (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('loader', 'staff')),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL
);
