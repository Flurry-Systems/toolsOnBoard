-- Which plan each agency is on. The plan decides which features are switched on
-- (see services/plans.js):
--   bundle     - onboarding and Clock Earnings sold together
--   addon      - onboarding added to an existing Clock Earnings account
--   standalone - onboarding only, no Clock Earnings
-- Existing and new agencies start on 'standalone' (Clock Earnings sync off)
-- until their plan is set, so nothing is synced by accident.
ALTER TABLE organizations
  ADD COLUMN plan TEXT NOT NULL DEFAULT 'standalone' CHECK (plan IN ('bundle', 'addon', 'standalone'));
