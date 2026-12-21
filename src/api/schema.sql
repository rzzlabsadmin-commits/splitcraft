CREATE TABLE IF NOT EXISTS groups (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL,
  description      TEXT,
  default_currency VARCHAR(3) NOT NULL DEFAULT 'ARS',
  simplify_debts   BOOLEAN NOT NULL DEFAULT TRUE,
  whiteboard       TEXT NOT NULL DEFAULT '',
  share_token      TEXT UNIQUE NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS participants (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id       UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  default_weight NUMERIC(6,2) NOT NULL DEFAULT 1.00,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expenses (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id       UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  description    TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'general',
  amount_cents   BIGINT NOT NULL CHECK (amount_cents >= 0),
  currency_code  VARCHAR(3) NOT NULL DEFAULT 'ARS',
  split_mode     TEXT NOT NULL CHECK (split_mode IN ('equal_all','equal_selected','exact','percentage','shares','adjustment','itemized')),
  paid_by_id     UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
  split_config   JSONB NOT NULL DEFAULT '{}'::jsonb,
  expense_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  notes          TEXT,
  source_quote   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expense_shares (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id     UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  paid_cents     BIGINT NOT NULL DEFAULT 0,
  owed_cents     BIGINT NOT NULL DEFAULT 0,
  share_value    NUMERIC(10,4)
);

CREATE TABLE IF NOT EXISTS payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id      UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  from_id       UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  to_id         UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  amount_cents  BIGINT NOT NULL CHECK (amount_cents > 0),
  currency_code VARCHAR(3) NOT NULL DEFAULT 'ARS',
  payment_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_participants_group ON participants(group_id);
CREATE INDEX IF NOT EXISTS idx_expenses_group ON expenses(group_id);
CREATE INDEX IF NOT EXISTS idx_expense_shares_expense ON expense_shares(expense_id);
CREATE INDEX IF NOT EXISTS idx_payments_group ON payments(group_id);
