import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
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
})
