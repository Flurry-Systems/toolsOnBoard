import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api.js'
import { FLURRY_SUPPORT_EMAIL, supportMailto } from '../support.js'
import '../person/PersonPage.css'
import './AgencySettingsPage.css'

const DEFAULT_COLOR = '#4f46e5' // the app's own colour, used when none is saved

const PLAN_LABELS = {
  bundle: 'Bundle (onboarding + Clock Earnings)',
  addon: 'Add-on (to Clock Earnings)',
  standalone: 'Standalone (onboarding only)',
}

// White or near-black text, whichever is readable on top of the colour
// (the same rule the server uses for new-hire pages and emails).
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return 1.05 / (luminance + 0.05) >= 4.5 ? '#ffffff' : '#0f172a'
}

const isColor = (value) => /^#[0-9a-fA-F]{6}$/.test(value)

// Admins: how the agency looks to new hires, and where signed forms are emailed.
function AgencySettingsPage() {
  const [settings, setSettings] = useState(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    api('/agency')
      .then((data) => setSettings(data.settings))
      .catch((err) => setLoadError(err.message))
  }, [])

  if (loadError) {
    return (
      <p className="error" role="alert">
        {loadError}
      </p>
    )
  }
  if (!settings) return <p>Loading…</p>

  return (
    <>
      <Link to="/" className="back-link">
        ← Back to staff
      </Link>
      <h1 className="page-title">Agency settings</h1>
      <p className="muted settings-intro">
        How {settings.name} looks to new hires, and where their signed forms are emailed.
      </p>
      <div className="settings-grid">
        <DetailsForm settings={settings} onSaved={setSettings} />
        <LogoCard settings={settings} onSaved={setSettings} />
        <TestEmailCard settings={settings} />
        <WebsiteCard settings={settings} onSaved={setSettings} />
        <ClockEarningsCard settings={settings} onSaved={setSettings} />
        <FlurryCard settings={settings} />
      </div>
    </>
  )
}

function DetailsForm({ settings, onSaved }) {
  const [form, setForm] = useState({
    displayName: settings.displayName,
    formsInboxEmail: settings.formsInboxEmail,
    brandColor: settings.brandColor,
  })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }))
    setNotice('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const data = await api('/agency', { method: 'PATCH', body: form })
      onSaved(data.settings)
      setForm({
        displayName: data.settings.displayName,
        formsInboxEmail: data.settings.formsInboxEmail,
        brandColor: data.settings.brandColor,
      })
      setNotice('Saved.')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  // The preview follows what's typed, before saving.
  const previewColor = isColor(form.brandColor) ? form.brandColor.toLowerCase() : DEFAULT_COLOR
  const previewName = form.displayName.trim() || settings.name

  return (
    <section className="panel card-section settings-wide" aria-label="Agency details">
      <form onSubmit={handleSubmit} aria-label="Agency details">
        <h2>Agency details</h2>
        <div className="form-grid">
          <label className="field">
            Name new hires see <span className="optional">(optional)</span>
            <input value={form.displayName} onChange={update('displayName')} placeholder={settings.name} maxLength={100} />
          </label>
          <div className="field">
            <label htmlFor="forms-inbox">Office forms inbox</label>
            <input
              id="forms-inbox"
              type="email"
              value={form.formsInboxEmail}
              onChange={update('formsInboxEmail')}
              placeholder="officeteam@youragency.com"
              aria-describedby="forms-inbox-hint"
            />
            <span className="field-hint" id="forms-inbox-hint">
              Signed forms are emailed here for printing. Blank = not emailed (they're still on each person's page).
            </span>
          </div>
          <div className="field">
            <label htmlFor="brand-color-text">Brand colour</label>
            <div className="color-row">
              <input
                type="color"
                aria-label="Pick brand colour"
                value={previewColor}
                onChange={update('brandColor')}
              />
              <input
                id="brand-color-text"
                value={form.brandColor}
                onChange={update('brandColor')}
                placeholder={DEFAULT_COLOR}
                pattern="#[0-9a-fA-F]{6}"
                title="Like #0f766e"
                aria-describedby="brand-color-hint"
              />
            </div>
            <span className="field-hint" id="brand-color-hint">Buttons and headings on new-hire pages and emails. Blank = default.</span>
          </div>
        </div>

        <div className="brand-preview" aria-label="Preview">
          <span className="muted">Preview</span>
          <div className="brand-preview-header" style={{ background: previewColor, color: textOn(previewColor) }}>
            {previewName}
          </div>
          <button
            type="button"
            tabIndex={-1}
            className="brand-preview-button"
            style={{ background: previewColor, color: textOn(previewColor) }}
          >
            Sign form
          </button>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        <div className="form-actions">
          <button className="button" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  )
}

function LogoCard({ settings, onSaved }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(request) {
    setBusy(true)
    setError('')
    try {
      const data = await request()
      onSaved(data.settings)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function handleFile(event) {
    const file = event.target.files[0]
    event.target.value = '' // so choosing the same file again still works
    if (!file) return
    const body = new FormData()
    body.append('file', file)
    run(() => api('/agency/logo', { method: 'PUT', body }))
  }

  return (
    <section className="panel card-section" aria-label="Logo">
      <h2>Logo</h2>
      {settings.branding.logoUrl ? (
        <img className="logo-preview" src={settings.branding.logoUrl} alt={`${settings.branding.displayName} logo`} />
      ) : (
        <p className="muted">No logo yet. New hires see the agency name instead.</p>
      )}
      <p className="field-hint">PNG or JPG, up to 1 MB. A wide logo on a white or clear background works best.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <label className={`button button-secondary${busy ? ' is-disabled' : ''}`}>
          {settings.hasLogo ? 'Replace logo' : 'Upload logo'}
          <input
            type="file"
            accept="image/png,image/jpeg"
            className="visually-hidden"
            onChange={handleFile}
            disabled={busy}
            aria-label={settings.hasLogo ? 'Replace logo' : 'Upload logo'}
          />
        </label>
        {settings.hasLogo && (
          <button
            className="button button-secondary"
            disabled={busy}
            onClick={() => run(() => api('/agency/logo', { method: 'DELETE' }))}
          >
            Remove
          </button>
        )}
      </div>
    </section>
  )
}

function TestEmailCard({ settings }) {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  async function sendTest() {
    setSending(true)
    setError('')
    setResult(null)
    try {
      setResult(await api('/agency/test-email', { method: 'POST' }))
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="panel card-section" aria-label="Test email">
      <h2>Test the office inbox</h2>
      <p className="muted">
        Sends a short test email (no personal details) to{' '}
        {settings.formsInboxEmail ? <strong>{settings.formsInboxEmail}</strong> : 'the office forms inbox'}.
      </p>
      {!settings.emailConfigured && (
        <p className="field-hint">
          Email isn't set up on this server yet, so the test will be printed in the server log instead of sent.
        </p>
      )}
      {result?.status === 'sent' && (
        <p className="notice" role="status">
          Sent to {result.to}. Check that inbox, including spam.
        </p>
      )}
      {result?.status === 'logged' && (
        <p className="notice" role="status">
          Not sent (email isn't set up): it was printed in the server log.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button button-secondary" onClick={sendTest} disabled={sending || !settings.formsInboxEmail}>
        {sending ? 'Sending…' : 'Send test email'}
      </button>
    </section>
  )
}

// How staff get here from the agency's own website: a plain link from any
// website, or (WordPress) an "Open Onboarding" button that signs them in.
function WebsiteCard({ settings, onSaved }) {
  const [setup, setSetup] = useState(null) // shown once, right after making a secret
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { on, createdAt } = settings.wordpressSignIn

  async function run(request) {
    setBusy(true)
    setError('')
    try {
      const data = await request()
      onSaved(data.settings)
      setSetup(data.setup ?? null)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function makeSecret() {
    if (on && !window.confirm('Make a new secret? The WordPress button stops working until you paste the new one into WordPress.')) return
    run(() => api('/agency/wordpress', { method: 'POST' }))
  }

  function turnOff() {
    if (!window.confirm('Turn off signing in from WordPress? The button on your website will stop working.')) return
    run(() => api('/agency/wordpress', { method: 'DELETE' }))
  }

  return (
    <section className="panel card-section settings-wide" aria-label="Your website">
      <h2>Your website</h2>
      <p className="muted">Any website can link staff to the sign-in page:</p>
      <CopyField label="Sign-in address (for links on any website)" value={settings.signInAddress} />

      <h3>WordPress “Open Onboarding” button (optional)</h3>
      <p className="muted">
        If your website runs on WordPress and staff already log in there, a button can sign them in here
        without a second password. Each click makes a one-time link that expires in 60 seconds.
      </p>
      <p>
        <strong>{on ? 'On' : 'Off'}</strong>
        {on && createdAt && <span className="muted"> · secret made {new Date(createdAt).toLocaleDateString()}</span>}
      </p>

      {setup && (
        <div className="wordpress-setup" role="status">
          <p>
            <strong>Copy these into WordPress now.</strong> The secret is shown only this once. Keep it private: don't email
            it or paste it into chats.
          </p>
          <CopyField label="1. Sign-in address (ONBOARD_SSO_URL in functions.php)" value={setup.signInUrl} />
          <CopyField label="2. Agency number (ONBOARD_AGENCY in functions.php)" value={String(setup.agencyId)} />
          <CopyField label="3. Secret (ONBOARD_SSO_SECRET in wp-config.php)" value={setup.secret} />
        </div>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="button button-secondary" onClick={makeSecret} disabled={busy}>
          {on ? 'Make a new secret' : 'Turn on'}
        </button>
        {on && (
          <button className="button button-secondary" onClick={turnOff} disabled={busy}>
            Turn off
          </button>
        )}
      </div>
    </section>
  )
}

// Two-way staff sync with Clock Earnings (bundle and add-on plans).
function ClockEarningsCard({ settings, onSaved }) {
  const ce = settings.clockEarnings
  const [apiKey, setApiKey] = useState('')
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  async function run(label, request) {
    setBusy(label)
    setError('')
    try {
      const data = await request()
      if (data.settings) onSaved(data.settings)
      if ('preview' in data) setPreview(data.preview)
      return data
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  function connect(event) {
    event.preventDefault()
    run('connect', () => api('/agency/clock-earnings', { method: 'POST', body: { apiKey } })).then((data) => {
      if (data) setApiKey('')
    })
  }

  async function start() {
    const data = await run('start', () => api('/agency/clock-earnings/start', { method: 'POST' }))
    if (data) setPreview(null)
  }

  function disconnect() {
    if (!window.confirm('Stop syncing with Clock Earnings? Nobody is removed from either app.')) return
    run('disconnect', () => api('/agency/clock-earnings', { method: 'DELETE' })).then(() => setPreview(null))
  }

  if (!ce.available) {
    return (
      <section className="panel card-section settings-wide" aria-label="Clock Earnings">
        <h2>Clock Earnings</h2>
        <p className="muted">
          Syncing staff with Clock Earnings is part of the Bundle and Add-on plans. To add it, email{' '}
          <a href={supportMailto(settings.name)}>{FLURRY_SUPPORT_EMAIL}</a>.
        </p>
      </section>
    )
  }

  return (
    <section className="panel card-section settings-wide" aria-label="Clock Earnings">
      <h2>Clock Earnings</h2>
      <p className="muted">
        Keeps the same people in both apps. Active staff here are in Clock Earnings and the other way round; new hires
        are added when you move them to Active. Names, emails and roles are kept from this app. Deactivating someone in
        either app deactivates them in both. Pay is never shared.
      </p>

      {!ce.connected && (
        <form onSubmit={connect} aria-label="Connect Clock Earnings">
          <div className="field">
            <label htmlFor="ce-api-key">Clock Earnings API key</label>
            <input
              id="ce-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="ce_live_…"
              aria-describedby="ce-api-key-hint"
            />
            <span className="field-hint" id="ce-api-key-hint">
              In Clock Earnings: Settings → API key. Nothing is synced until you've seen what will happen.
            </span>
          </div>
          <div className="form-actions">
            <button className="button" type="submit" disabled={!apiKey.trim() || busy}>
              {busy === 'connect' ? 'Checking…' : 'Check and preview'}
            </button>
          </div>
        </form>
      )}

      {ce.connected && (
        <dl className="details">
          <dt>Connected to</dt>
          <dd>{ce.companyName ?? 'Clock Earnings'}</dd>
          <dt>Sync</dt>
          <dd>{ce.syncing ? 'On (every 15 minutes, and right after changes here)' : 'Not started'}</dd>
          {ce.lastSyncAt && (
            <>
              <dt>Last sync</dt>
              <dd>
                {new Date(ce.lastSyncAt).toLocaleString()}
                {ce.lastSync && !ce.lastSync.failed && <SyncSummary summary={ce.lastSync} />}
              </dd>
            </>
          )}
        </dl>
      )}

      {ce.problems.length > 0 && (
        <div className="sync-problems" role="status">
          <strong>Needs your attention</strong>
          <ul>
            {ce.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      {preview && <SyncPreview preview={preview} />}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {ce.connected && (
        <div className="form-actions">
          {!ce.syncing && preview && (
            <button className="button" onClick={start} disabled={Boolean(busy)}>
              {busy === 'start' ? 'Syncing…' : 'Start syncing'}
            </button>
          )}
          {!ce.syncing && !preview && (
            <button
              className="button button-secondary"
              onClick={() => run('preview', () => api('/agency/clock-earnings/preview'))}
              disabled={Boolean(busy)}
            >
              {busy === 'preview' ? 'Loading…' : 'Show preview'}
            </button>
          )}
          {ce.syncing && (
            <button
              className="button button-secondary"
              onClick={() => run('sync', () => api('/agency/clock-earnings/sync', { method: 'POST' }))}
              disabled={Boolean(busy)}
            >
              {busy === 'sync' ? 'Syncing…' : 'Sync now'}
            </button>
          )}
          <button className="button button-secondary" onClick={disconnect} disabled={Boolean(busy)}>
            Disconnect
          </button>
        </div>
      )}
    </section>
  )
}

const SUMMARY_LABELS = {
  imported: 'brought in',
  sent: 'added to Clock Earnings',
  linked: 'matched',
  updated: 'updated in Clock Earnings',
  archived: 'archived here',
  reactivated: 'reactivated here',
}

function SyncSummary({ summary }) {
  const parts = Object.entries(SUMMARY_LABELS)
    .filter(([key]) => summary[key] > 0)
    .map(([key, label]) => `${summary[key]} ${label}`)
  return <span className="muted"> · {parts.length ? parts.join(', ') : 'no changes'}</span>
}

const PREVIEW_SECTIONS = [
  ['matched', 'Already in both apps (matched by email)'],
  ['bringIn', 'Will be brought in from Clock Earnings as Active staff'],
  ['sendToClockEarnings', 'Will be added to Clock Earnings'],
  ['updateInClockEarnings', 'Name, email or role will be updated in Clock Earnings'],
  ['archiveHere', 'Will be archived here (inactive in Clock Earnings)'],
  ['reactivateHere', 'Will be made Active here (active in Clock Earnings)'],
]

function SyncPreview({ preview }) {
  return (
    <div className="sync-preview" aria-label="What the first sync will do">
      <h3>What the first sync will do</h3>
      {PREVIEW_SECTIONS.map(([key, title]) =>
        preview[key]?.count ? (
          <details key={key}>
            <summary>
              {title}: <strong>{preview[key].count}</strong>
            </summary>
            <p className="muted">
              {preview[key].names.join(', ')}
              {preview[key].count > preview[key].names.length && ` and ${preview[key].count - preview[key].names.length} more`}
            </p>
          </details>
        ) : null,
      )}
      {preview.problems.length > 0 && (
        <div className="sync-problems">
          <strong>Needs your attention</strong>
          <ul>
            {preview.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function CopyField({ label, value }) {
  const id = useId()
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      // Clipboard not allowed: the field is selectable by hand.
    }
  }

  return (
    <div className="copy-field">
      <label className="copy-field-label" htmlFor={id}>
        {label}
      </label>
      <span className="copy-field-row">
        <input id={id} readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="button button-secondary" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
    </div>
  )
}

function FlurryCard({ settings }) {
  return (
    <section className="panel card-section settings-wide" aria-label="Set by Flurry Systems">
      <h2>Set by Flurry Systems</h2>
      <dl className="details">
        <dt>Plan</dt>
        <dd>{PLAN_LABELS[settings.plan] ?? settings.plan}</dd>
        <dt>Your web address</dt>
        <dd>{settings.customDomain ? `https://${settings.customDomain}` : 'None yet (using the main app address)'}</dd>
        <dt>“Powered by Flurry Systems”</dt>
        <dd>{settings.showPoweredBy ? 'Shown' : 'Hidden'}</dd>
      </dl>
      <p className="muted">
        To change these, email <a href={supportMailto(settings.name)}>{FLURRY_SUPPORT_EMAIL}</a>.
      </p>
    </section>
  )
}

export default AgencySettingsPage
