// Signing in from an agency's own WordPress site.
//
// When a manager clicks "Open Onboarding" in their WordPress portal,
// WordPress makes a short signed note (a JWT) and sends the browser to
// /api/auth/sso?token=<note>. The note says:
//
//   { aud: 'toolonboard', agency: 1, email: 'manager@…',
//     jti: <random id>, iat: <made at>, exp: <made at + 60 seconds> }
//
// and is signed (HS256) with the agency's own secret, which only WordPress and
// we know. We accept it only if all of this holds:
//   - the signature matches that agency's secret
//   - it is for us (aud), not expired, and lives at most 2 minutes
//   - its id (jti) hasn't been used before (a copied link can't be reused)
//   - the email belongs to an active admin, manager or supervisor of that
//     same agency (new hires use their private packet link instead)
//   - on an agency's own web address, the note is from that agency
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import { recordAudit } from './audit.js';
import { orgBaseUrl } from './branding.js';
import { ValidationError } from './validation.js';

export const AUDIENCE = 'toolonboard';
const MAX_LIFETIME_SECONDS = 120; // WordPress uses 60; allow a little slack
const CLOCK_TOLERANCE_SECONDS = 30; // the two servers' clocks may differ a bit
const ROLES_ALLOWED = ['admin', 'manager', 'supervisor'];
const NOTE_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

// Why a sign-in was refused. The reason goes to the server log only; the
// person just sees "that didn't work", so the page can't be used to probe
// which emails have accounts.
export class SignInRefused extends Error {}

function refuse(reason) {
  throw new SignInRefused(reason);
}

// Checks the note and returns the person to sign in: { id, organization_id }.
// hostOrgId: the agency whose own web address this request came in on, if any.
export async function checkWordPressNote(token, { hostOrgId = null } = {}) {
  if (typeof token !== 'string' || token.length > 4096) refuse('no note');

  // Read (without trusting yet) which agency it claims to be from, to know
  // whose secret to check the signature with.
  const unverified = jwt.decode(token, { complete: true });
  if (!unverified || unverified.header?.alg !== 'HS256') refuse('not a signed note');
  const agencyId = Number(unverified.payload?.agency);
  if (!Number.isInteger(agencyId) || agencyId <= 0) refuse('no agency in note');
  if (hostOrgId && hostOrgId !== agencyId) refuse(`note for agency ${agencyId} on agency ${hostOrgId}'s address`);

  const { rows: orgRows } = await pool.query('SELECT wordpress_secret FROM organizations WHERE id = $1', [agencyId]);
  const secret = orgRows[0]?.wordpress_secret;
  if (!secret) refuse(`WordPress sign-in is off for agency ${agencyId}`);

  let note;
  try {
    note = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
  } catch (err) {
    refuse(`agency ${agencyId}: ${err.message}`);
  }

  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(note.iat) || !Number.isInteger(note.exp)) refuse(`agency ${agencyId}: note has no time limit`);
  if (note.exp - note.iat > MAX_LIFETIME_SECONDS) refuse(`agency ${agencyId}: note lives too long`);
  if (note.iat > now + CLOCK_TOLERANCE_SECONDS) refuse(`agency ${agencyId}: note made in the future`);
  if (typeof note.jti !== 'string' || !NOTE_ID_PATTERN.test(note.jti)) refuse(`agency ${agencyId}: note has no id`);
  const email = typeof note.email === 'string' ? note.email.trim().toLowerCase() : '';
  if (!email) refuse(`agency ${agencyId}: note has no email`);

  // Use the note up: the first request wins, any copy after that is refused.
  await pool.query('DELETE FROM wordpress_sign_ins_used WHERE expires_at < now()');
  const { rowCount } = await pool.query(
    `INSERT INTO wordpress_sign_ins_used (organization_id, note_id, expires_at)
     VALUES ($1, $2, to_timestamp($3) + interval '1 minute')
     ON CONFLICT DO NOTHING`,
    [agencyId, note.jti, note.exp],
  );
  if (rowCount === 0) refuse(`agency ${agencyId}: note already used`);

  // Only people of that same agency.
  const { rows } = await pool.query(
    'SELECT id, organization_id, role, status FROM users WHERE email = $1 AND organization_id = $2',
    [email, agencyId],
  );
  const user = rows[0];
  if (!user) refuse(`agency ${agencyId}: no account for that email`);
  if (user.status !== 'active') refuse(`agency ${agencyId}: user ${user.id} is ${user.status}`);
  if (!ROLES_ALLOWED.includes(user.role)) refuse(`agency ${agencyId}: user ${user.id} is ${user.role}`);

  await recordAudit(pool, {
    organizationId: agencyId,
    actorId: user.id,
    action: 'user.signed_in_from_wordpress',
    entityType: 'user',
    entityId: user.id,
  });
  return { id: user.id, organization_id: user.organization_id };
}

// --- Agency settings: turning it on and off --------------------------------

function requireAdmin(viewer) {
  if (viewer.role !== 'admin') throw new ValidationError('Only admins can change agency settings', 403);
}

// Makes a new secret (replacing any old one, which stops working at once) and
// returns what goes into WordPress. The secret is shown this one time only.
export async function createWordPressSecret(viewer) {
  requireAdmin(viewer);
  const secret = randomBytes(32).toString('hex');
  const { rows } = await pool.query(
    `UPDATE organizations SET wordpress_secret = $2, wordpress_secret_created_at = now()
     WHERE id = $1
     RETURNING id, custom_domain`,
    [viewer.organizationId, secret],
  );
  const org = rows[0];
  await recordAudit(pool, {
    organizationId: org.id,
    actorId: viewer.id,
    action: 'organization.wordpress_secret_created',
    entityType: 'organization',
    entityId: org.id,
  });
  return { secret, agencyId: org.id, signInUrl: `${orgBaseUrl(org)}/api/auth/sso` };
}

export async function turnOffWordPressSignIn(viewer) {
  requireAdmin(viewer);
  await pool.query(
    'UPDATE organizations SET wordpress_secret = NULL, wordpress_secret_created_at = NULL WHERE id = $1',
    [viewer.organizationId],
  );
  await pool.query('DELETE FROM wordpress_sign_ins_used WHERE organization_id = $1', [viewer.organizationId]);
  await recordAudit(pool, {
    organizationId: viewer.organizationId,
    actorId: viewer.id,
    action: 'organization.wordpress_sign_in_turned_off',
    entityType: 'organization',
    entityId: viewer.organizationId,
  });
}
