import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

async function loggedInAgent(user) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: user.password }).expect(200);
  return agent;
}

// Makes a sign-in note the way the WordPress button does.
function note(secret, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    aud: 'toolonboard',
    agency: overrides.agency,
    email: overrides.email,
    jti: randomBytes(16).toString('hex'),
    iat: now,
    exp: now + 60,
    ...overrides,
  };
  for (const key of Object.keys(payload)) if (payload[key] === undefined) delete payload[key];
  return jwt.sign(payload, secret, { algorithm: 'HS256' });
}

// Exactly what the PHP code in WordPress produces (base64url pieces + HMAC).
function phpStyleNote(secret, payload) {
  const b64 = (s) => Buffer.from(s).toString('base64url');
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

// Follows the WordPress link; returns where we were sent and the browser agent.
async function useNote(token, { host } = {}) {
  const agent = request.agent(app);
  let req = agent.get('/api/auth/sso').query(token === undefined ? {} : { token });
  if (host) req = req.set('Host', host);
  const res = await req.expect(303);
  return { agent, location: res.headers.location, res };
}

async function signedInAs(agent) {
  const res = await agent.get('/api/auth/me');
  return res.status === 200 ? res.body.user.email : null;
}

describe('signing in from WordPress', () => {
  let hope, sunrise, hopeSecret, sunriseSecret;
  let admin, manager, supervisor, employee, newHire, archived, sunriseManager;

  before(async () => {
    await resetDb();
    hope = await createOrg('World of Hope LLC');
    sunrise = await createOrg('Sunrise Home Care');
    await pool.query("UPDATE organizations SET custom_domain = 'onboarding.worldofhope.test' WHERE id = $1", [hope.id]);
    admin = await createUser({ organizationId: hope.id, role: 'admin', email: 'ada@hope.test' });
    manager = await createUser({ organizationId: hope.id, role: 'manager', email: 'mia@hope.test' });
    supervisor = await createUser({ organizationId: hope.id, role: 'supervisor', email: 'sam@hope.test' });
    employee = await createUser({ organizationId: hope.id, role: 'employee', email: 'eve@hope.test' });
    newHire = await createUser({ organizationId: hope.id, role: 'manager', email: 'nia@hope.test', status: 'onboarding' });
    archived = await createUser({ organizationId: hope.id, role: 'manager', email: 'old@hope.test', status: 'archived' });
    sunriseManager = await createUser({ organizationId: sunrise.id, role: 'manager', email: 'sol@sunrise.test' });

    // Turn it on for both agencies, the way an admin does on the settings page.
    hopeSecret = (await (await loggedInAgent(admin)).post('/api/agency/wordpress').expect(200)).body.setup.secret;
    const sunriseAdmin = await createUser({ organizationId: sunrise.id, role: 'admin' });
    sunriseSecret = (await (await loggedInAgent(sunriseAdmin)).post('/api/agency/wordpress').expect(200)).body.setup.secret;
  });

  after(() => closeDb());

  beforeEach((t) => {
    t.mock.method(console, 'warn', () => {}); // refusals are logged; keep test output quiet
  });

  describe('a good note', () => {
    it('signs a manager in and goes to the dashboard', async () => {
      const { agent, location, res } = await useNote(note(hopeSecret, { agency: hope.id, email: manager.email }));
      assert.equal(location, '/');
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(await signedInAs(agent), manager.email);
    });

    it('works for admins and supervisors too, and ignores email capitals', async () => {
      for (const user of [admin, supervisor]) {
        const { agent } = await useNote(note(hopeSecret, { agency: hope.id, email: ` ${user.email.toUpperCase()} ` }));
        assert.equal(await signedInAs(agent), user.email);
      }
    });

    it('accepts the note exactly as the WordPress PHP code makes it', async () => {
      const now = Math.floor(Date.now() / 1000);
      const token = phpStyleNote(hopeSecret, {
        aud: 'toolonboard',
        agency: hope.id,
        email: manager.email,
        jti: randomBytes(16).toString('hex'),
        iat: now,
        exp: now + 60,
        iss: 'worldofhopesls.com',
      });
      const { agent, location } = await useNote(token);
      assert.equal(location, '/');
      assert.equal(await signedInAs(agent), manager.email);
    });

    it('works on the agency’s own web address', async () => {
      const { agent, location } = await useNote(note(hopeSecret, { agency: hope.id, email: manager.email }), {
        host: 'onboarding.worldofhope.test',
      });
      assert.equal(location, '/');
      assert.equal(await signedInAs(agent), manager.email);
    });

    it('is written in the history', async () => {
      await useNote(note(hopeSecret, { agency: hope.id, email: supervisor.email }));
      const { rows } = await pool.query(
        "SELECT actor_id, entity_id FROM audit_log WHERE action = 'user.signed_in_from_wordpress' AND organization_id = $1",
        [hope.id],
      );
      assert.ok(rows.some((r) => r.actor_id === supervisor.id && r.entity_id === supervisor.id));
    });
  });

  describe('refused (sent to the sign-in page, not signed in)', () => {
    async function assertRefused(token, options) {
      const { agent, location } = await useNote(token, options);
      assert.equal(location, '/?signin=wordpress-failed');
      assert.equal(await signedInAs(agent), null);
    }

    it('a link used a second time', async () => {
      const token = note(hopeSecret, { agency: hope.id, email: manager.email });
      const first = await useNote(token);
      assert.equal(first.location, '/');
      await assertRefused(token);
    });

    it('an expired note', async () => {
      const old = Math.floor(Date.now() / 1000) - 600;
      await assertRefused(note(hopeSecret, { agency: hope.id, email: manager.email, iat: old, exp: old + 60 }));
    });

    it('a note without an expiry, or one that lives too long', async () => {
      const now = Math.floor(Date.now() / 1000);
      await assertRefused(note(hopeSecret, { agency: hope.id, email: manager.email, exp: undefined }));
      await assertRefused(note(hopeSecret, { agency: hope.id, email: manager.email, exp: now + 3600 }));
    });

    it('a note without an id or not meant for us', async () => {
      await assertRefused(note(hopeSecret, { agency: hope.id, email: manager.email, jti: undefined }));
      await assertRefused(note(hopeSecret, { agency: hope.id, email: manager.email, aud: 'clockearnings' }));
    });

    it('a note signed with the wrong secret', async () => {
      await assertRefused(note('not-the-secret', { agency: hope.id, email: manager.email }));
      await assertRefused(note(sunriseSecret, { agency: hope.id, email: manager.email }));
    });

    it("an unsigned note (alg none) or a tampered one", async () => {
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const body = { aud: 'toolonboard', agency: hope.id, email: admin.email, jti: 'a'.repeat(32), iat: now, exp: now + 60 };
      await assertRefused(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(body)}.`);
      const [h, , s] = note(hopeSecret, { agency: hope.id, email: manager.email }).split('.');
      await assertRefused(`${h}.${b64({ ...body, email: admin.email })}.${s}`);
    });

    it('one agency signing someone into another agency', async () => {
      // Sunrise's secret, claiming to be Sunrise, but naming a World of Hope manager.
      await assertRefused(note(sunriseSecret, { agency: sunrise.id, email: manager.email }));
      // A good Sunrise note used on World of Hope's own address.
      await assertRefused(note(sunriseSecret, { agency: sunrise.id, email: sunriseManager.email }), {
        host: 'onboarding.worldofhope.test',
      });
    });

    it('employees, new hires still onboarding, archived people, unknown emails', async () => {
      for (const email of [employee.email, newHire.email, archived.email, 'nobody@hope.test']) {
        await assertRefused(note(hopeSecret, { agency: hope.id, email }));
      }
    });

    it('no note, or rubbish', async () => {
      await assertRefused(undefined);
      await assertRefused('not-a-jwt');
      await assertRefused('x'.repeat(5000));
    });

    it('an agency that has not turned it on', async () => {
      const other = await createOrg('No WordPress Care');
      const person = await createUser({ organizationId: other.id, role: 'manager' });
      await assertRefused(note('anything', { agency: other.id, email: person.email }));
    });
  });

  describe('agency settings', () => {
    it('shows the secret once, and only to admins', async () => {
      const mia = await loggedInAgent(manager);
      await mia.post('/api/agency/wordpress').expect(403);
      await mia.delete('/api/agency/wordpress').expect(403);

      const ada = await loggedInAgent(admin);
      const { body } = await ada.get('/api/agency').expect(200);
      assert.equal(body.settings.wordpressSignIn.on, true);
      assert.ok(body.settings.wordpressSignIn.createdAt);
      assert.ok(!JSON.stringify(body).includes(hopeSecret), 'the secret is never shown again');
    });

    it('gives WordPress what it needs', async () => {
      process.env.APP_URL = 'https://onboard.flurry.test';
      try {
        const ada = await loggedInAgent(admin);
        const { body } = await ada.post('/api/agency/wordpress').expect(200);
        assert.match(body.setup.secret, /^[0-9a-f]{64}$/);
        assert.equal(body.setup.agencyId, hope.id);
        // Their own web address, since they have one.
        assert.equal(body.setup.signInUrl, 'https://onboarding.worldofhope.test/api/auth/sso');
        hopeSecret = body.setup.secret;
      } finally {
        delete process.env.APP_URL;
      }
    });

    it('a new secret makes the old one stop working at once', async () => {
      const ada = await loggedInAgent(admin);
      const before = hopeSecret;
      hopeSecret = (await ada.post('/api/agency/wordpress').expect(200)).body.setup.secret;
      assert.notEqual(hopeSecret, before);
      const { location } = await useNote(note(before, { agency: hope.id, email: manager.email }));
      assert.equal(location, '/?signin=wordpress-failed');
      const ok = await useNote(note(hopeSecret, { agency: hope.id, email: manager.email }));
      assert.equal(ok.location, '/');
    });

    it('can be turned off, and that is in the history', async () => {
      const ada = await loggedInAgent(admin);
      const { body } = await ada.delete('/api/agency/wordpress').expect(200);
      assert.equal(body.settings.wordpressSignIn.on, false);
      const { location } = await useNote(note(hopeSecret, { agency: hope.id, email: manager.email }));
      assert.equal(location, '/?signin=wordpress-failed');
      const { rows } = await pool.query(
        "SELECT action FROM audit_log WHERE organization_id = $1 AND action LIKE 'organization.wordpress%' ORDER BY id",
        [hope.id],
      );
      assert.deepEqual(
        rows.map((r) => r.action).slice(-2),
        ['organization.wordpress_secret_created', 'organization.wordpress_sign_in_turned_off'],
      );
    });
  });
});
