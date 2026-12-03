// White-label branding: which agency a web address belongs to, and how that
// agency's new-hire pages and emails should look.
//
// The web address (hostname) only chooses the *look*. It never decides who can
// see what: anyone can send a request claiming any hostname, so permissions
// always come from the login or the private link.
import pool from '../db.js';
import { readStoredFile } from './storage.js';

export const POWERED_BY = 'Powered by Flurry Systems';
const DEFAULT_COLOR = '#4f46e5';
const DARK_TEXT = '#0f172a';
const WHITE = '#ffffff';

// The app's own address, e.g. https://app.flurrysystems.com (no trailing slash).
export function appUrl() {
  return (process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');
}

// The address links in an agency's emails should use: their own domain if they have one.
export function orgBaseUrl(org) {
  return org.custom_domain ? `https://${org.custom_domain}` : appUrl();
}

// 'Onboarding.WorldOfHope.com.' -> 'onboarding.worldofhope.com'
export function normalizeHost(hostname) {
  return String(hostname ?? '')
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
}

const ORG_COLUMNS = 'id, name, display_name, brand_color, logo_key, logo_type, custom_domain, show_powered_by';

// The agency whose custom domain this is, or null (e.g. the app's own address).
export async function findOrgByHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return null;
  const { rows } = await pool.query(`SELECT ${ORG_COLUMNS} FROM organizations WHERE custom_domain = $1`, [host]);
  return rows[0] ?? null;
}

export async function loadOrgBranding(organizationId) {
  const { rows } = await pool.query(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = $1`, [organizationId]);
  return rows[0] ?? null;
}

// How light a colour is, from 0 (black) to 1 (white), as the accessibility rules (WCAG) define it.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Is text in this colour readable on white (contrast 4.5 : 1 or more)?
function readableOnWhite(hex) {
  return 1.05 / (luminance(hex) + 0.05) >= 4.5;
}

// Text colour for on top of the brand colour (e.g. button labels): white or near-black.
export function textOn(hex) {
  return readableOnWhite(hex) ? WHITE : DARK_TEXT;
}

// What the pages and emails need, with defaults filled in. Pass null for the
// app's own look (no agency).
//   color:      buttons and headers
//   onColor:    text on top of `color`
//   accentText: `color` if it's readable as text on white, otherwise dark grey
export function brandingFor(org) {
  const color = org?.brand_color ?? DEFAULT_COLOR;
  return {
    organizationId: org?.id ?? null,
    displayName: org ? org.display_name || org.name : 'Employee onboarding',
    color,
    onColor: textOn(color),
    accentText: readableOnWhite(color) ? color : DARK_TEXT,
    // The ?v= part changes when the logo does, so browsers fetch the new one.
    logoUrl: org?.logo_key ? `/api/branding/logo/${org.id}?v=${org.logo_key.slice(0, 8)}` : null,
    showPoweredBy: org ? org.show_powered_by : true,
  };
}

export async function readLogo(organizationId) {
  const org = await loadOrgBranding(organizationId);
  if (!org?.logo_key) return null;
  return { type: org.logo_type, buffer: await readStoredFile(org.logo_key) };
}
