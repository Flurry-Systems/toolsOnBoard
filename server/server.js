import app from './app.js';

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
});
