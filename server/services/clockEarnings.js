// Talking to Clock Earnings' integrations API (timeclock-app,
// server/routes/integrations.js), on behalf of ONE agency, with that agency's
// Clock Earnings API key.
//
//   listStaff(key)              -> { organization: { id, name }, staff: [...] }
//   addStaff(key, person)       -> { staff, alreadyExisted }
//   updateStaff(key, id, fields) -> { staff }
//
// Problems come back as ClockEarningsError with a message an admin can act on.

const DEFAULT_URL = 'https://www.clockearnings.com/api';
const TIMEOUT_MS = 15_000;
export const API_KEY_PATTERN = /^ce_live_[0-9a-f]{56}$/;

export class ClockEarningsError extends Error {
  constructor(message, { status = null, upgradeRequired = false } = {}) {
    super(message);
    this.status = status;
    this.upgradeRequired = upgradeRequired;
  }
}

// Read at call time so tests can point it elsewhere. Only https, except a
// Clock Earnings running on this same computer while developing.
function baseUrl() {
  const url = (process.env.CLOCK_EARNINGS_API_URL || DEFAULT_URL).replace(/\/+$/, '');
  if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url)) {
    throw new ClockEarningsError('CLOCK_EARNINGS_API_URL must start with https:// (API keys are never sent unencrypted)');
  }
  return url;
}

async function call(apiKey, method, path, body) {
  let res;
  try {
    res = await fetch(`${baseUrl()}/integrations${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error', // never follow a redirect with the key attached
    });
  } catch (err) {
    if (err instanceof ClockEarningsError) throw err;
    throw new ClockEarningsError(`Couldn't reach Clock Earnings (${err.name === 'TimeoutError' ? 'no answer in 15 seconds' : err.message})`);
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    // Not JSON (e.g. a proxy error page): the status code says enough.
  }
  if (res.ok) return data;

  const messages = {
    401: 'Clock Earnings didn’t accept the API key. Make a new one in Clock Earnings → Settings and connect again.',
    402: 'The Clock Earnings subscription isn’t active, so staff can’t be synced.',
    429: 'Clock Earnings asked us to slow down. The next sync will try again.',
  };
  throw new ClockEarningsError(messages[res.status] ?? data.message ?? `Clock Earnings answered ${res.status}`, {
    status: res.status,
    upgradeRequired: Boolean(data.upgradeRequired),
  });
}

export function listStaff(apiKey) {
  return call(apiKey, 'GET', '/staff');
}

export function addStaff(apiKey, person) {
  return call(apiKey, 'POST', '/staff', person);
}

export function updateStaff(apiKey, id, fields) {
  return call(apiKey, 'PATCH', `/staff/${encodeURIComponent(id)}`, fields);
}
