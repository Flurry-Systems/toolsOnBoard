// Routes for other programs on this server, never for browsers.
//
// Caddy blocks /api/internal/* from the internet (see deploy/Caddyfile), and
// each route here also refuses anything that didn't come straight from this
// machine, in case that Caddy rule is ever lost.
import { Router } from 'express';
import { appUrl, findOrgByHost, normalizeHost } from '../services/branding.js';

const router = Router();

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Straight from this machine: a local address, and not passed on by a proxy
// (Caddy adds X-Forwarded-For to every request it passes on from outside).
router.use((req, res, next) => {
  if (!LOOPBACK.has(req.socket.remoteAddress) || req.get('x-forwarded-for')) {
    return res.status(404).json({ error: 'Not found' });
  }
  next();
});

// GET /api/internal/tls-ask?domain=onboarding.worldofhopesls.com
//
// Caddy asks this before getting an HTTPS certificate for a web address it
// hasn't seen before. 200 = yes; anything else = no. Only our own app domain
// and agencies' saved custom domains get a yes, so strangers can't point
// their domains at us and make Caddy request certificates for them.
router.get('/tls-ask', async (req, res) => {
  const domain = normalizeHost(req.query.domain);
  if (!domain) return res.status(400).send('domain is required');

  const ownDomain = normalizeHost(new URL(appUrl()).hostname);
  if (domain === ownDomain || (await findOrgByHost(domain))) return res.status(200).send('ok');
  res.status(404).send('unknown domain');
});

export default router;
