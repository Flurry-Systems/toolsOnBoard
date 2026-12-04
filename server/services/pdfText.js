// Text helpers shared by the PDF builders.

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
