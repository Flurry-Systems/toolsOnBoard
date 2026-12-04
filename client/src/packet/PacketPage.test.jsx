import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import { mockFetch } from '../test/mockFetch.js'
import PacketPage from './PacketPage.jsx'

const TOKEN = 'abc123'
const URL = `/api/packet/${TOKEN}`

const APPLICATION = {
  key: 'application',
  title: 'Employment Application',
  intro: 'Tell us about yourself.',
  acknowledgment: 'I certify that the information in this application is true.',
  showsHandbook: false,
  fields: [
    { name: 'legal_name', label: 'Full legal name', type: 'text', required: true },
    { name: 'email', label: 'Personal email', type: 'email', required: true },
    { name: 'over_18', label: 'Are you 18 or older?', type: 'choice', options: ['Yes', 'No'], required: true },
    { name: 'references', label: 'References', type: 'textarea' },
  ],
}
const HANDBOOK = {
  key: 'handbook_ack',
  title: 'Employee Handbook Acknowledgment',
  intro: 'Please read the Employee Handbook, then sign below.',
  acknowledgment: 'I have received and read the Employee Handbook.',
  showsHandbook: true,
  fields: [],
}

const BRANDING = {
  organizationId: 4,
  displayName: 'World of Hope',
  color: '#0f766e',
  onColor: '#ffffff',
  accentText: '#0f766e',
  logoUrl: null,
  showPoweredBy: true,
}

function packet({ signed = {}, handbookAvailable = true, branding = BRANDING } = {}) {
  return {
    person: { full_name: 'Nia Newhire', first_name: 'Nia' },
    organization: 'World of Hope',
    branding,
    contact: { name: 'Krystle Manager', email: 'krystle@worldofhope.test' },
    consentText: 'I agree to sign this form electronically.',
    handbookAvailable,
    forms: [APPLICATION, HANDBOOK].map((form) => ({ ...form, signed_at: signed[form.key] ?? null })),
  }
}

function renderPacket() {
  return render(
    <MemoryRouter initialEntries={[`/packet/${TOKEN}`]}>
      <Routes>
        <Route path="/packet/:token" element={<PacketPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function sentBody(fetch, path) {
  const call = fetch.mock.calls.find(([url, options]) => url === path && options?.method === 'POST')
  return call && JSON.parse(call[1].body)
}

describe('PacketPage', () => {
  it('welcomes the new hire and lists the forms to sign', async () => {
    mockFetch({ [`GET ${URL}`]: { body: packet({ signed: { application: '2026-12-03T18:00:00Z' } }) } })
    renderPacket()

    expect(await screen.findByRole('heading', { name: 'Welcome, Nia!' })).toBeInTheDocument()
    // The agency's branding: its name at the top (no logo yet), its colour, the footer.
    expect(screen.getByText('World of Hope', { selector: '.brand-name' })).toBeInTheDocument()
    expect(screen.getByText('Powered by Flurry Systems')).toBeInTheDocument()
    expect(document.title).toBe('World of Hope')
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent(/Employment Application.*Signed/)
    expect(within(items[0]).queryByRole('button')).toBeNull()
    expect(within(items[1]).getByRole('button', { name: 'Fill out and sign' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'krystle@worldofhope.test' })).toHaveAttribute('href', 'mailto:krystle@worldofhope.test')
  })

  it('says when everything is done', async () => {
    mockFetch({ [`GET ${URL}`]: { body: packet({ signed: { application: '2026-12-03T18:00:00Z', handbook_ack: '2026-12-03T18:05:00Z' } }) } })
    renderPacket()
    expect(await screen.findByText(/You’re all done/)).toBeInTheDocument()
  })

  it('explains a link that no longer works', async () => {
    mockFetch({ [`GET ${URL}`]: { status: 404, body: { error: "This link doesn't work any more." } } })
    renderPacket()
    expect(await screen.findByRole('heading', { name: 'This link isn’t working' })).toBeInTheDocument()
    expect(screen.getByText("This link doesn't work any more.")).toBeInTheDocument()
  })

  it('signs the handbook acknowledgment with a typed name', async () => {
    const user = userEvent.setup()
    let signed = {}
    const fetch = mockFetch({
      [`GET ${URL}`]: () => ({ body: packet({ signed }) }),
      [`POST ${URL}/forms/handbook_ack`]: () => {
        signed = { handbook_ack: '2026-12-03T18:05:00Z' }
        return { status: 201, body: { signedAt: signed.handbook_ack } }
      },
    })
    renderPacket()

    const items = await screen.findAllByRole('listitem')
    await user.click(within(items[1]).getByRole('button', { name: 'Fill out and sign' }))

    const form = screen.getByRole('form', { name: 'Employee Handbook Acknowledgment' })
    expect(within(form).getByRole('link', { name: /Open the Employee Handbook/ })).toHaveAttribute('href', `${URL}/handbook`)
    expect(within(form).getByText('I have received and read the Employee Handbook.')).toBeInTheDocument()

    const submit = within(form).getByRole('button', { name: 'Sign and submit' })
    await user.type(within(form).getByLabelText('Your full name'), 'Nia Newhire')
    expect(within(form).getByLabelText('Signature preview')).toHaveTextContent('Nia Newhire')
    expect(submit).toBeDisabled() // not until they agree to sign electronically
    await user.click(within(form).getByRole('checkbox', { name: /I agree to sign this form electronically/ }))
    await user.click(submit)

    expect(await screen.findByRole('status')).toHaveTextContent('Thank you! Your Employee Handbook Acknowledgment is signed.')
    const body = sentBody(fetch, `${URL}/forms/handbook_ack`)
    expect(body).toMatchObject({ answers: {}, consent: true, signature: { method: 'typed', name: 'Nia Newhire' } })
    expect(body.timeZone).toBeTruthy()
  })

  it('tells them the handbook will be handed to them when it is not online yet', async () => {
    const user = userEvent.setup()
    mockFetch({ [`GET ${URL}`]: { body: packet({ handbookAvailable: false }) } })
    renderPacket()
    const items = await screen.findAllByRole('listitem')
    await user.click(within(items[1]).getByRole('button', { name: 'Fill out and sign' }))
    expect(screen.getByText(/Your manager will give you a copy of the handbook/)).toBeInTheDocument()
  })

  it('sends the application answers and shows problems next to each field', async () => {
    const user = userEvent.setup()
    const fetch = mockFetch({
      [`GET ${URL}`]: { body: packet() },
      [`POST ${URL}/forms/application`]: {
        status: 400,
        body: { error: 'Please fix the answers marked below', fields: { email: 'Enter a valid email address' } },
      },
    })
    renderPacket()

    const items = await screen.findAllByRole('listitem')
    await user.click(within(items[0]).getByRole('button', { name: 'Fill out and sign' }))
    const form = screen.getByRole('form', { name: 'Employment Application' })

    await user.type(within(form).getByLabelText(/Full legal name/), 'Nia Grace Newhire')
    await user.type(within(form).getByLabelText(/Personal email/), 'nia@')
    await user.click(within(form).getByRole('radio', { name: 'Yes' }))
    expect(within(form).getByLabelText(/References/)).toBeInTheDocument()
    expect(within(form).getByText('(optional)')).toBeInTheDocument()
    await user.type(within(form).getByLabelText('Your full name'), 'Nia Newhire')
    await user.click(within(form).getByRole('checkbox', { name: /I agree/ }))
    await user.click(within(form).getByRole('button', { name: 'Sign and submit' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('Please fix the answers marked below')
    expect(within(form).getByLabelText(/Personal email/)).toHaveAttribute('aria-invalid', 'true')
    expect(within(form).getByText('Enter a valid email address')).toBeInTheDocument()
    expect(sentBody(fetch, `${URL}/forms/application`).answers).toEqual({
      legal_name: 'Nia Grace Newhire',
      email: 'nia@',
      over_18: 'Yes',
      references: '',
    })
  })

  it('asks for a drawing before sending a drawn signature', async () => {
    const user = userEvent.setup()
    const fetch = mockFetch({ [`GET ${URL}`]: { body: packet() } })
    renderPacket()

    const items = await screen.findAllByRole('listitem')
    await user.click(within(items[1]).getByRole('button', { name: 'Fill out and sign' }))
    const form = screen.getByRole('form', { name: 'Employee Handbook Acknowledgment' })
    await user.click(within(form).getByRole('radio', { name: 'Draw my signature' }))
    expect(within(form).getByLabelText(/Signature box/)).toBeInTheDocument()
    await user.type(within(form).getByLabelText('Your full name'), 'Nia Newhire')
    await user.click(within(form).getByRole('checkbox', { name: /I agree/ }))
    await user.click(within(form).getByRole('button', { name: 'Sign and submit' }))

    expect(within(form).getByRole('alert')).toHaveTextContent('Draw your signature in the box')
    expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0)
  })

  it('shows the logo, and no "Powered by" line when the agency turns it off', async () => {
    mockFetch({
      [`GET ${URL}`]: { body: packet({ branding: { ...BRANDING, logoUrl: '/api/branding/logo/4?v=1', showPoweredBy: false } }) },
    })
    renderPacket()
    expect(await screen.findByRole('img', { name: 'World of Hope' })).toHaveAttribute('src', '/api/branding/logo/4?v=1')
    expect(screen.queryByText('Powered by Flurry Systems')).toBeNull()
  })

  it('groups questions under headings, shows hints, and sends tick boxes as Yes or blank', async () => {
    const user = userEvent.setup()
    const form = {
      ...APPLICATION,
      intro: 'Please answer all questions.\n\nTHIS APPLICATION FOR EMPLOYMENT IS NOT AN EMPLOYMENT CONTRACT.',
      acknowledgment: 'I certify this is true.\n\nThis company is an at-will employer.',
      fields: [
        { name: 'applicant_name', label: 'Applicant name (your full legal name)', type: 'text', required: true, section: 'About you' },
        {
          name: 'work_eligible',
          label: 'Can you prove you are eligible to work in the U.S.?',
          hint: 'Everyone hired fills out Form I-9.',
          type: 'choice',
          options: ['Yes', 'No'],
          required: true,
          section: 'Work and availability',
        },
        { name: 'waive_public_records', label: 'I waive my right to the disclosure', type: 'checkbox', section: 'Disclosure' },
      ],
    }
    const fetch = mockFetch({
      [`GET ${URL}`]: { body: { ...packet(), forms: [{ ...form, signed_at: null }] } },
      [`POST ${URL}/forms/application`]: { status: 201, body: { signedAt: '2026-12-03T18:00:00Z' } },
    })
    renderPacket()

    await user.click(await screen.findByRole('button', { name: 'Fill out and sign' }))
    const signForm = screen.getByRole('form', { name: 'Employment Application' })

    expect(within(signForm).getByText('THIS APPLICATION FOR EMPLOYMENT IS NOT AN EMPLOYMENT CONTRACT.')).toBeInTheDocument()
    expect(within(signForm).getByRole('region', { name: 'About you' })).toHaveTextContent('Applicant name')
    expect(within(signForm).getByRole('region', { name: 'Work and availability' })).toHaveTextContent('Everyone hired fills out Form I-9.')
    // The statement being signed, paragraph by paragraph.
    const statement = within(signForm).getByLabelText('Statement you are signing')
    expect(statement.querySelectorAll('p')).toHaveLength(2)

    await user.type(within(signForm).getByLabelText(/Applicant name/), 'Nia Newhire')
    await user.click(within(signForm).getByRole('radio', { name: 'Yes' }))
    await user.click(within(signForm).getByRole('checkbox', { name: /I waive my right/ }))
    await user.type(within(signForm).getByLabelText('Your full name'), 'Nia Newhire')
    await user.click(within(signForm).getByRole('checkbox', { name: /I agree/ }))
    await user.click(within(signForm).getByRole('button', { name: 'Sign and submit' }))

    await screen.findByRole('status')
    expect(sentBody(fetch, `${URL}/forms/application`).answers).toEqual({
      applicant_name: 'Nia Newhire',
      work_eligible: 'Yes',
      waive_public_records: 'Yes',
    })
  })
})
