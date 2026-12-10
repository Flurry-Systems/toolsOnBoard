// The agency settings page: what an agency's admins can change about their
// own agency (name shown to new hires, colour, logo, office forms inbox).
//
// The plan, custom domain and "Powered by" line are shown but not changeable
// here: Flurry Systems sets those (they affect billing and HTTPS).
import pool from '../db.js';
import { diff, recordAudit } from './audit.js';
import { brandingFor, orgBaseUrl } from './branding.js';
import { renderBrandedEmail } from './brandedEmail.js';
import { clockEarningsStatus } from './clockEarningsSettings.js';
import { EmailError, emailIsConfigured, sendEmail } from './email.js';
import { detectFileType } from './fileTypes.js';
import { deleteFile, saveFile } from './storage.js';
import { ValidationError } from './validation.js';

export const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB is plenty for a logo
const LOGO_TYPES = ['image/png', 'image/jpeg']; // no SVG: SVG files can contain scripts
const MAX_NAME_LENGTH = 100;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/;

const COLUMNS = `id, name, display_name, brand_color, logo_key, logo_type, custom_domain,
                 show_powered_by, forms_inbox_email, plan, wordpress_secret_created_at,
                 ce_api_key, ce_sync_enabled, ce_last_sync_at, ce_last_sync_summary, ce_last_sync_problems`;

// Only admins change agency settings.
function requireAdmin(viewer) {
  if (viewer.role !== 'admin') throw new ValidationError('Only admins can change agency settings', 403);
}

async function loadOrg(db, organizationId, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM organizations WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [
    organizationId,
  ]);
  return rows[0];
}

// What the settings page shows.
function present(org) {
  return {
    name: org.name,
    displayName: org.display_name ?? '',
    brandColor: org.brand_color ?? '',
    formsInboxEmail: org.forms_inbox_email ?? '',
    hasLogo: Boolean(org.logo_key),
    branding: brandingFor(org),
    // Set by Flurry Systems:
    plan: org.plan,
    customDomain: org.custom_domain,
    showPoweredBy: org.show_powered_by,
    emailConfigured: emailIsConfigured(),
    // Where staff sign in; any website can link here.
    signInAddress: orgBaseUrl(org),
    // Never the secret itself: it is shown once, when it's made.
    clockEarnings: clockEarningsStatus(org),
    wordpressSignIn: {
      on: Boolean(org.wordpress_secret_created_at),
      createdAt: org.wordpress_secret_created_at,
    },
  };
}

export async function getAgencySettings(viewer) {
  requireAdmin(viewer);
  return present(await loadOrg(pool, viewer.organizationId));
}

// Turns the form's values into column values, checking each one. Only fields
// present in `input` are changed. Blank = back to the default.
function cleanSettings(input) {
  const clean = {};
  if ('displayName' in input) {
    clean.display_name = String(input.displayName ?? '').trim() || null;
    if (clean.display_name && clean.display_name.length > MAX_NAME_LENGTH) {
      throw new ValidationError(`The name can be at most ${MAX_NAME_LENGTH} characters`);
    }
  }
  if ('brandColor' in input) {
    clean.brand_color = String(input.brandColor ?? '').trim().toLowerCase() || null;
    if (clean.brand_color && !COLOR_PATTERN.test(clean.brand_color)) {
      throw new ValidationError('The colour must look like #0f766e');
    }
  }
  if ('formsInboxEmail' in input) {
    clean.forms_inbox_email = String(input.formsInboxEmail ?? '').trim().toLowerCase() || null;
    if (clean.forms_inbox_email && !EMAIL_PATTERN.test(clean.forms_inbox_email)) {
      throw new ValidationError('That email address doesn’t look right');
    }
  }
  return clean;
}

export async function updateAgencySettings(viewer, input) {
  requireAdmin(viewer);
  const clean = cleanSettings(input);
  const fields = Object.keys(clean);
  if (!fields.length) return getAgencySettings(viewer);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await loadOrg(client, viewer.organizationId, { lock: true });
    const sets = fields.map((field, i) => `${field} = $${i + 2}`).join(', ');
    await client.query(`UPDATE organizations SET ${sets} WHERE id = $1`, [
      viewer.organizationId,
      ...fields.map((f) => clean[f]),
    ]);
    const changes = diff(before, { ...before, ...clean }, fields);
    if (changes) {
      await recordAudit(client, {
        organizationId: viewer.organizationId,
        actorId: viewer.id,
        action: 'organization.updated',
        entityType: 'organization',
        entityId: viewer.organizationId,
        changes,
      });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return getAgencySettings(viewer);
}

// Saves a new logo (PNG or JPEG, checked by its first bytes, not its name).
// Pass file = null to remove the logo.
export async function setLogo(viewer, file) {
  requireAdmin(viewer);
  let newKey = null;
  let newType = null;
  if (file) {
    newType = detectFileType(file.buffer);
    if (!LOGO_TYPES.includes(newType)) throw new ValidationError('The logo must be a PNG or JPG image');
    newKey = await saveFile(file.buffer);
  }

  let oldKey;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await loadOrg(client, viewer.organizationId, { lock: true });
    oldKey = before.logo_key;
    await client.query('UPDATE organizations SET logo_key = $2, logo_type = $3 WHERE id = $1', [
      viewer.organizationId,
      newKey,
      newType,
    ]);
    await recordAudit(client, {
      organizationId: viewer.organizationId,
      actorId: viewer.id,
      action: file ? 'organization.logo_changed' : 'organization.logo_removed',
      entityType: 'organization',
      entityId: viewer.organizationId,
      changes: file ? { logo: { size: file.buffer.length, type: newType } } : null,
    });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (newKey) await deleteFile(newKey); // don't leave an unused file behind
    throw err;
  } finally {
    client.release();
  }
  // Only after the database points at the new logo.
  if (oldKey) await deleteFile(oldKey);
  return getAgencySettings(viewer);
}

// Sends a short, branded test email to the office forms inbox, so an admin can
// check it arrives (and isn't in spam) before a new hire signs anything.
// Contains no personal information.
export async function sendTestEmail(viewer) {
  requireAdmin(viewer);
  const org = await loadOrg(pool, viewer.organizationId);
  if (!org.forms_inbox_email) throw new ValidationError('Save an office forms inbox first');

  const branding = brandingFor(org);
  const paragraphs = [
    `This is a test from ${branding.displayName}'s onboarding app.`,
    'Signed onboarding forms will be sent to this address. If you see this email, the address works. ' +
      'If it landed in spam, mark it as "not spam" so the real ones arrive in the inbox.',
  ];
  try {
    const status = await sendEmail({
      to: org.forms_inbox_email,
      subject: `Test: ${branding.displayName} onboarding forms inbox`,
      text: paragraphs.join('\n\n'),
      html: renderBrandedEmail({ branding, baseUrl: orgBaseUrl(org), paragraphs }),
    });
    await recordAudit(pool, {
      organizationId: org.id,
      actorId: viewer.id,
      action: 'organization.test_email_sent',
      entityType: 'organization',
      entityId: org.id,
      changes: { to: org.forms_inbox_email, status },
    });
    return { status, to: org.forms_inbox_email };
  } catch (err) {
    if (err instanceof EmailError) throw new ValidationError(err.message, 502);
    throw err;
  }
}
