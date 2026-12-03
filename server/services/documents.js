import pool from '../db.js';
import { recordAudit } from './audit.js';
import { EmailError, sendEmail } from './email.js';
import { ALLOWED_DESCRIPTION, detectFileType } from './fileTypes.js';
import { inTransaction, loadVisiblePerson, NotFoundError, requirePermission } from './person.js';
import { permissionsFor } from './permissions.js';
import { deleteFile, readStoredFile, saveFile } from './storage.js';
import { ValidationError } from './validation.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_MESSAGE_LENGTH = 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  return typeof value === 'string' && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

// '2026-10-02' -> 'Oct 2, 2026' (read as UTC so it never shifts a day).
function readableDate(isoDate) {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

async function loadType(db, organizationId, typeId) {
  const { rows } = await db.query(
    'SELECT id, name, valid_for_months FROM credential_types WHERE id = $1 AND organization_id = $2',
    [typeId, organizationId],
  );
  if (!rows[0]) throw new NotFoundError();
  return rows[0];
}

// Adds or replaces one of a person's documents.
//   file: { buffer, originalname, size } from the upload
//   Types with valid_for_months (e.g. TB Test): give issuedOn (the test date);
//   the expiry is worked out from the agency's setting.
//   Other types: give expiresOn (from the document); issuedOn is optional.
export async function uploadDocument(viewer, personId, typeId, { file, issuedOn, expiresOn }) {
  if (!file) throw new ValidationError('Choose a file to upload');
  const fileType = detectFileType(file.buffer);
  if (!fileType) throw new ValidationError(`The file must be ${ALLOWED_DESCRIPTION}`);
  issuedOn ||= null;
  expiresOn ||= null;

  // Check everything before saving the file, so a refused upload leaves nothing behind.
  const person = await loadVisiblePerson(pool, viewer, personId);
  requirePermission(permissionsFor(viewer, person).manageDocuments, 'Only admins and managers can upload documents');
  const type = await loadType(pool, person.organization_id, typeId);

  if (issuedOn && !isValidDate(issuedOn)) throw new ValidationError('The issue date isn’t a valid date');
  if (type.valid_for_months) {
    if (!issuedOn) throw new ValidationError(`Enter the date of the ${type.name}`);
    if (Date.parse(issuedOn) > Date.now()) throw new ValidationError('The test date can’t be in the future');
  } else {
    if (!isValidDate(expiresOn)) throw new ValidationError('Enter the expiry date shown on the document');
    if (issuedOn && issuedOn > expiresOn) throw new ValidationError('The issue date must be before the expiry date');
  }

  const fileKey = await saveFile(file.buffer);
  let replacedKey = null;
  try {
    const saved = await inTransaction(async (client) => {
      await loadVisiblePerson(client, viewer, personId, { lock: true });
      const { rows: old } = await client.query(
        'SELECT expires_on, file_key FROM credentials WHERE user_id = $1 AND type_id = $2',
        [person.id, type.id],
      );
      replacedKey = old[0]?.file_key ?? null;

      const { rows } = await client.query(
        `INSERT INTO credentials
           (organization_id, user_id, type_id, issued_on, expires_on,
            file_key, file_name, file_type, file_size, uploaded_by, uploaded_at)
         VALUES ($1, $2, $3, $4::date,
                 CASE WHEN $11::int IS NOT NULL
                      THEN ($4::date + make_interval(months => $11::int))::date
                      ELSE $5::date END,
                 $6, $7, $8, $9, $10, now())
         ON CONFLICT (user_id, type_id) DO UPDATE SET
           issued_on = EXCLUDED.issued_on, expires_on = EXCLUDED.expires_on,
           file_key = EXCLUDED.file_key, file_name = EXCLUDED.file_name,
           file_type = EXCLUDED.file_type, file_size = EXCLUDED.file_size,
           uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()
         RETURNING issued_on, expires_on`,
        [
          person.organization_id, person.id, type.id, issuedOn, expiresOn,
          fileKey, file.originalname, fileType, file.size, viewer.id, type.valid_for_months,
        ],
      );

      await recordAudit(client, {
        organizationId: person.organization_id,
        actorId: viewer.id,
        action: old[0] ? 'document.replaced' : 'document.uploaded',
        entityType: 'user',
        entityId: person.id,
        changes: {
          document: { from: null, to: type.name },
          expires_on: { from: old[0]?.expires_on ?? null, to: rows[0].expires_on },
        },
      });
      return rows[0];
    });

    if (replacedKey) await deleteFile(replacedKey);
    return saved;
  } catch (err) {
    await deleteFile(fileKey); // don't leave an orphaned file behind
    throw err;
  }
}

// The stored file, for anyone who can see this person's page.
export async function getDocumentFile(viewer, personId, typeId) {
  const person = await loadVisiblePerson(pool, viewer, personId);
  const { rows } = await pool.query(
    'SELECT file_key, file_name, file_type FROM credentials WHERE user_id = $1 AND type_id = $2',
    [person.id, typeId],
  );
  if (!rows[0]?.file_key) throw new NotFoundError();
  return { ...rows[0], buffer: await readStoredFile(rows[0].file_key) };
}

export async function removeDocument(viewer, personId, typeId) {
  const removedKey = await inTransaction(async (client) => {
    const person = await loadVisiblePerson(client, viewer, personId, { lock: true });
    requirePermission(permissionsFor(viewer, person).manageDocuments, 'Only admins and managers can remove documents');
    const type = await loadType(client, person.organization_id, typeId);

    const { rows } = await client.query(
      'DELETE FROM credentials WHERE user_id = $1 AND type_id = $2 RETURNING expires_on, file_key',
      [person.id, type.id],
    );
    if (!rows[0]) throw new NotFoundError();

    await recordAudit(client, {
      organizationId: person.organization_id,
      actorId: viewer.id,
      action: 'document.removed',
      entityType: 'user',
      entityId: person.id,
      changes: {
        document: { from: type.name, to: null },
        expires_on: { from: rows[0].expires_on, to: null },
      },
    });
    return rows[0].file_key;
  });

  // Only delete the file once the database change is saved.
  if (removedKey) await deleteFile(removedKey);
}

// Documents that are missing, expired or expiring soon, for a reminder.
async function documentsNeedingAttention(person) {
  const { rows } = await pool.query(
    `SELECT ct.name, c.expires_on,
            CASE
              WHEN c.id IS NULL THEN 'missing'
              WHEN c.expires_on < CURRENT_DATE THEN 'expired'
              ELSE 'expiring'
            END AS state
     FROM credential_types ct
     JOIN organizations o ON o.id = ct.organization_id
     LEFT JOIN credentials c ON c.type_id = ct.id AND c.user_id = $2
     WHERE ct.organization_id = $1
       AND (c.id IS NULL OR c.expires_on <= CURRENT_DATE + o.expiry_warning_days)
     ORDER BY ct.name`,
    [person.organization_id, person.id],
  );
  return rows;
}

function describeForEmail(doc) {
  if (doc.state === 'missing') return `${doc.name}: we don't have this yet`;
  if (doc.state === 'expired') return `${doc.name}: expired ${readableDate(doc.expires_on)}`;
  return `${doc.name}: expires ${readableDate(doc.expires_on)}`;
}

// Emails a person about their documents that need attention.
export async function sendReminder(viewer, personId, message) {
  const note = typeof message === 'string' ? message.trim() : '';
  if (note.length > MAX_MESSAGE_LENGTH) {
    throw new ValidationError(`Keep the message under ${MAX_MESSAGE_LENGTH} characters`);
  }

  const person = await loadVisiblePerson(pool, viewer, personId);
  requirePermission(permissionsFor(viewer, person).sendReminders, 'Only admins and managers can send reminders');
  if (person.status === 'archived') throw new ValidationError('This person is archived');
  if (!person.email) throw new ValidationError(`${person.full_name} has no email address. Add one under Details first.`);

  const docs = await documentsNeedingAttention(person);
  if (docs.length === 0) {
    throw new ValidationError(`All of ${person.full_name}'s documents are current, so there's nothing to remind them about.`);
  }

  const [{ rows: orgRows }, { rows: senderRows }] = await Promise.all([
    pool.query('SELECT name FROM organizations WHERE id = $1', [person.organization_id]),
    pool.query('SELECT full_name FROM users WHERE id = $1', [viewer.id]),
  ]);
  const orgName = orgRows[0].name;
  const senderName = senderRows[0].full_name;
  const firstName = person.full_name.split(' ')[0];

  const subject = `Reminder from ${orgName}: documents needed`;
  const text = [
    `Hi ${firstName},`,
    '',
    `This is a reminder from ${orgName} about your documents:`,
    '',
    ...docs.map((doc) => `- ${describeForEmail(doc)}`),
    '',
    ...(note ? [`Message from ${senderName}:`, note, ''] : []),
    `Please send updated copies to ${senderName} as soon as you can.`,
    '',
    'Thank you,',
    orgName,
  ].join('\n');

  let status;
  let error = null;
  try {
    status = await sendEmail({ to: person.email, subject, text });
  } catch (err) {
    if (!(err instanceof EmailError)) throw err;
    status = 'failed';
    error = err.message;
  }

  await inTransaction(async (client) => {
    await client.query(
      `INSERT INTO reminders (organization_id, user_id, sent_by, to_address, subject, body, status, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [person.organization_id, person.id, viewer.id, person.email, subject, text, status, error],
    );
    await recordAudit(client, {
      organizationId: person.organization_id,
      actorId: viewer.id,
      action: status === 'failed' ? 'reminder.failed' : 'reminder.sent',
      entityType: 'user',
      entityId: person.id,
      changes: { reminder: { from: null, to: docs.map((d) => d.name) } },
    });
  });

  if (status === 'failed') throw new ValidationError(`The reminder wasn't sent: ${error}`, 502);
  return { status, to: person.email, documents: docs.map((d) => d.name) };
}
