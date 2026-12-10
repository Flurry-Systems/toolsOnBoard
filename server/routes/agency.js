// The agency settings page (admins only). Everything here works on the
// signed-in admin's own agency; there's no agency id in the address, so one
// agency can never reach another's settings.
import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  getAgencySettings,
  MAX_LOGO_BYTES,
  sendTestEmail,
  setLogo,
  updateAgencySettings,
} from '../services/agencySettings.js';
import { ValidationError } from '../services/validation.js';
import { createWordPressSecret, turnOffWordPressSignIn } from '../services/wordpressSignIn.js';
import {
  connectClockEarnings,
  disconnectClockEarnings,
  previewClockEarnings,
  startClockEarningsSync,
  syncClockEarningsNow,
} from '../services/clockEarningsSettings.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_BYTES, files: 1 },
}).single('file');

function receiveLogo(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The logo is too big. The limit is 1 MB.' });
    if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Upload one image at a time' });
    next(err);
  });
}

function handle(work) {
  return async (req, res) => {
    try {
      await work(req, res);
    } catch (err) {
      if (err instanceof ValidationError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  };
}

router.use(requireAuth, requireRole('admin'));

// GET /api/agency -> the settings page
router.get(
  '/',
  handle(async (req, res) => {
    res.json({ settings: await getAgencySettings(req.user) });
  }),
);

// PATCH /api/agency { displayName, brandColor, formsInboxEmail }
router.patch(
  '/',
  handle(async (req, res) => {
    res.json({ settings: await updateAgencySettings(req.user, req.body ?? {}) });
  }),
);

// PUT /api/agency/logo (form data: file)
router.put(
  '/logo',
  receiveLogo,
  handle(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose an image to upload' });
    res.json({ settings: await setLogo(req.user, req.file) });
  }),
);

// DELETE /api/agency/logo
router.delete(
  '/logo',
  handle(async (req, res) => {
    res.json({ settings: await setLogo(req.user, null) });
  }),
);

// POST /api/agency/test-email -> a test email to the office forms inbox
router.post(
  '/test-email',
  handle(async (req, res) => {
    res.json(await sendTestEmail(req.user));
  }),
);

// POST /api/agency/wordpress -> a new WordPress sign-in secret (shown once)
// and the other values WordPress needs. Replaces any old secret.
router.post(
  '/wordpress',
  handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const setup = await createWordPressSecret(req.user);
    res.json({ setup, settings: await getAgencySettings(req.user) });
  }),
);

// DELETE /api/agency/wordpress -> WordPress sign-in off
router.delete(
  '/wordpress',
  handle(async (req, res) => {
    await turnOffWordPressSignIn(req.user);
    res.json({ settings: await getAgencySettings(req.user) });
  }),
);

// --- Clock Earnings staff sync (bundle and add-on plans) ---

// POST /api/agency/clock-earnings { apiKey } -> checks and saves the key,
// returns a preview. Nothing is synced yet.
router.post(
  '/clock-earnings',
  handle(async (req, res) => {
    const preview = await connectClockEarnings(req.user, req.body?.apiKey);
    res.json({ preview, settings: await getAgencySettings(req.user) });
  }),
);

// GET /api/agency/clock-earnings/preview -> what a sync would do right now
router.get(
  '/clock-earnings/preview',
  handle(async (req, res) => {
    res.json({ preview: await previewClockEarnings(req.user) });
  }),
);

// POST /api/agency/clock-earnings/start -> switch on and run the first sync
router.post(
  '/clock-earnings/start',
  handle(async (req, res) => {
    await startClockEarningsSync(req.user);
    res.json({ settings: await getAgencySettings(req.user) });
  }),
);

// POST /api/agency/clock-earnings/sync -> sync now
router.post(
  '/clock-earnings/sync',
  handle(async (req, res) => {
    await syncClockEarningsNow(req.user);
    res.json({ settings: await getAgencySettings(req.user) });
  }),
);

// DELETE /api/agency/clock-earnings -> stop syncing, forget the key
router.delete(
  '/clock-earnings',
  handle(async (req, res) => {
    await disconnectClockEarnings(req.user);
    res.json({ settings: await getAgencySettings(req.user) });
  }),
);

export default router;
