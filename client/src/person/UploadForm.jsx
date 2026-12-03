import { useState } from 'react'
import { addMonths, formatDate } from '../format.js'

// What the file picker offers. The server checks the real file contents too.
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,application/pdf,image/jpeg,image/png,image/heic'

// Upload (or replace) one document. Types with a "valid for N months" rule,
// like TB tests, ask for the test date and show the expiry it will get.
function UploadForm({ doc, onUpload, onCancel }) {
  const [file, setFile] = useState(null)
  const [issuedOn, setIssuedOn] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const usesTestDate = Boolean(doc.valid_for_months)

  async function handleSubmit(event) {
    event.preventDefault()
    // Checked here rather than with `required`, so the message is clear.
    if (!file) {
      setError('Choose a file to upload')
      return
    }
    const form = new FormData()
    form.append('file', file)
    if (issuedOn) form.append('issuedOn', issuedOn)
    if (!usesTestDate) form.append('expiresOn', expiresOn)

    setSaving(true)
    setError('')
    try {
      await onUpload(form)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form className="upload-form" onSubmit={handleSubmit} aria-label={`Upload ${doc.type}`}>
      <label className="field">
        File <span className="optional">(PDF, JPG, PNG or iPhone photo, up to 10 MB)</span>
        <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files[0] ?? null)} />
      </label>

      {usesTestDate ? (
        <label className="field">
          Test date
          <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} required />
          {issuedOn && (
            <span className="muted task-meta">
              Will expire {formatDate(addMonths(issuedOn, doc.valid_for_months))} ({doc.valid_for_months} months)
            </span>
          )}
        </label>
      ) : (
        <div className="form-grid">
          <label className="field">
            Expiry date
            <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} required />
          </label>
          <label className="field">
            Issue date <span className="optional">(optional)</span>
            <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </label>
        </div>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="button button-small" type="submit" disabled={saving}>
          {saving ? 'Uploading…' : 'Upload'}
        </button>
        <button className="button button-secondary button-small" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export default UploadForm
