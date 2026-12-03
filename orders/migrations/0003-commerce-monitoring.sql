CREATE TABLE IF NOT EXISTS commerce_counts (
  day TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN (
    'product_view', 'add_to_cart', 'checkout_start', 'order_created',
    'payment_verified', 'order_fulfilled', 'order_api_error'
  )),
  count INTEGER NOT NULL,
  PRIMARY KEY (day, event)
);

CREATE TRIGGER IF NOT EXISTS commerce_order_created AFTER INSERT ON orders
BEGIN
  INSERT INTO commerce_counts (day, event, count)
  VALUES (date(NEW.created_at, '+8 hours'), 'order_created', 1)
  ON CONFLICT(day, event) DO UPDATE SET count = count + 1;
END;

CREATE TRIGGER IF NOT EXISTS commerce_payment_verified AFTER UPDATE OF status ON orders
WHEN OLD.status = 'pending_review' AND NEW.status = 'paid'
BEGIN
  INSERT INTO commerce_counts (day, event, count)
  VALUES (date(NEW.updated_at, '+8 hours'), 'payment_verified', 1)
  ON CONFLICT(day, event) DO UPDATE SET count = count + 1;
END;

CREATE TRIGGER IF NOT EXISTS commerce_order_fulfilled AFTER UPDATE OF status ON orders
WHEN OLD.status = 'paid' AND NEW.status = 'fulfilled'
BEGIN
  INSERT INTO commerce_counts (day, event, count)
  VALUES (date(NEW.updated_at, '+8 hours'), 'order_fulfilled', 1)
  ON CONFLICT(day, event) DO UPDATE SET count = count + 1;
END;

CREATE INDEX IF NOT EXISTS orders_pending_review ON orders(updated_at)
WHERE status = 'pending_review' AND cancelled_at IS NULL;
