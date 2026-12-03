-- White-label branding: each agency's new-hire pages and emails look like theirs.
ALTER TABLE organizations
  -- The name new hires see, e.g. 'World of Hope'. Blank = use `name`.
  ADD COLUMN display_name    TEXT,
  -- Main colour for buttons and headings, as '#rrggbb'. Blank = the app's default.
  ADD COLUMN brand_color     TEXT CHECK (brand_color ~ '^#[0-9a-f]{6}$'),
  -- The logo file in our storage (PNG or JPEG only: SVG files can contain scripts).
  ADD COLUMN logo_key        TEXT,
  ADD COLUMN logo_type       TEXT CHECK (logo_type IN ('image/png', 'image/jpeg')),
  -- The agency's own web address for the app, e.g. 'onboarding.worldofhopesls.com'.
  -- Lower case, no "https://", no port. Each domain belongs to one agency only.
  ADD COLUMN custom_domain   TEXT UNIQUE CHECK (custom_domain ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'),
  -- The small "Powered by Flurry Systems" line at the bottom of new-hire pages and emails.
  ADD COLUMN show_powered_by BOOLEAN NOT NULL DEFAULT true,
  ADD CONSTRAINT organizations_logo_complete CHECK ((logo_key IS NULL) = (logo_type IS NULL));
