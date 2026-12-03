import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { checkAnswers, findForm, FORMS } from '../services/forms.js';
import { buildSignedPdf, pdfSafe } from '../services/signedPdf.js';

describe('form definitions', () => {
  // The agency's rule: SSN, bank details and W-4 data are never collected here.
  it('never ask for SSN, bank details or W-4 data', () => {
    const forbidden = /\b(ssn|social security|routing|account number|bank|w-?4|withholding|allowances?)\b/i;
    for (const form of FORMS) {
      for (const field of form.fields) {
        assert.ok(!forbidden.test(`${field.name} ${field.label}`), `${form.key} asks for "${field.label}"`);
      }
    }
  });

  it('have unique keys and field names, and say how they go to the office', () => {
    assert.equal(new Set(FORMS.map((f) => f.key)).size, FORMS.length);
    for (const form of FORMS) {
      assert.equal(new Set(form.fields.map((f) => f.name)).size, form.fields.length);
      assert.ok(['link', 'attachment'].includes(form.officeEmail), form.key);
      assert.ok(form.version && form.acknowledgment, form.key);
    }
  });

  it('send the application as a link, since it holds personal details', () => {
    assert.equal(findForm('application').officeEmail, 'link');
  });
});

describe('checkAnswers', () => {
  const form = {
    fields: [
      { name: 'name', type: 'text', required: true },
      { name: 'nickname', type: 'text' },
      { name: 'zip', type: 'text', maxLength: 5 },
      { name: 'adult', type: 'choice', options: ['Yes', 'No'], required: true },
    ],
  };

  it('trims answers, fills in blanks and drops unknown fields', () => {
    assert.deepEqual(checkAnswers(form, { name: '  Nia ', adult: 'Yes', ssn: '123-45-6789' }), {
      answers: { name: 'Nia', nickname: '', zip: '', adult: 'Yes' },
    });
  });

  it('reports every problem at once', () => {
    assert.deepEqual(checkAnswers(form, { name: 42, zip: '123456', adult: 'yes' }), {
      errors: { name: 'This is required', zip: 'This is too long', adult: 'Choose one of the options' },
    });
  });

  it('copes with no answers at all', () => {
    assert.deepEqual(checkAnswers(form, null).errors, { name: 'This is required', adult: 'This is required' });
  });
});

describe('signed PDF', () => {
  it('replaces characters the PDF fonts cannot draw instead of failing', () => {
    assert.equal(pdfSafe('“José” – Zoë’s 👍 名'), '"José" - Zoë\'s ? ?');
    assert.equal(pdfSafe('line 1\r\nline 2'), 'line 1\nline 2');
  });

  it('builds a PDF from unusual answers: emoji, long words, many lines', async () => {
    const form = { ...findForm('application') };
    const answers = Object.fromEntries(form.fields.map((f) => [f.name, '']));
    answers.legal_name = 'Nguyễn Thị 🌸';
    answers.experience = `${'x'.repeat(400)}\n${'Lots of lines\n'.repeat(80)}`;

    const pdf = await buildSignedPdf({
      organizationName: 'World of Hope',
      form,
      person: { id: 7, full_name: 'Nguyễn Thị' },
      answers,
      signature: { method: 'typed', name: 'Nguyễn Thị', png: null },
      record: {
        signedAt: new Date('2026-12-03T22:15:00Z'),
        timeZone: 'America/Los_Angeles',
        ipAddress: '203.0.113.9',
        userAgent: 'Mozilla/5.0',
        consentText: 'I agree.',
        handbookSha256: null,
      },
    });

    const doc = await PDFDocument.load(pdf);
    assert.ok(doc.getPageCount() >= 3, 'long answers flow onto more pages');
    assert.equal(doc.getAuthor(), 'Nguy?n Th?');
  });
});
