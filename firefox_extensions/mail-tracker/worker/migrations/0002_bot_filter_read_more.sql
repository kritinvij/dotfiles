-- Upgrade a 0.1/0.2 database to 0.3: bot flags on events, read-more content, and read sessions.
ALTER TABLE emails ADD COLUMN read_more_html TEXT;
ALTER TABLE emails ADD COLUMN read_more_words INTEGER;
ALTER TABLE events ADD COLUMN bot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN reason TEXT;
ALTER TABLE events ADD COLUMN net TEXT;

CREATE TABLE IF NOT EXISTS reads (
  email_id     TEXT NOT NULL,
  session      TEXT NOT NULL,
  max_depth    REAL NOT NULL DEFAULT 0,
  active_ms    INTEGER NOT NULL DEFAULT 0,
  reached_end  INTEGER NOT NULL DEFAULT 0,
  first_ts     INTEGER NOT NULL,
  last_ts      INTEGER NOT NULL,
  PRIMARY KEY (email_id, session)
);
