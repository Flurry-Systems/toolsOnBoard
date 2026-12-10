import { useEffect, useState } from 'react'
import { api } from './api.js'
import BrandedPage from './BrandedPage.jsx'

// The WordPress "Open Onboarding" button sends people back here if its
// one-time link didn't work (see server/services/wordpressSignIn.js).
const WORDPRESS_FAILED =
  "We couldn't sign you in from your company website. Go back to your portal and click the button again, " +
  'or sign in here with your email and password.'

function Login({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(() =>
    new URLSearchParams(window.location.search).get('signin') === 'wordpress-failed' ? WORDPRESS_FAILED : '',
  )
  const [submitting, setSubmitting] = useState(false)
  // The agency whose web address this is, if any (e.g. onboarding.worldofhopesls.com).
  const [branding, setBranding] = useState(null)

  useEffect(() => {
    api('/branding')
      .then((data) => setBranding(data.branding.organizationId ? data.branding : null))
      .catch(() => {}) // the plain look is fine
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const { user } = await api('/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      onLogin(user)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <BrandedPage branding={branding}>
      <main className="app-shell">
        <form className="card" onSubmit={handleSubmit}>
          <p className="eyebrow">{branding ? branding.displayName : 'Employee onboarding'}</p>
          <h1>Sign in</h1>

          <label className="field">
            Email
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>

          {error && <p className="error" role="alert">{error}</p>}

          <button className="button" type="submit" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </main>
    </BrandedPage>
  )
}

export default Login
