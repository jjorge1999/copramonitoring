-- Copra monitoring, phase 1: copra and money.
-- Money is centavos, weight grams, moisture tenths of %, rates basis points.
-- Nothing is deleted: entries are voided with a reason (voided_at, voided_by, void_reason).

CREATE TABLE app_user (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager')),
  disabled_at TEXT,
  created_at TEXT NOT NULL
);

-- A phone or tablet that Jomz set up. The app sends its token on every call.
CREATE TABLE device (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_user(id),
  code TEXT NOT NULL UNIQUE,          -- short code used in ticket numbers, e.g. D3
  name TEXT,
  token_hash TEXT NOT NULL UNIQUE,    -- SHA-256 of the device token; the token itself is never stored
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

-- One-time setup codes, made by Jomz, typed once on a new phone.
CREATE TABLE enroll_code (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_user(id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE enroll_attempt (
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX enroll_attempt_ip ON enroll_attempt (ip, at);

CREATE TABLE farmer (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  barangay TEXT,
  phone TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE buyer (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  truckload_kg INTEGER,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Loaders (paid per day) and haulers (paid per kilo hauled to the warehouse).
CREATE TABLE worker (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('loader', 'hauler')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE worker_rate (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker(id),
  pay_type TEXT NOT NULL CHECK (pay_type IN ('daily', 'per_kg')),
  rate_cents INTEGER NOT NULL CHECK (rate_cents > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'offered', 'accepted', 'declined')),
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL,
  decided_by TEXT,
  accepted_at TEXT,
  acceptance_signature TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX worker_rate_worker ON worker_rate (worker_id);

CREATE TABLE price_change (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('buy', 'sell')),
  buyer_id TEXT REFERENCES buyer(id),
  cents_per_kg INTEGER NOT NULL CHECK (cents_per_kg > 0),
  effective_at TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  request_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE purchase (
  id TEXT PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE,
  farmer_id TEXT NOT NULL REFERENCES farmer(id),
  sacks INTEGER,
  gross_g INTEGER NOT NULL CHECK (gross_g > 0),
  moisture_tenths INTEGER NOT NULL,
  deduction_bp INTEGER NOT NULL,
  deduction_g INTEGER NOT NULL,
  net_g INTEGER NOT NULL,
  price_cents_per_kg INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  advance_deducted_cents INTEGER NOT NULL DEFAULT 0,
  cash_paid_cents INTEGER NOT NULL,
  paid_by TEXT NOT NULL,
  hauler_id TEXT REFERENCES worker(id),
  haul_cents INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  CHECK (amount_cents = cash_paid_cents + advance_deducted_cents)
);
CREATE INDEX purchase_farmer ON purchase (farmer_id);
CREATE INDEX purchase_created ON purchase (created_at);

CREATE TABLE delivery (
  id TEXT PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE,
  buyer_id TEXT NOT NULL REFERENCES buyer(id),
  status TEXT NOT NULL CHECK (status IN ('planned', 'loaded', 'settled')),
  planned_date TEXT,
  target_kg INTEGER,
  truck TEXT,
  loaded_g INTEGER,
  sacks INTEGER,
  loaded_at TEXT,
  loaded_by TEXT,
  hauling_cents INTEGER NOT NULL DEFAULT 0,
  buyer_gross_g INTEGER,
  buyer_moisture_tenths INTEGER,
  buyer_deduction_bp INTEGER,
  buyer_net_g INTEGER,
  price_cents_per_kg INTEGER,
  expected_cents INTEGER,
  received_cents INTEGER,
  received_by TEXT,
  settled_at TEXT,
  settled_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);

-- Every peso. from_holder NULL = came from outside; to_holder NULL = left the business.
CREATE TABLE money_entry (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  from_holder TEXT,
  to_holder TEXT,
  link_type TEXT,
  link_id TEXT,
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  CHECK (from_holder IS NOT NULL OR to_holder IS NOT NULL)
);
CREATE INDEX money_entry_date ON money_entry (date);
CREATE INDEX money_entry_link ON money_entry (link_type, link_id);

CREATE TABLE advance (
  id TEXT PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('farmer', 'worker')),
  party_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  purpose TEXT,
  due_date TEXT NOT NULL,
  repayment TEXT NOT NULL CHECK (repayment IN ('sales', 'pay', 'cash')),
  status TEXT NOT NULL CHECK (status IN ('requested', 'approved', 'declined', 'active')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  given_by TEXT,
  terms_text TEXT,
  borrower_signature TEXT,
  owner_signature TEXT,
  signed_by TEXT,
  signed_at TEXT,
  signed_device TEXT,
  doc_hash TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);

CREATE TABLE advance_repayment (
  id TEXT PRIMARY KEY,
  advance_id TEXT NOT NULL REFERENCES advance(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  purchase_id TEXT,
  money_entry_id TEXT,
  date TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
CREATE INDEX advance_repayment_advance ON advance_repayment (advance_id);

CREATE TABLE request (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('buy_price', 'advance', 'worker_rate')),
  ref_id TEXT,
  cents_per_kg INTEGER,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT
);

CREATE TABLE cash_count (
  id TEXT PRIMARY KEY,
  holder_id TEXT NOT NULL,
  counted_cents INTEGER NOT NULL,
  expected_cents INTEGER NOT NULL,
  counted_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  synced_at TEXT
);

CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Every command any device sent, with who, when and what happened. Makes a resend harmless.
CREATE TABLE command_log (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_time TEXT NOT NULL,
  server_time TEXT NOT NULL,
  payload TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT
);

-- Every change to an existing record: who, what, before and after.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  before TEXT,
  after TEXT NOT NULL,
  at TEXT NOT NULL
);
