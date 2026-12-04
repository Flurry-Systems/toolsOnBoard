// Writes a signed form's answers onto the agency's own blank PDF (for example
// the paper Employment Application), using the positions in a layout such as
// applicationLayout.js.
//
// An answer that doesn't fit its blank, even in small print, is never cut
// short: the blank says "See continuation page" and the full answer is listed
// on an extra page (see buildSignedPdf).
import { rgb } from 'pdf-lib';
import { pdfSafe } from './pdfText.js';

const INK = rgb(0.05, 0.1, 0.45); // dark blue, so filled-in answers stand out from the printed form
const SEE_MORE = 'See continuation page';

// The largest size (from max down to min) at which text fits the width, or null.
function fitSize(font, text, width, max, min) {
  for (let size = max; size >= min; size -= 0.5) {
    if (font.widthOfTextAtSize(text, size) <= width) return size;
  }
  return null;
}

// Fills lines of the given widths with the text's words, in order. Returns the
// lines, or null if the text needs more lines than there are.
function wrapInto(text, font, size, widths) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/ +/).filter(Boolean)) {
      const attempt = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(attempt, size) <= widths[lines.length]) {
        line = attempt;
      } else {
        if (!line) return null; // one word wider than the whole line
        lines.push(line);
        if (lines.length >= widths.length) return null;
        line = word;
        if (font.widthOfTextAtSize(line, size) > widths[lines.length]) return null;
      }
    }
    lines.push(line);
    if (lines.length > widths.length) return null;
  }
  return lines;
}

// '2026-12-03' -> ['12', '03', '2026']
function dateParts(iso) {
  const [year, month, day] = iso.split('-');
  return [month, day, year];
}

// The moment of signing as ['MM', 'DD', 'YYYY'] in the signer's own time zone.
export function signedDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return [get('month'), get('day'), get('year')];
}

// Writes one line of text into a blank. Returns false if it can't fit.
function writeLine(page, font, text, x, maxX, y, { max = 10, min = 6.5 } = {}) {
  const size = fitSize(font, text, maxX - x, max, min);
  if (!size) return false;
  page.drawText(text, { x, y: y + 2.5, size, font, color: INK });
  return true;
}

// Writes one answer at its place. Returns false if it didn't fit.
function writeAnswer(pages, fonts, place, value, field) {
  const page = pages[place.page];
  const { regular, bold } = fonts;

  switch (place.kind) {
    case 'line': {
      const text = field?.type === 'date' ? dateParts(value).join('/') : value.replace(/\s*\n\s*/g, ' ');
      return writeLine(page, regular, text, place.x, place.maxX, place.y);
    }

    case 'lines': {
      const widths = place.lines.map((l) => l.maxX - l.x);
      for (const size of [9.5, 8.5, 7.5]) {
        const lines = wrapInto(value, regular, size, widths);
        if (!lines) continue;
        lines.forEach((text, i) => {
          const { x, y } = place.lines[i];
          page.drawText(text, { x, y: y + 2.5, size, font: regular, color: INK });
        });
        return true;
      }
      return false;
    }

    case 'cell': {
      const width = place.maxX - place.x;
      for (const size of [8.5, 7.5, 6.5]) {
        const lineHeight = size * 1.15;
        const capacity = Math.floor((place.top - place.bottom - 4) / lineHeight);
        const lines = wrapInto(value, regular, size, Array(capacity).fill(width));
        if (!lines) continue;
        // Centred vertically in the cell.
        const blockTop = (place.top + place.bottom + lines.length * lineHeight) / 2;
        lines.forEach((text, i) => {
          page.drawText(text, { x: place.x, y: blockTop - (i + 1) * lineHeight + 2, size, font: regular, color: INK });
        });
        return true;
      }
      return false;
    }

    case 'boxes': {
      const box = place.boxes[value];
      if (!box) return true; // unticked tick box, or nothing chosen
      const [x, y] = place.markSize ? box : [box[0] + 1.3, box[1] + 1.2];
      page.drawText('X', { x, y, size: place.markSize ?? 8.5, font: bold, color: INK });
      return true;
    }

    case 'phone': {
      const digits = value.replace(/\D/g, '');
      if (digits.length === 10 || (digits.length === 11 && digits[0] === '1')) {
        const d = digits.slice(-10);
        const area = writeLine(page, regular, d.slice(0, 3), ...place.area, place.y);
        if (place.prefix) {
          // The form prints the dash itself: "555" before it, "0100" after.
          return area && writeLine(page, regular, d.slice(3, 6), ...place.prefix, place.y) && writeLine(page, regular, d.slice(6), ...place.line, place.y);
        }
        return area && writeLine(page, regular, `${d.slice(3, 6)}-${d.slice(6)}`, ...place.number, place.y);
      }
      // Not a US number: write it as typed across the number blank(s).
      const [x, maxX] = place.number ?? [place.prefix[0], place.line[1]];
      return writeLine(page, regular, value, x, maxX, place.y);
    }

    case 'date':
      return dateParts(value).every((part, i) => writeLine(page, regular, part, ...place.parts[i], place.y));

    default:
      throw new Error(`Unknown place kind: ${place.kind}`);
  }
}

// Writes every answer onto the template's pages. Returns the answers that
// didn't fit, as [{ label, value }], for the continuation page.
export function fillAnswers(pages, fonts, fields, layout, answers) {
  const overflow = [];
  for (const field of fields) {
    const place = layout[field.name];
    const value = pdfSafe(answers[field.name] ?? '').trim();
    if (!place || !value) continue;
    if (!writeAnswer(pages, fonts, place, value, field)) {
      overflow.push({ label: field.label, value });
      const x = place.x ?? place.lines?.[0].x ?? place.number?.[0] ?? place.prefix?.[0] ?? place.parts?.[0][0];
      const y = place.y ?? place.lines?.[0].y ?? (place.top + place.bottom) / 2 - 3;
      pages[place.page].drawText(SEE_MORE, { x, y: y + 2.5, size: 6.5, font: fonts.bold, color: INK });
    }
  }
  return overflow;
}

// Puts the signature (drawn image or typed name) and the dates on the form.
//   places: { topDate, signature, signatureDate } (see applicationLayout.js)
export async function fillSignature(doc, pages, fonts, places, signature, record) {
  const [mm, dd, yyyy] = signedDateParts(record.signedAt, record.timeZone);
  if (places.topDate) writeLine(pages[places.topDate.page], fonts.regular, `${mm}/${dd}/${yyyy}`, places.topDate.x, places.topDate.maxX, places.topDate.y);
  if (places.signatureDate) {
    const { page, parts, y } = places.signatureDate;
    [mm, dd, yyyy].forEach((part, i) => writeLine(pages[page], fonts.regular, part, ...parts[i], y));
  }

  const { page, x, maxX, y } = places.signature;
  if (signature.method === 'drawn') {
    const image = await doc.embedPng(signature.png);
    const { width, height } = image.scaleToFit(maxX - x, 24);
    pages[page].drawImage(image, { x, y: y + 1, width, height });
  } else {
    const name = pdfSafe(signature.name);
    const size = fitSize(fonts.script, name, maxX - x, 18, 8) ?? 8;
    pages[page].drawText(name, { x, y: y + 2.5, size, font: fonts.script, color: INK });
  }
}
