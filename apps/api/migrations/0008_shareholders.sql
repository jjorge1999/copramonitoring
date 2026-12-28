-- Shareholders: who gets a share of each delivery's profit.
-- A share plan is every share_rule row with the same plan_id; the newest plan
-- in force when a truck is settled is used, so a change never rewrites past
-- deliveries. Payouts are money entries (category share_payout).
CREATE TABLE shareholder (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE share_rule (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  shareholder_id TEXT NOT NULL REFERENCES shareholder(id),
  kind TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
  percent_bp INTEGER CHECK (percent_bp IS NULL OR (percent_bp > 0 AND percent_bp <= 10000)),
  fixed_cents INTEGER CHECK (fixed_cents IS NULL OR fixed_cents > 0),
  effective_at TEXT NOT NULL,
  set_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX share_rule_plan ON share_rule (effective_at, plan_id);

-- When a truck's profit does not cover the fixed shares, the owner's choice to pay them anyway (1) or not (0).
CREATE TABLE share_choice (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES delivery(id),
  pay_fixed INTEGER NOT NULL CHECK (pay_fixed IN (0, 1)),
  decided_by TEXT NOT NULL,
  decided_at TEXT NOT NULL
);
CREATE INDEX share_choice_delivery ON share_choice (delivery_id);
