-- Historical applied migration (already deployed to production). Do NOT modify in place.
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD'
);
