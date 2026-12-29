-- Apps that somebody signed in to by pressing Allow (OAuth), beside the keys. Tokens and codes are kept only as hashes.
CREATE TABLE apps (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  name         TEXT NOT NULL,              -- as shown on /app
  place        TEXT NOT NULL,              -- where the browser was sent back to: a host, or "your computer"
  resource     TEXT NOT NULL,              -- the one address its tokens are good for
  refresh_hash TEXT NOT NULL,              -- only the newest one works
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL            -- moves on with every refresh
);
CREATE INDEX apps_account ON apps (account_id, expires_at);
CREATE INDEX apps_time ON apps (expires_at);

-- A token without its line in apps is worth nothing, so ending an app is one DELETE there.
CREATE TABLE app_tokens (
  hash       TEXT PRIMARY KEY,
  app_id     TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX app_tokens_time ON app_tokens (expires_at);

-- What Allow gives out. Works once, for a minute.
CREATE TABLE app_codes (
  hash         TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  name         TEXT NOT NULL,
  place        TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge    TEXT NOT NULL,
  resource     TEXT NOT NULL,
  app_id       TEXT,                       -- set when it was used: a second use ends that app
  expires_at   INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX app_codes_account ON app_codes (account_id);
CREATE INDEX app_codes_time ON app_codes (expires_at);
