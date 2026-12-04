import { useState } from 'react'
import SignaturePad from './SignaturePad.jsx'

const INPUT_TYPES = { text: 'text', email: 'email', tel: 'tel', date: 'date' }
const AUTOCOMPLETE = {
  legal_name: 'name',
  street: 'street-address',
  city: 'address-level2',
  state: 'address-level1',
  zip: 'postal-code',
  phone: 'tel',
  email: 'email',
}

// The browser's time zone, e.g. 'America/Los_Angeles', for the signature record.
function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

// Text with paragraphs separated by blank lines, as <p>s.
function Paragraphs({ text, className }) {
  return text.split(/\n\s*\n/).map((paragraph, i) => (
    <p key={i} className={className}>
      {paragraph}
    </p>
  ))
}

// The form's questions under their section headings ('About you', ...).
function sections(fields) {
  const groups = []
  for (const field of fields) {
    const last = groups.at(-1)
    if (last && last.title === (field.section ?? null)) last.fields.push(field)
    else groups.push({ title: field.section ?? null, fields: [field] })
  }
  return groups
}

function Field({ field, value, error, onChange }) {
  const errorId = `${field.name}-error`
  const label = (
    <>
      {field.label} {!field.required && <span className="optional">(optional)</span>}
    </>
  )
  const hint = field.hint && <span className="field-hint">{field.hint}</span>
  const errorText = error && (
    <span className="field-error" id={errorId}>
      {error}
    </span>
  )
  const common = {
    name: field.name,
    value,
    required: field.required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
    onChange: (e) => onChange(e.target.value),
  }

  if (field.type === 'checkbox') {
    return (
      <div className="field wide">
        <label className="checkbox">
          <input
            type="checkbox"
            name={field.name}
            checked={value === 'Yes'}
            onChange={(e) => onChange(e.target.checked ? 'Yes' : '')}
          />
          <span>{field.label}</span>
        </label>
        {errorText}
      </div>
    )
  }

  if (field.type === 'choice') {
    return (
      <fieldset className="field choice-field wide" aria-describedby={common['aria-describedby']}>
        <legend>{label}</legend>
        {hint}
        <div className="choices">
          {field.options.map((option) => (
            <label key={option} className="checkbox">
              <input type="radio" {...common} value={option} checked={value === option} />
              {option}
            </label>
          ))}
        </div>
        {errorText}
      </fieldset>
    )
  }

  return (
    <label className={`field${field.type === 'textarea' || field.label.length > 60 ? ' wide' : ''}`}>
      {label}
      {hint}
      {field.type === 'textarea' ? (
        <textarea rows={4} {...common} />
      ) : (
        <input type={INPUT_TYPES[field.type]} autoComplete={AUTOCOMPLETE[field.name]} {...common} />
      )}
      {errorText}
    </label>
  )
}

// One form: its questions, the statement to agree to, and the signature.
// onSign(body) sends it; if the server finds problems, they're shown here.
function SignForm({ form, consentText, handbookUrl, onSign, onCancel }) {
  const [answers, setAnswers] = useState(() => Object.fromEntries(form.fields.map((f) => [f.name, ''])))
  const [method, setMethod] = useState('typed')
  const [name, setName] = useState('')
  const [image, setImage] = useState(null)
  const [consent, setConsent] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (method === 'drawn' && !image) {
      setError('Draw your signature in the box, or choose “Type my name” instead.')
      return
    }
    setSending(true)
    try {
      await onSign({
        answers,
        consent,
        signature: method === 'drawn' ? { method, name, image } : { method, name },
        timeZone: browserTimeZone(),
      })
    } catch (err) {
      setFieldErrors(err.fields ?? {})
      setError(err.message)
      setSending(false)
    }
  }

  return (
    <form className="panel sign-form" onSubmit={handleSubmit} aria-label={form.title} noValidate>
      <h2>{form.title}</h2>
      <div className="form-intro">
        <Paragraphs text={form.intro} className="subtext" />
      </div>

      {form.showsHandbook &&
        (handbookUrl ? (
          <p className="handbook-link">
            <a href={handbookUrl} target="_blank" rel="noreferrer">
              Open the Employee Handbook (PDF)
            </a>
          </p>
        ) : (
          <p className="muted">Your manager will give you a copy of the handbook. Please read it before you sign.</p>
        ))}

      {sections(form.fields).map(({ title, fields }) => (
        <section key={title ?? 'questions'} className="form-section" aria-label={title ?? undefined}>
          {title && <h3>{title}</h3>}
          <div className="form-grid">
            {fields.map((field) => (
              <Field
                key={field.name}
                field={field}
                value={answers[field.name]}
                error={fieldErrors[field.name]}
                onChange={(value) => setAnswers((prev) => ({ ...prev, [field.name]: value }))}
              />
            ))}
          </div>
        </section>
      ))}

      <h3>By signing, you agree to:</h3>
      <div className="statement" tabIndex={0} aria-label="Statement you are signing">
        <Paragraphs text={form.acknowledgment} />
      </div>

      <fieldset className="field">
        <legend>How would you like to sign?</legend>
        <div className="choices">
          <label className="checkbox">
            <input type="radio" name="method" checked={method === 'typed'} onChange={() => setMethod('typed')} />
            Type my name
          </label>
          <label className="checkbox">
            <input type="radio" name="method" checked={method === 'drawn'} onChange={() => setMethod('drawn')} />
            Draw my signature
          </label>
        </div>
      </fieldset>

      <label className="field">
        Your full name
        <input value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} required />
      </label>
      {method === 'typed' && name.trim() && (
        <p className="typed-signature" aria-label="Signature preview">
          {name}
        </p>
      )}
      {method === 'drawn' && <SignaturePad onChange={setImage} />}

      <label className="checkbox consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>{consentText}</span>
      </label>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="form-actions">
        <button className="button" type="submit" disabled={sending || !consent}>
          {sending ? 'Signing…' : 'Sign and submit'}
        </button>
        <button className="button button-secondary" type="button" onClick={onCancel}>
          Back
        </button>
      </div>
    </form>
  )
}

export default SignForm
