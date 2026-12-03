// Public branding: no login needed, because the sign-in page and new hires'
// pages show it before anyone is signed in. Nothing here is private.
import { Router } from 'express';
import { brandingFor, findOrgByHost, readLogo } from '../services/branding.js';

const router = Router();

// GET /api/branding -> how the app should look at this web address
router.get('/', async (req, res) => {
  res.json({ branding: brandingFor(await findOrgByHost(req.hostname)) });
});

// GET /api/branding/logo/3 -> the agency's logo image
router.get('/logo/:orgId', async (req, res) => {
  const id = Number(req.params.orgId);
  const logo = Number.isInteger(id) && id > 0 ? await readLogo(id) : null;
  if (!logo) return res.status(404).json({ error: 'Not found' });
  res.set({
    'Content-Type': logo.type,
    'X-Content-Type-Options': 'nosniff',
    // Logos are public; the ?v= in the address changes when the logo does.
    'Cache-Control': 'public, max-age=86400',
  });
  res.send(logo.buffer);
});

export default router;
