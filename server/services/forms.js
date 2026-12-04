// The forms a new hire fills out and e-signs through their private link.
//
// To change a form's questions or wording, edit it here AND bump its
// `version`, so every signed copy records exactly which wording was signed.
//
// officeEmail: how the signed PDF goes to the office inbox
//   'link'       - a link to print it from (for forms with personal details)
//   'attachment' - the PDF attached to the email
//
// Rule: no form may ask for SSN, bank details or W-4 data. A test enforces it.

import { APPLICATION_CERTIFICATION, APPLICATION_FIELDS, APPLICATION_INTRO } from './applicationForm.js';
import { APPLICATION_LAYOUT, LAYOUT_NAME, PAGE_COUNT, SIGNING_PLACES } from './applicationLayout.js';

export const CONSENT_TEXT =
  'I agree to sign this form electronically. I understand my electronic signature is legally the same as ' +
  'signing on paper, that I can ask for a paper copy instead, and that a copy of what I sign will be kept ' +
  'in my employee file.';

export const FORMS = [
  {
    key: 'application',
    version: '2026-12-paychex-11-21',
    title: 'Employment Application',
    intro: APPLICATION_INTRO,
    officeEmail: 'link',
    // When the agency has added its blank application as
    // form-files/org-<id>/employment-application.pdf, the answers are written
    // onto it (see applicationLayout.js). Otherwise a plain PDF is made.
    template: {
      file: 'employment-application.pdf',
      name: LAYOUT_NAME,
      pageCount: PAGE_COUNT,
      layout: APPLICATION_LAYOUT,
      places: SIGNING_PLACES,
    },
    fields: APPLICATION_FIELDS,
    acknowledgment: APPLICATION_CERTIFICATION,
    // Printed on the signature record for the office.
    recordNotes: (answers) =>
      answers.minor_work_certificate && answers.minor_work_certificate !== 'N/A'
        ? ['The applicant is under 18: a parent or legal guardian must sign page 4 of the printed copy.']
        : [],
  },
  {
    key: 'handbook_ack',
    version: '2026-12-draft',
    title: 'Employee Handbook Acknowledgment',
    intro: 'Please read the Employee Handbook, then sign below to confirm.',
    officeEmail: 'attachment',
    showsHandbook: true,
    fields: [],
    // PLACEHOLDER wording until the agency's own acknowledgment is added.
    acknowledgment:
      'I have received and read the Employee Handbook. I understand it is my responsibility to follow the ' +
      'policies in it, and to ask my supervisor if I have questions. I understand the handbook is not a ' +
      'contract of employment and that the agency may change its policies at any time.',
  },
];

export function findForm(key) {
  return FORMS.find((form) => form.key === key) ?? null;
}

const LIMITS = { text: 200, email: 200, tel: 30, date: 10, textarea: 3000, choice: 20, checkbox: 3 };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Checks a form's answers. Returns { answers } with every field present (blank
// optional ones as ''), or { errors: { field: message } }. Unknown fields are dropped.
export function checkAnswers(form, input) {
  const source = input && typeof input === 'object' ? input : {};
  const answers = {};
  const errors = {};

  for (const field of form.fields) {
    const raw = source[field.name];
    if (field.type === 'checkbox') {
      // A tick box: ticked is 'Yes', anything else is unticked.
      answers[field.name] = raw === true || raw === 'Yes' ? 'Yes' : '';
      continue;
    }
    const value = typeof raw === 'string' ? raw.trim() : '';
    answers[field.name] = value;

    if (!value) {
      if (field.required) errors[field.name] = 'This is required';
      continue;
    }
    if (value.length > (field.maxLength ?? LIMITS[field.type])) {
      errors[field.name] = 'This is too long';
    } else if (field.type === 'email' && !EMAIL_PATTERN.test(value)) {
      errors[field.name] = 'Enter a valid email address';
    } else if (field.type === 'date' && (!DATE_PATTERN.test(value) || Number.isNaN(Date.parse(value)))) {
      errors[field.name] = 'Enter a valid date';
    } else if (field.type === 'choice' && !field.options.includes(value)) {
      errors[field.name] = 'Choose one of the options';
    }
  }

  return Object.keys(errors).length ? { errors } : { answers };
}

// What the signing page needs to show a form (no server-only details).
export function publicForm(form) {
  const { key, version, title, intro, fields, acknowledgment, showsHandbook = false } = form;
  // intro and acknowledgment may have several paragraphs, separated by blank lines.
  return { key, version, title, intro, fields, acknowledgment, showsHandbook };
}
