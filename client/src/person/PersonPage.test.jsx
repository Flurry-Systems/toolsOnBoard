import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import { mockFetch } from '../test/mockFetch.js'
import PersonPage from './PersonPage.jsx'

const ADMIN_CAN = {
  manageDocuments: true,
  sendReminders: true,
  sendPacket: true,
  viewSignedForms: true,
  editDetails: true,
  changeRole: true,
  changeStatus: true,
  changeSupervisors: true,
  tickTasks: true,
  writeNotes: true,
}
const VIEW_ONLY = Object.fromEntries(Object.keys(ADMIN_CAN).map((key) => [key, false]))
const MANAGER_CAN = { ...VIEW_ONLY, manageDocuments: true, sendReminders: true, sendPacket: true, viewSignedForms: true }

function pageData(overrides = {}) {
  return {
    person: {
      id: 10,
      full_name: 'Nia Newhire',
      email: 'nia@example.com',
      phone: null,
      start_date: '2030-10-20',
      role: 'employee',
      status: 'onboarding',
    },
    supervisors: [{ id: 3, full_name: 'Sue Supervisor', role: 'supervisor' }],
    supervisorOptions: [
      { id: 2, full_name: 'Max Manager', role: 'manager' },
      { id: 3, full_name: 'Sue Supervisor', role: 'supervisor' },
    ],
    checklist: [
      { id: 1, title: 'Complete your profile', done: true, completed_at: '2026-10-12T18:00:00Z', completed_by_name: 'Ada Admin' },
      { id: 2, title: 'Sign employee handbook', done: false, completed_at: null, completed_by_name: null },
    ],
    documents: [
      {
        type_id: 1,
        type: 'CPR Certification',
        state: 'expired',
        expires_on: '2026-10-02',
        valid_for_months: null,
        has_file: true,
        file_name: 'cpr.pdf',
        uploaded_at: '2026-01-05T18:00:00Z',
        uploaded_by_name: 'Max Manager',
      },
      { type_id: 2, type: 'TB Test', state: 'missing', expires_on: null, valid_for_months: 24, has_file: false },
      {
        type_id: 3,
        type: 'Car Insurance',
        state: 'current',
        expires_on: '2031-01-01',
        valid_for_months: null,
        has_file: true,
        uploaded_at: '2026-01-05T18:00:00Z',
      },
    ],
    reminders: [],
    emailConfigured: false,
    notes: [{ id: 1, body: 'Called about TB test', created_at: '2026-10-12T18:00:00Z', author_name: 'Ada Admin' }],
    history: [
      { id: 2, action: 'task.completed', changes: { task: { from: null, to: 'Complete your profile' } }, created_at: '2026-10-12T18:00:00Z', actor_name: 'Ada Admin' },
      { id: 1, action: 'user.created', changes: {}, created_at: '2026-10-11T18:00:00Z', actor_name: 'Ada Admin' },
    ],
    warningDays: 30,
    packet: {
      lastLink: null,
      forms: [
        {
          key: 'application',
          title: 'Employment Application',
          signed: {
            id: 7,
            signer_name: 'Nia Newhire',
            signature_method: 'typed',
            signed_at: '2026-12-03T18:00:00Z',
            office_email_status: 'sent',
          },
        },
        { key: 'handbook_ack', title: 'Employee Handbook Acknowledgment', signed: null },
      ],
    },
    can: ADMIN_CAN,
    ...overrides,
  }
}

function renderPage({ backTo } = {}) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/staff/10', state: backTo ? { backTo } : undefined }]}>
      <Routes>
        <Route path="/staff/:id" element={<PersonPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function section(name) {
  return within(screen.getByRole('region', { name }))
}

describe('PersonPage', () => {
  it('shows the person, their checklist, documents, notes and history', async () => {
    mockFetch({ 'GET /api/staff/10': { body: pageData() } })
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Nia Newhire' })).toBeInTheDocument()
    expect(screen.getByText(/Starts Oct 20, 2030/)).toBeInTheDocument()

    expect(section('Details').getByText('nia@example.com')).toBeInTheDocument()
    expect(section('Supervisors').getByText(/Sue Supervisor/)).toBeInTheDocument()
    expect(section('Checklist').getByText('1 of 2 done')).toBeInTheDocument()
    expect(section('Checklist').getByText(/by Ada Admin/)).toBeInTheDocument()
    expect(section('Documents').getByText('Expired')).toBeInTheDocument()
    expect(section('Documents').getByText('Missing')).toBeInTheDocument()
    expect(section('Notes').getByText('Called about TB test')).toBeInTheDocument()
    expect(section('History').getByText(/ticked “Complete your profile”/)).toBeInTheDocument()
  })

  it('goes back to the exact dashboard view it came from', async () => {
    mockFetch({ 'GET /api/staff/10': { body: pageData() } })
    renderPage({ backTo: '/?tab=active&q=nia' })
    expect(await screen.findByRole('link', { name: '← Back to staff' })).toHaveAttribute('href', '/?tab=active&q=nia')
  })

  it('says so when the person is not found', async () => {
    mockFetch({ 'GET /api/staff/10': { status: 404, body: { error: 'Not found' } } })
    renderPage()
    expect(await screen.findByText(/wasn’t found/)).toBeInTheDocument()
  })

  it('shows supervisors the page without any controls, but lets them view files', async () => {
    mockFetch({ 'GET /api/staff/10': { body: pageData({ can: VIEW_ONLY, supervisorOptions: [] }) } })
    renderPage()
    await screen.findByRole('heading', { name: 'Nia Newhire' })

    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark onboarding complete' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('New note')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Upload|Replace|Remove/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send reminder' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View CPR Certification' })).toHaveAttribute(
      'href',
      '/api/staff/10/documents/1/file',
    )
  })

  it('gives managers the document tools only', async () => {
    mockFetch({ 'GET /api/staff/10': { body: pageData({ can: MANAGER_CAN, supervisorOptions: [] }) } })
    renderPage()
    await screen.findByRole('heading', { name: 'Nia Newhire' })

    expect(screen.getByRole('button', { name: 'Upload TB Test' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Replace CPR Certification' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove CPR Certification' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument()
  })

  describe('documents and reminders', () => {
    function fakeServer(routes = {}) {
      const fetch = mockFetch({
        'GET /api/staff/10': { body: pageData({ can: MANAGER_CAN }) },
        ...routes,
      })
      const calls = (method, path) =>
        fetch.mock.calls.filter(([url, options]) => url === path && options?.method === method).map(([, options]) => options)
      return { calls }
    }

    it('uploads a document with its expiry date', async () => {
      const { calls } = fakeServer({ 'POST /api/staff/10/documents/3': { status: 201, body: { document: {} } } })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Replace Car Insurance' }))

      const form = screen.getByRole('form', { name: 'Upload Car Insurance' })
      const file = new File(['%PDF-1.7'], 'insurance.pdf', { type: 'application/pdf' })
      await userEvent.upload(within(form).getByLabelText(/File/), file)
      await userEvent.type(within(form).getByLabelText('Expiry date'), '2032-05-01')
      await userEvent.click(within(form).getByRole('button', { name: 'Upload' }))

      await waitFor(() => expect(screen.queryByRole('form', { name: 'Upload Car Insurance' })).not.toBeInTheDocument())
      const [sent] = calls('POST', '/api/staff/10/documents/3')
      expect(sent.body.get('file').name).toBe('insurance.pdf')
      expect(sent.body.get('expiresOn')).toBe('2032-05-01')
    })

    it('asks for the test date for a TB test and previews the expiry', async () => {
      const { calls } = fakeServer({ 'POST /api/staff/10/documents/2': { status: 201, body: { document: {} } } })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Upload TB Test' }))

      const form = screen.getByRole('form', { name: 'Upload TB Test' })
      expect(within(form).queryByLabelText('Expiry date')).not.toBeInTheDocument()
      await userEvent.upload(within(form).getByLabelText(/File/), new File(['x'], 'tb.png', { type: 'image/png' }))
      await userEvent.type(within(form).getByLabelText('Test date'), '2026-03-15')
      expect(within(form).getByText('Will expire Mar 15, 2028 (24 months)')).toBeInTheDocument()

      await userEvent.click(within(form).getByRole('button', { name: 'Upload' }))
      await waitFor(() => expect(screen.queryByRole('form', { name: 'Upload TB Test' })).not.toBeInTheDocument())
      const [sent] = calls('POST', '/api/staff/10/documents/2')
      expect(sent.body.get('issuedOn')).toBe('2026-03-15')
      expect(sent.body.has('expiresOn')).toBe(false)
    })

    it("shows the server's reason when an upload is refused", async () => {
      fakeServer({
        'POST /api/staff/10/documents/3': {
          status: 400,
          body: { error: 'The file must be a PDF, JPG, PNG or HEIC (iPhone photo)' },
        },
      })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Replace Car Insurance' }))
      const form = screen.getByRole('form', { name: 'Upload Car Insurance' })
      await userEvent.upload(within(form).getByLabelText(/File/), new File(['MZ'], 'card.pdf'))
      await userEvent.type(within(form).getByLabelText('Expiry date'), '2032-05-01')
      await userEvent.click(within(form).getByRole('button', { name: 'Upload' }))

      expect(await within(form).findByRole('alert')).toHaveTextContent('The file must be a PDF')
    })

    it('asks before removing a document', async () => {
      const { calls } = fakeServer({ 'DELETE /api/staff/10/documents/1': { body: { ok: true } } })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Remove CPR Certification' }))

      expect(screen.getByRole('alertdialog')).toHaveTextContent('Remove Nia Newhire’s CPR Certification?')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(calls('DELETE', '/api/staff/10/documents/1')).toHaveLength(0)

      await userEvent.click(screen.getByRole('button', { name: 'Remove CPR Certification' }))
      await userEvent.click(screen.getByRole('button', { name: 'Yes, remove' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(calls('DELETE', '/api/staff/10/documents/1')).toHaveLength(1)
    })

    it('sends a reminder listing what is needed, with a personal message', async () => {
      const { calls } = fakeServer({
        'POST /api/staff/10/reminders': {
          status: 201,
          body: { status: 'logged', to: 'nia@example.com', documents: ['CPR Certification', 'TB Test'] },
        },
      })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Send reminder' }))

      const form = screen.getByRole('form', { name: 'Send reminder' })
      expect(form).toHaveTextContent('nia@example.com')
      expect(within(form).getByText('CPR Certification: expired Oct 2, 2026')).toBeInTheDocument()
      expect(within(form).getByText('TB Test: missing')).toBeInTheDocument()
      expect(within(form).queryByText(/Car Insurance/)).not.toBeInTheDocument()
      expect(form).toHaveTextContent('Email isn’t set up yet')

      await userEvent.type(within(form).getByLabelText(/Personal message/), 'Call me with questions')
      await userEvent.click(within(form).getByRole('button', { name: 'Send reminder' }))

      expect(await screen.findByRole('status')).toHaveTextContent('printed in the server log')
      expect(JSON.parse(calls('POST', '/api/staff/10/reminders')[0].body)).toEqual({ message: 'Call me with questions' })
    })

    it('asks for a file before uploading', async () => {
      const { calls } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Replace Car Insurance' }))
      const form = screen.getByRole('form', { name: 'Upload Car Insurance' })
      await userEvent.type(within(form).getByLabelText('Expiry date'), '2032-05-01')
      await userEvent.click(within(form).getByRole('button', { name: 'Upload' }))

      expect(within(form).getByRole('alert')).toHaveTextContent('Choose a file to upload')
      expect(calls('POST', '/api/staff/10/documents/3')).toHaveLength(0)
    })

    it('explains why a reminder cannot be sent', async () => {
      const noEmail = pageData({ can: MANAGER_CAN })
      noEmail.person.email = null
      mockFetch({ 'GET /api/staff/10': { body: noEmail } })
      renderPage()

      expect(await screen.findByRole('button', { name: 'Send reminder' })).toBeDisabled()
      expect(screen.getByText('Add an email address under Details to send reminders.')).toBeInTheDocument()
    })

    it('lists recent reminders', async () => {
      mockFetch({
        'GET /api/staff/10': {
          body: pageData({
            can: MANAGER_CAN,
            reminders: [
              { id: 1, to_address: 'nia@example.com', status: 'sent', created_at: '2026-10-12T18:00:00Z', sent_by_name: 'Max Manager' },
            ],
          }),
        },
      })
      renderPage()
      expect(await screen.findByText(/Max Manager → nia@example.com/)).toHaveTextContent('emailed')
    })
  })

  describe('admin actions', () => {
    // A fake server that records what was sent and returns updated data.
    function fakeServer(responses = {}) {
      let data = pageData()
      const fetch = mockFetch({
        'GET /api/staff/10': () => ({ body: data }),
        'PATCH /api/staff/10': (url, options) => {
          const body = JSON.parse(options.body)
          if (responses.patch) return responses.patch
          data = { ...data, person: { ...data.person, ...(body.status && { status: body.status }), ...(body.phone && { phone: body.phone }) } }
          return { body: { person: data.person } }
        },
        'PUT /api/staff/10/tasks/2': { body: { ok: true } },
        'PUT /api/staff/10/supervisors': { body: { ok: true } },
        'POST /api/staff/10/notes': { status: 201, body: { note: {} } },
      })
      const sent = (method, path) =>
        fetch.mock.calls
          .filter(([url, options]) => url === path && options?.method === method)
          .map(([, options]) => JSON.parse(options.body))
      return { fetch, sent }
    }

    it('edits details', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await userEvent.type(screen.getByLabelText('Phone'), '555-0100')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await section('Details').findByText('555-0100')).toBeInTheDocument()
      expect(sent('PATCH', '/api/staff/10')[0]).toMatchObject({ fullName: 'Nia Newhire', phone: '555-0100', role: 'employee' })
    })

    it('keeps the form open and shows the error when saving fails', async () => {
      fakeServer({ patch: { status: 409, body: { error: 'Someone already uses that email address' } } })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Someone already uses that email address')
      expect(screen.getByLabelText('Full name')).toBeInTheDocument()
    })

    it('ticks a task', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('checkbox', { name: /Sign employee handbook/ }))
      expect(sent('PUT', '/api/staff/10/tasks/2')).toEqual([{ done: true }])
    })

    it('changes supervisors', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
      await userEvent.click(screen.getByRole('checkbox', { name: /Max Manager/ }))
      await userEvent.click(section('Supervisors').getByRole('button', { name: 'Save' }))

      expect(sent('PUT', '/api/staff/10/supervisors')).toEqual([{ supervisorIds: [3, 2] }])
    })

    it('adds a note', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.type(await screen.findByLabelText('New note'), 'Booked TB test for Friday')
      await userEvent.click(screen.getByRole('button', { name: 'Add note' }))
      expect(sent('POST', '/api/staff/10/notes')).toEqual([{ body: 'Booked TB test for Friday' }])
    })

    it('marks onboarding complete', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Mark onboarding complete' }))
      expect(sent('PATCH', '/api/staff/10')).toEqual([{ status: 'active' }])
      expect(await screen.findByText('Active')).toBeInTheDocument()
    })

    it('asks before archiving, and can be cancelled', async () => {
      const { sent } = fakeServer()
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: 'Archive' }))

      expect(screen.getByRole('alertdialog')).toHaveTextContent('Archive Nia Newhire?')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(sent('PATCH', '/api/staff/10')).toEqual([])

      await userEvent.click(screen.getByRole('button', { name: 'Archive' }))
      await userEvent.click(screen.getByRole('button', { name: 'Yes, archive' }))
      expect(sent('PATCH', '/api/staff/10')).toEqual([{ status: 'archived' }])
      expect(await screen.findByText(/can’t sign in and isn’t shown on the dashboard/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument()
    })
  })

  describe('onboarding packet', () => {
    it('shows which forms are signed, with a link to print them', async () => {
      mockFetch({ 'GET /api/staff/10': { body: pageData() } })
      renderPage()

      const card = within(await screen.findByRole('region', { name: 'Onboarding packet' }))
      const [application, handbook] = card.getAllByRole('listitem')
      expect(application).toHaveTextContent(/Signed Dec 3, 2026 by Nia Newhire \(typed signature\).*Emailed to the office/)
      expect(within(application).getByRole('link', { name: 'View / print' })).toHaveAttribute(
        'href',
        '/api/staff/10/signed-forms/7/file',
      )
      expect(handbook).toHaveTextContent('Not signed yet')
      expect(card.getByText('No link sent yet.')).toBeInTheDocument()
    })

    it('emails the onboarding link', async () => {
      const user = userEvent.setup()
      let data = pageData({ can: MANAGER_CAN })
      const fetch = mockFetch({
        'GET /api/staff/10': () => ({ body: data }),
        'POST /api/staff/10/packet': () => {
          data = {
            ...data,
            packet: {
              ...data.packet,
              lastLink: { created_at: '2026-12-03T18:00:00Z', expires_at: '2026-12-17T18:00:00Z', expired: false, sent_by_name: 'Max Manager' },
            },
          }
          return { status: 201, body: { status: 'sent', to: 'nia@example.com' } }
        },
      })
      renderPage()

      const card = within(await screen.findByRole('region', { name: 'Onboarding packet' }))
      await user.click(card.getByRole('button', { name: 'Email onboarding link' }))

      expect(await card.findByRole('status')).toHaveTextContent('Onboarding link emailed to nia@example.com.')
      expect(card.getByText(/Link sent .* by Max Manager · works until Dec 17, 2026/)).toBeInTheDocument()
      expect(card.getByRole('button', { name: 'Send a new link' })).toBeInTheDocument()
      expect(card.getByText(/The link sent before will stop working/)).toBeInTheDocument()
      expect(fetch.mock.calls.some(([url, o]) => url === '/api/staff/10/packet' && o?.method === 'POST')).toBe(true)
    })

    it('explains why the link cannot be sent without an email address', async () => {
      const noEmail = pageData()
      noEmail.person.email = null
      mockFetch({ 'GET /api/staff/10': { body: noEmail } })
      renderPage()

      const card = within(await screen.findByRole('region', { name: 'Onboarding packet' }))
      expect(card.getByRole('button', { name: 'Email onboarding link' })).toBeDisabled()
      expect(card.getByText('Add a personal email address under Details first.')).toBeInTheDocument()
    })

    it('shows supervisors the status only: no sending, no opening signed forms', async () => {
      mockFetch({ 'GET /api/staff/10': { body: pageData({ can: VIEW_ONLY, supervisorOptions: [] }) } })
      renderPage()

      const card = within(await screen.findByRole('region', { name: 'Onboarding packet' }))
      expect(card.getByText(/Signed Dec 3, 2026/)).toBeInTheDocument()
      expect(card.queryByRole('link', { name: 'View / print' })).toBeNull()
      expect(card.queryByRole('button')).toBeNull()
    })
  })
})
