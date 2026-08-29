-- BudgetBro initial schema (Cloudflare D1 / SQLite)
-- Money is stored as REAL in the account's currency.
-- Transaction amounts follow Plaid's sign convention: positive = money out
-- of the account (spend), negative = money in (income / refund).

PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL,
  password_hash     TEXT NOT NULL,
  -- 'weekly' | 'biweekly' | 'semimonthly' | 'monthly'
  pay_schedule_type TEXT NOT NULL DEFAULT 'biweekly'
                      CHECK (pay_schedule_type IN ('weekly','biweekly','semimonthly','monthly')),
  -- Expected take-home per paycheck. NULL until the user sets it up.
  pay_amount        REAL,
  -- A date a paycheck actually landed on (YYYY-MM-DD); every budget period is
  -- projected forwards/backwards from here.
  pay_anchor_date   TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_users_email ON users (lower(email));

CREATE TABLE plaid_items (
  id                     TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plaid_item_id          TEXT NOT NULL UNIQUE,
  -- AES-256-GCM ciphertext, base64. Never store the raw access token.
  access_token_encrypted TEXT NOT NULL,
  institution_id         TEXT,
  institution_name       TEXT,
  -- 'active' | 'login_required' | 'revoked'
  status                 TEXT NOT NULL DEFAULT 'active'
                           CHECK (status IN ('active','login_required','revoked')),
  -- Opaque Plaid /transactions/sync cursor. NULL = never synced.
  sync_cursor            TEXT,
  last_synced_at         TEXT,
  last_sync_error        TEXT,
  created_at             TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_plaid_items_user ON plaid_items (user_id);
CREATE INDEX idx_plaid_items_status ON plaid_items (status);

CREATE TABLE accounts (
  id                TEXT PRIMARY KEY,
  plaid_item_id     TEXT NOT NULL REFERENCES plaid_items(id) ON DELETE CASCADE,
  plaid_account_id  TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  official_name     TEXT,
  mask              TEXT,
  type              TEXT,
  subtype           TEXT,
  current_balance   REAL,
  available_balance REAL,
  iso_currency_code TEXT DEFAULT 'USD',
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_accounts_item ON accounts (plaid_item_id);

CREATE TABLE transactions (
  id                    TEXT PRIMARY KEY,
  account_id            TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  plaid_transaction_id  TEXT NOT NULL UNIQUE,
  amount                REAL NOT NULL,
  iso_currency_code     TEXT DEFAULT 'USD',
  merchant_name         TEXT,
  name                  TEXT,
  -- Plaid personal_finance_category.detailed, e.g. 'FOOD_AND_DRINK_FAST_FOOD'
  category_raw          TEXT,
  category_assigned     TEXT CHECK (category_assigned IN ('needs','wants','debt_savings')),
  categorized_by        TEXT CHECK (categorized_by IN ('rule','ai','user')),
  -- Income and internal transfers are excluded from the 50/30/20 split.
  is_income             INTEGER NOT NULL DEFAULT 0,
  is_transfer           INTEGER NOT NULL DEFAULT 0,
  date                  TEXT NOT NULL,
  pending               INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_transactions_account_date ON transactions (account_id, date DESC);
CREATE INDEX idx_transactions_category ON transactions (category_assigned);
CREATE INDEX idx_transactions_uncategorized ON transactions (account_id) WHERE category_assigned IS NULL;

CREATE TABLE budgets (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_start        TEXT NOT NULL,
  period_end          TEXT NOT NULL,
  needs_target        REAL NOT NULL,
  wants_target        REAL NOT NULL,
  debt_savings_target REAL NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_budgets_user_period ON budgets (user_id, period_start);

CREATE TABLE goals (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  target_amount  REAL NOT NULL,
  current_amount REAL NOT NULL DEFAULT 0,
  target_date    TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_goals_user ON goals (user_id);

CREATE TABLE category_rules (
  id                TEXT PRIMARY KEY,
  -- 'pfc'     -> match against Plaid personal_finance_category.detailed/primary
  -- 'keyword' -> case-insensitive substring match on merchant/description
  match_type        TEXT NOT NULL CHECK (match_type IN ('pfc','keyword')),
  pattern           TEXT NOT NULL,
  category_assigned TEXT NOT NULL CHECK (category_assigned IN ('needs','wants','debt_savings')),
  -- Lower number wins. User-defined rules should use priority < 100.
  priority          INTEGER NOT NULL DEFAULT 100,
  -- NULL = built-in rule shared by every user.
  user_id           TEXT REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX idx_category_rules_unique
  ON category_rules (match_type, pattern, ifnull(user_id, ''));
CREATE INDEX idx_category_rules_lookup ON category_rules (match_type, priority);

CREATE TABLE insights (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 'weekly' | 'monthly'
  period       TEXT NOT NULL CHECK (period IN ('weekly','monthly')),
  period_start TEXT NOT NULL,
  period_end   TEXT NOT NULL,
  summary      TEXT NOT NULL,
  -- JSON array of short highlight strings rendered as bullets in the app.
  highlights   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_insights_user_period ON insights (user_id, period, period_start);
CREATE INDEX idx_insights_user_recent ON insights (user_id, created_at DESC);
