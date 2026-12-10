-- Two-way staff sync with Clock Earnings (bundle and add-on plans).
-- See services/clockEarningsSync.js for the rules.

ALTER TABLE organizations
  -- The agency's Clock Earnings API key ("ce_live_..."). It lets us read and
  -- change that agency's staff in Clock Earnings, so it's never sent to a browser.
  ADD COLUMN ce_api_key           TEXT,
  -- Off until an admin has looked at the preview and started the sync.
  ADD COLUMN ce_sync_enabled      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN ce_last_sync_at      TIMESTAMPTZ,
  ADD COLUMN ce_last_sync_summary JSONB,
  -- Problems from the last sync an admin should know about (plain text).
  ADD COLUMN ce_last_sync_problems JSONB;

-- What Clock Earnings said about this person at the last sync. Comparing it
-- with what Clock Earnings says now tells us which app changed "active"
-- (deactivating in either app deactivates in both).
ALTER TABLE users
  ADD COLUMN ce_active_seen BOOLEAN;
