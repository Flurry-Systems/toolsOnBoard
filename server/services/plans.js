// What each plan includes. This is the ONE place that decides which features
// an agency has: the server checks it before doing the work (requireFeature),
// and the browser gets the same answers (featuresFor) to hide what's off.
//
// To add a feature: add it to FEATURES with the plans that include it, then
// call requireFeature(orgId, 'yourFeature') wherever it does its work.
import pool from '../db.js';
import { ValidationError } from './validation.js';

export const PLANS = ['bundle', 'addon', 'standalone'];

const FEATURES = {
  clockEarningsSync: { label: 'Clock Earnings sync', plans: ['bundle', 'addon'] },
};

// { clockEarningsSync: true, ... } for a plan.
export function featuresFor(plan) {
  return Object.fromEntries(Object.entries(FEATURES).map(([name, { plans }]) => [name, plans.includes(plan)]));
}

export function hasFeature(plan, feature) {
  // A misspelt feature name is a bug in our code, not something to quietly allow.
  if (!FEATURES[feature]) throw new Error(`Unknown feature: ${feature}`);
  return FEATURES[feature].plans.includes(plan);
}

// Stops with a clear message if the agency's plan doesn't include the feature.
export async function requireFeature(organizationId, feature) {
  const { rows } = await pool.query('SELECT plan FROM organizations WHERE id = $1', [organizationId]);
  if (!rows[0] || !hasFeature(rows[0].plan, feature)) {
    throw new ValidationError(`${FEATURES[feature].label} isn’t included in your agency’s plan`, 403);
  }
}
