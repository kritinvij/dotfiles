-- Fresh install. Upgrading? Run the files in migrations/ newer than your version instead.

-- One row per tracked email. Recipients are kept only so the dashboard can show who it went to.
CREATE TABLE IF NOT EXISTS emails (
  id               TEXT PRIMARY KEY,
  subject          TEXT NOT NULL DEFAULT '',
  recipients       TEXT NOT NULL DEFAULT '[]',
  links            TEXT NOT NULL DEFAULT '[]',
  created_at       INTEGER NOT NULL,
  replied_at       INTEGER,
  replied_from     TEXT
);

-- No IP addresses are stored: device class and network owner are enough to filter bots.
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  email_id  TEXT NOT NULL,
  type      TEXT NOT NULL CHECK (type IN ('open', 'click')),
  link_idx  INTEGER,
  device    TEXT,
  ts        INTEGER NOT NULL,
  bot       INTEGER NOT NULL DEFAULT 0,
  reason    TEXT,
  net       TEXT
);

CREATE INDEX IF NOT EXISTS events_email ON events (email_id);
CREATE INDEX IF NOT EXISTS emails_created ON emails (created_at);
