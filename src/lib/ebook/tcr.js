// TCR (.tcr): a very simple compressed text format used by Psion and some Palm readers. The file is
// a table of 256 phrases followed by one byte per phrase to put in the text. Shown like a .txt file.

import { BookError } from './errors.js';

export async function openTcr(blob, fileName = '') {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const magic = '!!8-Bit!!';
  if (bytes.length < magic.length + 256 || String.fromCharCode(...bytes.subarray(0, magic.length)) !== magic) {
    throw new BookError('This file is not a valid TCR book, or it is damaged. (Only the common 8-bit TCR files are supported.)');
  }
  let at = magic.length;
  const phrases = [];
  for (let i = 0; i < 256; i++) {
    const length = bytes[at++];
    if (at + length > bytes.length) throw new BookError('This TCR book is damaged.');
    phrases.push(bytes.subarray(at, at + length));
    at += length;
  }
  let total = 0;
  for (let i = at; i < bytes.length; i++) total += phrases[bytes[i]].length;
  const text = new Uint8Array(total);
  let write = 0;
  for (let i = at; i < bytes.length; i++) {
    text.set(phrases[bytes[i]], write);
    write += phrases[bytes[i]].length;
  }
  if (!text.length) throw new BookError('This TCR book has no text.');
  const { openTxt } = await import('./txt.js');
  const book = await openTxt(new Blob([text]), fileName.replace(/\.tcr$/i, '.txt'));
  book.format = 'tcr';
  return book;
}
