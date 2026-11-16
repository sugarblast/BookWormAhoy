// HTML documents: .html / .htm / .xhtml pages, .htmlz (a zip with index.html, as Calibre writes it),
// .txtz (a zip with a text file) and Markdown. A web page has no chapters of its own, so they are
// found from its headings (see flow.js). Nothing is fetched: images inside a single page are shown
// only when they are embedded as data: URLs; an .htmlz carries its pictures in the zip.

import { BookError } from './errors.js';
import { buildFlowBook, escapeHtml } from './flow.js';
import { dirname } from './paths.js';
import { byLocal, imageTypeFor, isImagePath, parseXml, textOf } from './util.js';
import { openZip } from './zip.js';

const SKIP = new Set(['script', 'style', 'link', 'meta', 'title', 'noscript', 'template', 'base']);
const WRAPPERS = new Set(['div', 'section', 'article', 'main', 'body', 'header', 'footer', 'center', 'aside', 'span', 'font']);
const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

/** Bytes to text: a byte-order mark, a <meta charset> or xml declaration, else UTF-8, else Windows-1252. */
export function decodeMarkup(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const declared = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1] ?? /<\?xml[^>]*encoding\s*=\s*["']([\w-]+)/i.exec(head)?.[1];
  if (declared) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      /* an unknown label: fall through to detection */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function flatten(parent, out) {
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      const text = clean(node.textContent);
      if (text) out.push({ html: `<p>${escapeHtml(text)}</p>`, level: 0 });
      continue;
    }
    if (node.nodeType !== 1) continue;
    const tag = node.localName.toLowerCase();
    if (SKIP.has(tag)) continue;
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      out.push({ html: node.outerHTML, level: Number(heading[1]), title: clean(node.textContent) });
    } else if (WRAPPERS.has(tag) && node.querySelector('h1,h2,h3,h4,h5,h6')) {
      if (node.id) out.push({ html: `<span id="${escapeHtml(node.id)}"></span>`, level: 0 });
      flatten(node, out);
    } else {
      out.push({ html: node.outerHTML, level: 0 });
    }
  }
}

/**
 * A parsed web page as a book. `readCss(href)` may return the text of a linked stylesheet (only
 * possible when the page came from a zip); `images` maps paths below the page's folder to blobs.
 */
export async function bookFromHtml(doc, { format, fileName, readCss, images, cover, metadata = {} }) {
  const blocks = [];
  flatten(doc.body ?? doc.documentElement, blocks);

  const cssParts = [...doc.querySelectorAll('style')].map((node) => node.textContent ?? '');
  if (readCss) {
    for (const link of doc.querySelectorAll('link[rel~="stylesheet" i][href]')) {
      try {
        const text = await readCss(link.getAttribute('href'));
        if (text) cssParts.push(text);
      } catch {
        /* a missing stylesheet: show the page without it */
      }
    }
  }

  const meta = (name) => doc.querySelector(`meta[name="${name}" i]`)?.getAttribute('content') ?? '';
  const firstHeading = blocks.find((block) => block.level === 1)?.title;
  const title = metadata.title || clean(doc.title) || firstHeading || fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ');
  const book = buildFlowBook({
    format,
    metadata: {
      title,
      author: metadata.author || clean(meta('author')) || clean(meta('dc.creator')),
      language: metadata.language || doc.documentElement.getAttribute('lang') || '',
    },
    blocks,
    css: cssParts.join('\n'),
    images,
    cover,
    lang: metadata.language || doc.documentElement.getAttribute('lang') || '',
  });
  if (!book) throw new BookError('This page has nothing to read.');
  return book;
}

export async function openHtml(blob, fileName = '') {
  const text = decodeMarkup(new Uint8Array(await blob.arrayBuffer()));
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return bookFromHtml(doc, { format: 'html', fileName });
}

/** Metadata from the metadata.opf Calibre puts next to the page, if there is one. */
async function readOpf(zip) {
  const name = zip.names().find((entry) => /(^|\/)metadata\.opf$/i.test(entry) || /\.opf$/i.test(entry));
  if (!name) return {};
  try {
    const doc = parseXml(await zip.text(name), 'metadata file');
    const first = (local) => textOf(byLocal(doc.documentElement, local)[0]);
    return { title: first('title'), author: byLocal(doc.documentElement, 'creator').map(textOf).filter(Boolean).join(', '), language: first('language') };
  } catch {
    return {};
  }
}

export async function openHtmlz(blob, fileName = '') {
  const zip = await openZip(blob);
  const names = zip.names();
  const pageName =
    names.find((name) => /^index\.x?html?$/i.test(name)) ??
    names.find((name) => /(^|\/)index\.x?html?$/i.test(name)) ??
    names.find((name) => /\.x?html?$/i.test(name));
  if (!pageName) throw new BookError('This archive has no web page inside it, so Bookworm cannot read it as an HTMLZ book.');
  const base = dirname(pageName);
  const doc = new DOMParser().parseFromString(decodeMarkup(await zip.read(pageName)), 'text/html');

  const images = new Map();
  for (const name of names) {
    if (!isImagePath(name) || (base && !name.startsWith(base))) continue;
    images.set(name.slice(base.length), () => zip.blob(name, imageTypeFor(name)));
  }
  const coverName = names.find((name) => /(^|\/)cover\.(jpe?g|png|gif)$/i.test(name));
  return bookFromHtml(doc, {
    format: 'htmlz',
    fileName,
    images,
    metadata: await readOpf(zip),
    cover: coverName ? () => zip.blob(coverName, imageTypeFor(coverName)) : null,
    async readCss(href) {
      const target = `${base}${href}`.replace(/\/\.\//g, '/');
      return zip.has(target) ? zip.text(target) : '';
    },
  });
}

export async function openTxtz(blob, fileName = '') {
  const zip = await openZip(blob);
  const name = zip.names().find((entry) => /(^|\/)index\.txt$/i.test(entry)) ?? zip.names().find((entry) => /\.(txt|text)$/i.test(entry));
  if (!name) throw new BookError('This archive has no text file inside it, so Bookworm cannot read it as a TXTZ book.');
  const meta = await readOpf(zip);
  const { openTxt } = await import('./txt.js');
  const book = await openTxt(new Blob([await zip.read(name)]), `${meta.title || fileName.replace(/\.[a-z0-9]+$/i, '')}.txt`);
  if (meta.author) book.metadata.author = meta.author;
  if (meta.language) book.metadata.language = meta.language;
  book.format = 'txtz';
  return book;
}
