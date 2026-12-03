import { useState } from 'react'
import { formatDate, formatDateTime } from '../format.js'

const STATUS_TEXT = {
  sent: 'emailed',
  logged: 'logged only (email not set up)',
  failed: 'failed to send',
}

function describeDoc(doc) {
  if (doc.state === 'missing') return `${doc.type}: missing`
  if (doc.state === 'expired') return `${doc.type}: expired ${formatDate(doc.expires_on)}`
  return `${doc.type}: expires ${formatDate(doc.expires_on)}`
}

// "Send reminder" for admins and managers, plus the list of past reminders.
function ReminderSection({ person, documents, reminders, emailConfigured, canSend, onSend }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)

  const needed = documents.filter((doc) => doc.state !== 'current')

  async function handleSend(event) {
    event.preventDefault()
    setSending(true)
    setError('')
    try {
      const result = await onSend(message)
      setNotice(
        result.status === 'sent'
          ? `Reminder emailed to ${result.to}.`
          : 'Email isn’t set up yet, so the reminder was printed in the server log instead of being sent.',
      )
      setMessage('')
      setOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  // Why the button can't be used right now, if it can't.
  let blocked = null
  if (person.status === 'archived') blocked = 'Reminders can’t be sent to archived people.'
  else if (!person.email) blocked = 'Add an email address under Details to send reminders.'
  else if (needed.length === 0) blocked = 'All documents are current, so there’s nothing to remind about.'

  return (
    <div className="reminders">
      {canSend && !open && (
        <div className="reminder-start">
          <button
            className="button button-secondary button-small"
            onClick={() => {
              setOpen(true)
              setNotice('')
            }}
            disabled={Boolean(blocked)}
          >
            Send reminder
          </button>
          {blocked && <span className="muted">{blocked}</span>}
        </div>
      )}

      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}

      {open && (
        <form className="reminder-form" onSubmit={handleSend} aria-label="Send reminder">
          <p>
            Email <strong>{person.email}</strong> about:
          </p>
          <ul className="reminder-docs">
            {needed.map((doc) => (
              <li key={doc.type_id}>{describeDoc(doc)}</li>
            ))}
          </ul>
          <label className="field">
            Personal message <span className="optional">(optional)</span>
            <textarea rows={3} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
          </label>
          {!emailConfigured && (
            <p className="muted">Email isn’t set up yet: this will be printed in the server log instead of sent.</p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button className="button button-small" type="submit" disabled={sending}>
              {sending ? 'Sending…' : 'Send reminder'}
            </button>
            <button className="button button-secondary button-small" type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {reminders.length > 0 && (
        <div className="reminder-history">
          <h3>Recent reminders</h3>
          <ul className="plain-list">
            {reminders.map((r) => (
              <li key={r.id} className="muted task-meta">
                {formatDateTime(r.created_at)} · {r.sent_by_name ?? 'Former staff member'} → {r.to_address} ·{' '}
                <span className={r.status === 'failed' ? 'tone-bad' : undefined}>{STATUS_TEXT[r.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export default ReminderSection
