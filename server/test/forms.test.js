import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { APPLICATION_LAYOUT, SIGNING_PLACES } from '../services/applicationLayout.js';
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

describe('application layout', () => {
  const application = findForm('application');

  it('has a place on the paper form for every question, and no places for questions that do not exist', () => {
    const fieldNames = application.fields.map((f) => f.name).sort();
    assert.deepEqual(Object.keys(APPLICATION_LAYOUT).sort(), fieldNames);
  });

  it('has a tick box for every option of every multiple-choice question', () => {
    for (const field of application.fields.filter((f) => f.type === 'choice')) {
      const place = APPLICATION_LAYOUT[field.name];
      if (place.kind !== 'boxes') continue; // e.g. education's Y/N is written in a table cell
      assert.deepEqual(Object.keys(place.boxes).sort(), [...field.options].sort(), field.name);
    }
  });

  it('keeps every place on a US Letter page, with room to write', () => {
    const points = (place) => [
      ...(place.x !== undefined ? [[place.x, place.y ?? place.top], [place.maxX, place.y ?? place.bottom]] : []),
      ...(place.lines ?? []).flatMap((l) => [[l.x, l.y], [l.maxX, l.y]]),
      ...Object.values(place.boxes ?? {}),
      ...['area', 'number', 'prefix', 'line'].flatMap((k) => (place[k] ? [[place[k][0], place.y], [place[k][1], place.y]] : [])),
      ...(place.parts ?? []).flatMap(([x, maxX]) => [[x, place.y], [maxX, place.y]]),
    ];
    for (const [name, place] of Object.entries({ ...APPLICATION_LAYOUT, ...SIGNING_PLACES })) {
      assert.ok(place.page >= 0 && place.page <= 3, name);
      for (const [x, y] of points(place)) {
        assert.ok(x >= 0 && x <= 612 && y >= 0 && y <= 792, `${name} is off the page`);
      }
      if (place.x !== undefined) assert.ok(place.maxX > place.x, `${name} has no room`);
    }
  });

  it('asks for no criminal history (California Fair Chance Act)', () => {
    for (const field of application.fields) {
      assert.ok(!/convict|arrest|criminal|felony|misdemeanor/i.test(field.label), field.label);
    }
  });

  it('tells the office when a parent or guardian must also sign', () => {
    assert.deepEqual(application.recordNotes({ minor_work_certificate: 'N/A' }), []);
    assert.match(application.recordNotes({ minor_work_certificate: 'Yes' })[0], /parent or legal guardian must sign/);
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

  it('treats a tick box as ticked ("Yes") or not ("")', () => {
    const withBox = { fields: [{ name: 'waive', type: 'checkbox' }] };
    assert.deepEqual(checkAnswers(withBox, { waive: true }).answers, { waive: 'Yes' });
    assert.deepEqual(checkAnswers(withBox, { waive: 'Yes' }).answers, { waive: 'Yes' });
    assert.deepEqual(checkAnswers(withBox, { waive: 'yes please' }).answers, { waive: '' });
    assert.deepEqual(checkAnswers(withBox, {}).answers, { waive: '' });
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
    answers.applicant_name = 'Nguyễn Thị 🌸';
    answers.skills = `${'x'.repeat(400)}\n${'Lots of lines\n'.repeat(80)}`;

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
