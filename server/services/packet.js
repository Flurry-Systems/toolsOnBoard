// The new-hire onboarding packet.
//
//   1. An admin or manager sends the new hire one email, from their own name,
//      with a private link (sendPacketLink).
//   2. The new hire opens the link (no password needed) and fills out and
//      e-signs each form (getPacket, signForm).
//   3. Each signed form becomes a PDF on the person's page, and the office
//      inbox gets an email to print it.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import pool from '../db.js';
import { recordAudit } from './audit.js';
import { renderBrandedEmail } from './brandedEmail.js';
import { brandingFor, loadOrgBranding, orgBaseUrl, POWERED_BY } from './branding.js';
import { EmailError, sendEmail } from './email.js';
import { checkAnswers, CONSENT_TEXT, findForm, FORMS, publicForm } from './forms.js';
import { inTransaction, loadVisiblePerson, NotFoundError, requirePermission } from './person.js';
import { permissionsFor } from './permissions.js';
import { buildSignedPdf } from './signedPdf.js';
import { deleteFile, readStoredFile, saveFile } from './storage.js';
import { ValidationError } from './validation.js';

export const LINK_DAYS = 14;
export const MAX_SIGNATURE_BYTES = 200 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// Each agency's own files live in form-files/org-<id>/, e.g. the handbook
// (employee-handbook.pdf) and its blank application (employment-application.pdf).
function formFilesDir() {
  return process.env.FORM_FILES_DIR || fileURLToPath(new URL('../form-files/', import.meta.url));
}

// One of the agency's files, or null if they haven't added it.
async function readFormFile(organizationId, fileName) {
  try {
    return await readFile(path.join(formFilesDir(), `org-${Number(organizationId)}`, fileName));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function readHandbook(organizationId) {
  return readFormFile(organizationId, 'employee-handbook.pdf');
}

// 'Mon, Dec 14, 2026'
function longDate(value) {
  const date = typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : value;
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// ---------------------------------------------------------------------------
// 1. Sending the link

export async function sendPacketLink(viewer, personId) {
  const person = await loadVisiblePerson(pool, viewer, personId);
  requirePermission(permissionsFor(viewer, person).sendPacket, 'Only admins and managers can send the onboarding packet');
  if (person.status === 'archived') throw new ValidationError('This person is archived');
  if (!person.email) throw new ValidationError(`${person.full_name} has no email address. Add one under Details first.`);

  const [org, { rows: senderRows }] = await Promise.all([
    loadOrgBranding(person.organization_id),
    pool.query('SELECT full_name, email, phone FROM users WHERE id = $1', [viewer.id]),
  ]);
  const branding = brandingFor(org);
  const orgName = branding.displayName;
  const baseUrl = orgBaseUrl(org);
  const sender = senderRows[0];
  if (!sender.email) {
    throw new ValidationError('Add your own email address to your details first, so the new hire can reply to you.');
  }

  // The token goes in the email only; the database keeps just its hash.
  const token = randomBytes(32).toString('base64url');
  const { rows } = await pool.query(
    `INSERT INTO packet_links (organization_id, user_id, token_hash, created_by, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))
     RETURNING id, expires_at`,
    [person.organization_id, person.id, sha256(token), viewer.id, LINK_DAYS],
  );
  const link = rows[0];
  const packetUrl = `${baseUrl}/packet/${token}`;

  // The message, written once and used for both the plain and the designed version.
  const firstName = person.full_name.split(' ')[0];
  const subject = `Welcome to ${orgName}! Your onboarding paperwork`;
  const paragraphs = [
    `Hi ${firstName},`,
    `Welcome to ${orgName}! I'm glad you're joining our team` +
      (person.start_date ? `, and I'm looking forward to your first day on ${longDate(person.start_date)}.` : '.'),
    'Before you start, please complete your onboarding paperwork online:',
    "It takes about 15 minutes. You'll fill out your employment application and sign the " +
      "employee handbook acknowledgment. This link is just for you, so please don't forward it. " +
      `It works until ${longDate(link.expires_at)}.`,
    'If you have any questions, just reply to this email.',
  ];
  const signature = [sender.full_name, orgName, ...(sender.phone ? [sender.phone] : []), sender.email];

  const text = [
    ...paragraphs.slice(0, 3).flatMap((p) => [p, '']),
    packetUrl,
    '',
    ...paragraphs.slice(3).flatMap((p) => [p, '']),
    'Best,',
    ...signature,
    ...(branding.showPoweredBy ? ['', '--', POWERED_BY] : []),
  ].join('\n');
  const html = renderBrandedEmail({
    branding,
    baseUrl,
    paragraphs,
    button: { label: 'Start my paperwork', url: packetUrl, after: 2 },
    signature: ['Best,', ...signature],
  });

  let status;
  let error = null;
  try {
    status = await sendEmail({
      to: person.email,
      subject,
      text,
      html,
      fromName: sender.full_name,
      replyTo: sender.email,
    });
  } catch (err) {
    if (!(err instanceof EmailError)) throw err;
    status = 'failed';
    error = err.message;
  }

  await inTransaction(async (client) => {
    if (status === 'failed') {
      // Never delivered, so it shouldn't work. Any earlier link keeps working.
      await client.query('UPDATE packet_links SET revoked_at = now() WHERE id = $1', [link.id]);
    } else {
      // Only the newest link works, so an old email can't be used any more.
      await client.query(
        'UPDATE packet_links SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
        [person.id, link.id],
      );
    }
    await recordAudit(client, {
      organizationId: person.organization_id,
      actorId: viewer.id,
      action: status === 'failed' ? 'packet.send_failed' : 'packet.sent',
      entityType: 'user',
      entityId: person.id,
      changes: { packet_link: { from: null, to: person.email } },
    });
  });

  if (status === 'failed') throw new ValidationError(`The email wasn't sent: ${error}`, 502);
  return { status, to: person.email, expiresAt: link.expires_at };
}

// ---------------------------------------------------------------------------
// 2. Opening the link

// The person and agency a link belongs to, or NotFoundError if the link is
// wrong, expired, replaced by a newer one, or the person was archived.
//
// hostOrgId: the agency whose web address the link was opened on (null on the
// app's own address). A link only works on its own agency's address, so one
// agency's link can never be shown under another agency's name and logo.
async function loadLink(token, hostOrgId = null) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw new NotFoundError();
  const { rows } = await pool.query(
    `SELECT u.id, u.organization_id, u.full_name, u.email,
            o.name AS organization_name, o.forms_inbox_email, o.custom_domain,
            s.full_name AS sender_name, s.email AS sender_email
     FROM packet_links pl
     JOIN users u ON u.id = pl.user_id
     JOIN organizations o ON o.id = pl.organization_id
     LEFT JOIN users s ON s.id = pl.created_by
     WHERE pl.token_hash = $1 AND pl.revoked_at IS NULL AND pl.expires_at > now()
       AND u.status <> 'archived'
       AND ($2::int IS NULL OR pl.organization_id = $2)`,
    [sha256(token), hostOrgId],
  );
  if (!rows[0]) throw new NotFoundError();
  return rows[0];
}

async function signedAtByForm(userId) {
  const { rows } = await pool.query('SELECT form_key, signed_at FROM signed_forms WHERE user_id = $1', [userId]);
  return Object.fromEntries(rows.map((r) => [r.form_key, r.signed_at]));
}

// Everything the new hire's packet page shows.
export async function getPacket(token, hostOrgId = null) {
  const person = await loadLink(token, hostOrgId);
  const [signed, handbook, org] = await Promise.all([
    signedAtByForm(person.id),
    readHandbook(person.organization_id),
    loadOrgBranding(person.organization_id),
  ]);
  const branding = brandingFor(org);
  return {
    person: { full_name: person.full_name, first_name: person.full_name.split(' ')[0] },
    organization: branding.displayName,
    branding,
    contact: person.sender_name ? { name: person.sender_name, email: person.sender_email } : null,
    consentText: CONSENT_TEXT,
    handbookAvailable: handbook !== null,
    forms: FORMS.map((form) => ({ ...publicForm(form), signed_at: signed[form.key] ?? null })),
  };
}

export async function getPacketHandbook(token, hostOrgId = null) {
  const person = await loadLink(token, hostOrgId);
  const handbook = await readHandbook(person.organization_id);
  if (!handbook) throw new NotFoundError();
  return handbook;
}

// ---------------------------------------------------------------------------
// 3. Signing

// { method: 'typed', name } or { method: 'drawn', name, image: 'data:image/png;base64,...' }
function checkSignature(input) {
  const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2) throw new ValidationError('Type your full name to sign');
  if (name.length > 100) throw new ValidationError('Your name is too long');

  if (input.method === 'typed') return { method: 'typed', name, png: null };
  if (input.method !== 'drawn') throw new ValidationError('Choose how to sign: type or draw');

  const match = typeof input.image === 'string' && input.image.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  const png = match ? Buffer.from(match[1], 'base64') : null;
  if (!png || png.length < 50 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new ValidationError('Draw your signature in the box');
  }
  if (png.length > MAX_SIGNATURE_BYTES) throw new ValidationError('The signature image is too big. Clear it and try again.');
  return { method: 'drawn', name, png };
}

// The browser's time zone, e.g. 'America/Los_Angeles', or null if it isn't a real one.
function checkTimeZone(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

function fileNameFor(form, person) {
  const slug = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug(form.title)}-${slug(person.full_name)}.pdf`;
}

// body:   { answers: { field: value }, consent: true, signature, timeZone }
// device: { ipAddress, userAgent } from the request
export async function signForm(token, formKey, body, device, hostOrgId = null) {
  const person = await loadLink(token, hostOrgId);
  const form = findForm(formKey);
  if (!form) throw new NotFoundError();

  const checked = checkAnswers(form, body?.answers);
  if (checked.errors) {
    const err = new ValidationError('Please fix the answers marked below');
    err.fields = checked.errors;
    throw err;
  }
  if (body?.consent !== true) throw new ValidationError('Tick the box to agree to sign electronically');
  const signature = checkSignature(body?.signature);

  const signed = await signedAtByForm(person.id);
  if (signed[form.key]) throw new ValidationError(`You already signed the ${form.title}`, 409);

  // A drawn signature that starts like a PNG but is broken inside.
  if (signature.method === 'drawn') {
    try {
      await (await PDFDocument.create()).embedPng(signature.png);
    } catch {
      throw new ValidationError("Your drawn signature couldn't be read. Clear it and sign again.");
    }
  }

  const [handbook, templatePdf] = await Promise.all([
    form.showsHandbook ? readHandbook(person.organization_id) : null,
    form.template ? readFormFile(person.organization_id, form.template.file) : null,
  ]);
  const record = {
    signedAt: new Date(),
    timeZone: checkTimeZone(body?.timeZone),
    ipAddress: device.ipAddress ?? null,
    userAgent: device.userAgent ? String(device.userAgent).slice(0, 500) : null,
    consentText: CONSENT_TEXT,
    // Proof of exactly which handbook was read, and which blank form was filled in.
    sourceFiles: [
      ...(handbook ? [{ label: 'Handbook file', sha256: sha256(handbook) }] : []),
      ...(templatePdf ? [{ label: 'Blank form file', sha256: sha256(templatePdf) }] : []),
    ],
    notes: form.recordNotes?.(checked.answers) ?? [],
  };

  const pdf = await buildSignedPdf({
    organizationName: person.organization_name,
    form,
    person,
    answers: checked.answers,
    signature,
    record,
    templatePdf,
  });

  const fileKey = await saveFile(pdf);
  let formId;
  try {
    formId = await inTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO signed_forms
           (organization_id, user_id, form_key, form_version, signer_name, signature_method, consent_text,
            signed_at, ip_address, user_agent, time_zone, file_key, file_size, sha256)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id`,
        [
          person.organization_id, person.id, form.key, form.version, signature.name, signature.method,
          record.consentText, record.signedAt, record.ipAddress, record.userAgent, record.timeZone,
          fileKey, pdf.length, sha256(pdf),
        ],
      );
      await recordAudit(client, {
        organizationId: person.organization_id,
        actorId: person.id, // they signed it themselves
        action: 'form.signed',
        entityType: 'user',
        entityId: person.id,
        changes: { form: { from: null, to: form.title } },
      });
      return rows[0].id;
    });
  } catch (err) {
    await deleteFile(fileKey); // don't leave an orphaned file behind
    // Two tabs submitting at once: the database's UNIQUE rule lets only one in.
    if (err.code === '23505') throw new ValidationError(`You already signed the ${form.title}`, 409);
    throw err;
  }

  // The signature is saved; a problem emailing the office mustn't undo it.
  await emailOffice({ person, form, formId, pdf, signedAt: record.signedAt });
  return { signedAt: record.signedAt };
}

async function emailOffice({ person, form, formId, pdf, signedAt }) {
  let status;
  let error = null;

  if (!person.forms_inbox_email) {
    status = 'skipped';
  } else {
    const pageLink = `${orgBaseUrl(person)}/staff/${person.id}`;
    const when = signedAt.toLocaleString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' });
    const asAttachment = form.officeEmail === 'attachment';
    const text = [
      `${person.full_name} signed their ${form.title} on ${when} (Pacific time).`,
      '',
      ...(asAttachment
        ? ['The signed PDF is attached for printing. It is also saved on their page:', pageLink]
        : [
            "It contains personal details, so it isn't attached to this email. Sign in to print it",
            '(their page, "Onboarding packet" section, "View / print"):',
            pageLink,
          ]),
    ].join('\n');

    try {
      status = await sendEmail({
        to: person.forms_inbox_email,
        subject: `Signed: ${form.title} - ${person.full_name}`,
        text,
        attachments: asAttachment ? [{ filename: fileNameFor(form, person), content: pdf }] : [],
      });
    } catch (err) {
      if (!(err instanceof EmailError)) throw err;
      status = 'failed';
      error = err.message;
    }
  }

  await pool.query('UPDATE signed_forms SET office_email_status = $1, office_email_error = $2 WHERE id = $3', [
    status,
    error,
    formId,
  ]);
}

// ---------------------------------------------------------------------------
// Staff side

// The signed PDF, for admins and managers who can see this person.
export async function getSignedFormFile(viewer, personId, formId) {
  const person = await loadVisiblePerson(pool, viewer, personId);
  requirePermission(permissionsFor(viewer, person).viewSignedForms, 'Only admins and managers can open signed forms');
  const { rows } = await pool.query('SELECT form_key, file_key FROM signed_forms WHERE id = $1 AND user_id = $2', [
    formId,
    person.id,
  ]);
  if (!rows[0]) throw new NotFoundError();
  const form = findForm(rows[0].form_key) ?? { title: rows[0].form_key };
  return { fileName: fileNameFor(form, person), buffer: await readStoredFile(rows[0].file_key) };
}

// The "Onboarding packet" section of a person's page.
export async function getPacketStatus(personId) {
  const [{ rows: signed }, { rows: links }] = await Promise.all([
    pool.query(
      `SELECT id, form_key, form_version, signer_name, signature_method, signed_at, sha256,
              office_email_status, office_email_error
       FROM signed_forms WHERE user_id = $1`,
      [personId],
    ),
    pool.query(
      `SELECT pl.created_at, pl.expires_at, (pl.expires_at <= now()) AS expired, s.full_name AS sent_by_name
       FROM packet_links pl LEFT JOIN users s ON s.id = pl.created_by
       WHERE pl.user_id = $1 AND pl.revoked_at IS NULL
       ORDER BY pl.created_at DESC, pl.id DESC LIMIT 1`,
      [personId],
    ),
  ]);
  const byKey = Object.fromEntries(signed.map((row) => [row.form_key, row]));
  return {
    lastLink: links[0] ?? null,
    forms: FORMS.map((form) => {
      const { form_key, ...signature } = byKey[form.key] ?? {};
      return { key: form.key, title: form.title, signed: byKey[form.key] ? signature : null };
    }),
  };
}
