// Two-way staff sync between the onboarding app and Clock Earnings
// (bundle and add-on plans). Decided with Flurry Systems, 2026-12-10:
//
//   - Same people in both: every Active person here is in Clock Earnings, and
//     every active person in Clock Earnings is here, so seat counts match.
//     New hires still onboarding are NOT sent until they're moved to Active.
//   - The onboarding app owns name, email, role and start date: if they differ
//     in Clock Earnings, ours are sent there.
//   - Deactivating in either app deactivates in both (and reactivating too).
//     Records stay in both apps.
//   - Pay is never read or sent. Teams: people imported from Clock Earnings get
//     their Clock Earnings managers as supervisors; after that teams are kept here.
//
// People are matched by their Clock Earnings id once linked, otherwise by email.
// Nobody is ever matched by name.
//
// planSync() only works out what to do (the admin's preview uses it too);
// runSync() does it.
import pool from '../db.js';
import { recordAudit } from './audit.js';
import { addStaff, ClockEarningsError, listStaff, updateStaff } from './clockEarnings.js';
import { hasFeature } from './plans.js';

// --- Roles and names --------------------------------------------------------

const ROLE_FROM_CE = {
  superadmin: 'admin',
  admin: 'admin',
  adminassistant: 'manager',
  manager: 'manager',
  teamlead: 'supervisor',
  employee: 'employee',
};
const ROLE_TO_CE = { admin: 'admin', manager: 'manager', supervisor: 'teamlead', employee: 'employee' };
const SUPERVISOR_ROLES = ['admin', 'manager', 'supervisor'];

export const roleFromCe = (role) => ROLE_FROM_CE[role] ?? 'employee';

const tidy = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');
export const nameFromCe = (person) => tidy(`${person.firstName ?? ''} ${person.lastName ?? ''}`);

// "Mary Ann Smith" -> { firstName: 'Mary Ann', lastName: 'Smith' }.
// Clock Earnings needs both, so a one-word name is used for both.
export function splitName(fullName) {
  const words = tidy(fullName).split(' ');
  if (words.length === 1) return { firstName: words[0], lastName: words[0] };
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) };
}

const lower = (email) => (email ? String(email).trim().toLowerCase() : null);
const isoDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

// --- Working out what to do -------------------------------------------------

// ce: Clock Earnings staff list. ours: this agency's people (incl. archived).
// Returns a to-do list; changes nothing.
export function planSync(ce, ours) {
  const plan = {
    link: [], // { person, ce }: same email, not linked yet
    importHere: [], // ce person: active in Clock Earnings, not here
    sendToCe: [], // person: Active here, not in Clock Earnings
    updateCe: [], // { person, ce, fields }: our details differ there
    archiveHere: [], // { person, reason }: deactivated (or removed) in Clock Earnings
    activateHere: [], // { person }: reactivated in Clock Earnings
    seen: [], // { person, active }: remember Clock Earnings' "active"
    problems: [], // plain-text notes for the admin
  };

  const ceById = new Map(ce.map((p) => [String(p.id), p]));
  const ceByEmail = new Map(ce.filter((p) => p.email).map((p) => [lower(p.email), p]));
  const claimed = new Set(); // Clock Earnings ids already matched to someone here

  // 1. Who is linked, or can be linked by email?
  const pairs = []; // { person, ce, newLink }
  for (const person of ours) {
    const linkedId = person.clock_earnings_user_id;
    if (linkedId) {
      const match = ceById.get(String(linkedId));
      if (match) {
        pairs.push({ person, ce: match, newLink: false });
        claimed.add(String(match.id));
      } else if (person.status !== 'archived') {
        // Erased or deleted in Clock Earnings.
        plan.archiveHere.push({ person, reason: 'removed from Clock Earnings' });
      }
      continue;
    }
    const match = person.email ? ceByEmail.get(lower(person.email)) : null;
    if (match && claimed.has(String(match.id))) {
      if (person.status !== 'archived') {
        plan.problems.push(`${person.full_name} has the same email as someone already linked to Clock Earnings, so they weren't synced.`);
      }
      continue;
    }
    if (match) {
      if (person.status === 'onboarding') {
        // Don't link someone still onboarding; and don't import a duplicate.
        claimed.add(String(match.id));
        plan.problems.push(
          `${person.full_name} is still onboarding here but already in Clock Earnings. Move them to Active to link them.`,
        );
        continue;
      }
      pairs.push({ person, ce: match, newLink: true });
      claimed.add(String(match.id));
      plan.link.push({ person, ce: match });
    } else if (person.status === 'active') {
      plan.sendToCe.push(person);
    }
  }

  // 2. Active in Clock Earnings, not here: bring them in.
  for (const person of ce) {
    if (!claimed.has(String(person.id)) && person.active) plan.importHere.push(person);
  }

  // 3. Linked pairs: active state, then details.
  for (const { person, ce: their, newLink } of pairs) {
    const ceActive = Boolean(their.active);
    const activeHere = person.status !== 'archived';
    const seen = newLink || person.ce_active_seen === null || person.ce_active_seen === undefined ? null : person.ce_active_seen;
    let pushActive;

    if (seen === null) {
      // First time we see this pair: Clock Earnings (where people clock in) decides.
      if (ceActive && !activeHere) plan.activateHere.push({ person });
      if (!ceActive && activeHere) plan.archiveHere.push({ person, reason: 'inactive in Clock Earnings' });
    } else if (ceActive !== seen) {
      // Changed in Clock Earnings since the last sync.
      if (ceActive && !activeHere) plan.activateHere.push({ person });
      if (!ceActive && activeHere) plan.archiveHere.push({ person, reason: 'deactivated in Clock Earnings' });
    } else if (activeHere !== ceActive) {
      // Changed here since the last sync.
      pushActive = activeHere;
    }

    const fields = {};
    if (pushActive !== undefined) fields.active = pushActive;
    if (their.role !== 'superadmin') {
      if (tidy(person.full_name) !== nameFromCe(their)) Object.assign(fields, splitName(person.full_name));
      if (person.email && lower(person.email) !== lower(their.email)) fields.email = lower(person.email);
      if (roleFromCe(their.role) !== person.role) fields.role = ROLE_TO_CE[person.role];
      const ourStart = isoDate(person.start_date);
      if (ourStart && ourStart !== isoDate(their.startDate)) fields.startDate = ourStart;
    } else if (pushActive !== undefined) {
      delete fields.active; // the Clock Earnings owner can't be changed from here
      plan.problems.push(`${person.full_name} owns the Clock Earnings account, so their status can only be changed there.`);
    }
    if (Object.keys(fields).length) plan.updateCe.push({ person, ce: their, fields });

    const finalCeActive = fields.active ?? ceActive;
    // ceActive: what Clock Earnings says now, in case our change to it fails.
    if (person.ce_active_seen !== finalCeActive || newLink) plan.seen.push({ person, active: finalCeActive, ceActive });
  }

  return plan;
}

// --- Doing it ---------------------------------------------------------------

async function loadOrg(orgId) {
  const { rows } = await pool.query(
    `SELECT id, plan, ce_api_key, ce_sync_enabled, clock_earnings_org_id FROM organizations WHERE id = $1`,
    [orgId],
  );
  return rows[0] ?? null;
}

async function loadPeople(orgId) {
  const { rows } = await pool.query(
    `SELECT id, full_name, email, role, status, start_date, clock_earnings_user_id, ce_active_seen
     FROM users WHERE organization_id = $1 ORDER BY id`,
    [orgId],
  );
  return rows;
}

const audit = (orgId, action, personId, changes) =>
  recordAudit(pool, { organizationId: orgId, actorId: null, action, entityType: 'user', entityId: personId, changes });

async function setStatus(orgId, person, status, reason) {
  await pool.query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [person.id, status]);
  await audit(orgId, 'user.status_changed', person.id, {
    status: { from: person.status, to: status },
    by: { from: null, to: `Clock Earnings sync (${reason})` },
  });
}

async function link(orgId, person, ceId) {
  await pool.query('UPDATE users SET clock_earnings_user_id = $2 WHERE id = $1', [person.id, String(ceId)]);
  await audit(orgId, 'user.linked_to_clock_earnings', person.id, null);
}

// Brings someone from Clock Earnings in as Active staff. Returns their new id,
// or null if their email is already used at another agency.
async function importPerson(orgId, ce, problems) {
  const email = lower(ce.email);
  if (email) {
    const { rows } = await pool.query('SELECT organization_id FROM users WHERE email = $1', [email]);
    if (rows[0]) {
      problems.push(`${nameFromCe(ce)} wasn't brought in: ${email} is already used by an account at another agency.`);
      return null;
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO users (organization_id, full_name, email, role, status, start_date, clock_earnings_user_id, ce_active_seen)
     VALUES ($1, $2, $3, $4, 'active', $5, $6, true)
     RETURNING id`,
    [orgId, nameFromCe(ce) || 'Unnamed', email, roleFromCe(ce.role), isoDate(ce.startDate), String(ce.id)],
  );
  await audit(orgId, 'user.created_from_clock_earnings', rows[0].id, {
    full_name: { from: null, to: nameFromCe(ce) },
    role: { from: null, to: roleFromCe(ce.role) },
  });
  return rows[0].id;
}

// People brought in from Clock Earnings get their Clock Earnings managers as
// supervisors (when those managers are here too and may supervise).
async function copyTeams(orgId, imported) {
  if (!imported.length) return;
  const { rows } = await pool.query(
    `SELECT id, clock_earnings_user_id, role, status FROM users
     WHERE organization_id = $1 AND clock_earnings_user_id IS NOT NULL`,
    [orgId],
  );
  const byCeId = new Map(rows.map((r) => [r.clock_earnings_user_id, r]));
  for (const { id, ce } of imported) {
    for (const managerId of ce.managerIds ?? []) {
      const manager = byCeId.get(String(managerId));
      if (!manager || manager.id === id || !SUPERVISOR_ROLES.includes(manager.role) || manager.status === 'archived') continue;
      await pool.query(
        `INSERT INTO user_supervisors (organization_id, employee_id, supervisor_id) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [orgId, id, manager.id],
      );
    }
  }
}

// Syncs one agency now. Returns a summary. Never throws for Clock Earnings
// problems: they're saved on the agency for the settings page instead.
export async function runSync(orgId) {
  const org = await loadOrg(orgId);
  if (!org?.ce_api_key || !org.ce_sync_enabled || !hasFeature(org.plan, 'clockEarningsSync')) {
    return { skipped: true };
  }

  const summary = { linked: 0, imported: 0, sent: 0, updated: 0, archived: 0, reactivated: 0 };
  const problems = [];
  try {
    const { organization, staff } = await listStaff(org.ce_api_key);
    if (org.clock_earnings_org_id && organization.id !== org.clock_earnings_org_id) {
      throw new ClockEarningsError('This API key belongs to a different Clock Earnings company than the one connected. Disconnect and connect again.');
    }
    summary.companyName = organization.name;
    const plan = planSync(staff, await loadPeople(orgId));
    problems.push(...plan.problems);

    for (const { person, ce } of plan.link) {
      await link(orgId, person, ce.id);
      summary.linked++;
    }
    for (const { person, reason } of plan.archiveHere) {
      await setStatus(orgId, person, 'archived', reason);
      summary.archived++;
    }
    for (const { person } of plan.activateHere) {
      await setStatus(orgId, person, 'active', 'active in Clock Earnings');
      summary.reactivated++;
    }

    const imported = [];
    for (const ce of plan.importHere) {
      const id = await importPerson(orgId, ce, problems);
      if (id) {
        imported.push({ id, ce });
        summary.imported++;
      }
    }
    await copyTeams(orgId, imported);

    for (const person of plan.sendToCe) {
      try {
        const { start_date: start } = person;
        const { staff: created, alreadyExisted } = await addStaff(org.ce_api_key, {
          ...splitName(person.full_name),
          email: person.email ?? undefined,
          role: ROLE_TO_CE[person.role],
          startDate: isoDate(start) ?? undefined,
        });
        await pool.query('UPDATE users SET clock_earnings_user_id = $2, ce_active_seen = $3 WHERE id = $1', [
          person.id,
          created.id,
          created.active,
        ]);
        await audit(orgId, alreadyExisted ? 'user.linked_to_clock_earnings' : 'user.added_to_clock_earnings', person.id, null);
        summary.sent++;
      } catch (err) {
        if (!(err instanceof ClockEarningsError) || err.status === 401 || err.status === 402) throw err;
        problems.push(`${person.full_name} wasn't added to Clock Earnings: ${err.message}`);
      }
    }

    const notUpdated = new Set();
    for (const { person, ce, fields } of plan.updateCe) {
      try {
        await updateStaff(org.ce_api_key, ce.id, fields);
        await audit(orgId, 'user.updated_in_clock_earnings', person.id, { fields: { from: null, to: Object.keys(fields) } });
        summary.updated++;
      } catch (err) {
        if (!(err instanceof ClockEarningsError) || err.status === 401 || err.status === 402) throw err;
        problems.push(`${person.full_name} wasn't updated in Clock Earnings: ${err.message}`);
        notUpdated.add(person.id); // keep the old "seen" so the next sync tries again
      }
    }
    for (const { person, active, ceActive } of plan.seen) {
      // If our change didn't go through, Clock Earnings still has its old value.
      const value = notUpdated.has(person.id) ? ceActive : active;
      if (value !== person.ce_active_seen) {
        await pool.query('UPDATE users SET ce_active_seen = $2 WHERE id = $1', [person.id, value]);
      }
    }
  } catch (err) {
    if (!(err instanceof ClockEarningsError)) throw err;
    problems.unshift(err.message);
    summary.failed = true;
    summary.companyName ??= (await pool.query('SELECT ce_last_sync_summary FROM organizations WHERE id = $1', [orgId])).rows[0]
      ?.ce_last_sync_summary?.companyName;
  }

  await pool.query(
    `UPDATE organizations SET ce_last_sync_at = now(), ce_last_sync_summary = $2, ce_last_sync_problems = $3 WHERE id = $1`,
    [orgId, summary, JSON.stringify(problems)],
  );
  return { ...summary, problems };
}

// --- When syncs run ---------------------------------------------------------

// One sync per agency at a time. If another is asked for while one runs, it
// runs once more afterwards (so a change made mid-sync is never missed).
const running = new Map(); // orgId -> { again: boolean, done: Promise }

export function syncSoon(orgId) {
  const current = running.get(orgId);
  if (current) {
    current.again = true;
    return current.done;
  }
  const state = { again: false };
  state.done = (async () => {
    try {
      do {
        state.again = false;
        await runSync(orgId);
      } while (state.again);
    } catch (err) {
      console.error(`Clock Earnings sync for agency ${orgId} failed:`, err);
    } finally {
      running.delete(orgId);
    }
  })();
  running.set(orgId, state);
  return state.done;
}

// Every agency that has the sync switched on.
export async function syncAll() {
  const { rows } = await pool.query(
    `SELECT id, plan FROM organizations WHERE ce_sync_enabled AND ce_api_key IS NOT NULL ORDER BY id`,
  );
  for (const { id, plan } of rows) {
    if (hasFeature(plan, 'clockEarningsSync')) await syncSoon(id);
  }
}

const EVERY_MS = 15 * 60 * 1000;

// Called once by server.js.
export function startSyncSchedule() {
  const timer = setInterval(() => {
    syncAll().catch((err) => console.error('Clock Earnings sync round failed:', err));
  }, EVERY_MS);
  timer.unref();
  return timer;
}
