-- Signing in from an agency's own WordPress site (e.g. World of Hope's
-- Manager Portal). WordPress signs a short note ("this is manager X") with a
-- secret only it and we know; see services/wordpressSignIn.js.
--
-- Each agency has its own secret, so one agency's secret can never sign
-- anyone into another agency. NULL = WordPress sign-in is off.
ALTER TABLE organizations
  ADD COLUMN wordpress_secret            TEXT,
  ADD COLUMN wordpress_secret_created_at TIMESTAMPTZ;

-- Every sign-in note has a random id. Remembering the ids we've accepted
-- stops a copied link from being used a second time. Rows are only needed
-- until the note expires, then they are cleaned up.
CREATE TABLE wordpress_sign_ins_used (
  organization_id INTEGER     NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  note_id         TEXT        NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, note_id)
);

CREATE INDEX wordpress_sign_ins_used_expires_idx ON wordpress_sign_ins_used (expires_at);
