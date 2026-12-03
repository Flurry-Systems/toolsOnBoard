-- The new-hire onboarding packet: a private link, and the forms signed through it.

-- Where finished forms are emailed for printing, e.g. officeteam@worldofhopesls.com.
-- Blank = don't email them (they're still on the person's page).
ALTER TABLE organizations ADD COLUMN forms_inbox_email TEXT;

-- Private links emailed to new hires. Only a SHA-256 hash of the token is
-- stored: someone who reads this table still can't open anyone's packet.
CREATE TABLE packet_links (
  id              SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL,
  user_id         INTEGER NOT NULL,
  token_hash      TEXT NOT NULL UNIQUE,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,              -- set when a newer link replaces it
  FOREIGN KEY (user_id, organization_id) REFERENCES users (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX packet_links_user_idx ON packet_links (user_id, created_at DESC);

-- One row per signed form. The signed PDF is the official record; its answers
-- are not copied into the database, so personal details live in one place only.
CREATE TABLE signed_forms (
  id               SERIAL PRIMARY KEY,
  organization_id  INTEGER NOT NULL,
  user_id          INTEGER NOT NULL,
  form_key         TEXT NOT NULL,           -- 'application', 'handbook_ack'
  form_version     TEXT NOT NULL,           -- which wording they signed
  signer_name      TEXT NOT NULL,           -- as typed by the signer
  signature_method TEXT NOT NULL CHECK (signature_method IN ('typed', 'drawn')),
  consent_text     TEXT NOT NULL,           -- the exact words they agreed to
  signed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_address       TEXT,
  user_agent       TEXT,                    -- browser and device
  time_zone        TEXT,                    -- as reported by their browser
  file_key         TEXT NOT NULL,
  file_size        INTEGER NOT NULL,
  sha256           TEXT NOT NULL,           -- fingerprint of the PDF, to prove it's unchanged
  -- Emailing the office: sent, logged (email not set up), failed, or skipped (no inbox set)
  office_email_status TEXT CHECK (office_email_status IN ('sent', 'logged', 'failed', 'skipped')),
  office_email_error  TEXT,
  UNIQUE (user_id, form_key),
  FOREIGN KEY (user_id, organization_id) REFERENCES users (id, organization_id) ON DELETE CASCADE
);
