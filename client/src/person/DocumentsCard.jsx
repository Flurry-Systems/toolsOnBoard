import { Fragment, useState } from 'react'
import { formatDate, formatDay } from '../format.js'
import ReminderSection from './ReminderSection.jsx'
import UploadForm from './UploadForm.jsx'

const STATE_DISPLAY = {
  missing: { tone: 'bad', icon: '✕', label: 'Missing' },
  expired: { tone: 'bad', icon: '✕', label: 'Expired' },
  expiring: { tone: 'warn', icon: '⚠', label: 'Expiring soon' },
  current: { tone: 'ok', icon: '✓', label: 'Current' },
}

// Each required document, where it stands, and (for admins and managers)
// upload, replace, remove and reminders.
function DocumentsCard({ person, documents, reminders, emailConfigured, warningDays, can, onUpload, onRemove, onRemind }) {
  const [uploadingTypeId, setUploadingTypeId] = useState(null)
  const [confirmingRemoveId, setConfirmingRemoveId] = useState(null)
  const [error, setError] = useState('')

  async function handleUpload(typeId, form) {
    await onUpload(typeId, form) // errors are shown inside the form
    setUploadingTypeId(null)
  }

  async function handleRemove(typeId) {
    setError('')
    try {
      await onRemove(typeId)
      setConfirmingRemoveId(null)
    } catch (err) {
      setError(err.message)
    }
  }

  const showActions = can.manageDocuments || documents.some((doc) => doc.has_file)

  return (
    <section className="panel card-section documents-card" aria-label="Documents">
      <div className="card-header">
        <h2>Documents</h2>
        <span className="muted">“Expiring soon” = within {warningDays} days</span>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="table-scroll table-plain">
        <table className="staff-table documents-table">
          <thead>
            <tr>
              <th scope="col">Document</th>
              <th scope="col">Status</th>
              <th scope="col">Expires</th>
              {showActions && <th scope="col"><span className="visually-hidden">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {documents.map((doc) => {
              const { tone, icon, label } = STATE_DISPLAY[doc.state]
              const hasDocument = doc.state !== 'missing'
              return (
                <Fragment key={doc.type_id}>
                  <tr>
                    <td>
                      {doc.type}
                      {doc.uploaded_at && (
                        <div className="muted task-meta">
                          Added {formatDay(doc.uploaded_at)}
                          {doc.uploaded_by_name && ` by ${doc.uploaded_by_name}`}
                        </div>
                      )}
                      {!doc.uploaded_at && doc.valid_for_months && (
                        <div className="muted task-meta">Valid {doc.valid_for_months} months from test date</div>
                      )}
                    </td>
                    <td className={`doc-status tone-${tone}`}>
                      <span aria-hidden="true">{icon}</span> {label}
                    </td>
                    <td>{formatDate(doc.expires_on) || '—'}</td>
                    {showActions && (
                      <td className="doc-actions">
                        {doc.has_file && (
                          <a
                            className="link-button"
                            href={`/api/staff/${person.id}/documents/${doc.type_id}/file`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`View ${doc.type}`}
                          >
                            View
                          </a>
                        )}
                        {can.manageDocuments && (
                          <>
                            <button
                              className="link-button"
                              onClick={() => setUploadingTypeId(doc.type_id)}
                              aria-label={`${hasDocument ? 'Replace' : 'Upload'} ${doc.type}`}
                            >
                              {hasDocument ? 'Replace' : 'Upload'}
                            </button>
                            {hasDocument && (
                              <button
                                className="link-button link-danger"
                                onClick={() => setConfirmingRemoveId(doc.type_id)}
                                aria-label={`Remove ${doc.type}`}
                              >
                                Remove
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    )}
                  </tr>

                  {confirmingRemoveId === doc.type_id && (
                    <tr>
                      <td colSpan={4}>
                        <div className="confirm" role="alertdialog" aria-label={`Confirm removing ${doc.type}`}>
                          <p>
                            Remove {person.full_name}’s {doc.type}? The file is deleted and it will show as missing.
                          </p>
                          <div className="form-actions">
                            <button className="button button-danger button-small" onClick={() => handleRemove(doc.type_id)}>
                              Yes, remove
                            </button>
                            <button className="button button-secondary button-small" onClick={() => setConfirmingRemoveId(null)}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}

                  {uploadingTypeId === doc.type_id && (
                    <tr>
                      <td colSpan={4}>
                        <UploadForm
                          doc={doc}
                          onUpload={(form) => handleUpload(doc.type_id, form)}
                          onCancel={() => setUploadingTypeId(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      <ReminderSection
        person={person}
        documents={documents}
        reminders={reminders}
        emailConfigured={emailConfigured}
        canSend={can.sendReminders}
        onSend={onRemind}
      />
    </section>
  )
}

export default DocumentsCard
