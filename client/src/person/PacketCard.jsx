import { useState } from 'react'
import { formatDay } from '../format.js'

const OFFICE_EMAIL_TEXT = {
  sent: 'Emailed to the office',
  logged: 'Office email logged only (email not set up)',
  failed: 'Office email failed',
  skipped: 'No office inbox set, so not emailed',
}

// The new hire's onboarding packet: email them their private link, see which
// forms they've signed, and (admins and managers) open the signed PDFs.
function PacketCard({ person, packet, can, emailConfigured, onSend }) {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function handleSend() {
    setSending(true)
    setError('')
    setNotice('')
    try {
      const result = await onSend()
      setNotice(
        result.status === 'sent'
          ? `Onboarding link emailed to ${result.to}.`
          : 'Email isn’t set up yet, so the email (with the link) was printed in the server log instead.',
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  const { lastLink } = packet
  let blocked = null
  if (person.status === 'archived') blocked = 'Archived people can’t be sent the packet.'
  else if (!person.email) blocked = 'Add a personal email address under Details first.'

  return (
    <section className="panel card-section" aria-label="Onboarding packet">
      <div className="card-header">
        <h2>Onboarding packet</h2>
      </div>

      <ul className="plain-list">
        {packet.forms.map((form) => (
          <li key={form.key} className="packet-row">
            <div>
              {form.title}
              {form.signed ? (
                <div className="muted task-meta">
                  <span className="tone-ok">✓ Signed {formatDay(form.signed.signed_at)}</span> by {form.signed.signer_name} (
                  {form.signed.signature_method === 'drawn' ? 'drawn' : 'typed'} signature) ·{' '}
                  <span className={form.signed.office_email_status === 'failed' ? 'tone-bad' : undefined}>
                    {OFFICE_EMAIL_TEXT[form.signed.office_email_status] ?? 'Office email pending'}
                  </span>
                </div>
              ) : (
                <div className="muted task-meta">Not signed yet</div>
              )}
            </div>
            {form.signed && can.viewSignedForms && (
              <a
                className="button button-secondary button-small"
                href={`/api/staff/${person.id}/signed-forms/${form.signed.id}/file`}
                target="_blank"
                rel="noreferrer"
              >
                View / print
              </a>
            )}
          </li>
        ))}
      </ul>

      <p className="muted task-meta">
        {lastLink
          ? `Link sent ${formatDay(lastLink.created_at)}${lastLink.sent_by_name ? ` by ${lastLink.sent_by_name}` : ''} · ` +
            (lastLink.expired ? 'expired' : `works until ${formatDay(lastLink.expires_at)}`)
          : 'No link sent yet.'}
      </p>

      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {can.sendPacket && (
        <div className="reminder-start">
          <button className="button button-small" onClick={handleSend} disabled={sending || Boolean(blocked)}>
            {sending ? 'Sending…' : lastLink ? 'Send a new link' : 'Email onboarding link'}
          </button>
          {blocked ? (
            <span className="muted">{blocked}</span>
          ) : (
            <span className="muted">
              {lastLink && !lastLink.expired ? 'The link sent before will stop working. ' : ''}
              {!emailConfigured && 'Email isn’t set up yet: it will be printed in the server log.'}
            </span>
          )}
        </div>
      )}
    </section>
  )
}

export default PacketCard
