-- Money is always whole micro-dollars: 1,000,000 = one dollar.

CREATE TABLE accounts (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,             -- where codes are sent
  email_norm    TEXT NOT NULL UNIQUE,      -- lower case, no +tag, no dots for Gmail
  balance_micro INTEGER NOT NULL CHECK (balance_micro >= 0),
  -- What searches for this account may still cost us. Comes with bought credit; see src/shop.ts.
  search_micro  INTEGER NOT NULL DEFAULT 0 CHECK (search_micro >= 0),
  created_at    INTEGER NOT NULL
);

-- One line per movement. The balance is the sum of these lines, always.
CREATE TABLE ledger (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('credit', 'question', 'purchase', 'refund')),
  state       TEXT NOT NULL CHECK (state IN ('reserved', 'settled')),
  delta_micro INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX ledger_account ON ledger (account_id, state, created_at);
CREATE INDEX ledger_reserved ON ledger (created_at) WHERE state = 'reserved';

-- Credit packs. A line is written when somebody goes to the checkout, and counts when Dodo says it is paid.
CREATE TABLE purchases (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  pack         TEXT NOT NULL,
  product      TEXT NOT NULL,
  session_id   TEXT NOT NULL UNIQUE,
  price_micro  INTEGER NOT NULL,
  credit_micro INTEGER NOT NULL,
  search_micro INTEGER NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('open', 'paid', 'refunded')),
  payment_id   TEXT UNIQUE,
  paid_total   INTEGER,                    -- as charged, with tax, in the smallest unit of the buyer's money
  taken_micro  INTEGER NOT NULL DEFAULT 0, -- credit taken back after a refund or a dispute
  created_at   INTEGER NOT NULL
);
CREATE INDEX purchases_account ON purchases (account_id, created_at);

-- Salted fingerprint of an address that already had its free credit. Outlives the account.
CREATE TABLE credit_given (hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL);

CREATE TABLE api_keys (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  hash       TEXT NOT NULL UNIQUE,
  last4      TEXT NOT NULL,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX api_keys_account ON api_keys (account_id);

CREATE TABLE sessions (
  hash       TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions (account_id);

CREATE TABLE codes (
  email_norm TEXT PRIMARY KEY,
  sent_to    TEXT NOT NULL,
  hash       TEXT NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

-- Every limit counts here: per minute, per day, per key, per network address.
CREATE TABLE counters (
  bucket     TEXT NOT NULL,
  period     INTEGER NOT NULL,
  n          INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (bucket, period)
) WITHOUT ROWID;

-- What the free web search has cost, per UTC day.
CREATE TABLE pool (day TEXT PRIMARY KEY, used_micro INTEGER NOT NULL);

CREATE TABLE answers (
  website    TEXT NOT NULL,
  kind       TEXT NOT NULL,                -- who, company or signals
  about      TEXT NOT NULL,                -- what else was asked: country, days, ...
  body       TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (website, kind, about)
) WITHOUT ROWID;

-- The log a person sees in /app. Never what was found.
CREATE TABLE questions (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- who, company or signals
  website      TEXT NOT NULL,
  found        INTEGER NOT NULL,
  charge_micro INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX questions_account ON questions (account_id, created_at);

CREATE TABLE idempotency (
  account_id TEXT NOT NULL,
  hash       TEXT NOT NULL,
  body_hash  TEXT NOT NULL,
  owner      TEXT NOT NULL,                -- the request that holds the line
  response   TEXT,                         -- NULL while it is still running
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, hash)
) WITHOUT ROWID;

-- People who asked to be left out: only salted hashes.
CREATE TABLE left_out (
  site_hash  TEXT NOT NULL,
  name_hash  TEXT NOT NULL,
  removal_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (site_hash, name_hash)
) WITHOUT ROWID;
CREATE INDEX left_out_removal ON left_out (removal_id);
