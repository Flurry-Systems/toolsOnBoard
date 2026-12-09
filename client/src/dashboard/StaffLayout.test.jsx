import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import StaffLayout from './StaffLayout.jsx'

function renderLayout(role) {
  const user = { id: 1, full_name: 'Alex', role, organization_name: 'World of Hope' }
  return render(
    <MemoryRouter>
      <Routes>
        <Route element={<StaffLayout user={user} onLogout={() => {}} />}>
          <Route index element={<p>Page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('StaffLayout', () => {
  it.each(['admin', 'manager'])('shows %ss where to get help from Flurry Systems', (role) => {
    renderLayout(role)
    const link = screen.getByRole('link', { name: 'contact@flurrysystems.com' })
    expect(link).toHaveAttribute(
      'href',
      'mailto:contact@flurrysystems.com?subject=Help%20with%20onboarding%3A%20World%20of%20Hope',
    )
  })

  it('does not show it to supervisors (they ask their own agency)', () => {
    renderLayout('supervisor')
    expect(screen.queryByText(/Need help\?/)).not.toBeInTheDocument()
  })
})
