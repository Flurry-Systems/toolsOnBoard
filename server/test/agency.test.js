import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('logo pixels')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('photo')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function loggedInAgent(user) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: user.password }).expect(200);
  return agent;
}

describe('agency settings', () => {
  let uploadDir;
  let hope, sunrise;
  let admin, manager, sunriseAdmin;

  before(async () => {
    uploadDir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-agency-'));
    process.env.UPLOAD_DIR = uploadDir;
    await resetDb();
    hope = await createOrg('World of Hope LLC');
    sunrise = await createOrg('Sunrise Home Care');
    await pool.query("UPDATE organizations SET custom_domain = 'onboarding.worldofhope.test', plan = 'bundle' WHERE id = $1", [
      hope.id,
    ]);
    admin = await createUser({ organizationId: hope.id, role: 'admin', fullName: 'Ada Admin' });
    manager = await createUser({ organizationId: hope.id, role: 'manager' });
    sunriseAdmin = await createUser({ organizationId: sunrise.id, role: 'admin' });
  });

  afterEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.FROM_EMAIL;
  });

  after(async () => {
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
    await closeDb();
  });

  describe('who can use it', () => {
    it('needs a login', async () => {
      await request(app).get('/api/agency').expect(401);
    });

    it('is for admins only', async () => {
      const agent = await loggedInAgent(manager);
      await agent.get('/api/agency').expect(403);
      await agent.patch('/api/agency').send({ displayName: 'Hacked' }).expect(403);
      await agent.post('/api/agency/test-email').expect(403);
    });

    it("only ever touches the admin's own agency", async () => {
      const agent = await loggedInAgent(sunriseAdmin);
      await agent.patch('/api/agency').send({ displayName: 'Sunrise' }).expect(200);
      const { rows } = await pool.query('SELECT display_name FROM organizations WHERE id = $1', [hope.id]);
      assert.equal(rows[0].display_name, null);
    });
  });

  describe('changing the details', () => {
    it('shows the settings, including the parts Flurry Systems sets', async () => {
      const agent = await loggedInAgent(admin);
      const { body } = await agent.get('/api/agency').expect(200);
      assert.equal(body.settings.name, 'World of Hope LLC');
      assert.equal(body.settings.plan, 'bundle');
      assert.equal(body.settings.customDomain, 'onboarding.worldofhope.test');
      assert.equal(body.settings.showPoweredBy, true);
      assert.equal(body.settings.emailConfigured, false);
    });

    it('saves the name, colour and office inbox, tidied, and records who changed them', async () => {
      const agent = await loggedInAgent(admin);
      const { body } = await agent
        .patch('/api/agency')
        .send({ displayName: '  World of Hope ', brandColor: '#0F766E', formsInboxEmail: ' OfficeTeam@WorldOfHope.test ' })
        .expect(200);
      assert.equal(body.settings.displayName, 'World of Hope');
      assert.equal(body.settings.brandColor, '#0f766e');
      assert.equal(body.settings.formsInboxEmail, 'officeteam@worldofhope.test');
      assert.equal(body.settings.branding.displayName, 'World of Hope');

      const { rows } = await pool.query(
        "SELECT actor_id, changes FROM audit_log WHERE action = 'organization.updated' AND organization_id = $1",
        [hope.id],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor_id, admin.id);
      assert.deepEqual(rows[0].changes.brand_color, { from: null, to: '#0f766e' });
    });

    it('goes back to the defaults when a field is cleared', async () => {
      const agent = await loggedInAgent(admin);
      const { body } = await agent.patch('/api/agency').send({ displayName: '', brandColor: '' }).expect(200);
      assert.equal(body.settings.branding.displayName, 'World of Hope LLC');
      assert.equal(body.settings.brandColor, '');
      assert.equal(body.settings.formsInboxEmail, 'officeteam@worldofhope.test', 'fields not sent stay as they were');
    });

    it('refuses bad values', async () => {
      const agent = await loggedInAgent(admin);
      await agent.patch('/api/agency').send({ brandColor: 'red' }).expect(400);
      await agent.patch('/api/agency').send({ brandColor: '#12345' }).expect(400);
      await agent.patch('/api/agency').send({ formsInboxEmail: 'not an email' }).expect(400);
      await agent.patch('/api/agency').send({ displayName: 'x'.repeat(101) }).expect(400);
    });

    it("can't change the plan, domain or Powered by line", async () => {
      const agent = await loggedInAgent(admin);
      await agent
        .patch('/api/agency')
        .send({ plan: 'standalone', customDomain: 'evil.test', custom_domain: 'evil.test', showPoweredBy: false })
        .expect(200);
      const { rows } = await pool.query('SELECT plan, custom_domain, show_powered_by FROM organizations WHERE id = $1', [
        hope.id,
      ]);
      assert.deepEqual(rows[0], { plan: 'bundle', custom_domain: 'onboarding.worldofhope.test', show_powered_by: true });
    });
  });

  describe('the logo', () => {
    it('uploads a PNG, shows it, and replaces it without leaving the old file behind', async () => {
      const agent = await loggedInAgent(admin);
      let res = await agent.put('/api/agency/logo').attach('file', PNG, 'logo.png').expect(200);
      assert.equal(res.body.settings.hasLogo, true);
      const logo = await request(app).get(res.body.settings.branding.logoUrl).expect(200);
      assert.equal(logo.headers['content-type'], 'image/png');

      res = await agent.put('/api/agency/logo').attach('file', JPEG, 'logo.jpg').expect(200);
      assert.equal((await readdir(uploadDir)).length, 1, 'the old logo file was deleted');
      const { rows } = await pool.query('SELECT logo_type FROM organizations WHERE id = $1', [hope.id]);
      assert.equal(rows[0].logo_type, 'image/jpeg');
    });

    it('refuses anything that is not really a PNG or JPG, whatever its name', async () => {
      const agent = await loggedInAgent(admin);
      const res = await agent.put('/api/agency/logo').attach('file', SVG, 'logo.png').expect(400);
      assert.match(res.body.error, /PNG or JPG/);
      await agent.put('/api/agency/logo').expect(400); // no file at all
    });

    it('refuses logos over 1 MB', async () => {
      const agent = await loggedInAgent(admin);
      const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
      await agent.put('/api/agency/logo').attach('file', big, 'big.png').expect(413);
    });

    it('removes the logo', async () => {
      const agent = await loggedInAgent(admin);
      const { body } = await agent.delete('/api/agency/logo').expect(200);
      assert.equal(body.settings.hasLogo, false);
      assert.equal(body.settings.branding.logoUrl, null);
      assert.equal((await readdir(uploadDir)).length, 0);
    });
  });

  describe('test email to the office inbox', () => {
    it('needs an inbox saved first', async () => {
      const agent = await loggedInAgent(sunriseAdmin);
      const res = await agent.post('/api/agency/test-email').expect(400);
      assert.match(res.body.error, /office forms inbox/);
    });

    it('is printed in the server log when email is not set up', async (t) => {
      t.mock.method(console, 'log', () => {});
      const agent = await loggedInAgent(admin);
      const { body } = await agent.post('/api/agency/test-email').expect(200);
      assert.deepEqual(body, { status: 'logged', to: 'officeteam@worldofhope.test' });
    });

    it('is sent through Resend when it is set up', async (t) => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.FROM_EMAIL = 'onboarding@flurry.test';
      const sent = [];
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        sent.push(JSON.parse(options.body));
        return new Response('{"id":"1"}', { status: 200 });
      });
      const agent = await loggedInAgent(admin);
      const { body } = await agent.post('/api/agency/test-email').expect(200);
      assert.equal(body.status, 'sent');
      assert.deepEqual(sent[0].to, ['officeteam@worldofhope.test']);
      assert.match(sent[0].subject, /^Test: World of Hope LLC/);
      assert.match(sent[0].html, /Powered by Flurry Systems/);
    });

    it('explains when Resend refuses it', async (t) => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.FROM_EMAIL = 'onboarding@flurry.test';
      t.mock.method(globalThis, 'fetch', async () => new Response('domain is not verified', { status: 403 }));
      const agent = await loggedInAgent(admin);
      const res = await agent.post('/api/agency/test-email').expect(502);
      assert.match(res.body.error, /domain is not verified/);
    });
  });
});
