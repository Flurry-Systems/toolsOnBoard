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

const YES_NO = ['Yes', 'No'];

export const CONSENT_TEXT =
  'I agree to sign this form electronically. I understand my electronic signature is legally the same as ' +
  'signing on paper, that I can ask for a paper copy instead, and that a copy of what I sign will be kept ' +
  'in my employee file.';

export const FORMS = [
  {
    key: 'application',
    version: '2026-12-draft',
    title: 'Employment Application',
    intro: 'Tell us about yourself. Fields marked "optional" can be left blank.',
    officeEmail: 'link',
    // PLACEHOLDER questions until the agency's own application is added.
    // Deliberately absent: SSN, date of birth, and criminal history (California's
    // Fair Chance Act bars asking about convictions before a job offer).
    fields: [
      { name: 'legal_name', label: 'Full legal name', type: 'text', required: true },
      { name: 'other_names', label: 'Other names you have used', type: 'text' },
      { name: 'street', label: 'Street address', type: 'text', required: true },
      { name: 'city', label: 'City', type: 'text', required: true },
      { name: 'state', label: 'State', type: 'text', required: true, maxLength: 30 },
      { name: 'zip', label: 'ZIP code', type: 'text', required: true, maxLength: 10 },
      { name: 'phone', label: 'Phone', type: 'tel', required: true, maxLength: 30 },
      { name: 'email', label: 'Personal email', type: 'email', required: true },
      { name: 'position', label: 'Position applied for', type: 'text', required: true },
      { name: 'available_from', label: 'Date you can start', type: 'date', required: true },
      { name: 'over_18', label: 'Are you 18 or older?', type: 'choice', options: YES_NO, required: true },
      {
        name: 'work_authorized',
        label: 'Are you legally allowed to work in the United States?',
        type: 'choice',
        options: YES_NO,
        required: true,
      },
      {
        name: 'drivers_license',
        label: "Do you have a valid driver's license and car insurance?",
        type: 'choice',
        options: YES_NO,
        required: true,
      },
      { name: 'experience', label: 'Work experience (employer, job title, dates)', type: 'textarea', required: true },
      { name: 'references', label: 'References (name, relationship, phone)', type: 'textarea' },
    ],
    acknowledgment:
      'I certify that the information in this application is true and complete. I understand that false or ' +
      'missing information may be grounds for not hiring me, or for ending my employment.',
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

const LIMITS = { text: 200, email: 200, tel: 30, date: 10, textarea: 3000, choice: 20 };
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
  return { key, version, title, intro, fields, acknowledgment, showsHandbook };
}
