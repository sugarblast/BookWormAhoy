// The Palm-database family: MOBI and PRC (Mobipocket, the classic Kindle format), AZW and AZW3
// (Kindle, including the newer KF8 layout, read by ./kf8.js) and plain PalmDOC .pdb files.
//
// This file looks at what is really inside the file, since the extension cannot be trusted
// (a .azw can be MOBI 6, KF8 or both in one file), and hands it to the right reader.
// Refused with a clear message: DRM (never circumvented), Kindle Topaz, KFX, print-replica
// AZW4 and other Palm formats Bookworm has no reader for.
//
// MOBI 6 chapters are the parts between <mbp:pagebreak/> tags; very long parts are cut at
// paragraph ends so each page of the reader stays quick.

import { BookError } from './errors.js';
import { prepareChapter } from './html.js';
import { buildOutline } from './util.js';
import { COMPRESSION_MESSAGE, ascii, binaryString, imageType, openPalm, readExth, readMobiHeader, readRawText } from './palm.js';

const TARGET_SECTION = 70_000;
const MAX_SECTION = 140_000;
const CHAPTER_PATH = 'mobi/text.html';
const IMAGE_PREFIX = 'mobi/mobi-image/';
const PAGEBREAK = /<mbp:pagebreak\b[^>]*>/gi;

export const DRM_MESSAGE = 'This book is protected by DRM (copy protection), so Bookworm cannot open it.';

/** Containers that look like Kindle books but that Bookworm has no reader for. */
function refuseOtherKindle(bytes) {
  const head = ascii(bytes, 0, 4);
  if (head === 'TPZ0' || head === 'TPZ1' || head === 'TPZ2' || head === 'TPZ3') {
    throw new BookError('This is a Kindle Topaz (AZW1) book, an old format Bookworm cannot read. Convert it to EPUB with the free Calibre app and add that instead.', 'unsupported');
  }
  if ((head === 'CONT' && bytes[4] < 0x20 && bytes[5] === 0) || ascii(bytes, 1, 6) === 'DRMION') {
    throw new BookError('This is a Kindle KFX book. KFX is a closed format that is almost always DRM-protected, so Bookworm cannot open it.', 'unsupported');
  }
}

/** A PalmDOC .pdb: Palm-compressed plain text, shown the way a .txt file is. */
async function openPalmDoc(palm, bytes, fileName) {
  const head = palm.record(0);
  if (head.length < 16) throw new BookError('This Palm document is damaged.');
  const h = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const header = { h, compression: h.getUint16(0), textRecords: h.getUint16(8), encryption: h.getUint16(12), extraFlags: 0 };
  if (header.encryption !== 0) throw new BookError(DRM_MESSAGE, 'drm');
  if (header.compression !== 1 && header.compression !== 2) throw new BookError(COMPRESSION_MESSAGE, 'unsupported');
  const text = readRawText(palm.record, header, head, 0, palm.count);
  if (!text.length) throw new BookError('This Palm document has no text.');
  const title = ascii(bytes, 0, 32).replace(/\0[\s\S]*$/, '').replace(/_/g, ' ').trim() || fileName.replace(/\.(pdb|prc)$/i, '');
  const { openTxt } = await import('./txt.js');
  const book = await openTxt(new Blob([text]), `${title}.txt`);
  book.format = 'mobi';
  return book;
}

export async function openMobi(blob, fileName = '') {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const invalid = (why) => new BookError(why ?? 'This file is not a valid MOBI book, or it is damaged.');
  refuseOtherKindle(bytes);
  const palm = openPalm(bytes, invalid);
  if (palm.ident === 'TEXtREAd') return openPalmDoc(palm, bytes, fileName);

  const head = palm.record(0);
  const header = readMobiHeader(head, invalid);
  if (header.encryption !== 0) throw new BookError(DRM_MESSAGE, 'drm');

  // A KF8 book (AZW3) is either the whole file or the second half of a combined file, after a BOUNDARY record.
  let boundary = -1;
  for (let i = 1; i < palm.count; i++) {
    const data = palm.record(i);
    if (data.length === 8 && ascii(data, 0, 8) === 'BOUNDARY') {
      boundary = i;
      break;
    }
  }
  if (header.version >= 8 || boundary > 0) {
    const { openKf8 } = await import('./kf8.js');
    try {
      return await openKf8(palm, header.version >= 8 ? 0 : boundary + 1, fileName);
    } catch (error) {
      // A combined file whose KF8 half is damaged still has its MOBI 6 half.
      if (header.version >= 8 || !(error instanceof BookError) || error.kind !== 'invalid') throw error;
    }
  }
  if (palm.count > 1 && ascii(palm.record(1), 0, 4) === '%MOP') {
    throw new BookError('This is a Kindle print-replica book (AZW4), which holds a fixed-layout copy of a PDF. Bookworm cannot read it. Convert it with the free Calibre app and add that instead.', 'unsupported');
  }

  const { textRecords, headerLength, encodingCode, fullNameAt, fullNameLength, firstResource: firstImage } = header;
  const count = palm.count;
  const record = palm.record;

  const encoding = encodingCode === 65001 ? 'utf-8' : 'windows-1252';
  const decode = (slice) => new TextDecoder(encoding).decode(slice);
  const decodeBinary = (text) => decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));

  // ---- metadata -----------------------------------------------------------
  const metadata = { title: '', author: '', language: '' };
  if (fullNameAt && fullNameLength && fullNameAt + fullNameLength <= head.length) metadata.title = decode(head.subarray(fullNameAt, fullNameAt + fullNameLength)).trim();
  let coverOffset = -1;
  const authors = [];
  for (const { type, data } of readExth(head, headerLength, header.exthFlags)) {
    if (type === 100) authors.push(decode(data).trim());
    else if (type === 503) metadata.title = decode(data).trim() || metadata.title;
    else if (type === 524) metadata.language = decode(data).trim();
    else if (type === 201 && data.length === 4) coverOffset = new DataView(data.buffer, data.byteOffset, 4).getUint32(0);
  }
  metadata.author = authors.filter(Boolean).join(', ');
  if (!metadata.title) metadata.title = fileName.replace(/\.(mobi|prc|azw3?|pdb)$/i, '');

  // ---- text -----------------------------------------------------------------
  const textBytes = readRawText(record, header, head, 0, count);
  if (!textBytes.length) throw invalid('This MOBI book has no text.');
  const raw = binaryString(textBytes);

  // ---- sections: the parts between page breaks, long ones cut at paragraph ends ----
  const spans = [];
  let from = 0;
  const cut = (start, end) => {
    let begin = start;
    while (end - begin > MAX_SECTION) {
      const boundary = /<\/(?:p|div|h[1-6]|blockquote)>|<br\s*\/?>/gi;
      boundary.lastIndex = begin + TARGET_SECTION;
      const match = boundary.exec(raw);
      const at = match ? match.index + match[0].length : -1;
      if (at < 0 || at >= end || at - begin > MAX_SECTION * 1.5) break;
      spans.push({ start: begin, end: at });
      begin = at;
    }
    spans.push({ start: begin, end });
  };
  for (const match of raw.matchAll(PAGEBREAK)) {
    cut(from, match.index);
    from = match.index + match[0].length;
  }
  cut(from, raw.length);
  const hasContent = (span) => /<img\b|<hr\b/i.test(raw.slice(span.start, span.end)) || raw.slice(span.start, span.end).replace(/<[^>]*>/g, '').trim().length > 0;
  const sections = spans.filter(hasContent);
  if (!sections.length) throw invalid('This MOBI book has no text.');
  sections.forEach((span, index) => (span.index = index));

  /** Which section holds a byte offset of the original text (an offset inside a page break belongs to the next section). */
  function sectionOf(offset) {
    let low = 0;
    let high = sections.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (sections[mid].start <= offset) low = mid;
      else high = mid - 1;
    }
    const found = sections[low];
    // Past the end of that section means inside a page break: it belongs to the next one.
    return offset >= found.end && found.index + 1 < sections.length ? sections[found.index + 1] : found;
  }

  // Every byte offset a link points to gets an anchor in the section that holds it.
  const targets = new Set();
  for (const match of raw.matchAll(/filepos\s*=\s*["']?0*(\d+)/gi)) targets.add(Number(match[1]));
  const anchorsBySection = new Map();
  for (const offset of targets) {
    if (offset > raw.length) continue;
    const span = sectionOf(offset);
    if (!anchorsBySection.has(span)) anchorsBySection.set(span, []);
    anchorsBySection.get(span).push(offset);
  }

  function sectionMarkup(span) {
    let text = raw.slice(span.start, span.end);
    const anchors = (anchorsBySection.get(span) ?? []).map((offset) => {
      let position = Math.min(Math.max(offset - span.start, 0), text.length);
      const open = text.lastIndexOf('<', position - 1);
      const close = text.lastIndexOf('>', position - 1);
      if (open > close) position = open; // inside a tag: move to just before it
      return { offset, position };
    });
    anchors.sort((a, b) => b.position - a.position);
    for (const { offset, position } of anchors) text = `${text.slice(0, position)}<a id="filepos${offset}"></a>${text.slice(position)}`;
    return text
      .replace(/<a\b([^>]*)>/gi, (whole, attributes) => {
        const target = /filepos\s*=\s*["']?0*(\d+)["']?/i.exec(attributes);
        return target ? `<a${attributes.replace(target[0], '')} href="#filepos${target[1]}">` : whole;
      })
      .replace(/<img\b([^>]*)>/gi, (whole, attributes) => {
        const index = /(?:lo)?recindex\s*=\s*["']?0*(\d+)/i.exec(attributes);
        return index ? `<img src="mobi-image/${index[1]}" alt="">` : whole; // relative to CHAPTER_PATH
      });
  }

  const imageRecord = (n) => {
    const at = firstImage + n - 1;
    if (!firstImage || at <= textRecords || at >= count) return null;
    const data = record(at);
    const type = imageType(data);
    return type ? new Blob([data], { type }) : null;
  };

  // ---- contents: the book's own contents page, or else its headings -----------------
  const items = [];
  const guide = /<reference\b[^>]*type\s*=\s*["']?toc["']?[^>]*filepos\s*=\s*["']?0*(\d+)|<reference\b[^>]*filepos\s*=\s*["']?0*(\d+)[^>]*type\s*=\s*["']?toc/i.exec(raw);
  const tocOffset = guide ? Number(guide[1] ?? guide[2]) : -1;
  if (tocOffset >= 0) {
    const tocSection = sectionOf(tocOffset);
    const markup = raw.slice(Math.max(tocOffset, tocSection.start), tocSection.end);
    for (const match of markup.matchAll(/<a\b[^>]*filepos\s*=\s*["']?0*(\d+)["']?[^>]*>([\s\S]*?)<\/a>/gi)) {
      const title = decodeBinary(match[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
      const offset = Number(match[1]);
      if (title && offset <= raw.length) items.push({ title, target: { index: sectionOf(offset).index, fragment: `filepos${offset}` } });
    }
  }
  if (items.length < 2) {
    items.length = 0;
    sections.forEach((span) => {
      const heading = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(raw.slice(span.start, Math.min(span.end, span.start + 4000)));
      const title = heading ? decodeBinary(heading[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
      if (title) items.push({ title, target: { index: span.index, fragment: '' } });
    });
  }
  const outline = items.length >= 2 ? buildOutline(items, () => null) : { tree: [], flat: [] };

  // ---- the book object ---------------------------------------------------------------
  async function load(index) {
    const urls = [];
    const prepared = await prepareChapter(decodeBinary(sectionMarkup(sections[index])), {
      path: CHAPTER_PATH,
      mime: 'text/html',
      readStylesheet: async () => '',
      async imageUrl(path) {
        if (!path.startsWith(IMAGE_PREFIX)) return null;
        const blobValue = imageRecord(Number(path.slice(IMAGE_PREFIX.length)));
        if (!blobValue) return null;
        const url = URL.createObjectURL(blobValue);
        urls.push(url);
        return url;
      },
    });
    return { ...prepared, revoke: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
  }

  return {
    format: 'mobi',
    fixed: false,
    metadata,
    sections: sections.map((span) => ({ index: span.index, size: Math.max(1, span.end - span.start) })),
    outline,
    load,
    resolveLink(fromIndex, path, fragment) {
      const match = /^filepos(\d+)$/.exec(fragment ?? '');
      if (path || !match) return null;
      return { index: sectionOf(Number(match[1])).index, fragment };
    },
    async cover() {
      if (coverOffset < 0) return null;
      return imageRecord(coverOffset + 1);
    },
    destroy() {},
  };
}
