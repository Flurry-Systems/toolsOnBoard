// Turns a signed form into a PDF for the person's file: their answers, the
// statement they agreed to, their signature, and a final "signature record"
// page showing when, where and on what device they signed.
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

const PAGE = { width: 612, height: 792 }; // US Letter, in points (1/72 inch)
const MARGIN = 54;
const TEXT_WIDTH = PAGE.width - MARGIN * 2;
const GREY = rgb(0.35, 0.35, 0.35);

// The built-in PDF fonts only know Western European letters (é, ñ, ü are fine).
// Swap typographic punctuation for plain versions and anything else for '?',
// so an unusual character can never stop a PDF from being made.
const REPLACEMENTS = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '\t': ' ' };
export function pdfSafe(text) {
  return [...String(text ?? '').replace(/\r\n?/g, '\n')]
    .map((ch) => {
      if (REPLACEMENTS[ch]) return REPLACEMENTS[ch];
      const code = ch.codePointAt(0);
      if (ch === '\n' || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return ch;
      return '?';
    })
    .join('');
}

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

// signature: { method: 'typed' | 'drawn', name, png (Buffer, drawn only) }
// record:    { signedAt (Date), timeZone, ipAddress, userAgent, consentText, handbookSha256 }
// Returns the PDF as a Buffer.
export async function buildSignedPdf({ organizationName, form, person, answers, signature, record }) {
  const doc = await PDFDocument.create();
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    script: await doc.embedFont(StandardFonts.TimesRomanItalic),
  };
  const w = new Writer(doc, fonts);

  doc.setTitle(pdfSafe(`${form.title} - ${person.full_name}`));
  doc.setAuthor(pdfSafe(signature.name));
  doc.setSubject(pdfSafe(`${form.key} ${form.version}`));
  doc.setCreator(pdfSafe(organizationName));
  doc.setCreationDate(record.signedAt);
  doc.setModificationDate(record.signedAt);

  // Heading
  w.text(organizationName, { size: 10, color: GREY, gapAfter: 2 });
  w.text(form.title, { font: fonts.bold, size: 18, gapAfter: 2 });
  w.text(`Form version ${form.version}`, { size: 9, color: GREY, gapAfter: 8 });
  w.rule();

  // Answers
  for (const field of form.fields) {
    w.text(field.label, { font: fonts.bold, size: 9, color: GREY, gapAfter: 1 });
    w.text(answers[field.name] || '(left blank)', { size: 11, gapAfter: 8 });
  }
  if (form.fields.length) w.rule();

  // What they agreed to, and their signature, kept together on one page.
  const SIGNATURE_BLOCK = 130;
  w.ensureRoom(w.wrap(form.acknowledgment, fonts.regular, 11).length * 11 * 1.3 + 16 + SIGNATURE_BLOCK);
  w.text(form.acknowledgment, { size: 11, gapAfter: 16 });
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
  w.text(`Signed electronically by ${signature.name} on ${localTime(record.signedAt, record.timeZone)}`, {
    size: 10,
  });

  // The signature record: the evidence of who signed, when, and how.
  w.newPage();
  w.text('Electronic signature record', { font: fonts.bold, size: 16, gapAfter: 10 });
  const rows = [
    ['Document', `${form.title} (version ${form.version})`],
    ['Agency', organizationName],
    ['Employee record', `${person.full_name} (#${person.id})`],
    ['Signed by', signature.name],
    ['Signature', signature.method === 'drawn' ? 'Drawn by hand on screen' : 'Typed name'],
    ['Signed at (UTC)', record.signedAt.toISOString()],
    ['Signed at (signer’s time)', `${localTime(record.signedAt, record.timeZone)} (${record.timeZone || 'time zone not reported'})`],
    ['IP address', record.ipAddress || 'Unknown'],
    ['Device / browser', record.userAgent || 'Unknown'],
    ['Agreed to sign electronically', `Yes (ticked a checkbox): "${record.consentText}"`],
  ];
  if (record.handbookSha256) rows.push(['Handbook file fingerprint (SHA-256)', record.handbookSha256]);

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
