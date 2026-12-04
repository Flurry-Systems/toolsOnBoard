import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import app from '../app.js';
import pool, { poolConfig } from '../db.js';
import { resetDb, createOrg, closeDb } from './helpers.js';

const LIVE_URL = 'postgres://app:secret@db.example.test:5432/toolonboard';

after(() => closeDb());

describe('database connection settings', () => {
  let dir, caFile;

  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-ca-'));
    caFile = path.join(dir, 'global-bundle.pem');
    await writeFile(caFile, '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----\n');
  });

  after(() => rm(dir, { recursive: true, force: true }));

  it('uses a plain connection on a laptop', () => {
    const config = poolConfig({ DATABASE_URL: 'postgres://localhost/onboarding' });
    assert.deepEqual(config, { connectionString: 'postgres://localhost/onboarding' });
  });

  it('refuses to start live without the certificate bundle', () => {
    assert.throws(() => poolConfig({ NODE_ENV: 'production', DATABASE_URL: LIVE_URL }), /DATABASE_SSL_CA is missing/);
  });

  it('uses SSL and checks the certificate when the bundle is set', () => {
    const config = poolConfig({ NODE_ENV: 'production', DATABASE_URL: LIVE_URL, DATABASE_SSL_CA: caFile });
    assert.equal(config.connectionString, LIVE_URL);
    assert.equal(config.ssl.rejectUnauthorized, true, 'certificate checks must stay on');
    assert.match(config.ssl.ca, /BEGIN CERTIFICATE/);
  });

  it('refuses an sslmode in the address, which would override the check', () => {
    for (const url of [`${LIVE_URL}?sslmode=require`, `${LIVE_URL}?application_name=x&sslmode=no-verify`]) {
      assert.throws(() => poolConfig({ DATABASE_URL: url, DATABASE_SSL_CA: caFile }), /Remove "sslmode=\.\.\."/);
    }
  });

  it('says clearly when the bundle file is missing', () => {
    const missing = path.join(dir, 'nope.pem');
    assert.throws(
      () => poolConfig({ DATABASE_URL: LIVE_URL, DATABASE_SSL_CA: missing }),
      (err) => err.message.includes("Can't read the database certificate bundle") && err.message.includes(missing),
    );
  });
});

describe('HTTPS certificate check (Caddy "ask")', () => {
  before(async () => {
    process.env.APP_URL = 'https://app.flurry.test/';
    await resetDb();
    const hope = await createOrg('World of Hope LLC');
    await pool.query("UPDATE organizations SET custom_domain = 'onboarding.worldofhope.test' WHERE id = $1", [hope.id]);
  });

  after(() => {
    delete process.env.APP_URL;
  });

  const ask = (domain) => request(app).get('/api/internal/tls-ask').query(domain === undefined ? {} : { domain });

  it('approves our own app domain', async () => {
    await ask('app.flurry.test').expect(200);
    await ask('App.Flurry.test.').expect(200);
  });

  it("approves an agency's saved custom domain", async () => {
    await ask('onboarding.worldofhope.test').expect(200);
  });

  it('refuses any other domain', async () => {
    await ask('evil.example.test').expect(404);
    await ask('worldofhope.test').expect(404);
    await ask('x.onboarding.worldofhope.test').expect(404);
  });

  it('needs a domain', async () => {
    await ask(undefined).expect(400);
    await ask('').expect(400);
  });

  it('refuses requests passed on by a proxy (from the internet)', async () => {
    await request(app)
      .get('/api/internal/tls-ask')
      .query({ domain: 'app.flurry.test' })
      .set('X-Forwarded-For', '203.0.113.9')
      .expect(404);
  });
});

describe('health check', () => {
  it('does not show database errors to visitors', async (t) => {
    // Make the database "fail" with an error that names a secret address.
    t.mock.method(pool, 'query', async () => {
      throw new Error('connect ECONNREFUSED db-secret.internal:5432');
    });
    t.mock.method(console, 'error', () => {}); // keep the test output quiet
    const res = await request(app).get('/api/health').expect(500);
    assert.deepEqual(res.body, { status: 'error', database: 'unreachable' });
  });
});
