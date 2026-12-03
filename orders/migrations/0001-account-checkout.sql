ALTER TABLE orders ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS shipping_addresses (
  user_id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
