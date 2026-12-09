import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { S3Client } from '@aws-sdk/client-s3';
import { deleteFile, readStoredFile, saveFile, storageDescription, S3_PREFIX } from '../services/storage.js';

const KEY = /^[0-9a-f-]{36}$/;

describe('storage on a laptop (local folder)', () => {
  let dir;

  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'onboarding-storage-'));
    process.env.UPLOAD_DIR = dir;
    delete process.env.STORAGE_BUCKET;
  });

  after(async () => {
    delete process.env.UPLOAD_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('saves, reads and deletes a file', async () => {
    const key = await saveFile(Buffer.from('hello'));
    assert.match(key, KEY);
    assert.equal((await readStoredFile(key)).toString(), 'hello');
    await deleteFile(key);
    assert.deepEqual(await readdir(dir), []);
    await deleteFile(key); // already gone is fine
  });

  it('says a missing file is missing', async () => {
    await assert.rejects(readStoredFile('00000000-0000-0000-0000-000000000000'), { code: 'ENOENT' });
  });

  it('refuses keys that could reach other folders', async () => {
    for (const bad of ['../../.env', '', 'abc', null]) {
      await assert.rejects(readStoredFile(bad), /Invalid storage key/);
      await assert.rejects(deleteFile(bad), /Invalid storage key/);
    }
  });

  it('describes where files go', () => {
    assert.equal(storageDescription(), `local folder ${dir}`);
  });
});

describe('storage on the live server (S3)', () => {
  // A pretend bucket: every S3 request is answered from this Map instead of AWS.
  let objects, sent;

  beforeEach((t) => {
    process.env.STORAGE_BUCKET = 'flurry-onboarding-test';
    process.env.AWS_REGION = 'us-east-1';
    objects = new Map();
    sent = [];
    t.mock.method(S3Client.prototype, 'send', async function (command) {
      const name = command.constructor.name;
      const input = command.input;
      sent.push({ name, input, region: await this.config.region() });
      if (name === 'PutObjectCommand') {
        if (objects.has(input.Key)) throw Object.assign(new Error('exists'), { name: 'PreconditionFailed' });
        objects.set(input.Key, Buffer.from(input.Body));
        return {};
      }
      if (name === 'GetObjectCommand') {
        if (!objects.has(input.Key)) throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
        const bytes = objects.get(input.Key);
        return { Body: { transformToByteArray: async () => new Uint8Array(bytes) } };
      }
      if (name === 'DeleteObjectCommand') {
        objects.delete(input.Key);
        return {};
      }
      throw new Error(`unexpected ${name}`);
    });
  });

  afterEach(() => {
    delete process.env.STORAGE_BUCKET;
    delete process.env.AWS_REGION;
  });

  it('saves an encrypted file in the bucket, never overwriting', async () => {
    const key = await saveFile(Buffer.from('%PDF-signed'));
    assert.match(key, KEY);
    assert.equal(sent.length, 1);
    const put = sent[0];
    assert.equal(put.name, 'PutObjectCommand');
    assert.equal(put.region, 'us-east-1');
    assert.equal(put.input.Bucket, 'flurry-onboarding-test');
    assert.equal(put.input.Key, S3_PREFIX + key);
    assert.equal(put.input.ServerSideEncryption, 'AES256');
    assert.equal(put.input.IfNoneMatch, '*');
    assert.equal(put.input.ACL, undefined, 'files must never be made public');
  });

  it('reads the same bytes back', async () => {
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
    const key = await saveFile(pdf);
    const back = await readStoredFile(key);
    assert.ok(Buffer.isBuffer(back));
    assert.deepEqual(back, pdf);
  });

  it('says a missing file is missing, like the local folder does', async () => {
    await assert.rejects(readStoredFile('00000000-0000-0000-0000-000000000000'), { code: 'ENOENT' });
  });

  it('passes other S3 problems on (for example no permission)', async (t) => {
    t.mock.method(S3Client.prototype, 'send', async () => {
      throw Object.assign(new Error('Access Denied'), { name: 'AccessDenied' });
    });
    await assert.rejects(readStoredFile('00000000-0000-0000-0000-000000000000'), { name: 'AccessDenied' });
    await assert.rejects(saveFile(Buffer.from('x')), { name: 'AccessDenied' });
  });

  it('deletes a file, and deleting it again is fine', async () => {
    const key = await saveFile(Buffer.from('bye'));
    await deleteFile(key);
    assert.equal(objects.size, 0);
    await deleteFile(key);
    assert.deepEqual(sent.map((s) => s.name), ['PutObjectCommand', 'DeleteObjectCommand', 'DeleteObjectCommand']);
  });

  it('checks keys before asking S3', async () => {
    await assert.rejects(readStoredFile('../secret'), /Invalid storage key/);
    await assert.rejects(deleteFile('files/x'), /Invalid storage key/);
    assert.equal(sent.length, 0);
  });

  it('needs a region', async () => {
    delete process.env.AWS_REGION;
    await assert.rejects(saveFile(Buffer.from('x')), /AWS_REGION is missing/);
  });

  it('describes where files go', () => {
    assert.equal(storageDescription(), 'S3 bucket "flurry-onboarding-test"');
  });
});
