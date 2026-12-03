// The new hire's side of the onboarding packet. There's no login here: the
// private link's token *is* the key, so every route starts by checking it.
import express, { Router } from 'express';
import { findOrgByHost } from '../services/branding.js';
import { getPacket, getPacketHandbook, signForm } from '../services/packet.js';
import { NotFoundError } from '../services/person.js';
import { ValidationError } from '../services/validation.js';

const router = Router();

// A drawn signature makes the request bigger than the app's usual 100 KB limit.
router.use(express.json({ limit: '512kb' }));

// The token is in the address, so: don't save these responses anywhere, and
// don't tell other sites which page the person came from.
router.use((req, res, next) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});

// Which agency's web address this is (null on the app's own address). Links
// only work on their own agency's address; see loadLink in services/packet.js.
router.use(async (req, res, next) => {
  try {
    req.hostOrgId = (await findOrgByHost(req.hostname))?.id ?? null;
    next();
  } catch (err) {
    next(err);
  }
});

const LINK_PROBLEM =
  "This link doesn't work any more. It may have expired, or a newer link may have been sent. " +
  'Ask the person who sent it to send you a new one.';

function handle(work) {
  return async (req, res) => {
    try {
      await work(req, res);
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: LINK_PROBLEM });
      if (err instanceof ValidationError) {
        return res.status(err.status).json({ error: err.message, ...(err.fields && { fields: err.fields }) });
      }
      throw err;
    }
  };
}

// GET /api/packet/<token> -> the forms to fill out, and which are signed
router.get(
  '/:token',
  handle(async (req, res) => {
    res.json(await getPacket(req.params.token, req.hostOrgId));
  }),
);

// GET /api/packet/<token>/handbook -> the agency's handbook PDF to read
router.get(
  '/:token/handbook',
  handle(async (req, res) => {
    const pdf = await getPacketHandbook(req.params.token, req.hostOrgId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="Employee-Handbook.pdf"',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(pdf);
  }),
);

// POST /api/packet/<token>/forms/application { answers, consent, signature, timeZone }
router.post(
  '/:token/forms/:formKey',
  handle(async (req, res) => {
    const result = await signForm(req.params.token, req.params.formKey, req.body, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }, req.hostOrgId);
    res.status(201).json(result);
  }),
);

export default router;
