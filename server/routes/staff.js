import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDocumentFile, MAX_FILE_BYTES, removeDocument, sendReminder, uploadDocument } from '../services/documents.js';
import { getPacketStatus, getSignedFormFile, sendPacketLink } from '../services/packet.js';
import { addNote, getPersonPage, NotFoundError, setSupervisors, setTaskDone, updatePerson } from '../services/person.js';
import { syncSoon } from '../services/clockEarningsSync.js';
import { createStaffMember, getSummary, listStaff } from '../services/staff.js';
import { ValidationError } from '../services/validation.js';

const router = Router();

const TABS = ['onboarding', 'active'];

// Keeps an uploaded file in memory (max 10 MB) so it can be checked before saving.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
}).single('file');

// Runs the upload, turning multer's errors into friendly messages.
function receiveFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `The file is too big. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.` });
    }
    if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Upload one file at a time' });
    next(err);
  });
}

// Everything here is for people who look after staff, never plain employees.
router.use(requireAuth, requireRole('admin', 'manager', 'supervisor'));

// Turns the errors our services throw into the right HTTP responses.
function handle(work) {
  return async (req, res) => {
    try {
      await work(req, res);
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: 'Not found' });
      if (err instanceof ValidationError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  };
}

// Route ids must be whole numbers; anything else can't exist.
function idParam(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new NotFoundError();
  return id;
}

// GET /api/staff/summary -> "needs attention" numbers for both tabs
router.get('/summary', async (req, res) => {
  res.json(await getSummary(req.user));
});

// GET /api/staff?status=onboarding|active&search=sam&page=2
router.get('/', async (req, res) => {
  const { status, search } = req.query;
  if (!TABS.includes(status)) {
    return res.status(400).json({ error: 'status must be "onboarding" or "active"' });
  }
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

  res.json(await listStaff(req.user, { status, search: search?.trim() || undefined, page }));
});

// POST /api/staff -> add a person (admins only)
router.post(
  '/',
  requireRole('admin'),
  handle(async (req, res) => {
    const person = await createStaffMember(req.user, req.body);
    if (person.status === 'active') syncSoon(req.user.organizationId); // send to Clock Earnings
    res.status(201).json({ person });
  }),
);

// GET /api/staff/12 -> everything on that person's page
router.get(
  '/:id',
  handle(async (req, res) => {
    const id = idParam(req.params.id);
    const page = await getPersonPage(req.user, id); // checks the viewer may see them
    res.json({ ...page, packet: await getPacketStatus(id) });
  }),
);

// PATCH /api/staff/12 -> edit details, role or status
router.patch(
  '/:id',
  handle(async (req, res) => {
    const person = await updatePerson(req.user, idParam(req.params.id), req.body ?? {});
    syncSoon(req.user.organizationId); // send the change to Clock Earnings (if connected)
    res.json({ person });
  }),
);

// PUT /api/staff/12/supervisors { supervisorIds: [3, 4] }
router.put(
  '/:id/supervisors',
  handle(async (req, res) => {
    await setSupervisors(req.user, idParam(req.params.id), req.body?.supervisorIds);
    res.json({ ok: true });
  }),
);

// PUT /api/staff/12/tasks/5 { done: true }
router.put(
  '/:id/tasks/:taskId',
  handle(async (req, res) => {
    await setTaskDone(req.user, idParam(req.params.id), idParam(req.params.taskId), req.body?.done);
    res.json({ ok: true });
  }),
);

// POST /api/staff/12/notes { body: "Called about TB test" }
router.post(
  '/:id/notes',
  handle(async (req, res) => {
    const note = await addNote(req.user, idParam(req.params.id), req.body?.body);
    res.status(201).json({ note });
  }),
);

// POST /api/staff/12/documents/3  (form data: file, issuedOn, expiresOn)
router.post(
  '/:id/documents/:typeId',
  receiveFile,
  handle(async (req, res) => {
    const document = await uploadDocument(req.user, idParam(req.params.id), idParam(req.params.typeId), {
      file: req.file,
      issuedOn: req.body?.issuedOn,
      expiresOn: req.body?.expiresOn,
    });
    res.status(201).json({ document });
  }),
);

// GET /api/staff/12/documents/3/file -> the file itself, shown in the browser
router.get(
  '/:id/documents/:typeId/file',
  handle(async (req, res) => {
    const file = await getDocumentFile(req.user, idParam(req.params.id), idParam(req.params.typeId));
    res.set({
      'Content-Type': file.file_type,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.file_name ?? 'document')}`,
      // Don't let the browser guess the type, and don't keep copies around.
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.send(file.buffer);
  }),
);

// DELETE /api/staff/12/documents/3
router.delete(
  '/:id/documents/:typeId',
  handle(async (req, res) => {
    await removeDocument(req.user, idParam(req.params.id), idParam(req.params.typeId));
    res.json({ ok: true });
  }),
);

// POST /api/staff/12/reminders { message: "optional personal note" }
router.post(
  '/:id/reminders',
  handle(async (req, res) => {
    res.status(201).json(await sendReminder(req.user, idParam(req.params.id), req.body?.message));
  }),
);

// POST /api/staff/12/packet -> email the new hire their private onboarding link
router.post(
  '/:id/packet',
  handle(async (req, res) => {
    res.status(201).json(await sendPacketLink(req.user, idParam(req.params.id)));
  }),
);

// GET /api/staff/12/signed-forms/7/file -> the signed PDF, to view or print
router.get(
  '/:id/signed-forms/:formId/file',
  handle(async (req, res) => {
    const file = await getSignedFormFile(req.user, idParam(req.params.id), idParam(req.params.formId));
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.send(file.buffer);
  }),
);

export default router;
