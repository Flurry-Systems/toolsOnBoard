// Works out what a file really is from its first bytes ("magic numbers"),
// instead of trusting its name or what the browser says. A file renamed from
// virus.exe to card.pdf is still not a PDF.

const startsWith = (buffer, bytes, offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((byte, i) => buffer[offset + i] === byte);

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

// iPhone photos: bytes 4-7 are "ftyp", then a brand naming the HEIC family.
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'];

export const ALLOWED_DESCRIPTION = 'a PDF, JPG, PNG or HEIC (iPhone photo)';

// Returns the real MIME type, or null if it isn't one we accept.
export function detectFileType(buffer) {
  if (startsWith(buffer, ascii('%PDF-'))) return 'application/pdf';
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buffer, ascii('ftyp'), 4)) {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (HEIC_BRANDS.includes(brand)) return 'image/heic';
  }
  return null;
}
