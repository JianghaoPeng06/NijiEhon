CREATE TABLE IF NOT EXISTS orders (
  order_id TEXT PRIMARY KEY,
  checkout_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT NOT NULL,
  user_id TEXT,
  email TEXT NOT NULL,
  shipping TEXT NOT NULL,
  items TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  shipping_fee INTEGER NOT NULL,
  total INTEGER NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('trc20', 'erc20')),
  receiver TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment', 'pending_review', 'paid', 'fulfilled')),
  txid TEXT,
  settled_txid TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_email ON orders(email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS orders_txid ON orders(txid);
CREATE UNIQUE INDEX IF NOT EXISTS orders_settled_payment ON orders(network, settled_txid);

CREATE TABLE IF NOT EXISTS shipping_addresses (
  user_id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
