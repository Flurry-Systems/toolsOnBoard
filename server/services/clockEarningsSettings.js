// Agency settings → Clock Earnings: connecting, previewing, starting and
// stopping the staff sync. Admins only; bundle and add-on plans only.
//
// Connecting never changes anyone: the admin first sees a preview of what the
// first sync will do, then starts it.
import pool from '../db.js';
import { recordAudit } from './audit.js';
import { API_KEY_PATTERN, ClockEarningsError, listStaff } from './clockEarnings.js';
import { nameFromCe, planSync, syncSoon } from './clockEarningsSync.js';
import { hasFeature, requireFeature } from './plans.js';
import { ValidationError } from './validation.js';

const MAX_NAMES = 50; // a preview list longer than this shows "and N more"

async function requireAdminWithFeature(viewer) {
  if (viewer.role !== 'admin') throw new ValidationError('Only admins can change agency settings', 403);
  await requireFeature(viewer.organizationId, 'clockEarningsSync');
}

async function loadOrg(orgId) {
  const { rows } = await pool.query(
    `SELECT id, plan, ce_api_key, ce_sync_enabled, clock_earnings_org_id,
            ce_last_sync_at, ce_last_sync_summary, ce_last_sync_problems
     FROM organizations WHERE id = $1`,
    [orgId],
  );
  return rows[0];
}

// What the settings page shows. Never the API key.
export function clockEarningsStatus(org) {
  return {
    available: hasFeature(org.plan, 'clockEarningsSync'),
    connected: Boolean(org.ce_api_key),
    syncing: Boolean(org.ce_api_key && org.ce_sync_enabled),
    companyName: org.ce_last_sync_summary?.companyName ?? null,
    lastSyncAt: org.ce_last_sync_at ?? null,
    lastSync: org.ce_last_sync_summary ?? null,
    problems: org.ce_last_sync_problems ?? [],
  };
}

async function fetchStaff(apiKey) {
  try {
    return await listStaff(apiKey);
  } catch (err) {
    if (err instanceof ClockEarningsError) throw new ValidationError(err.message, 400);
    throw err;
  }
}

function names(list, nameOf) {
  const all = list.map(nameOf).sort((a, b) => a.localeCompare(b));
  return { count: all.length, names: all.slice(0, MAX_NAMES) };
}

async function buildPreview(orgId, apiKey) {
  const { organization, staff } = await fetchStaff(apiKey);
  const { rows: ours } = await pool.query(
    `SELECT id, full_name, email, role, status, start_date, clock_earnings_user_id, ce_active_seen
     FROM users WHERE organization_id = $1`,
    [orgId],
  );
  const plan = planSync(staff, ours);
  const byName = (item) => item.person?.full_name ?? item.full_name;
  return {
    companyName: organization.name,
    matched: names(plan.link, byName),
    bringIn: names(plan.importHere, nameFromCe),
    sendToClockEarnings: names(plan.sendToCe, byName),
    archiveHere: names(plan.archiveHere, byName),
    reactivateHere: names(plan.activateHere, byName),
    updateInClockEarnings: names(plan.updateCe, byName),
    problems: plan.problems,
  };
}

// Saves the key (after checking it works) and returns the preview. Nothing is
// synced until startClockEarningsSync().
export async function connectClockEarnings(viewer, apiKeyInput) {
  await requireAdminWithFeature(viewer);
  const apiKey = String(apiKeyInput ?? '').trim();
  if (!API_KEY_PATTERN.test(apiKey)) {
    throw new ValidationError('That doesn’t look like a Clock Earnings API key. It starts with ce_live_ (Clock Earnings → Settings → API key).');
  }
  const { organization } = await fetchStaff(apiKey);

  const org = await loadOrg(viewer.organizationId);
  const { rows: taken } = await pool.query('SELECT id FROM organizations WHERE clock_earnings_org_id = $1 AND id <> $2', [
    organization.id,
    viewer.organizationId,
  ]);
  if (taken.length) {
    throw new ValidationError('That Clock Earnings company is already connected to another agency. Contact Flurry Systems.', 409);
  }
  if (org.clock_earnings_org_id && org.clock_earnings_org_id !== organization.id) {
    const { rows } = await pool.query(
      'SELECT 1 FROM users WHERE organization_id = $1 AND clock_earnings_user_id IS NOT NULL LIMIT 1',
      [viewer.organizationId],
    );
    if (rows.length) {
      throw new ValidationError(
        'Your staff are linked to a different Clock Earnings company. Contact Flurry Systems before connecting this one.',
        409,
      );
    }
  }

  await pool.query(
    `UPDATE organizations
     SET ce_api_key = $2, clock_earnings_org_id = $3, ce_sync_enabled = false,
         ce_last_sync_summary = $4, ce_last_sync_problems = NULL
     WHERE id = $1`,
    [viewer.organizationId, apiKey, organization.id, { companyName: organization.name }],
  );
  await recordAudit(pool, {
    organizationId: viewer.organizationId,
    actorId: viewer.id,
    action: 'organization.clock_earnings_connected',
    entityType: 'organization',
    entityId: viewer.organizationId,
    changes: { company: { from: null, to: organization.name } },
  });
  return buildPreview(viewer.organizationId, apiKey);
}

export async function previewClockEarnings(viewer) {
  await requireAdminWithFeature(viewer);
  const org = await loadOrg(viewer.organizationId);
  if (!org.ce_api_key) throw new ValidationError('Connect Clock Earnings first');
  return buildPreview(viewer.organizationId, org.ce_api_key);
}

// Switches the sync on and runs the first one straight away.
export async function startClockEarningsSync(viewer) {
  await requireAdminWithFeature(viewer);
  const { rowCount } = await pool.query(
    'UPDATE organizations SET ce_sync_enabled = true WHERE id = $1 AND ce_api_key IS NOT NULL',
    [viewer.organizationId],
  );
  if (!rowCount) throw new ValidationError('Connect Clock Earnings first');
  await recordAudit(pool, {
    organizationId: viewer.organizationId,
    actorId: viewer.id,
    action: 'organization.clock_earnings_sync_started',
    entityType: 'organization',
    entityId: viewer.organizationId,
  });
  await syncSoon(viewer.organizationId);
}

export async function syncClockEarningsNow(viewer) {
  await requireAdminWithFeature(viewer);
  const org = await loadOrg(viewer.organizationId);
  if (!org.ce_sync_enabled || !org.ce_api_key) throw new ValidationError('The Clock Earnings sync isn’t on');
  await syncSoon(viewer.organizationId);
}

// Stops syncing and forgets the key. People stay linked, so connecting the
// same Clock Earnings company again carries on where it left off.
export async function disconnectClockEarnings(viewer) {
  if (viewer.role !== 'admin') throw new ValidationError('Only admins can change agency settings', 403);
  await pool.query('UPDATE organizations SET ce_api_key = NULL, ce_sync_enabled = false WHERE id = $1', [
    viewer.organizationId,
  ]);
  await recordAudit(pool, {
    organizationId: viewer.organizationId,
    actorId: viewer.id,
    action: 'organization.clock_earnings_disconnected',
    entityType: 'organization',
    entityId: viewer.organizationId,
  });
}

