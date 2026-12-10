import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import { requireAuth, TOKEN_COOKIE } from '../middleware/auth.js';
import { findOrgByHost } from '../services/branding.js';
import { featuresFor } from '../services/plans.js';
import { checkWordPressNote, SignInRefused } from '../services/wordpressSignIn.js';

const router = Router();

const SESSION_DAYS = 7;

// The logged-in user as the browser sees it: never includes password_hash.
// Includes their agency's plan and what it switches on, so pages can hide
// features the agency doesn't have.
async function findPublicUser(id) {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.full_name, u.role, u.status, u.phone, u.start_date,
            o.id AS organization_id, o.name AS organization_name, o.plan
     FROM users u
     JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = $1`,
    [id],
  );
  return rows[0] && { ...rows[0], features: featuresFor(rows[0].plan) };
}

// Signs the browser in: a login token in a cookie.
function startSession(res, userId) {
  const token = jwt.sign({ sub: userId }, process.env.JWT_SECRET, {
    expiresIn: `${SESSION_DAYS}d`,
  });

  // httpOnly: page JavaScript can't read the cookie, which protects it from
  // malicious scripts. sameSite: the browser won't send it from other sites.
  res.cookie(TOKEN_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const { rows } = await pool.query(
    'SELECT id, password_hash, status FROM users WHERE email = $1',
    [email.trim().toLowerCase()],
  );
  const user = rows[0];

  // Same message whether the email or the password is wrong, so the
  // login form can't be used to discover which emails have accounts.
  // Users without a password (e.g. from Clock Earnings) can't log in here.
  if (!user?.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Incorrect email or password' });
  }
  if (user.status === 'archived') {
    return res.status(401).json({ error: 'This account is no longer active' });
  }

  startSession(res, user.id);
  res.json({ user: await findPublicUser(user.id) });
});

// GET /api/auth/sso?token=<signed note>
// The "Open Onboarding" button on an agency's WordPress site lands here (see
// services/wordpressSignIn.js). Success: signed in and sent to the dashboard.
// Anything wrong: sent to the sign-in page with a general message; the exact
// reason is only written to the server log.
router.get('/sso', async (req, res, next) => {
  // Never let a browser or proxy keep a copy of this page or its address.
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  try {
    const hostOrgId = (await findOrgByHost(req.hostname))?.id ?? null;
    const user = await checkWordPressNote(req.query.token, { hostOrgId });
    startSession(res, user.id);
    res.redirect(303, '/');
  } catch (err) {
    if (!(err instanceof SignInRefused)) return next(err);
    console.warn(`WordPress sign-in refused: ${err.message}`);
    res.redirect(303, '/?signin=wordpress-failed');
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie(TOKEN_COOKIE);
  res.json({ ok: true });
});

// Who is logged in? The frontend calls this on page load.
router.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await findPublicUser(req.user.id) });
});

export default router;
