import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../test/mockFetch.js'
import AgencySettingsPage from './AgencySettingsPage.jsx'

function settings(overrides = {}) {
  return {
    name: 'World of Hope LLC',
    displayName: '',
    brandColor: '',
    formsInboxEmail: '',
    hasLogo: false,
    branding: { displayName: 'World of Hope LLC', logoUrl: null },
    plan: 'bundle',
    customDomain: 'onboarding.worldofhopesls.com',
    showPoweredBy: true,
    emailConfigured: true,
    signInAddress: 'https://onboarding.worldofhopesls.com',
    wordpressSignIn: { on: false, createdAt: null },
    clockEarnings: { available: true, connected: false, syncing: false, companyName: null, lastSyncAt: null, lastSync: null, problems: [] },
    ...overrides,
  }
}

function renderPage() {
  return render(
    <MemoryRouter>
      <AgencySettingsPage />
    </MemoryRouter>,
  )
}

describe('AgencySettingsPage', () => {
  it('shows the settings and what Flurry Systems controls', async () => {
    mockFetch({ 'GET /api/agency': { body: { settings: settings() } } })
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Agency settings' })).toBeInTheDocument()
    const flurry = screen.getByRole('region', { name: 'Set by Flurry Systems' })
    expect(within(flurry).getByText('Bundle (onboarding + Clock Earnings)')).toBeInTheDocument()
    expect(within(flurry).getByText('https://onboarding.worldofhopesls.com')).toBeInTheDocument()
    expect(screen.getByText(/No logo yet/)).toBeInTheDocument()
    // Nothing to test until an inbox is saved.
    expect(screen.getByRole('button', { name: 'Send test email' })).toBeDisabled()
  })

  it('saves the details and shows the preview as you type', async () => {
    const fetch = mockFetch({
      'GET /api/agency': { body: { settings: settings() } },
      'PATCH /api/agency': (url, options) => {
        const body = JSON.parse(options.body)
        return {
          body: {
            settings: settings({
              displayName: body.displayName,
              formsInboxEmail: body.formsInboxEmail,
              brandColor: body.brandColor,
            }),
          },
        }
      },
    })
    const user = userEvent.setup()
    renderPage()

    await user.type(await screen.findByLabelText(/Name new hires see/), 'World of Hope')
    await user.type(screen.getByLabelText('Office forms inbox'), 'officeteam@worldofhopesls.com')
    await user.type(screen.getByLabelText('Brand colour'), '#0f766e')

    const preview = screen.getByLabelText('Preview')
    expect(within(preview).getByText('World of Hope')).toHaveStyle({ background: '#0f766e' })

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()

    const patch = fetch.mock.calls.find(([, options]) => options?.method === 'PATCH')
    expect(JSON.parse(patch[1].body)).toEqual({
      displayName: 'World of Hope',
      formsInboxEmail: 'officeteam@worldofhopesls.com',
      brandColor: '#0f766e',
    })
    // The test email now knows where it's going.
    expect(screen.getByRole('button', { name: 'Send test email' })).toBeEnabled()
  })

  it("shows the server's message when a value is refused", async () => {
    mockFetch({
      'GET /api/agency': { body: { settings: settings() } },
      'PATCH /api/agency': { status: 400, body: { error: 'That email address doesn’t look right' } },
    })
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That email address doesn’t look right')
  })

  it('uploads and removes the logo', async () => {
    const withLogo = settings({ hasLogo: true, branding: { displayName: 'World of Hope LLC', logoUrl: '/api/branding/logo/1?v=abc' } })
    const fetch = mockFetch({
      'GET /api/agency': { body: { settings: settings() } },
      'PUT /api/agency/logo': { body: { settings: withLogo } },
      'DELETE /api/agency/logo': { body: { settings: settings() } },
    })
    const user = userEvent.setup()
    renderPage()

    const file = new File(['png'], 'logo.png', { type: 'image/png' })
    await user.upload(await screen.findByLabelText('Upload logo'), file)
    expect(await screen.findByRole('img', { name: 'World of Hope LLC logo' })).toHaveAttribute('src', '/api/branding/logo/1?v=abc')
    const put = fetch.mock.calls.find(([, options]) => options?.method === 'PUT')
    expect(put[1].body.get('file').name).toBe('logo.png')

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/No logo yet/)).toBeInTheDocument()
  })

  it('sends a test email and says where it went', async () => {
    mockFetch({
      'GET /api/agency': { body: { settings: settings({ formsInboxEmail: 'officeteam@worldofhopesls.com' }) } },
      'POST /api/agency/test-email': { body: { status: 'sent', to: 'officeteam@worldofhopesls.com' } },
    })
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Send test email' }))
    expect(await screen.findByText(/Sent to officeteam@worldofhopesls.com/)).toBeInTheDocument()
  })

  it('explains when email is not set up on the server', async () => {
    mockFetch({
      'GET /api/agency': {
        body: { settings: settings({ formsInboxEmail: 'officeteam@worldofhopesls.com', emailConfigured: false }) },
      },
      'POST /api/agency/test-email': { body: { status: 'logged', to: 'officeteam@worldofhopesls.com' } },
    })
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByText(/printed in the server log instead of sent/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send test email' }))
    expect(await screen.findByText(/Not sent \(email isn't set up\)/)).toBeInTheDocument()
  })

  it('turns on WordPress sign-in and shows the secret once', async () => {
    const on = settings({ wordpressSignIn: { on: true, createdAt: '2026-12-10T12:00:00Z' } })
    mockFetch({
      'GET /api/agency': { body: { settings: settings() } },
      'POST /api/agency/wordpress': {
        body: {
          settings: on,
          setup: { secret: 'a'.repeat(64), agencyId: 1, signInUrl: 'https://onboarding.worldofhopesls.com/api/auth/sso' },
        },
      },
    })
    renderPage()

    const card = await screen.findByRole('region', { name: 'Your website' })
    // A plain link works for any website.
    expect(within(card).getByRole('textbox', { name: 'Sign-in address (for links on any website)' })).toHaveValue(
      'https://onboarding.worldofhopesls.com',
    )
    expect(within(card).getByText('Off')).toBeInTheDocument()

    await userEvent.click(within(card).getByRole('button', { name: 'Turn on' }))

    expect(await within(card).findByText(/shown only this once/)).toBeInTheDocument()
    expect(within(card).getByRole('textbox', { name: /^3\. Secret/ })).toHaveValue('a'.repeat(64))
    expect(within(card).getByRole('textbox', { name: /^2\. Agency number/ })).toHaveValue('1')
    expect(within(card).getByText('On')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
  })

  it('asks before turning WordPress sign-in off', async () => {
    const fetch = mockFetch({
      'GET /api/agency': { body: { settings: settings({ wordpressSignIn: { on: true, createdAt: '2026-12-10T12:00:00Z' } }) } },
      'DELETE /api/agency/wordpress': { body: { settings: settings() } },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderPage()

    const card = await screen.findByRole('region', { name: 'Your website' })
    await userEvent.click(within(card).getByRole('button', { name: 'Turn off' }))
    expect(fetch.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false)

    await userEvent.click(within(card).getByRole('button', { name: 'Turn off' }))
    expect(await within(card).findByText('Off')).toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(2)
    confirm.mockRestore()
  })

  it('connects Clock Earnings: preview first, then start', async () => {
    const connected = { available: true, connected: true, syncing: false, companyName: 'WOH Clock', lastSyncAt: null, lastSync: null, problems: [] }
    const syncing = {
      ...connected,
      syncing: true,
      lastSyncAt: '2026-12-10T12:00:00Z',
      lastSync: { imported: 3, sent: 2, linked: 1, updated: 0, archived: 0, reactivated: 0 },
      problems: ['Nia Newhire is still onboarding here but already in Clock Earnings. Move them to Active to link them.'],
    }
    const fetch = mockFetch({
      'GET /api/agency': { body: { settings: settings() } },
      'POST /api/agency/clock-earnings': {
        body: {
          settings: settings({ clockEarnings: connected }),
          preview: {
            companyName: 'WOH Clock',
            matched: { count: 1, names: ['Mia Manager'] },
            bringIn: { count: 3, names: ['Eli', 'Owen', 'Tess'] },
            sendToClockEarnings: { count: 2, names: ['Ada', 'Carl'] },
            updateInClockEarnings: { count: 0, names: [] },
            archiveHere: { count: 0, names: [] },
            reactivateHere: { count: 0, names: [] },
            problems: [],
          },
        },
      },
      'POST /api/agency/clock-earnings/start': { body: { settings: settings({ clockEarnings: syncing }) } },
    })
    renderPage()

    const card = await screen.findByRole('region', { name: 'Clock Earnings' })
    const keyField = within(card).getByLabelText('Clock Earnings API key')
    expect(keyField).toHaveAttribute('type', 'password')
    await userEvent.type(keyField, 'ce_live_abc')
    await userEvent.click(within(card).getByRole('button', { name: 'Check and preview' }))

    expect(await within(card).findByText('What the first sync will do')).toBeInTheDocument()
    expect(within(card).getByText(/brought in from Clock Earnings/)).toBeInTheDocument()
    expect(within(card).getByText('WOH Clock')).toBeInTheDocument()
    const [, options] = fetch.mock.calls.find(([url, o]) => url === '/api/agency/clock-earnings' && o?.method === 'POST')
    expect(JSON.parse(options.body)).toEqual({ apiKey: 'ce_live_abc' })

    await userEvent.click(within(card).getByRole('button', { name: 'Start syncing' }))
    expect(await within(card).findByText(/3 brought in, 2 added to Clock Earnings, 1 matched/)).toBeInTheDocument()
    expect(within(card).getByText(/Nia Newhire is still onboarding/)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Sync now' })).toBeInTheDocument()
  })

  it('explains that Clock Earnings sync needs another plan', async () => {
    mockFetch({
      'GET /api/agency': { body: { settings: settings({ plan: 'standalone', clockEarnings: { available: false, connected: false, syncing: false, problems: [] } }) } },
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Clock Earnings' })
    expect(within(card).getByText(/part of the Bundle and Add-on plans/)).toBeInTheDocument()
    expect(within(card).queryByLabelText('Clock Earnings API key')).not.toBeInTheDocument()
  })
})
