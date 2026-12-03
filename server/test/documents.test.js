import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { MAX_FILE_BYTES } from '../services/documents.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

// Tiny files that start with the same bytes as the real thing.
const PDF = Buffer.from('%PDF-1.7\nfake card\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels')]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(12)]);
const NOT_A_DOCUMENT = Buffer.from('MZ this is really a program');

async function loggedInAgent(user) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: user.password }).expect(200);
  return agent;
}

describe('documents and reminders API', () => {
  let uploadDir;
  let org, otherOrg;
  let admin, manager, supervisor, employee, outsider;
  let types; // name -> id

  async function storedFiles() {
    return readdir(uploadDir).catch(() => []);
  }

  async function newPerson(overrides = {}) {
    const person = await createUser({ organizationId: org.id, status: 'active', ...overrides });
    await pool.query(
      'INSERT INTO user_supervisors (organization_id, employee_id, supervisor_id) VALUES ($1, $2, $3)',
      [org.id, person.id, supervisor.id],
    );
    return person;
  }

  function upload(agent, person, typeName, { file = PDF, name = 'card.pdf', fields = { expiresOn: '2030-06-30' } } = {}) {
    let req = agent.post(`/api/staff/${person.id}/documents/${types[typeName]}`).attach('file', file, name);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return req;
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
    process.env.UPLOAD_DIR = uploadDir;

    await resetDb();
    org = await createOrg('Sunrise Care');
    otherOrg = await createOrg('Other Agency');
    const o = { organizationId: org.id };
    admin = await createUser({ ...o, role: 'admin', fullName: 'Ada Admin' });
    manager = await createUser({ ...o, role: 'manager', fullName: 'Max Manager' });
    supervisor = await createUser({ ...o, role: 'supervisor', fullName: 'Sue Supervisor' });
    employee = await createUser({ ...o, role: 'employee' });
    outsider = await createUser({ organizationId: otherOrg.id, fullName: 'Otto Other' });

    const { rows } = await pool.query('SELECT id, name FROM credential_types WHERE organization_id = $1', [org.id]);
    types = Object.fromEntries(rows.map((r) => [r.name, r.id]));
  });

  after(async () => {
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
    await closeDb();
  });

  describe('uploading', () => {
    it('lets a manager upload a document with its expiry date', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);

      const res = await upload(agent, person, 'CPR Certification').expect(201);
      assert.equal(res.body.document.expires_on, '2030-06-30');

      const page = (await agent.get(`/api/staff/${person.id}`)).body;
      const cpr = page.documents.find((d) => d.type === 'CPR Certification');
      assert.equal(cpr.state, 'current');
      assert.equal(cpr.has_file, true);
      assert.equal(cpr.file_name, 'card.pdf');
      assert.equal(cpr.file_type, 'application/pdf');
      assert.equal(cpr.uploaded_by_name, 'Max Manager');
      assert.equal('file_key' in cpr, false, 'storage keys stay on the server');
      assert.deepEqual(await auditActions(person.id), ['document.uploaded']);
    });

    it("works out a TB test's expiry from the test date and the agency's setting", async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(admin);

      const res = await upload(agent, person, 'TB Test', { fields: { issuedOn: '2026-03-15' } }).expect(201);
      assert.equal(res.body.document.issued_on, '2026-03-15');
      assert.equal(res.body.document.expires_on, '2028-03-15'); // default: 24 months
    });

    it('accepts PNG and iPhone (HEIC) photos', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      await upload(agent, person, 'Car Insurance', { file: PNG, name: 'insurance.png' }).expect(201);
      await upload(agent, person, "Driver's License", { file: HEIC, name: 'IMG_0001.HEIC' }).expect(201);
    });

    it('rejects files that are not really documents, whatever they are called', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      const before = await storedFiles();

      const res = await upload(agent, person, 'CPR Certification', { file: NOT_A_DOCUMENT, name: 'card.pdf' }).expect(400);
      assert.equal(res.body.error, 'The file must be a PDF, JPG, PNG or HEIC (iPhone photo)');
      assert.deepEqual(await storedFiles(), before);
    });

    it('rejects files over 10 MB', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      const big = Buffer.concat([PDF, Buffer.alloc(MAX_FILE_BYTES)]);
      const res = await upload(agent, person, 'CPR Certification', { file: big }).expect(413);
      assert.match(res.body.error, /too big/);
    });

    it('checks the dates', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      const before = await storedFiles();
      const cases = [
        ['CPR Certification', {}, 'Enter the expiry date shown on the document'],
        ['CPR Certification', { expiresOn: '2030-02-31x' }, 'Enter the expiry date shown on the document'],
        ['CPR Certification', { expiresOn: '2030-01-01', issuedOn: '2031-01-01' }, 'The issue date must be before the expiry date'],
        ['TB Test', {}, 'Enter the date of the TB Test'],
        ['TB Test', { issuedOn: '2099-01-01' }, 'The test date can’t be in the future'],
      ];
      for (const [type, fields, error] of cases) {
        const res = await upload(agent, person, type, { fields }).expect(400);
        assert.equal(res.body.error, error);
      }
      assert.deepEqual(await storedFiles(), before, 'refused uploads leave no files behind');
    });

    it('requires a file', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      const res = await agent
        .post(`/api/staff/${person.id}/documents/${types['CPR Certification']}`)
        .field('expiresOn', '2030-01-01')
        .expect(400);
      assert.equal(res.body.error, 'Choose a file to upload');
    });

    it('replaces an older document and deletes the old file', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      await upload(agent, person, 'Car Insurance', { fields: { expiresOn: '2026-01-01' } }).expect(201);
      const afterFirst = await storedFiles();

      await upload(agent, person, 'Car Insurance', { file: PNG, name: 'new.png', fields: { expiresOn: '2027-01-01' } }).expect(201);
      const afterSecond = await storedFiles();

      assert.equal(afterSecond.length, afterFirst.length, 'one file swapped for another');
      const page = (await agent.get(`/api/staff/${person.id}`)).body;
      const doc = page.documents.find((d) => d.type === 'Car Insurance');
      assert.equal(doc.expires_on, '2027-01-01');
      assert.equal(doc.file_name, 'new.png');
      assert.deepEqual(await auditActions(person.id), ['document.uploaded', 'document.replaced']);
    });

    it("doesn't let supervisors upload", async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(supervisor);
      await upload(agent, person, 'CPR Certification').expect(403);
    });

    it("can't upload for another agency's people or document types", async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      const { rows } = await pool.query('SELECT id FROM credential_types WHERE organization_id = $1 LIMIT 1', [otherOrg.id]);

      await agent.post(`/api/staff/${outsider.id}/documents/${types['TB Test']}`).attach('file', PDF, 'x.pdf').expect(404);
      await agent
        .post(`/api/staff/${person.id}/documents/${rows[0].id}`)
        .attach('file', PDF, 'x.pdf')
        .field('expiresOn', '2030-01-01')
        .expect(404);
    });
  });

  describe('viewing a file', () => {
    let person;
    before(async () => {
      person = await newPerson();
      await upload(await loggedInAgent(manager), person, 'CPR Certification', { name: 'Nia CPR card.pdf' }).expect(201);
    });

    for (const role of ['admin', 'manager', 'supervisor']) {
      it(`lets ${role}s who can see the person open it`, async () => {
        const agent = await loggedInAgent({ admin, manager, supervisor }[role]);
        const res = await agent
          .get(`/api/staff/${person.id}/documents/${types['CPR Certification']}/file`)
          .buffer(true)
          .parse((r, cb) => {
            const chunks = [];
            r.on('data', (c) => chunks.push(c)).on('end', () => cb(null, Buffer.concat(chunks)));
          })
          .expect(200);

        assert.equal(res.headers['content-type'], 'application/pdf');
        assert.equal(res.headers['x-content-type-options'], 'nosniff');
        assert.match(res.headers['content-disposition'], /^inline; filename\*=UTF-8''Nia%20CPR%20card\.pdf$/);
        assert.deepEqual(res.body, PDF);
      });
    }

    it('blocks employees and people outside the agency or team', async () => {
      const otherSupervisor = await createUser({ organizationId: org.id, role: 'supervisor' });
      const url = `/api/staff/${person.id}/documents/${types['CPR Certification']}/file`;
      await (await loggedInAgent(employee)).get(url).expect(403);
      await (await loggedInAgent(otherSupervisor)).get(url).expect(404);
      await request(app).get(url).expect(401);
    });

    it('returns 404 when there is no file', async () => {
      const agent = await loggedInAgent(admin);
      await agent.get(`/api/staff/${person.id}/documents/${types['TB Test']}/file`).expect(404);
    });
  });

  describe('removing', () => {
    it('removes the document and its file', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      await upload(agent, person, 'CPR Certification').expect(201);
      const before = await storedFiles();

      await agent.delete(`/api/staff/${person.id}/documents/${types['CPR Certification']}`).expect(200);

      assert.equal((await storedFiles()).length, before.length - 1);
      const page = (await agent.get(`/api/staff/${person.id}`)).body;
      assert.equal(page.documents.find((d) => d.type === 'CPR Certification').state, 'missing');
      assert.deepEqual(await auditActions(person.id), ['document.uploaded', 'document.removed']);
    });

    it('returns 404 when there is nothing to remove', async () => {
      const person = await newPerson();
      const agent = await loggedInAgent(manager);
      await agent.delete(`/api/staff/${person.id}/documents/${types['TB Test']}`).expect(404);
    });

    it("doesn't let supervisors remove documents", async () => {
      const person = await newPerson();
      await upload(await loggedInAgent(manager), person, 'CPR Certification').expect(201);
      await (await loggedInAgent(supervisor))
        .delete(`/api/staff/${person.id}/documents/${types['CPR Certification']}`)
        .expect(403);
    });
  });

  describe('reminders', () => {
    afterEach(() => {
      delete process.env.RESEND_API_KEY;
      delete process.env.FROM_EMAIL;
    });

    async function lastReminder(personId) {
      const { rows } = await pool.query('SELECT * FROM reminders WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [personId]);
      return rows[0];
    }

    it('without email set up, logs the reminder instead of sending it', async (t) => {
      t.mock.method(console, 'log', () => {}); // keep test output tidy
      const person = await newPerson({ email: 'nia@example.com', fullName: 'Nia Newhire' });
      const agent = await loggedInAgent(manager);
      await upload(agent, person, 'CPR Certification', { fields: { expiresOn: '2020-01-01' } }).expect(201);

      const res = await agent.post(`/api/staff/${person.id}/reminders`).send({ message: 'Ring me if you need help' }).expect(201);

      assert.equal(res.body.status, 'logged');
      assert.equal(res.body.to, 'nia@example.com');
      assert.deepEqual(res.body.documents, ['CPR Certification', 'Car Insurance', "Driver's License", 'TB Test']);

      const reminder = await lastReminder(person.id);
      assert.equal(reminder.status, 'logged');
      assert.equal(reminder.subject, 'Reminder from Sunrise Care: documents needed');
      assert.match(reminder.body, /^Hi Nia,/);
      assert.match(reminder.body, /- CPR Certification: expired Jan 1, 2020/);
      assert.match(reminder.body, /- TB Test: we don't have this yet/);
      assert.match(reminder.body, /Message from Max Manager:\nRing me if you need help/);

      const page = (await agent.get(`/api/staff/${person.id}`)).body;
      assert.equal(page.reminders[0].sent_by_name, 'Max Manager');
      assert.equal(page.emailConfigured, false);
      assert.ok((await auditActions(person.id)).includes('reminder.sent'));
    });

    it('sends through Resend when it is set up', async (t) => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.FROM_EMAIL = 'onboarding@example.org';
      const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{"id":"abc"}', { status: 200 }));
      const person = await newPerson({ email: 'sam@example.com' });
      const agent = await loggedInAgent(admin);

      const res = await agent.post(`/api/staff/${person.id}/reminders`).send({}).expect(201);

      assert.equal(res.body.status, 'sent');
      const [url, options] = fetch.mock.calls.at(-1).arguments;
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(options.headers.Authorization, 'Bearer re_test_key');
      const body = JSON.parse(options.body);
      assert.deepEqual(body.to, ['sam@example.com']);
      assert.equal(body.from, 'onboarding@example.org');
      assert.equal((await lastReminder(person.id)).status, 'sent');
    });

    it('reports and records it when Resend refuses', async (t) => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.FROM_EMAIL = 'onboarding@example.org';
      t.mock.method(globalThis, 'fetch', async () => new Response('domain not verified', { status: 403 }));
      const person = await newPerson({ email: 'sam2@example.com' });
      const agent = await loggedInAgent(admin);

      const res = await agent.post(`/api/staff/${person.id}/reminders`).send({}).expect(502);

      assert.match(res.body.error, /The reminder wasn't sent: The email service refused it \(403: domain not verified\)/);
      const reminder = await lastReminder(person.id);
      assert.equal(reminder.status, 'failed');
      assert.ok((await auditActions(person.id)).includes('reminder.failed'));
    });

    it('needs an email address', async () => {
      const person = await newPerson({ email: null, fullName: 'No Email' });
      const res = await (await loggedInAgent(manager)).post(`/api/staff/${person.id}/reminders`).send({}).expect(400);
      assert.equal(res.body.error, 'No Email has no email address. Add one under Details first.');
    });

    it("won't send when every document is current", async () => {
      const person = await newPerson({ email: 'allgood@example.com', fullName: 'All Good' });
      const agent = await loggedInAgent(manager);
      for (const type of ['CPR Certification', "Driver's License", 'Car Insurance']) {
        await upload(agent, person, type, { fields: { expiresOn: '2035-01-01' } }).expect(201);
      }
      await upload(agent, person, 'TB Test', { fields: { issuedOn: new Date().toISOString().slice(0, 10) } }).expect(201);

      const res = await agent.post(`/api/staff/${person.id}/reminders`).send({}).expect(400);
      assert.match(res.body.error, /documents are current/);
    });

    it('rejects very long messages', async () => {
      const person = await newPerson({ email: 'long@example.com' });
      const agent = await loggedInAgent(manager);
      await agent.post(`/api/staff/${person.id}/reminders`).send({ message: 'x'.repeat(1001) }).expect(400);
    });

    it("doesn't let supervisors send reminders", async () => {
      const person = await newPerson({ email: 'sup@example.com' });
      await (await loggedInAgent(supervisor)).post(`/api/staff/${person.id}/reminders`).send({}).expect(403);
    });
  });
});
