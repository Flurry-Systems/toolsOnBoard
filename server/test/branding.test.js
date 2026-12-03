import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { escapeHtml, renderBrandedEmail } from '../services/brandedEmail.js';
import { brandingFor, normalizeHost, textOn } from '../services/branding.js';
import { saveFile } from '../services/storage.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('logo pixels')]);

describe('branding rules', () => {
  it('tidies a web address before looking it up', () => {
    assert.equal(normalizeHost('Onboarding.WorldOfHope.com.'), 'onboarding.worldofhope.com');
    assert.equal(normalizeHost('onboarding.worldofhope.com:5173'), 'onboarding.worldofhope.com');
    assert.equal(normalizeHost(undefined), '');
  });

  it('picks readable text for on top of the brand colour', () => {
    assert.equal(textOn('#0f766e'), '#ffffff'); // dark teal: white text
    assert.equal(textOn('#facc15'), '#0f172a'); // yellow: dark text
  });

  it('uses the app look when there is no agency, and falls back to the name', () => {
    const plain = brandingFor(null);
    assert.equal(plain.displayName, 'Employee onboarding');
    assert.equal(plain.showPoweredBy, true);
    assert.equal(plain.logoUrl, null);

    const org = { id: 4, name: 'World of Hope LLC', display_name: null, brand_color: '#facc15', logo_key: null, show_powered_by: false };
    const b = brandingFor(org);
    assert.equal(b.displayName, 'World of Hope LLC');
    assert.equal(b.color, '#facc15');
    assert.equal(b.accentText, '#0f172a', 'yellow text on white is unreadable, so headings use dark grey');
    assert.equal(b.showPoweredBy, false);
  });

  it('escapes names in emails so they stay text', () => {
    assert.equal(escapeHtml(`<b>"Tom" & 'Jo'</b>`), '&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jo&#39;&lt;/b&gt;');
    const html = renderBrandedEmail({
      branding: { ...brandingFor(null), displayName: '<script>alert(1)</script>' },
      baseUrl: 'https://x.test',
      paragraphs: ['Hi <img src=x>'],
    });
    assert.ok(!html.includes('<script>') && !html.includes('<img src=x>'));
    assert.match(html, /Powered by Flurry Systems/);
  });
});

describe('agency branding API', () => {
  let uploadDir;
  let hope, sunrise;
  let sentEmails;

  function fakeResend(t) {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.FROM_EMAIL = 'onboarding@flurry.test';
    sentEmails = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      sentEmails.push(JSON.parse(options.body));
      return new Response('{"id":"abc"}', { status: 200 });
    });
  }

  // Sends Nia's packet link as Hope's manager and returns the email.
  async function sendPacket(t, person) {
    fakeResend(t);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 'krystle@hope.test', password: 'password123' }).expect(200);
    await agent.post(`/api/staff/${person.id}/packet`).expect(201);
    return sentEmails.at(-1);
  }

  const tokenFrom = (email) => email.text.match(/\/packet\/([A-Za-z0-9_-]+)/)[1];

  before(async () => {
    uploadDir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-branding-'));
    process.env.UPLOAD_DIR = uploadDir;
    await resetDb();
    hope = await createOrg('World of Hope LLC');
    sunrise = await createOrg('Sunrise Home Care');
    await pool.query(
      `UPDATE organizations SET display_name = 'World of Hope', brand_color = '#0f766e',
              custom_domain = 'onboarding.worldofhope.test' WHERE id = $1`,
      [hope.id],
    );
    await pool.query("UPDATE organizations SET custom_domain = 'join.sunrise.test' WHERE id = $1", [sunrise.id]);
    await createUser({ organizationId: hope.id, role: 'manager', fullName: 'Krystle Manager', email: 'krystle@hope.test' });
  });

  afterEach(async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.FROM_EMAIL;
    await pool.query('UPDATE organizations SET show_powered_by = true, logo_key = NULL, logo_type = NULL WHERE id = $1', [hope.id]);
  });

  after(async () => {
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
    await closeDb();
  });

  describe('looking up the agency from the web address', () => {
    it("shows the agency's branding on its own domain", async () => {
      const res = await request(app).get('/api/branding').set('Host', 'Onboarding.WorldOfHope.test').expect(200);
      assert.equal(res.body.branding.displayName, 'World of Hope');
      assert.equal(res.body.branding.color, '#0f766e');
      assert.equal(res.body.branding.organizationId, hope.id);
    });

    it('uses the address the browser asked for when it comes through a local proxy (Vite)', async () => {
      const res = await request(app)
        .get('/api/branding')
        .set('Host', 'localhost:3001')
        .set('X-Forwarded-Host', 'join.sunrise.test')
        .expect(200);
      assert.equal(res.body.branding.displayName, 'Sunrise Home Care');
    });

    it('uses the plain app look anywhere else', async () => {
      const res = await request(app).get('/api/branding').set('Host', 'app.flurry.test').expect(200);
      assert.equal(res.body.branding.displayName, 'Employee onboarding');
      assert.equal(res.body.branding.organizationId, null);
    });
  });

  describe('logos', () => {
    it('serves the logo publicly, and says 404 when there is none', async () => {
      await request(app).get(`/api/branding/logo/${hope.id}`).expect(404);
      await request(app).get('/api/branding/logo/abc').expect(404);

      const key = await saveFile(PNG);
      await pool.query("UPDATE organizations SET logo_key = $1, logo_type = 'image/png' WHERE id = $2", [key, hope.id]);
      const res = await request(app).get(`/api/branding/logo/${hope.id}`).expect(200);
      assert.equal(res.headers['content-type'], 'image/png');
      assert.ok(Buffer.from(res.body).equals(PNG));

      const { branding } = (await request(app).get('/api/branding').set('Host', 'onboarding.worldofhope.test')).body;
      assert.equal(branding.logoUrl, `/api/branding/logo/${hope.id}?v=${key.slice(0, 8)}`);
    });
  });

  describe('the database refuses bad branding', () => {
    for (const [column, value] of [
      ['brand_color', 'teal'],
      ['brand_color', '#0F766E'],
      ['custom_domain', 'https://onboarding.worldofhope.test'],
      ['custom_domain', 'Upper.Case.test'],
      ['logo_type', 'image/svg+xml'],
    ]) {
      it(`rejects ${column} = ${value}`, async () => {
        await assert.rejects(pool.query(`UPDATE organizations SET ${column} = $1 WHERE id = $2`, [value, sunrise.id]));
      });
    }

    it('lets only one agency use a domain', async () => {
      await assert.rejects(
        pool.query("UPDATE organizations SET custom_domain = 'join.sunrise.test' WHERE id = $1", [hope.id]),
        /duplicate key/,
      );
    });
  });

  describe("new hires see the agency's branding", () => {
    it('the welcome email links to the agency domain and is designed in its colours', async (t) => {
      const nia = await createUser({ organizationId: hope.id, status: 'onboarding', fullName: 'Nia Newhire', password: null });
      const email = await sendPacket(t, nia);

      assert.equal(email.subject, 'Welcome to World of Hope! Your onboarding paperwork');
      assert.match(email.text, /https:\/\/onboarding\.worldofhope\.test\/packet\/[A-Za-z0-9_-]{43}\n/);
      assert.match(email.html, /background:#0f766e/);
      assert.match(email.html, /href="https:\/\/onboarding\.worldofhope\.test\/packet\/[A-Za-z0-9_-]{43}"[^>]*>Start my paperwork</);
      assert.match(email.html, /Powered by Flurry Systems/);
      assert.equal(email.from, '"Krystle Manager" <onboarding@flurry.test>', 'still from the manager, by name');
    });

    it('shows the logo in the email, and leaves out "Powered by" when the agency turns it off', async (t) => {
      const key = await saveFile(PNG);
      await pool.query(
        "UPDATE organizations SET logo_key = $1, logo_type = 'image/png', show_powered_by = false WHERE id = $2",
        [key, hope.id],
      );
      const nia = await createUser({ organizationId: hope.id, status: 'onboarding', fullName: 'Nia Logo', password: null });
      const email = await sendPacket(t, nia);

      assert.match(email.html, new RegExp(`<img src="https://onboarding\\.worldofhope\\.test/api/branding/logo/${hope.id}\\?v=`));
      assert.ok(!email.html.includes('Powered by'));
      assert.ok(!email.text.includes('Powered by'));
    });

    it("the packet page carries the agency's branding, and only opens on its own address", async (t) => {
      const nia = await createUser({ organizationId: hope.id, status: 'onboarding', fullName: 'Nia Domain', password: null });
      const token = tokenFrom(await sendPacket(t, nia));

      const own = await request(app).get(`/api/packet/${token}`).set('Host', 'onboarding.worldofhope.test').expect(200);
      assert.equal(own.body.organization, 'World of Hope');
      assert.equal(own.body.branding.color, '#0f766e');

      // The app's own address works too (e.g. before the agency's domain is set up)...
      await request(app).get(`/api/packet/${token}`).set('Host', 'app.flurry.test').expect(200);
      // ...but another agency's address never shows it, and signing there is refused too.
      await request(app).get(`/api/packet/${token}`).set('Host', 'join.sunrise.test').expect(404);
      await request(app)
        .post(`/api/packet/${token}/forms/handbook_ack`)
        .set('Host', 'join.sunrise.test')
        .send({ consent: true, signature: { method: 'typed', name: 'Nia Domain' } })
        .expect(404);
    });
  });
});
