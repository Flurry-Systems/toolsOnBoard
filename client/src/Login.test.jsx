import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import Login from './Login.jsx'
import { mockFetch } from './test/mockFetch.js'

const user = { id: 1, email: 'sam@example.com', full_name: 'Sam Lee', role: 'employee' }

async function fillInAndSubmit(email, password) {
  await userEvent.type(screen.getByLabelText('Email'), email)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Login', () => {
  it('sends the email and password to the server', async () => {
    const fetch = mockFetch({ 'POST /api/auth/login': { body: { user } } })
    render(<Login onLogin={() => {}} />)

    await fillInAndSubmit('sam@example.com', 'password123')

    const [, options] = fetch.mock.calls.find(([url]) => url === '/api/auth/login')
    expect(JSON.parse(options.body)).toEqual({ email: 'sam@example.com', password: 'password123' })
  })

  it('hands the logged-in user to the parent', async () => {
    mockFetch({ 'POST /api/auth/login': { body: { user } } })
    const onLogin = vi.fn()
    render(<Login onLogin={onLogin} />)

    await fillInAndSubmit('sam@example.com', 'password123')

    expect(onLogin).toHaveBeenCalledWith(user)
  })

  it("shows the server's error message when login fails", async () => {
    mockFetch({
      'POST /api/auth/login': { status: 401, body: { error: 'Incorrect email or password' } },
    })
    const onLogin = vi.fn()
    render(<Login onLogin={onLogin} />)

    await fillInAndSubmit('sam@example.com', 'wrong')

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password')
    expect(onLogin).not.toHaveBeenCalled()
  })

  it("shows the agency's name, logo and colours on its own web address", async () => {
    mockFetch({
      'GET /api/branding': {
        body: {
          branding: {
            organizationId: 4,
            displayName: 'World of Hope',
            color: '#0f766e',
            onColor: '#ffffff',
            accentText: '#0f766e',
            logoUrl: '/api/branding/logo/4?v=abc',
            showPoweredBy: true,
          },
        },
      },
    })
    const { container } = render(<Login onLogin={() => {}} />)

    expect(await screen.findByRole('img', { name: 'World of Hope' })).toHaveAttribute('src', '/api/branding/logo/4?v=abc')
    expect(screen.getByText('World of Hope', { selector: '.eyebrow' })).toBeInTheDocument()
    expect(screen.getByText('Powered by Flurry Systems')).toBeInTheDocument()
    expect(container.querySelector('.branded').style.getPropertyValue('--brand')).toBe('#0f766e')
  })

  it('keeps the plain look on the app’s own address', async () => {
    mockFetch({
      'GET /api/branding': { body: { branding: { organizationId: null, displayName: 'Employee onboarding' } } },
    })
    render(<Login onLogin={() => {}} />)
    expect(await screen.findByText('Employee onboarding')).toBeInTheDocument()
    expect(screen.queryByText('Powered by Flurry Systems')).toBeNull()
  })

  it('explains when signing in from the company website did not work', async () => {
    mockFetch({ 'GET /api/branding': { body: { branding: {} } } })
    window.history.pushState({}, '', '/?signin=wordpress-failed')
    try {
      render(<Login onLogin={() => {}} />)
      expect(screen.getByRole('alert')).toHaveTextContent(/couldn't sign you in from your company website/)
    } finally {
      window.history.pushState({}, '', '/')
    }
  })
})
