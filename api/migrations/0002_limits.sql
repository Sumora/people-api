-- What our language model has cost for questions that neither the pool nor bought credit pays: an own
-- search key, or an empty pool. used_micro stays what the free web searches have cost.
ALTER TABLE pool ADD COLUMN model_micro INTEGER NOT NULL DEFAULT 0;

-- The money a buyer paid in, to compare with that of a refund. And whether their bank wants it back.
ALTER TABLE purchases ADD COLUMN currency TEXT;
ALTER TABLE purchases ADD COLUMN disputed INTEGER NOT NULL DEFAULT 0;

-- Several codes can live side by side, so that a new one does not kill the one that is being typed.
DROP TABLE codes;
CREATE TABLE codes (
  email_norm TEXT NOT NULL,
  hash       TEXT NOT NULL,
  sent_to    TEXT NOT NULL,
  net        TEXT NOT NULL,                -- salted hash of the network that asked for it
  tries      INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (email_norm, hash)
) WITHOUT ROWID;

-- "Leave me out" messages above the daily number of mails. They go to us as one list a day and are deleted then.
CREATE TABLE removal_mails (
  removal_id TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX removal_mails_time ON removal_mails (created_at);
