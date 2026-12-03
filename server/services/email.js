// Sends email through Resend (https://resend.com), the service Clock Earnings
// already uses. Needs RESEND_API_KEY and FROM_EMAIL in .env.
//
// Without them (e.g. on your laptop), the email is printed in the server
// terminal instead, and reported as 'logged' rather than 'sent'.

const RESEND_URL = 'https://api.resend.com/emails';

export class EmailError extends Error {}

export function emailIsConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.FROM_EMAIL);
}

// Builds the "From" header. FROM_EMAIL may be a bare address or "Name <address>";
// with fromName, the address stays and the name shown becomes the sender's,
// e.g. "Krystle M. (World of Hope)" <onboarding@worldofhopesls.com>.
export function fromHeader(fromName) {
  const configured = process.env.FROM_EMAIL ?? '';
  if (!fromName) return configured;
  const address = configured.match(/<([^>]+)>/)?.[1] ?? configured.trim();
  // Remove characters that could break out of the header.
  const name = String(fromName).replace(/["<>\r\n\\]/g, '').trim();
  return name ? `"${name}" <${address}>` : address;
}

// Returns 'sent' or 'logged'; throws EmailError if Resend refuses it.
//   fromName:    shown as the sender's name (the address stays FROM_EMAIL)
//   replyTo:     where replies go
//   attachments: [{ filename, content (Buffer) }]
//   html:        a designed version; `text` is still sent for email apps that prefer plain text
export async function sendEmail({ to, subject, text, html, fromName, replyTo, attachments = [] }) {
  if (!emailIsConfigured()) {
    const extra = [
      fromName && `From: ${fromName}`,
      replyTo && `Reply-To: ${replyTo}`,
      ...attachments.map((a) => `Attachment: ${a.filename} (${a.content.length} bytes)`),
      html && `(Also has a designed HTML version, ${html.length} characters)`,
    ].filter(Boolean);
    console.log(`\n--- Email (not sent: RESEND_API_KEY / FROM_EMAIL not set) ---
${extra.map((line) => `${line}\n`).join('')}To: ${to}
Subject: ${subject}

${text}
--- end of email ---\n`);
    return 'logged';
  }

  let response;
  try {
    response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromHeader(fromName),
        to: [to],
        subject,
        text,
        ...(html && { html }),
        ...(replyTo && { reply_to: replyTo }),
        ...(attachments.length && {
          attachments: attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })),
        }),
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new EmailError(`Couldn't reach the email service (${err.message})`);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new EmailError(`The email service refused it (${response.status}${detail ? `: ${detail}` : ''})`);
  }
  return 'sent';
}
