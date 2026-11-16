// Opens any supported book format and returns one common shape:
//
//   {
//     format, fixed,                       fixed = comic pages (one image per page)
//     metadata: { title, author, language },
//     sections: [{ index, size }],         reading order; size weights progress
//     outline:  { tree, flat },            nodes: { title, depth, parent, children, target: { index, fragment } | null }
//     load(index) -> { css, bodyHtml, bodyClass, bodyId, lang, dir, text, revoke() }
//     resolveLink(fromIndex, path, fragment) -> { index, fragment } | null   (optional)
//     locate(path, fragment) -> { index, fragment } | null                    (optional)
//     cover() -> Promise<Blob | null>
//     destroy()
//   }

import { BookError } from './errors.js';
import { resolveFormat } from './sniff.js';
import { toCoverBlob } from './util.js';

export { BookError };

// One loader per format key, each fetched only when a book of that kind is opened.
const LOADERS = {
  epub: async (blob) => (await import('./epub.js')).openEpub(blob),
  fb2: async (blob, name) => (await import('./fb2.js')).openFb2(blob, name),
  cbz: async (blob) => (await import('./cbz.js')).openCbz(blob),
  cbt: async (blob) => (await import('./cbz.js')).openCbt(blob),
  txt: async (blob, name) => (await import('./txt.js')).openTxt(blob, name),
  mobi: async (blob, name) => (await import('./mobi.js')).openMobi(blob, name),
  azw3: async (blob, name) => (await import('./mobi.js')).openMobi(blob, name),
  html: async (blob, name) => (await import('./htmlbook.js')).openHtml(blob, name),
  htmlz: async (blob, name) => (await import('./htmlbook.js')).openHtmlz(blob, name),
  txtz: async (blob, name) => (await import('./htmlbook.js')).openTxtz(blob, name),
  markdown: async (blob, name) => (await import('./markdown.js')).openMarkdown(blob, name),
  rtf: async (blob, name) => (await import('./rtf.js')).openRtf(blob, name),
  docx: async (blob, name) => (await import('./docx.js')).openDocx(blob, name),
  odt: async (blob, name) => (await import('./odt.js')).openOdt(blob, name),
  tcr: async (blob, name) => (await import('./tcr.js')).openTcr(blob, name),
};

export async function openEbook(blob, format, fileName = '') {
  const actual = await resolveFormat(blob, format, fileName);
  const loader = LOADERS[actual];
  if (!loader) throw new BookError('Bookworm cannot open this kind of file.', 'unsupported');
  try {
    return await loader(blob, fileName);
  } catch (error) {
    if (error instanceof BookError) throw error;
    // A blob is already in memory, so anything unexpected here means the file is damaged or odd.
    console.error(error);
    throw new BookError('This file is damaged or built in a way Bookworm cannot read.');
  }
}

/** A shelf-sized cover JPEG for a book blob, or null when it has no usable cover image. */
export async function coverFor(blob, format, fileName = '') {
  const book = await openEbook(blob, format, fileName);
  try {
    const raw = await book.cover();
    return raw ? await toCoverBlob(raw) : null;
  } finally {
    book.destroy();
  }
}

/** The page of a book that holds `path#fragment`, resolved from the section `fromIndex`. */
export function resolveLink(book, fromIndex, path, fragment) {
  if (book.resolveLink) {
    const found = book.resolveLink(fromIndex, path, fragment);
    if (found) return found;
  }
  if (!path) return { index: fromIndex, fragment };
  return book.locate?.(path, fragment) ?? null;
}
