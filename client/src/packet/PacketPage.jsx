import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { api } from '../api.js'
import BrandedPage from '../BrandedPage.jsx'
import { formatDateTime } from '../format.js'
import SignForm from './SignForm.jsx'
import './PacketPage.css'

// What a new hire sees when they open the private link from their email:
// the forms to fill out and sign, and which are done.
function PacketPage() {
  const { token } = useParams()
  const [packet, setPacket] = useState(null)
  const [error, setError] = useState('')
  const [openKey, setOpenKey] = useState(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api(`/packet/${token}`)
      .then(setPacket)
      .catch((err) => setError(err.message))
  }, [token])

  async function sign(form, body) {
    await api(`/packet/${token}/forms/${form.key}`, { method: 'POST', body })
    setPacket(await api(`/packet/${token}`))
    setOpenKey(null)
    setNotice(`Thank you! Your ${form.title} is signed.`)
    window.scrollTo?.(0, 0)
  }

  if (error) {
    return (
      <main className="packet-page">
        <div className="panel">
          <h1 className="packet-title">This link isn’t working</h1>
          <p className="subtext">{error}</p>
        </div>
      </main>
    )
  }
  if (!packet) return <main className="packet-page">Loading…</main>

  const openForm = packet.forms.find((f) => f.key === openKey)
  const handbookUrl = packet.handbookAvailable ? `/api/packet/${token}/handbook` : null
  const allSigned = packet.forms.every((f) => f.signed_at)

  return (
    <BrandedPage branding={packet.branding}>
      <main className="packet-page">
        {openForm ? (
          <SignForm
            form={openForm}
            consentText={packet.consentText}
            handbookUrl={handbookUrl}
            onSign={(body) => sign(openForm, body)}
            onCancel={() => setOpenKey(null)}
          />
        ) : (
          <>
            <h1 className="packet-title">Welcome, {packet.person.first_name}!</h1>
            <p className="subtext">
              {allSigned
                ? 'You’re all done. Thank you! We’ll see you on your first day.'
                : 'Please fill out and sign each form below. It takes about 15 minutes.'}
            </p>

            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}

            <ul className="packet-forms">
              {packet.forms.map((form) => (
                <li key={form.key} className="panel packet-form">
                  <div>
                    <h2>{form.title}</h2>
                    {form.signed_at ? (
                      <p className="tone-ok">
                        <span aria-hidden="true">✓</span> Signed {formatDateTime(form.signed_at)}
                      </p>
                    ) : (
                      <p className="muted">Not signed yet</p>
                    )}
                  </div>
                  {!form.signed_at && (
                    <button
                      className="button"
                      onClick={() => {
                        setNotice('')
                        setOpenKey(form.key)
                      }}
                    >
                      Fill out and sign
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {packet.contact && (
              <p className="subtext">
                Questions? Email {packet.contact.name} at{' '}
                <a href={`mailto:${packet.contact.email}`}>{packet.contact.email}</a>.
              </p>
            )}
          </>
        )}
      </main>
    </BrandedPage>
  )
}

export default PacketPage
