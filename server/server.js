import app from './app.js';
import { startSyncSchedule, syncAll } from './services/clockEarningsSync.js';
import { storageDescription } from './services/storage.js';

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is missing. Add it to server/.env (see .env.example).');
  process.exit(1);
}

// APP_URL must be a full address (https://onboard.flurrysystems.com). Without
// "https://", email links break and Caddy's certificate check fails.
if (process.env.APP_URL && !/^https?:\/\/[^/\s]+/i.test(process.env.APP_URL)) {
  console.error(`APP_URL must start with https:// (for example https://onboard.flurrysystems.com), not "${process.env.APP_URL}".`);
  process.exit(1);
}

// Uploaded files go to S3 when STORAGE_BUCKET is set; S3 needs a region.
if (process.env.STORAGE_BUCKET?.trim() && !process.env.AWS_REGION?.trim()) {
  console.error('STORAGE_BUCKET is set but AWS_REGION is missing. Add AWS_REGION=us-east-1 to server/.env.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && !process.env.STORAGE_BUCKET?.trim()) {
  console.warn('WARNING: uploads are saved on this server\'s disk. Use test data only until STORAGE_BUCKET is set (deploy/README.md).');
}
console.log(`Uploaded files: ${storageDescription()}`);

const port = Number(process.env.PORT) || 3001;
// When live, only accept connections from this machine: Caddy sits in front
// and is the only way in, so port 3001 is never open to the internet.
// While developing, listen everywhere so Vite's proxy can always reach it.
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '127.0.0.1' : undefined);

app.listen(port, host, (err) => {
  if (err) {
    // Usually EADDRINUSE: another copy of the server is already running.
    console.error(`Could not start server on port ${port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Server listening on http://${host ?? 'localhost'}:${port}`);

  // Clock Earnings staff sync: every 15 minutes, and once shortly after starting.
  startSyncSchedule();
  setTimeout(() => syncAll().catch((e) => console.error('Clock Earnings sync failed:', e)), 60_000).unref();
});
