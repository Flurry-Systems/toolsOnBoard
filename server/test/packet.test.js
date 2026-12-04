import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// A real (tiny) PNG, like the one the signature pad sends.
function makePng(width = 40, height = 12) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([length, Buffer.from(type), data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 0; // greyscale
  const rows = Buffer.alloc((width + 1) * height, 0x40); // each row: filter byte + pixels
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG_DATA_URL = `data:image/png;base64,${makePng().toString('base64')}`;

// The required answers of the real application, plus a few optional ones.
const APPLICATION = {
  applicant_name: 'Nia Grace Newhire',
  phone: '559-555-0100',
  street: '12 Elm St',
  city: 'Fresno',
  state: 'CA',
  zip: '93701',
  email: 'nia@example.com',
  minor_work_certificate: 'N/A',
  employment_type: 'Full-time',
  overtime: 'Yes',
  start_date: '2030-01-05',
  work_eligible: 'Yes',
  applied_before: 'No',
  employed_before: 'No',
  other_commitments: 'No',
  terminated_before: 'No',
  resign_choice: 'No',
  emp1_name: 'Sunny Homes',
  emp1_title: 'Caregiver',
};

function signBody(overrides = {}) {
  return {
    answers: APPLICATION,
    consent: true,
    signature: { method: 'typed', name: 'Nia Newhire' },
    timeZone: 'America/Los_Angeles',
    ...overrides,
  };
}

async function loggedInAgent(user) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: user.password }).expect(200);
  return agent;
}

describe('onboarding packet', () => {
  let uploadDir, formFilesDir;
  let org, otherOrg;
  let admin, manager, supervisor, outsiderAdmin;
  let sentEmails; // what "Resend" was asked to send, newest last

  // Pretend Resend is set up, and keep what it's asked to send.
  function fakeResend(t, { status = 200 } = {}) {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.FROM_EMAIL = 'World of Hope <onboarding@worldofhope.test>';
    sentEmails = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      sentEmails.push(JSON.parse(options.body));
      return new Response(status === 200 ? '{"id":"abc"}' : 'refused', { status });
    });
  }

  async function newHire(overrides = {}) {
    const person = await createUser({
      organizationId: org.id,
      status: 'onboarding',
      fullName: 'Nia Newhire',
      password: null,
      ...overrides,
    });
    await pool.query(
      'INSERT INTO user_supervisors (organization_id, employee_id, supervisor_id) VALUES ($1, $2, $3)',
      [org.id, person.id, supervisor.id],
    );
    return person;
  }

  // Sends the packet email and returns the private link's token from it.
  async function sendLink(t, person, by = manager) {
    if (!sentEmails || !process.env.RESEND_API_KEY) fakeResend(t);
    const agent = await loggedInAgent(by);
    await agent.post(`/api/staff/${person.id}/packet`).expect(201);
    const token = sentEmails.at(-1).text.match(/\/packet\/([A-Za-z0-9_-]+)/)[1];
    return token;
  }

  async function signedRow(personId, formKey) {
    const { rows } = await pool.query('SELECT * FROM signed_forms WHERE user_id = $1 AND form_key = $2', [personId, formKey]);
    return rows[0];
  }

  async function auditActions(personId) {
    const { rows } = await pool.query(
      "SELECT action FROM audit_log WHERE entity_type = 'user' AND entity_id = $1 ORDER BY id",
      [personId],
    );
    return rows.map((r) => r.action);
  }

  before(async () => {
    uploadDir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-uploads-'));
    formFilesDir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-forms-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.FORM_FILES_DIR = formFilesDir;
    process.env.APP_URL = 'https://onboard.example.org/';

    await resetDb();
    org = await createOrg('World of Hope');
    otherOrg = await createOrg('Other Agency');
    await pool.query('UPDATE organizations SET forms_inbox_email = $1 WHERE id = $2', ['officeteam@worldofhope.test', org.id]);
    const o = { organizationId: org.id };
    admin = await createUser({ ...o, role: 'admin', fullName: 'Ada Admin' });
    manager = await createUser({ ...o, role: 'manager', fullName: 'Krystle Manager', email: 'krystle@worldofhope.test' });
    await pool.query("UPDATE users SET phone = '559-555-0199' WHERE id = $1", [manager.id]);
    supervisor = await createUser({ ...o, role: 'supervisor', fullName: 'Sue Supervisor' });
    outsiderAdmin = await createUser({ organizationId: otherOrg.id, role: 'admin', fullName: 'Otto Other' });
  });

  afterEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.FROM_EMAIL;
    sentEmails = null;
  });

  after(async () => {
    for (const key of ['UPLOAD_DIR', 'FORM_FILES_DIR', 'APP_URL']) delete process.env[key];
    await rm(uploadDir, { recursive: true, force: true });
    await rm(formFilesDir, { recursive: true, force: true });
    await closeDb();
  });

  describe('sending the link', () => {
    it('sends one email from the manager, by name, with replies going to them', async (t) => {
      fakeResend(t);
      const person = await newHire({ email: 'nia.personal@example.com' });
      await pool.query("UPDATE users SET start_date = '2030-01-14' WHERE id = $1", [person.id]);
      const agent = await loggedInAgent(manager);

      const res = await agent.post(`/api/staff/${person.id}/packet`).expect(201);

      assert.equal(res.body.status, 'sent');
      assert.equal(res.body.to, 'nia.personal@example.com');
      assert.equal(sentEmails.length, 1);
      const email = sentEmails[0];
      assert.deepEqual(email.to, ['nia.personal@example.com']);
      assert.equal(email.from, '"Krystle Manager" <onboarding@worldofhope.test>');
      assert.equal(email.reply_to, 'krystle@worldofhope.test');
      assert.equal(email.subject, 'Welcome to World of Hope! Your onboarding paperwork');
      assert.match(email.text, /^Hi Nia,/);
      assert.match(email.text, /first day on Mon, Jan 14, 2030/);
      assert.match(email.text, /https:\/\/onboard\.example\.org\/packet\/[A-Za-z0-9_-]{43}\n/);
      // Signed by a real person.
      assert.match(email.text, /Best,\nKrystle Manager\nWorld of Hope\n559-555-0199\nkrystle@worldofhope\.test\n\n--\nPowered by Flurry Systems$/);
      assert.ok((await auditActions(person.id)).includes('packet.sent'));
    });

    it('stores only a hash of the link, never the link itself', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      const { rows } = await pool.query('SELECT token_hash FROM packet_links WHERE user_id = $1', [person.id]);
      assert.equal(rows[0].token_hash, sha256(token));
      const { rows: audit } = await pool.query('SELECT changes::text FROM audit_log WHERE entity_id = $1', [person.id]);
      assert.ok(audit.every((row) => !row.changes?.includes(token)));
    });

    it('logs the email when Resend is not set up', async (t) => {
      const logged = t.mock.method(console, 'log', () => {});
      const person = await newHire();
      const res = await (await loggedInAgent(admin)).post(`/api/staff/${person.id}/packet`).expect(201);
      assert.equal(res.body.status, 'logged');
      assert.match(logged.mock.calls[0].arguments[0], /Reply-To: /);
    });

    it('a new link replaces the old one', async (t) => {
      const person = await newHire();
      const first = await sendLink(t, person);
      const second = await sendLink(t, person);
      await request(app).get(`/api/packet/${first}`).expect(404);
      await request(app).get(`/api/packet/${second}`).expect(200);
    });

    it('keeps the old link working if the new email fails', async (t) => {
      const person = await newHire();
      const first = await sendLink(t, person);
      fakeResend(t, { status: 403 });
      const res = await (await loggedInAgent(manager)).post(`/api/staff/${person.id}/packet`).expect(502);
      assert.match(res.body.error, /The email wasn't sent/);
      await request(app).get(`/api/packet/${first}`).expect(200);
      assert.ok((await auditActions(person.id)).includes('packet.send_failed'));
    });

    it('needs an email address and a person who is not archived', async () => {
      const agent = await loggedInAgent(manager);
      const noEmail = await newHire({ email: null });
      const res = await agent.post(`/api/staff/${noEmail.id}/packet`).expect(400);
      assert.match(res.body.error, /has no email address/);
      const archived = await newHire({ status: 'archived' });
      await agent.post(`/api/staff/${archived.id}/packet`).expect(400);
    });

    it("doesn't let supervisors send it, or anyone outside the agency", async () => {
      const person = await newHire();
      await (await loggedInAgent(supervisor)).post(`/api/staff/${person.id}/packet`).expect(403);
      await (await loggedInAgent(outsiderAdmin)).post(`/api/staff/${person.id}/packet`).expect(404);
    });
  });

  describe('opening the link', () => {
    it('shows the forms to fill out, with no login needed', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);

      const res = await request(app).get(`/api/packet/${token}`).expect(200);

      assert.equal(res.headers['cache-control'], 'private, no-store');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.body.person.first_name, 'Nia');
      assert.equal(res.body.organization, 'World of Hope');
      assert.deepEqual(res.body.contact, { name: 'Krystle Manager', email: 'krystle@worldofhope.test' });
      assert.deepEqual(res.body.forms.map((f) => f.key), ['application', 'handbook_ack']);
      assert.ok(res.body.forms.every((f) => f.signed_at === null));
      assert.equal(res.body.handbookAvailable, false);
      assert.ok(!('officeEmail' in res.body.forms[0]), 'server-only settings stay on the server');
    });

    it('refuses wrong, expired and archived links with the same message', async (t) => {
      const res = await request(app).get('/api/packet/not-a-real-token-at-all-not-a-real-token-xx').expect(404);
      assert.match(res.body.error, /doesn't work any more/);

      const expired = await newHire();
      const expiredToken = await sendLink(t, expired);
      await pool.query("UPDATE packet_links SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [expired.id]);
      await request(app).get(`/api/packet/${expiredToken}`).expect(404);

      const archived = await newHire();
      const archivedToken = await sendLink(t, archived);
      await pool.query("UPDATE users SET status = 'archived' WHERE id = $1", [archived.id]);
      await request(app).get(`/api/packet/${archivedToken}`).expect(404);
    });

    it('serves the handbook once the agency has added it', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).get(`/api/packet/${token}/handbook`).expect(404);

      await mkdir(path.join(formFilesDir, `org-${org.id}`), { recursive: true });
      await writeFile(path.join(formFilesDir, `org-${org.id}`, 'employee-handbook.pdf'), '%PDF-1.7 handbook');
      try {
        const res = await request(app).get(`/api/packet/${token}/handbook`).expect(200);
        assert.equal(res.headers['content-type'], 'application/pdf');
        assert.equal((await request(app).get(`/api/packet/${token}`)).body.handbookAvailable, true);
      } finally {
        await rm(path.join(formFilesDir, `org-${org.id}`), { recursive: true });
      }
    });
  });

  describe('signing the application', () => {
    it('saves a signed PDF with a record of when, where and on what device', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);

      const res = await request(app)
        .post(`/api/packet/${token}/forms/application`)
        .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')
        .send(signBody())
        .expect(201);
      assert.ok(res.body.signedAt);

      const row = await signedRow(person.id, 'application');
      assert.equal(row.signer_name, 'Nia Newhire');
      assert.equal(row.signature_method, 'typed');
      assert.equal(row.form_version, '2026-12-paychex-11-21');
      assert.match(row.consent_text, /^I agree to sign this form electronically/);
      assert.equal(row.time_zone, 'America/Los_Angeles');
      assert.match(row.user_agent, /iPhone/);
      assert.ok(row.ip_address);

      // The stored PDF is real, untouched (fingerprint matches) and titled for the file.
      const stored = await import('node:fs/promises').then((fs) => fs.readFile(path.join(uploadDir, row.file_key)));
      assert.equal(sha256(stored), row.sha256);
      const pdf = await PDFDocument.load(stored);
      assert.equal(pdf.getTitle(), 'Employment Application - Nia Newhire');
      assert.ok(pdf.getPageCount() >= 2); // the form, then the signature record

      assert.ok((await auditActions(person.id)).includes('form.signed'));
      assert.equal((await request(app).get(`/api/packet/${token}`)).body.forms[0].signed_at !== null, true);
    });

    it('emails the office a print link, never the application itself', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);

      const email = sentEmails.at(-1);
      assert.deepEqual(email.to, ['officeteam@worldofhope.test']);
      assert.equal(email.subject, 'Signed: Employment Application - Nia Newhire');
      assert.equal(email.attachments, undefined);
      assert.match(email.text, new RegExp(`https://onboard\\.example\\.org/staff/${person.id}`));
      // None of the answers are in the email.
      for (const answer of ['12 Elm St', '93701', '559-555-0100', 'Sunny Homes']) {
        assert.ok(!email.text.includes(answer), `email mentions ${answer}`);
      }
      assert.equal((await signedRow(person.id, 'application')).office_email_status, 'sent');
    });

    it('accepts a drawn signature', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app)
        .post(`/api/packet/${token}/forms/application`)
        .send(signBody({ signature: { method: 'drawn', name: 'Nia Newhire', image: PNG_DATA_URL } }))
        .expect(201);
      assert.equal((await signedRow(person.id, 'application')).signature_method, 'drawn');
    });

    it('lists every answer that needs fixing', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      const res = await request(app)
        .post(`/api/packet/${token}/forms/application`)
        .send(signBody({ answers: { ...APPLICATION, applicant_name: ' ', email: 'nope', overtime: 'Maybe', start_date: '2030-13-45' } }))
        .expect(400);
      assert.deepEqual(res.body.fields, {
        applicant_name: 'This is required',
        email: 'Enter a valid email address',
        overtime: 'Choose one of the options',
        start_date: 'Enter a valid date',
      });
      assert.equal(await signedRow(person.id, 'application'), undefined);
    });

    it('needs consent, a name, and a real signature image', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      const post = (body) => request(app).post(`/api/packet/${token}/forms/application`).send(signBody(body));

      assert.match((await post({ consent: false }).expect(400)).body.error, /agree to sign electronically/);
      assert.match((await post({ consent: 'yes' }).expect(400)).body.error, /agree to sign electronically/);
      assert.match((await post({ signature: { method: 'typed', name: ' ' } }).expect(400)).body.error, /Type your full name/);
      assert.match((await post({ signature: { method: 'stamp', name: 'Nia' } }).expect(400)).body.error, /type or draw/);
      const notPng = `data:image/png;base64,${Buffer.from('<svg>'.repeat(40)).toString('base64')}`;
      assert.match(
        (await post({ signature: { method: 'drawn', name: 'Nia', image: notPng } }).expect(400)).body.error,
        /Draw your signature/,
      );
      // Starts like a PNG but is broken inside.
      const broken = Buffer.concat([makePng().subarray(0, 8), Buffer.alloc(200, 1)]);
      assert.match(
        (await post({ signature: { method: 'drawn', name: 'Nia', image: `data:image/png;base64,${broken.toString('base64')}` } }).expect(400))
          .body.error,
        /couldn't be read/,
      );
      // Refused signatures leave no files behind: one file per signed form, no more.
      assert.equal((await readdir(uploadDir)).length, (await pool.query('SELECT 1 FROM signed_forms')).rowCount);
    });

    it("can't be signed twice", async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
      const res = await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(409);
      assert.match(res.body.error, /already signed/);
    });

    it('ignores a time zone that is not real', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody({ timeZone: 'Mars/Olympus' })).expect(201);
      assert.equal((await signedRow(person.id, 'application')).time_zone, null);
    });

    it('returns 404 for a form that does not exist', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/w4`).send(signBody()).expect(404);
    });
  });

  describe("filling in the agency's own application form", () => {
    // A stand-in for the agency's blank PDF: the right number of US Letter pages.
    async function blankForm(pages) {
      const doc = await PDFDocument.create();
      for (let i = 0; i < pages; i++) doc.addPage([612, 792]);
      return Buffer.from(await doc.save());
    }

    async function withTemplate(pdf, work) {
      const dir = path.join(formFilesDir, `org-${org.id}`);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'employment-application.pdf'), pdf);
      try {
        await work();
      } finally {
        await rm(dir, { recursive: true });
      }
    }

    async function signedPdf(personId) {
      const { file_key } = await signedRow(personId, 'application');
      const fs = await import('node:fs/promises');
      return PDFDocument.load(await fs.readFile(path.join(uploadDir, file_key)));
    }

    it('writes the answers onto the 4-page form, then adds the signature record', async (t) => {
      await withTemplate(await blankForm(4), async () => {
        const person = await newHire();
        const token = await sendLink(t, person);
        await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
        assert.equal((await signedPdf(person.id)).getPageCount(), 5);
        // Still only a print link to the office, never the form itself.
        assert.equal(sentEmails.at(-1).attachments, undefined);
      });
    });

    it('puts answers too long for their blank on a continuation page, never cutting them short', async (t) => {
      await withTemplate(await blankForm(4), async () => {
        const person = await newHire();
        const token = await sendLink(t, person);
        const answers = { ...APPLICATION, skills: 'Patient, kind and reliable. '.repeat(40) };
        await request(app).post(`/api/packet/${token}/forms/application`).send(signBody({ answers })).expect(201);
        assert.equal((await signedPdf(person.id)).getPageCount(), 6); // form + continuation + record
      });
    });

    it('falls back to the plain layout if the file is not the expected form', async (t) => {
      const warn = t.mock.method(console, 'warn', () => {});
      await withTemplate(await blankForm(2), async () => {
        const person = await newHire();
        const token = await sendLink(t, person);
        await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
        assert.match(warn.mock.calls[0].arguments[0], /template has 2 pages, not 4/);
      });
    });
  });

  describe('signing the handbook acknowledgment', () => {
    it('emails the office the signed PDF as an attachment, and records which handbook was read', async (t) => {
      const handbook = Buffer.from('%PDF-1.7 the handbook, v3');
      await mkdir(path.join(formFilesDir, `org-${org.id}`), { recursive: true });
      await writeFile(path.join(formFilesDir, `org-${org.id}`, 'employee-handbook.pdf'), handbook);
      try {
        const person = await newHire();
        const token = await sendLink(t, person);
        await request(app)
          .post(`/api/packet/${token}/forms/handbook_ack`)
          .send({ consent: true, signature: { method: 'drawn', name: 'Nia Newhire', image: PNG_DATA_URL } })
          .expect(201);

        const email = sentEmails.at(-1);
        assert.deepEqual(email.to, ['officeteam@worldofhope.test']);
        assert.equal(email.attachments.length, 1);
        assert.equal(email.attachments[0].filename, 'Employee-Handbook-Acknowledgment-Nia-Newhire.pdf');
        const attached = Buffer.from(email.attachments[0].content, 'base64');
        const row = await signedRow(person.id, 'handbook_ack');
        assert.equal(sha256(attached), row.sha256);
        assert.equal((await PDFDocument.load(attached)).getTitle(), 'Employee Handbook Acknowledgment - Nia Newhire');
      } finally {
        await rm(path.join(formFilesDir, `org-${org.id}`), { recursive: true });
      }
    });
  });

  describe('emailing the office', () => {
    it('skips it when the agency has no forms inbox, and still saves the form', async (t) => {
      const otherManager = await createUser({ organizationId: otherOrg.id, role: 'manager', fullName: 'Olga Other' });
      const person = await createUser({ organizationId: otherOrg.id, status: 'onboarding', fullName: 'Pat Person' });
      const token = await sendLink(t, person, otherManager);
      const before = sentEmails.length;
      await request(app).post(`/api/packet/${token}/forms/handbook_ack`).send(signBody()).expect(201);
      assert.equal(sentEmails.length, before);
      assert.equal((await signedRow(person.id, 'handbook_ack')).office_email_status, 'skipped');
    });

    it('records a failed office email without losing the signature', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      fakeResend(t, { status: 500 });
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
      const row = await signedRow(person.id, 'application');
      assert.equal(row.office_email_status, 'failed');
      assert.match(row.office_email_error, /refused/);
    });
  });

  describe('on the person page', () => {
    it('shows the packet status, and lets admins and managers open the signed PDF', async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);

      const agent = await loggedInAgent(admin);
      const { packet, can } = (await agent.get(`/api/staff/${person.id}`)).body;
      assert.equal(can.sendPacket, true);
      assert.equal(packet.lastLink.sent_by_name, 'Krystle Manager');
      assert.equal(packet.lastLink.expired, false);
      const [application, handbook] = packet.forms;
      assert.equal(application.signed.signer_name, 'Nia Newhire');
      assert.equal(handbook.signed, null);

      for (const viewer of [admin, manager]) {
        const res = await (await loggedInAgent(viewer))
          .get(`/api/staff/${person.id}/signed-forms/${application.signed.id}/file`)
          .expect(200);
        assert.equal(res.headers['content-type'], 'application/pdf');
        assert.equal(res.headers['cache-control'], 'private, no-store');
      }
    });

    it("doesn't let supervisors or other agencies open signed forms", async (t) => {
      const person = await newHire();
      const token = await sendLink(t, person);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
      const { id } = await signedRow(person.id, 'application');

      await (await loggedInAgent(supervisor)).get(`/api/staff/${person.id}/signed-forms/${id}/file`).expect(403);
      await (await loggedInAgent(outsiderAdmin)).get(`/api/staff/${person.id}/signed-forms/${id}/file`).expect(404);
      await request(app).get(`/api/staff/${person.id}/signed-forms/${id}/file`).expect(401);
    });

    it("can't open one person's form through another person's page", async (t) => {
      const nia = await newHire();
      const sam = await newHire({ fullName: 'Sam Second' });
      const token = await sendLink(t, nia);
      await request(app).post(`/api/packet/${token}/forms/application`).send(signBody()).expect(201);
      const { id } = await signedRow(nia.id, 'application');
      await (await loggedInAgent(admin)).get(`/api/staff/${sam.id}/signed-forms/${id}/file`).expect(404);
    });
  });
});
