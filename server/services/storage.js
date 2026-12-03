// Where uploaded document files live. Everything else talks to these three
// functions only, so moving from a local folder to AWS S3 later means
// rewriting just this file.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Read at call time (not import time) so tests can point it at a temp folder.
function uploadDir() {
  return process.env.UPLOAD_DIR || fileURLToPath(new URL('../uploads/', import.meta.url));
}

// Keys are random, so they can't be guessed and never contain user input.
const KEY_PATTERN = /^[0-9a-f-]{36}$/;

function pathFor(key) {
  if (!KEY_PATTERN.test(key)) throw new Error(`Invalid storage key: ${key}`);
  return path.join(uploadDir(), key);
}

// Saves the bytes and returns the key to find them again.
export async function saveFile(buffer) {
  await mkdir(uploadDir(), { recursive: true });
  const key = randomUUID();
  await writeFile(pathFor(key), buffer, { flag: 'wx' });
  return key;
}

export async function readStoredFile(key) {
  return readFile(pathFor(key));
}

// Deleting something that's already gone is fine.
export async function deleteFile(key) {
  try {
    await unlink(pathFor(key));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}
