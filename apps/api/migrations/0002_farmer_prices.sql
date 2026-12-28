-- Prices differ by farmer, and by whether the copra is picked up or delivered to the warehouse.
ALTER TABLE price_change ADD COLUMN farmer_id TEXT REFERENCES farmer(id);
ALTER TABLE price_change ADD COLUMN mode TEXT CHECK (mode IN ('delivered', 'pickup'));
ALTER TABLE purchase ADD COLUMN mode TEXT NOT NULL DEFAULT 'delivered' CHECK (mode IN ('delivered', 'pickup'));
CREATE INDEX price_change_farmer ON price_change (farmer_id, mode);
