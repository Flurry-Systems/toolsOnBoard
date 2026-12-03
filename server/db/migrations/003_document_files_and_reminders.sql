-- Details about each uploaded document file, and a record of reminders sent.

-- file_path becomes file_key: it's a name in our storage, not a path anyone
-- can open. (Later this will be an S3 key.)
ALTER TABLE credentials RENAME COLUMN file_path TO file_key;
ALTER TABLE credentials
  ADD COLUMN file_name   TEXT,      -- the name it had on the uploader's computer
  ADD COLUMN file_type   TEXT,      -- e.g. 'application/pdf'
  ADD COLUMN file_size   INTEGER,   -- bytes
  ADD COLUMN uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE reminders (
  id              SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL,
  user_id         INTEGER NOT NULL,        -- who it was sent to
  sent_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  to_address      TEXT NOT NULL,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  -- sent   = delivered to the email service
  -- logged = email isn't set up yet, so it was only printed on the server
  -- failed = the email service refused it
  status          TEXT NOT NULL CHECK (status IN ('sent', 'logged', 'failed')),
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, organization_id) REFERENCES users (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX reminders_user_idx ON reminders (user_id, created_at DESC);
