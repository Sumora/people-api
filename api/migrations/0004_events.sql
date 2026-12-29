-- What has just happened at companies, collected and checked once for everybody. "Buyers" chooses from it.
-- No names of people are in here.
CREATE TABLE events (
  id         TEXT PRIMARY KEY,              -- the company and the kind of event
  state      TEXT NOT NULL,                 -- found: a headline says so | in: checked, and good | out: checked, and not good
  body       TEXT NOT NULL,                 -- JSON, as the finder gave it. Empty when it is out
  website    TEXT,                          -- the company's own, once it is proved
  lands      TEXT NOT NULL DEFAULT '',      -- ",US,GB,"
  needs      TEXT NOT NULL DEFAULT '',      -- ",leaders,insurance,": what it makes the company get, and what is usual after it
  day        TEXT,                          -- YYYY-MM-DD: when it first became public
  no         TEXT,                          -- why it is out
  tries      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX events_state ON events (state, day);
CREATE INDEX events_website ON events (website);
CREATE INDEX events_time ON events (expires_at);

-- What we read on the website of somebody who asked who could buy from them, and what was judged for it, so that the same question gives the same companies.
CREATE TABLE sellers (
  website    TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  read_at    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX sellers_time ON sellers (expires_at);

-- Where the collector is.
CREATE TABLE collector (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  runs       INTEGER NOT NULL DEFAULT 0,
  turn       INTEGER NOT NULL DEFAULT 0,    -- the next search of the plan
  busy_until INTEGER NOT NULL DEFAULT 0
);

-- Companies that do not want to be named to sellers. One INSERT takes them out everywhere.
CREATE TABLE never_named (
  website    TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
) WITHOUT ROWID;
CREATE TRIGGER never_named_out AFTER INSERT ON never_named BEGIN
  DELETE FROM events WHERE website = NEW.website;
  DELETE FROM answers WHERE kind = 'buyers' AND instr(body, '"website":"' || NEW.website || '"') > 0;
END;
