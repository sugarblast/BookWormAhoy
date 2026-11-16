// Looks at what is really inside a file, since the name is only a hint: comics named .cbr are often
// ZIP files, ebooks get renamed, and some files are formats Bookworm has no reader for. Used when a
// file is added (so a problem is reported straight away) and again when a book is opened.

import { BookError } from './errors.js';

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const COMICS = new Set(['cbz', 'cbt']);

export const REFUSALS = {
  rar: 'This file is a RAR archive, and Bookworm cannot unpack RAR files. That includes comics named .cbr that are really RAR. Convert it to CBZ with Calibre or 7-Zip and add that instead.',
  '7z': 'This file is a 7-Zip archive, and Bookworm cannot unpack 7-Zip files. That includes comics named .cb7. Convert it to CBZ with Calibre or 7-Zip and add that instead.',
  djvu: 'DjVu files are not supported. Convert the file to PDF and add that instead.',
  lit: 'Microsoft Reader (LIT) books are not supported. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.',
  lrf: 'Sony LRF books are not supported. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.',
  chm: 'Compiled HTML Help (CHM) files are not supported. Convert the file to EPUB or PDF with Calibre and add that instead.',
  ole: 'This is an old Word (.doc) file, or an Office file protected with a password. Bookworm cannot read either. Save it as DOCX, RTF or PDF and add that instead.',
  kfx: 'This is a Kindle KFX book. KFX is a closed format that is almost always DRM-protected, so Bookworm cannot open it.',
  topaz: 'This is a Kindle Topaz (AZW1) book, an old format Bookworm cannot read. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.',
  ereader: 'This is an eReader (PDB) book, which Bookworm cannot read. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.',
  plucker: 'This is a Plucker (PDB) document, which Bookworm cannot read. Convert it to EPUB with the free Calibre app and add that instead.',
  isilo: 'This is an iSilo (PDB) document, which Bookworm cannot read. Convert it to EPUB with the free Calibre app and add that instead.',
};

/** What a file is, from its first bytes (512 are enough): 'zip', 'tar', 'pdf', 'rtf', 'mobi', or a refused kind, or ''. */
export function kindOf(head) {
  if (head.length < 8) return '';
  if (ascii(head, 0, 4) === 'Rar!') return 'rar';
  if (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf && head[4] === 0x27 && head[5] === 0x1c) return '7z';
  if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5)) return 'zip';
  if (ascii(head, 0, 8) === 'AT&TFORM') return 'djvu';
  if (ascii(head, 0, 5) === '{\\rtf') return 'rtf';
  if ((ascii(head, 0, 4) === 'CONT' && head[4] < 0x20 && head[5] === 0) || ascii(head, 1, 6) === 'DRMION') return 'kfx';
  if (/^TPZ[0-3]$/.test(ascii(head, 0, 4))) return 'topaz';
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return 'ole';
  if (ascii(head, 0, 4) === 'ITSF') return 'chm';
  if (ascii(head, 0, 8) === 'ITOLITLS') return 'lit';
  if (head[0] === 0x4c && head[1] === 0 && head[2] === 0x52 && head[3] === 0 && head[4] === 0x46 && head[5] === 0) return 'lrf';
  if (head.length >= 262 && ascii(head, 257, 5) === 'ustar') return 'tar';
  if (ascii(head, 0, 512).includes('%PDF-')) return 'pdf';
  if (head.length >= 68) {
    const ident = ascii(head, 60, 8);
    if (ident === 'BOOKMOBI' || ident === 'TEXtREAd') return 'mobi';
    if (ident === 'PNRdPPrs' || ident === 'PNPdPPrs') return 'ereader';
    if (ident === 'DataPlkr') return 'plucker';
    if (ident === 'ToGoToGo') return 'isilo';
  }
  return '';
}

/**
 * The reader to use for a file: usually the one its name suggests, corrected by what is inside.
 * Throws a BookError that says why when the file cannot be opened at all.
 */
export async function resolveFormat(blob, claimed, fileName = '') {
  if (claimed === 'pdf') return 'pdf';
  const kind = kindOf(new Uint8Array(await blob.slice(0, 512).arrayBuffer()));
  const refuse = (key) => new BookError(REFUSALS[key] ?? 'Bookworm cannot open this kind of file.', 'unsupported');

  if (kind === 'pdf') return 'pdf';
  if (REFUSALS[kind]) throw refuse(kind);
  if (kind === 'rtf' && ['rtf', 'docx', 'txt'].includes(claimed)) return 'rtf';
  if (COMICS.has(claimed)) {
    if (kind === 'zip') return 'cbz';
    if (kind === 'tar') return 'cbt';
    throw new BookError('This file is not a comic archive Bookworm can read. It opens ZIP-based (CBZ) and TAR-based (CBT) comics.', 'unsupported');
  }
  if (kind === 'zip' && (claimed === 'mobi' || claimed === 'azw3')) {
    // A Kindle download can be a zip: either KFX (not readable) or a plain EPUB with the wrong name.
    const { openZip } = await import('./zip.js');
    const names = (await openZip(blob)).names();
    if (names.some((name) => /\.(kfx|ion)$/i.test(name) || /^metadata\.kfx$/i.test(name))) {
      throw new BookError('This is a Kindle KFX package. KFX is a closed format that is almost always DRM-protected, so Bookworm cannot open it.', 'unsupported');
    }
    if (names.includes('mimetype')) return 'epub';
  }
  if (kind === 'mobi' && (claimed === 'mobi' || claimed === 'azw3')) return claimed;
  return claimed;
}
