-- `body` is the JSON of what parseWork / parsePlay returned; the other columns are the server's own.
CREATE TABLE works (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL, -- ms since the epoch, unique among visible works: it is the paging cursor
  key_hash TEXT NOT NULL, -- SHA-256 of the author's key, hex
  hidden INTEGER NOT NULL DEFAULT 0,
  parent TEXT,
  plays INTEGER NOT NULL DEFAULT 0,
  clears INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL
);
CREATE UNIQUE INDEX works_shelf ON works (created) WHERE hidden = 0;

CREATE TABLE plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- the order of arrival
  work TEXT NOT NULL REFERENCES works (id),
  created INTEGER NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX plays_work ON plays (work, id);

-- New records per UTC day over the whole site. Counting the rows instead would miss trimmed play
-- records and read thousands of rows for every new one.
CREATE TABLE usage (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
) WITHOUT ROWID;
