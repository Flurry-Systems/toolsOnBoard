import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { planSync, splitName, syncSoon, runSync } from '../services/clockEarningsSync.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

const CE_URL = 'https://ce.test/api';
const newKey = () => `ce_live_${randomBytes(28).toString('hex')}`;

// A pretend Clock Earnings: answers the integrations API from memory, with the
// same rules as the real one (one company per key, plan limit, unique emails).
function fakeClockEarnings({ companyId = 'ce-org-1', name = 'World of Hope (CE)', staff = [], maxSeats = Infinity } = {}) {
  const ce = { key: newKey(), companyId, name, maxSeats, staff: [], calls: [], down: false, nextId: 1 };
  ce.add = (p) => {
    const person = { id: `ce${ce.nextId++}`, email: null, role: 'employee', startDate: null, active: true, managerIds: [], ...p };
    ce.staff.push(person);
    return person;
  };
  staff.forEach(ce.add);
  ce.find = (id) => ce.staff.find((p) => p.id === id);
  ce.seats = () => ce.staff.filter((p) => p.active && p.role !== 'superadmin').length;

  ce.fetch = async (url, options = {}) => {
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const { pathname } = new URL(url);
    const method = options.method ?? 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    ce.calls.push({ method, pathname, body });
    if (ce.down) throw new TypeError('fetch failed');
    if (options.headers?.Authorization !== `Bearer ${ce.key}`) return reply(401, { message: 'Invalid API key' });

    if (method === 'GET' && pathname === '/api/integrations/staff') {
      return reply(200, { organization: { id: ce.companyId, name: ce.name }, staff: ce.staff.map((p) => ({ ...p })) });
    }
    if (method === 'POST' && pathname === '/api/integrations/staff') {
      const existing = body.email && ce.staff.find((p) => p.email === body.email);
      if (existing) return reply(200, { staff: existing, alreadyExisted: true });
      if (ce.seats() >= ce.maxSeats) return reply(403, { message: `This company has reached its plan limit of ${ce.maxSeats} employees.`, upgradeRequired: true });
      return reply(201, { staff: ce.add({ ...body, email: body.email ?? null, active: true }) });
    }
    const match = pathname.match(/^\/api\/integrations\/staff\/(.+)$/);
    if (method === 'PATCH' && match) {
      const person = ce.find(match[1]);
      if (!person) return reply(404, { message: 'Not found' });
      if (body.active === true && !person.active && ce.seats() >= ce.maxSeats) return reply(403, { message: 'plan limit' });
      Object.assign(person, body);
      return reply(200, { staff: person });
    }
    return reply(404, { message: 'Not found' });
  };
  return ce;
}

async function loggedInAgent(user) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: user.password }).expect(200);
  return agent;
}

async function person(id) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0];
}

async function personByEmail(email) {
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
  return rows[0];
}

const activeHere = async (orgId) =>
  (await pool.query("SELECT count(*)::int AS n FROM users WHERE organization_id = $1 AND status = 'active'", [orgId])).rows[0].n;

describe('Clock Earnings sync rules (planSync)', () => {
  it('splits names the way Clock Earnings stores them', () => {
    assert.deepEqual(splitName('Mary Ann  Smith '), { firstName: 'Mary Ann', lastName: 'Smith' });
    assert.deepEqual(splitName('Cher'), { firstName: 'Cher', lastName: 'Cher' });
  });

  it('matches by email, never by name', () => {
    const ce = [
      { id: 'a', firstName: 'Sam', lastName: 'Lee', email: 'SAM@x.test', role: 'employee', active: true },
      { id: 'b', firstName: 'Pat', lastName: 'Doe', email: null, role: 'employee', active: true },
    ];
    const ours = [
      { id: 1, full_name: 'Sam Lee', email: 'sam@x.test', role: 'employee', status: 'active' },
      { id: 2, full_name: 'Pat Doe', email: null, role: 'employee', status: 'active' },
    ];
    const plan = planSync(ce, ours);
    assert.deepEqual(plan.link.map((l) => [l.person.id, l.ce.id]), [[1, 'a']]);
    // Same name but no email: not matched. Pat here is sent, Pat there is brought in.
    assert.deepEqual(plan.sendToCe.map((p) => p.id), [2]);
    assert.deepEqual(plan.importHere.map((p) => p.id), ['b']);
  });

  it('never sends new hires who are still onboarding', () => {
    const plan = planSync([], [{ id: 1, full_name: 'Nia New', email: 'nia@x.test', role: 'employee', status: 'onboarding' }]);
    assert.equal(plan.sendToCe.length, 0);
  });
});

describe('Clock Earnings staff sync', () => {
  let hope, sunrise, admin, manager, sunriseAdmin;

  before(async () => {
    process.env.CLOCK_EARNINGS_API_URL = CE_URL;
    await resetDb();
    hope = await createOrg('World of Hope LLC');
    sunrise = await createOrg('Sunrise Home Care');
    await pool.query("UPDATE organizations SET plan = 'bundle' WHERE id = $1", [hope.id]);
    admin = await createUser({ organizationId: hope.id, role: 'admin', email: 'ada@hope.test', fullName: 'Ada Admin' });
    manager = await createUser({ organizationId: hope.id, role: 'manager', email: 'mia@hope.test', fullName: 'Mia Manager' });
    sunriseAdmin = await createUser({ organizationId: sunrise.id, role: 'admin' }); // standalone plan
  });

  after(async () => {
    delete process.env.CLOCK_EARNINGS_API_URL;
    await closeDb();
  });

  let ce;
  beforeEach((t) => {
    t.mock.method(globalThis, 'fetch', (...args) => ce.fetch(...args));
    t.mock.method(console, 'error', () => {});
  });

  describe('connecting', () => {
    it('is for admins on the bundle and add-on plans', async () => {
      ce = fakeClockEarnings();
      await (await loggedInAgent(manager)).post('/api/agency/clock-earnings').send({ apiKey: ce.key }).expect(403);
      const res = await (await loggedInAgent(sunriseAdmin)).post('/api/agency/clock-earnings').send({ apiKey: ce.key }).expect(403);
      assert.match(res.body.error, /isn’t included in your agency’s plan/);
    });

    it('checks the key before saving it', async () => {
      ce = fakeClockEarnings();
      const ada = await loggedInAgent(admin);
      await ada.post('/api/agency/clock-earnings').send({ apiKey: 'not-a-key' }).expect(400);
      const res = await ada.post('/api/agency/clock-earnings').send({ apiKey: newKey() }).expect(400);
      assert.match(res.body.error, /didn’t accept the API key/);
      const { rows } = await pool.query('SELECT ce_api_key FROM organizations WHERE id = $1', [hope.id]);
      assert.equal(rows[0].ce_api_key, null);
    });

    it('shows a preview and changes nothing until started', async () => {
      ce = fakeClockEarnings({
        staff: [
          { firstName: 'Owen', lastName: 'Owner', email: 'owen@hope.test', role: 'superadmin' },
          { firstName: 'Mia', lastName: 'Manager', email: 'MIA@hope.test', role: 'manager' },
          { firstName: 'Tess', lastName: 'Teamlead', email: 'tess@hope.test', role: 'teamlead' },
          { firstName: 'Eli', lastName: 'Employee', email: null, role: 'employee' },
          { firstName: 'Old', lastName: 'Timer', email: 'old@hope.test', role: 'employee', active: false },
          { firstName: 'Nia', lastName: 'Newhire', email: 'nia@hope.test', role: 'employee' },
        ],
      });
      // Tess manages Eli in Clock Earnings.
      ce.staff[3].managerIds = [ce.staff[2].id];
      await createUser({ organizationId: hope.id, email: 'nia@hope.test', fullName: 'Nia Newhire', status: 'onboarding' });
      await createUser({ organizationId: hope.id, email: 'carl@hope.test', fullName: 'Carl Caregiver', status: 'active' });

      const ada = await loggedInAgent(admin);
      const { body } = await ada.post('/api/agency/clock-earnings').send({ apiKey: ce.key }).expect(200);
      const { preview } = body;
      assert.equal(preview.companyName, 'World of Hope (CE)');
      assert.deepEqual(preview.matched.names, ['Mia Manager']);
      assert.deepEqual(preview.bringIn.names, ['Eli Employee', 'Owen Owner', 'Tess Teamlead']);
      assert.deepEqual(preview.sendToClockEarnings.names, ['Ada Admin', 'Carl Caregiver']);
      assert.match(preview.problems.join(' '), /Nia Newhire is still onboarding here/);

      assert.equal(body.settings.clockEarnings.connected, true);
      assert.equal(body.settings.clockEarnings.syncing, false);
      assert.ok(!JSON.stringify(body).includes(ce.key), 'the API key is never sent back');
      assert.ok(!ce.calls.some((c) => c.method !== 'GET'), 'nothing changed in Clock Earnings yet');
      assert.equal(await personByEmail('tess@hope.test'), undefined, 'nothing changed here yet');
    });

    it('a Clock Earnings company can only be connected to one agency', async () => {
      const other = await createOrg('Copycat Care');
      await pool.query("UPDATE organizations SET plan = 'addon' WHERE id = $1", [other.id]);
      const otherAdmin = await createUser({ organizationId: other.id, role: 'admin' });
      const res = await (await loggedInAgent(otherAdmin)).post('/api/agency/clock-earnings').send({ apiKey: ce.key }).expect(409);
      assert.match(res.body.error, /already connected to another agency/);
    });
  });

  describe('the first sync', () => {
    it('brings people in, sends ours over, and seats match', async () => {
      const ada = await loggedInAgent(admin);
      const { body } = await ada.post('/api/agency/clock-earnings/start').expect(200);
      const status = body.settings.clockEarnings;
      assert.equal(status.syncing, true);
      assert.ok(status.lastSyncAt);
      assert.equal(status.lastSync.imported, 3);
      assert.equal(status.lastSync.sent, 2);
      assert.equal(status.lastSync.linked, 1);

      // Brought in as Active, with roles translated.
      const tess = await personByEmail('tess@hope.test');
      assert.equal(tess.status, 'active');
      assert.equal(tess.role, 'supervisor');
      assert.equal((await personByEmail('owen@hope.test')).role, 'admin');
      const { rows: eli } = await pool.query("SELECT * FROM users WHERE full_name = 'Eli Employee'");
      assert.equal(eli.length, 1);
      // Eli's Clock Earnings manager became his supervisor.
      const { rows: sup } = await pool.query('SELECT supervisor_id FROM user_supervisors WHERE employee_id = $1', [eli[0].id]);
      assert.deepEqual(sup.map((r) => r.supervisor_id), [tess.id]);
      // Inactive Clock Earnings people stay out.
      assert.equal(await personByEmail('old@hope.test'), undefined);

      // Ours are in Clock Earnings now, with no pay.
      const carl = ce.staff.find((p) => p.email === 'carl@hope.test');
      assert.equal(carl.firstName, 'Carl');
      const posts = ce.calls.filter((c) => c.method === 'POST');
      assert.ok(posts.every((c) => !('hourlyRate' in c.body)));
      // Nia is still onboarding: not sent.
      assert.equal(ce.staff.filter((p) => p.email === 'nia@hope.test').length, 1); // only the CE original

      // Same people, same seats. Two known differences: the CE owner isn't a
      // seat there (he's an admin here), and Nia is flagged for the admin
      // (active in Clock Earnings, still onboarding here).
      assert.equal(await activeHere(hope.id), ce.seats() + 1 - 1);
    });
  });

  describe('after that', () => {
    it('sends name, email and role changes made here', async () => {
      const carlHere = await personByEmail('carl@hope.test');
      const ada = await loggedInAgent(admin);
      await ada.patch(`/api/staff/${carlHere.id}`).send({ fullName: 'Carlos Caregiver', role: 'supervisor' }).expect(200);
      await syncSoon(hope.id);
      const carl = ce.find(carlHere.clock_earnings_user_id);
      assert.equal(carl.firstName, 'Carlos');
      assert.equal(carl.role, 'teamlead');
    });

    it('puts our details back if they are changed in Clock Earnings', async () => {
      const carlHere = await personByEmail('carl@hope.test');
      ce.find(carlHere.clock_earnings_user_id).lastName = 'Changed-In-CE';
      await runSync(hope.id);
      assert.equal(ce.find(carlHere.clock_earnings_user_id).lastName, 'Caregiver');
      assert.equal((await person(carlHere.id)).full_name, 'Carlos Caregiver');
    });

    it('deactivating in Clock Earnings archives here, and reactivating brings them back', async () => {
      const tess = await personByEmail('tess@hope.test');
      ce.find(tess.clock_earnings_user_id).active = false;
      await runSync(hope.id);
      assert.equal((await person(tess.id)).status, 'archived');

      ce.find(tess.clock_earnings_user_id).active = true;
      await runSync(hope.id);
      assert.equal((await person(tess.id)).status, 'active');
    });

    it('archiving here deactivates in Clock Earnings', async () => {
      const tess = await personByEmail('tess@hope.test');
      const ada = await loggedInAgent(admin);
      await ada.patch(`/api/staff/${tess.id}`).send({ status: 'archived' }).expect(200);
      await syncSoon(hope.id);
      assert.equal(ce.find(tess.clock_earnings_user_id).active, false);
      // and it stays that way on the next sync
      await runSync(hope.id);
      assert.equal((await person(tess.id)).status, 'archived');
      assert.equal(ce.find(tess.clock_earnings_user_id).active, false);
    });

    it('a new hire moved to Active is added to Clock Earnings', async () => {
      const ada = await loggedInAgent(admin);
      const { body } = await ada.post('/api/staff').send({ fullName: 'Rita Recruit', email: 'rita@hope.test' }).expect(201);
      await syncSoon(hope.id);
      assert.equal(ce.staff.some((p) => p.email === 'rita@hope.test'), false, 'not while onboarding');

      await ada.patch(`/api/staff/${body.person.id}`).send({ status: 'active' }).expect(200);
      await syncSoon(hope.id);
      const rita = ce.staff.find((p) => p.email === 'rita@hope.test');
      assert.ok(rita);
      assert.equal((await person(body.person.id)).clock_earnings_user_id, rita.id);
    });

    it('someone added in Clock Earnings shows up here', async () => {
      ce.add({ firstName: 'Ben', lastName: 'Clocked', email: 'ben@hope.test' });
      await runSync(hope.id);
      const ben = await personByEmail('ben@hope.test');
      assert.equal(ben.status, 'active');
      assert.equal(ben.organization_id, hope.id);
    });

    it("says so when Clock Earnings' plan is full, and tries again later", async () => {
      ce.maxSeats = ce.seats();
      const ada = await loggedInAgent(admin);
      const { body } = await ada.post('/api/staff').send({ fullName: 'Zed Late', email: 'zed@hope.test', alreadyWorking: true }).expect(201);
      await syncSoon(hope.id);
      const settings = (await ada.get('/api/agency').expect(200)).body.settings.clockEarnings;
      assert.match(settings.problems.join(' '), /Zed Late wasn't added to Clock Earnings: .*plan limit/);

      ce.maxSeats = Infinity;
      await runSync(hope.id);
      assert.ok((await person(body.person.id)).clock_earnings_user_id);
    });

    it("keeps everything as it is when Clock Earnings can't be reached", async () => {
      ce.down = true;
      const before = await activeHere(hope.id);
      const result = await runSync(hope.id);
      assert.equal(result.failed, true);
      assert.match(result.problems[0], /Couldn't reach Clock Earnings/);
      assert.equal(await activeHere(hope.id), before);
      ce.down = false;
    });

    it('everything is in the history', async () => {
      const { rows } = await pool.query(
        "SELECT DISTINCT action FROM audit_log WHERE organization_id = $1 AND (action LIKE '%clock_earnings%') ORDER BY action",
        [hope.id],
      );
      assert.deepEqual(rows.map((r) => r.action), [
        'organization.clock_earnings_connected',
        'organization.clock_earnings_sync_started',
        'user.added_to_clock_earnings',
        'user.created_from_clock_earnings',
        'user.linked_to_clock_earnings',
        'user.updated_in_clock_earnings',
      ]);
    });

    it('disconnecting stops the sync and forgets the key', async () => {
      const ada = await loggedInAgent(admin);
      const { body } = await ada.delete('/api/agency/clock-earnings').expect(200);
      assert.equal(body.settings.clockEarnings.connected, false);
      const callsBefore = ce.calls.length;
      assert.deepEqual(await runSync(hope.id), { skipped: true });
      assert.equal(ce.calls.length, callsBefore);
      const { rows } = await pool.query('SELECT ce_api_key FROM organizations WHERE id = $1', [hope.id]);
      assert.equal(rows[0].ce_api_key, null);
    });
  });
});
