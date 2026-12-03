// Builds an agency-branded HTML email: logo (or name) at the top in the
// agency's colour, the message, an optional button, the sender's signature,
// and the optional "Powered by" line.
//
// Email apps ignore most modern CSS, so this uses old-fashioned tables and
// inline styles. A plain-text version is always sent alongside it.
import { POWERED_BY } from './branding.js';

// Every bit of text from the database or a person goes through this, so a name
// like "<script>" shows as text instead of becoming part of the email's code.
export function escapeHtml(text) {
  return String(text ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
}

const paragraph = (text) =>
  `<p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a">${escapeHtml(text)}</p>`;

//   branding:   from brandingFor()
//   baseUrl:    the agency's web address, to turn the logo's path into a full link
//   paragraphs: plain-text paragraphs, in order
//   button:     { label, url, after } - shown after paragraph number `after`
//   signature:  lines under the message (name, agency, phone, email)
export function renderBrandedEmail({ branding, baseUrl, paragraphs, button, signature = [] }) {
  const header = branding.logoUrl
    ? `<img src="${escapeHtml(baseUrl + branding.logoUrl)}" alt="${escapeHtml(branding.displayName)}" height="48" style="display:block;height:48px;max-width:240px;border:0">`
    : `<span style="font-size:20px;font-weight:700;color:${branding.onColor}">${escapeHtml(branding.displayName)}</span>`;
  // A logo sits on white (logos are usually made for white); a name sits on the brand colour.
  const headerStyle = branding.logoUrl
    ? `padding:20px 24px;border-bottom:4px solid ${branding.color}`
    : `padding:20px 24px;background:${branding.color}`;

  const buttonHtml =
    button &&
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr>
      <td style="border-radius:8px;background:${branding.color}">
        <a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 22px;font-size:16px;font-weight:700;color:${branding.onColor};text-decoration:none">${escapeHtml(button.label)}</a>
      </td></tr></table>`;

  const body = paragraphs
    .map((text, i) => paragraph(text) + (button && i === button.after ? buttonHtml : ''))
    .join('\n');

  const signatureHtml = signature.length
    ? `<p style="margin:24px 0 0;font-size:15px;line-height:1.5;color:#334155">${signature.map(escapeHtml).join('<br>')}</p>`
    : '';

  const footer = branding.showPoweredBy
    ? `<p style="margin:16px 0 0;font-size:12px;color:#94a3b8;text-align:center">${POWERED_BY}</p>`
    : '';

  return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden">
  <tr><td style="${headerStyle}">${header}</td></tr>
  <tr><td style="padding:28px 24px">
${body}
${signatureHtml}
  </td></tr>
</table>
${footer}
</body></html>`;
}
