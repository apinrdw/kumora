-- Profile snapshots (apinrdw/kumora#835 and #839): what each company's IDX
-- profile listed, and when Kumora saw it listed. IDX dates nothing in a
-- profile, so these dates are the only ones, and a week lost can't be read
-- again: the tables sit in ArchiveDb, whose Production database outlives its
-- stack (ADR 0126), not in HoldingsDb, which rebuilds from the archives.
-- Written by src/server/profile-snapshots/store.ts.

-- One row per version of a company's list: a list that reads as its newest
-- version moves that version's last_seen_at on, and one that differs is a
-- new version, even when an older one read the same.
CREATE TABLE profile_list (
  stock_code TEXT NOT NULL,
  list TEXT NOT NULL CHECK (
    list IN ('listing', 'directors', 'commissioners', 'shareholders', 'subsidiaries')
  ),
  -- ISO instants: the first and the last time the company's profile was
  -- read with this version.
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  -- The SHA-256 of its rows, whatever their order.
  digest TEXT NOT NULL,
  -- A JSON array of the rows in IDX's order, each with the fields kept, as
  -- published. Last, so a read of the columns above leaves it unread.
  rows TEXT NOT NULL,
  PRIMARY KEY (stock_code, list, first_seen_at)
);

-- Each company's last read: which run read it, and what that run counts for
-- it, so a retried step takes it from here and asks IDX nothing again.
CREATE TABLE profile_read (
  stock_code TEXT NOT NULL PRIMARY KEY,
  run_id TEXT NOT NULL,
  -- An ISO instant.
  read_at TEXT NOT NULL,
  -- Whether the run stored a new version of any of its lists.
  changed INTEGER NOT NULL CHECK (changed IN (0, 1)),
  -- A JSON array of the lists the run found empty and kept as they were.
  kept TEXT NOT NULL
) WITHOUT ROWID;
