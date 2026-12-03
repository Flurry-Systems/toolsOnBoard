import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../app.js';
import pool from '../db.js';
import { featuresFor, hasFeature, PLANS, requireFeature } from '../services/plans.js';
import { resetDb, createOrg, createUser, closeDb } from './helpers.js';

describe('plans', () => {
  it('switch Clock Earnings sync on for bundle and addon only', () => {
    assert.deepEqual(featuresFor('bundle'), { clockEarningsSync: true });
    assert.deepEqual(featuresFor('addon'), { clockEarningsSync: true });
    assert.deepEqual(featuresFor('standalone'), { clockEarningsSync: false });
    assert.deepEqual(PLANS, ['bundle', 'addon', 'standalone']);
  });

  it('treat a misspelt feature name as a bug', () => {
    assert.throws(() => hasFeature('bundle', 'clockEarningSync'), /Unknown feature/);
  });

  describe('in the database', () => {
    let org;

    before(async () => {
      await resetDb();
      org = await createOrg('World of Hope');
    });

    after(closeDb);

    it('new agencies start on standalone, so nothing syncs by accident', async () => {
      const { rows } = await pool.query('SELECT plan FROM organizations WHERE id = $1', [org.id]);
      assert.equal(rows[0].plan, 'standalone');
      await assert.rejects(requireFeature(org.id, 'clockEarningsSync'), (err) => {
        assert.equal(err.status, 403);
        assert.equal(err.message, 'Clock Earnings sync isn’t included in your agency’s plan');
        return true;
      });
    });

    it('allows the feature once the agency is on a plan that includes it', async () => {
      await pool.query("UPDATE organizations SET plan = 'addon' WHERE id = $1", [org.id]);
      await requireFeature(org.id, 'clockEarningsSync');
    });

    it('refuses plans that do not exist', async () => {
      await assert.rejects(pool.query("UPDATE organizations SET plan = 'premium' WHERE id = $1", [org.id]), /check constraint/);
      await assert.rejects(pool.query('UPDATE organizations SET plan = NULL WHERE id = $1', [org.id]), /null value/);
    });

    it("tells the browser the agency's plan and features at sign-in", async () => {
      await pool.query("UPDATE organizations SET plan = 'bundle' WHERE id = $1", [org.id]);
      const admin = await createUser({ organizationId: org.id, role: 'admin' });
      const agent = request.agent(app);
      const login = await agent.post('/api/auth/login').send({ email: admin.email, password: admin.password }).expect(200);
      assert.equal(login.body.user.plan, 'bundle');
      assert.deepEqual(login.body.user.features, { clockEarningsSync: true });

      await pool.query("UPDATE organizations SET plan = 'standalone' WHERE id = $1", [org.id]);
      const me = await agent.get('/api/auth/me').expect(200);
      assert.deepEqual(me.body.user.features, { clockEarningsSync: false }, 'a plan change shows up straight away');
    });
  });
});
