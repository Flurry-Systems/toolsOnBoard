// Where uploaded files (documents, signed forms, logos) live. Everything else
// talks to these three functions only.
//
// Two places, picked by server/.env:
//   STORAGE_BUCKET set   → a private Amazon S3 bucket (the live server)
//   STORAGE_BUCKET blank → the server/uploads folder (a laptop; tests)
//
// On the live server, AWS access comes from the EC2 instance's IAM role, so no
// AWS keys are ever written in .env.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

// Keys are random, so they can't be guessed and never contain user input.
const KEY_PATTERN = /^[0-9a-f-]{36}$/;

// Files sit under this folder in the bucket, so the IAM role can be limited
// to it.
export const S3_PREFIX = 'files/';

function checkKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new Error(`Invalid storage key: ${key}`);
  return key;
}

// Settings are read at call time (not import time) so tests can change them.
function bucket() {
  return process.env.STORAGE_BUCKET?.trim() || null;
}

// --- Local folder --------------------------------------------------------

function uploadDir() {
  return process.env.UPLOAD_DIR || fileURLToPath(new URL('../uploads/', import.meta.url));
}

const disk = {
  async save(key, buffer) {
    await mkdir(uploadDir(), { recursive: true });
    await writeFile(path.join(uploadDir(), key), buffer, { flag: 'wx' });
  },
  async read(key) {
    return readFile(path.join(uploadDir(), key));
  },
  async remove(key) {
    try {
      await unlink(path.join(uploadDir(), key));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  },
};

// --- Amazon S3 -----------------------------------------------------------

let client = null;
let clientRegion = null;

function s3Client() {
  const region = process.env.AWS_REGION?.trim();
  if (!region) throw new Error('AWS_REGION is missing from server/.env (for example AWS_REGION=us-east-1).');
  if (!client || clientRegion !== region) {
    client = new S3Client({ region });
    clientRegion = region;
  }
  return client;
}

// Makes "file not found" look the same as it does for the local folder.
function notFound(key) {
  const err = new Error(`Stored file not found: ${key}`);
  err.code = 'ENOENT';
  return err;
}

const s3 = {
  async save(key, buffer) {
    await s3Client().send(new PutObjectCommand({
      Bucket: bucket(),
      Key: S3_PREFIX + key,
      Body: buffer,
      ContentType: 'application/octet-stream',
      ServerSideEncryption: 'AES256', // encrypted at rest, whatever the bucket default
      IfNoneMatch: '*', // never overwrite an existing file
    }));
  },
  async read(key) {
    try {
      const res = await s3Client().send(new GetObjectCommand({ Bucket: bucket(), Key: S3_PREFIX + key }));
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      if (err.name === 'NoSuchKey') throw notFound(key);
      throw err;
    }
  },
  async remove(key) {
    // S3 treats deleting a missing file as success. With versioning on, the
    // old copy is kept for a while (see deploy/README.md) in case of mistakes.
    await s3Client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: S3_PREFIX + key }));
  },
};

function backend() {
  return bucket() ? s3 : disk;
}

// Tells the startup log which place is in use, without any secrets.
export function storageDescription() {
  return bucket() ? `S3 bucket "${bucket()}"` : `local folder ${uploadDir()}`;
}

// --- The three functions the rest of the app uses ------------------------

// Saves the bytes and returns the key to find them again.
export async function saveFile(buffer) {
  const key = randomUUID();
  await backend().save(key, buffer);
  return key;
}

export async function readStoredFile(key) {
  return backend().read(checkKey(key));
}

// Deleting something that's already gone is fine.
export async function deleteFile(key) {
  await backend().remove(checkKey(key));
}
