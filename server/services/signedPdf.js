// Turns a signed form into a PDF for the person's file: their answers, the
// statement they agreed to, their signature, and a final "signature record"
// page showing when, where and on what device they signed.
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { fillAnswers, fillSignature } from './fillTemplate.js';
import { pdfSafe } from './pdfText.js';

const PAGE = { width: 612, height: 792 }; // US Letter, in points (1/72 inch)
const MARGIN = 54;
const TEXT_WIDTH = PAGE.width - MARGIN * 2;
const GREY = rgb(0.35, 0.35, 0.35);

// pdfSafe lives in pdfText.js (shared with fillTemplate.js); re-exported for tests.
export { pdfSafe };

// Formats a moment the way the signer saw it, e.g. "Dec 3, 2026, 2:15:09 PM PST".
function localTime(date, timeZone) {
  return date.toLocaleString('en-US', {
    timeZone: timeZone || 'UTC',
    dateStyle: 'medium',
    timeStyle: 'long',
  });
}

// Writes text top to bottom, starting a new page when this one is full.
class Writer {
  constructor(doc, fonts) {
    this.doc = doc;
    this.fonts = fonts;
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
  }

  ensureRoom(height) {
    if (this.y - height < MARGIN) this.newPage();
  }

  // Splits text into lines that fit the width, keeping the writer's line breaks.
  wrap(text, font, size, width = TEXT_WIDTH) {
    const lines = [];
    for (const paragraph of pdfSafe(text).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/ +/)) {
        const attempt = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(attempt, size) <= width) {
          line = attempt;
          continue;
        }
        if (line) lines.push(line);
        // A single word wider than the page (e.g. a long URL) is cut into pieces.
        line = word;
        while (font.widthOfTextAtSize(line, size) > width) {
          let cut = line.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      lines.push(line);
    }
    return lines;
  }

  text(text, { font = this.fonts.regular, size = 11, color = rgb(0, 0, 0), gapAfter = 4 } = {}) {
    const lineHeight = size * 1.3;
    for (const line of this.wrap(text, font, size)) {
      this.ensureRoom(lineHeight);
      this.y -= lineHeight;
      this.page.drawText(line, { x: MARGIN, y: this.y + size * 0.25, size, font, color });
    }
    this.y -= gapAfter;
  }

  space(points) {
    this.y -= points;
  }

  rule() {
    this.ensureRoom(10);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE.width - MARGIN, y: this.y },
      thickness: 0.5,
      color: GREY,
    });
    this.y -= 10;
  }
}

// The agency's blank form, if this form has one and the file looks right
// (same number of pages as the layout expects). Otherwise null.
async function loadTemplate(form, templatePdf) {
  if (!form.template || !templatePdf) return null;
  const doc = await PDFDocument.load(templatePdf);
  if (doc.getPageCount() !== form.template.pageCount) {
    console.warn(
      `The ${form.title} template has ${doc.getPageCount()} pages, not ${form.template.pageCount}; using the plain layout.`,
    );
    return null;
  }
  return doc;
}

// The plain layout: question, answer, question, answer..., then the
// statement and signature.
async function writePlainForm(doc, fonts, { organizationName, form, answers, signature, record }) {
  const w = new Writer(doc, fonts);
  w.text(organizationName, { size: 10, color: GREY, gapAfter: 2 });
  w.text(form.title, { font: fonts.bold, size: 18, gapAfter: 2 });
  w.text(`Form version ${form.version}`, { size: 9, color: GREY, gapAfter: 8 });
  w.rule();

  for (const field of form.fields) {
    w.text(field.label, { font: fonts.bold, size: 9, color: GREY, gapAfter: 1 });
    w.text(answers[field.name] || '(left blank)', { size: 11, gapAfter: 8 });
  }
  if (form.fields.length) w.rule();

  // The statement and the signature, kept together where they fit on one page.
  const SIGNATURE_BLOCK = 130;
  w.ensureRoom(Math.min(w.wrap(form.acknowledgment, fonts.regular, 11).length * 11 * 1.3 + 16 + SIGNATURE_BLOCK, 600));
  w.text(form.acknowledgment, { size: 11, gapAfter: 16 });
  w.ensureRoom(SIGNATURE_BLOCK);
  w.text('Signature', { font: fonts.bold, size: 9, color: GREY, gapAfter: 4 });
  if (signature.method === 'drawn') {
    const image = await doc.embedPng(signature.png);
    const { width, height } = image.scaleToFit(240, 70);
    w.y -= height;
    w.page.drawImage(image, { x: MARGIN, y: w.y, width, height });
    w.space(4);
  } else {
    w.text(signature.name, { font: fonts.script, size: 26, gapAfter: 2 });
  }
  w.rule();
  w.text(`Signed electronically by ${signature.name} on ${localTime(record.signedAt, record.timeZone)}`, { size: 10 });
}

// signature:   { method: 'typed' | 'drawn', name, png (Buffer, drawn only) }
// record:      { signedAt (Date), timeZone, ipAddress, userAgent, consentText,
//                sourceFiles: [{ label, sha256 }], notes: [text] }
// templatePdf: the agency's blank form (Buffer), for forms that have a layout
// Returns the PDF as a Buffer.
export async function buildSignedPdf({ organizationName, form, person, answers, signature, record, templatePdf = null }) {
  const template = await loadTemplate(form, templatePdf);
  const doc = template ?? (await PDFDocument.create());
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    script: await doc.embedFont(StandardFonts.TimesRomanItalic),
  };

  doc.setTitle(pdfSafe(`${form.title} - ${person.full_name}`));
  doc.setAuthor(pdfSafe(signature.name));
  doc.setSubject(pdfSafe(`${form.key} ${form.version}`));
  doc.setCreator(pdfSafe(organizationName));
  doc.setProducer(pdfSafe(organizationName));
  doc.setCreationDate(record.signedAt);
  doc.setModificationDate(record.signedAt);

  if (template) {
    // Answers and signature written onto the agency's own form.
    const pages = doc.getPages();
    const overflow = fillAnswers(pages, fonts, form.fields, form.template.layout, answers);
    await fillSignature(doc, pages, fonts, form.template.places, signature, record);

    if (overflow.length) {
      const w = new Writer(doc, fonts);
      w.text(`${form.title}: continuation page`, { font: fonts.bold, size: 16, gapAfter: 4 });
      w.text(`Answers by ${person.full_name} that did not fit on the form.`, { size: 10, color: GREY, gapAfter: 10 });
      for (const { label, value } of overflow) {
        w.text(label, { font: fonts.bold, size: 9, color: GREY, gapAfter: 1 });
        w.text(value, { size: 11, gapAfter: 8 });
      }
    }
  } else {
    await writePlainForm(doc, fonts, { organizationName, form, answers, signature, record });
  }

  // The signature record: the evidence of who signed, when, and how.
  const w = new Writer(doc, fonts);
  w.text('Electronic signature record', { font: fonts.bold, size: 16, gapAfter: 10 });
  const rows = [
    ['Document', `${form.title} (version ${form.version})`],
    ...(template ? [['Printed on', `${form.template.name}: the agency's own form, filled in by the app`]] : []),
    ['Agency', organizationName],
    ['Employee record', `${person.full_name} (#${person.id})`],
    ['Signed by', signature.name],
    ['Signature', signature.method === 'drawn' ? 'Drawn by hand on screen' : 'Typed name'],
    ['Signed at (UTC)', record.signedAt.toISOString()],
    ['Signed at (signer’s time)', `${localTime(record.signedAt, record.timeZone)} (${record.timeZone || 'time zone not reported'})`],
    ['IP address', record.ipAddress || 'Unknown'],
    ['Device / browser', record.userAgent || 'Unknown'],
    ['Agreed to sign electronically', `Yes (ticked a checkbox): "${record.consentText}"`],
    ...(record.sourceFiles ?? []).map(({ label, sha256 }) => [`${label} fingerprint (SHA-256)`, sha256]),
    ...(record.notes ?? []).map((note) => ['Note for the office', note]),
  ];
  for (const [label, value] of rows) {
    w.text(label, { font: fonts.bold, size: 9, color: GREY, gapAfter: 1 });
    w.text(value, { size: 10, gapAfter: 7 });
  }
  w.space(6);
  w.text(
    'The app keeps a SHA-256 fingerprint of this PDF, taken when it was signed. ' +
      'If the file is ever changed, its fingerprint will no longer match.',
    { size: 9, color: GREY },
  );

  return Buffer.from(await doc.save());
}
