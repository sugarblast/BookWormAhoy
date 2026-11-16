// KF8, the newer Kindle format: AZW3, and the second half of "combined" AZW/MOBI files.
//
// Like MOBI 6 it is a Palm database of compressed text, but the markup is real XHTML split
// into parts ("skeletons" with "fragments" slotted in), with its own style sheets, SVG,
// a contents index and links of the form kindle:pos:fid:XXXX:off:YYYY. Everything here is
// read straight from the file's own index records; the book is never converted or uploaded.
//
// Not supported, with a clear message: DRM-protected books.

import { BookError } from './errors.js';
import { cleanCss, prepareChapter } from './html.js';
import { buildOutline } from './util.js';
import { ascii, binaryBytes, binaryString, imageType, readExth, readMobiHeader, readRawText } from './palm.js';

const NONE = 0xffffffff;
const BASE32 = '0123456789ABCDEFGHIJKLMNOPQRSTUV';
const CHAPTER_DIR = 'kf8/';
const RES_PREFIX = `${CHAPTER_DIR}res/`;
const FLOW_PREFIX = `${CHAPTER_DIR}flow/`;
const TARGET_SECTION = 120_000;
const MAX_SECTION = 400_000;
const damaged = (what = 'index') => new BookError(`This Kindle book has a damaged ${what}, so Bookworm cannot read it.`);

export function fromBase32(text) {
  let value = 0;
  for (const character of text) {
    const digit = BASE32.indexOf(character);
    if (digit < 0) return Number.NaN;
    value = value * 32 + digit;
  }
  return value;
}

// ---- index records (INDX / TAGX / CTOC) -----------------------------------------------------

/** One variable-width number: 7 bits per byte, the last byte has its top bit set. */
function readVwi(data, cursor) {
  let value = 0;
  for (;;) {
    if (cursor.at >= data.length) throw damaged();
    const byte = data[cursor.at++];
    value = value * 128 + (byte & 0x7f);
    if (byte & 0x80) return value;
  }
}

function indexHeader(data) {
  if (data.length < 0xb4 || ascii(data, 0, 4) !== 'INDX') throw damaged();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const names = ['len', 'nul1', 'type', 'gen', 'start', 'count', 'code', 'lng', 'total', 'ordt', 'ligt', 'nligt', 'nctoc'];
  const header = {};
  names.forEach((name, i) => (header[name] = view.getUint32(4 + i * 4)));
  // Some sample books keep their entry names in a character table of their own.
  let ordt = null;
  const entries = view.getUint32(0xa8);
  const at = view.getUint32(0xb0);
  if ((header.code === 0xfdea || view.getUint32(0xa4) !== 0 || entries > 0) && at + 4 + entries * 2 <= data.length && ascii(data, at, 4) === 'ORDT') {
    ordt = [];
    for (let i = 0; i < entries; i++) ordt.push(view.getUint16(at + 4 + i * 2));
  }
  return { header, ordt, view };
}

function tagSection(data, start, view) {
  if (start + 12 > data.length || ascii(data, start, 4) !== 'TAGX') return { controlBytes: 0, tags: [] };
  const first = view.getUint32(start + 4);
  const controlBytes = view.getUint32(start + 8);
  const tags = [];
  for (let i = 12; i < first && start + i + 4 <= data.length; i += 4) {
    tags.push({ tag: data[start + i], per: data[start + i + 1], mask: data[start + i + 2], end: data[start + i + 3] });
  }
  return { controlBytes, tags };
}

const bitCount = (value) => {
  let n = 0;
  for (let v = value & 0xff; v; v >>= 1) n += v & 1;
  return n;
};

/** The tag → values map of one index entry. */
function tagMap(controlBytes, tags, data, start) {
  const found = [];
  let controlIndex = 0;
  const cursor = { at: start + controlBytes };
  for (const { tag, per, mask: fullMask, end } of tags) {
    if (end === 1) {
      controlIndex++;
      continue;
    }
    let mask = fullMask;
    let value = data[start + controlIndex] & mask;
    if (value === 0) continue;
    if (value === mask) {
      if (bitCount(mask) > 1) found.push({ tag, count: null, bytes: readVwi(data, cursor), per });
      else found.push({ tag, count: 1, bytes: null, per });
    } else {
      while ((mask & 1) === 0) {
        mask >>= 1;
        value >>= 1;
      }
      found.push({ tag, count: value, bytes: null, per });
    }
  }
  const map = new Map();
  for (const { tag, count, bytes, per } of found) {
    const values = [];
    if (count != null) {
      if (count * per > data.length) throw damaged();
      for (let n = 0; n < count * per; n++) values.push(readVwi(data, cursor));
    } else {
      const begin = cursor.at;
      while (cursor.at - begin < bytes) values.push(readVwi(data, cursor));
    }
    map.set(tag, values);
  }
  return map;
}

function readCtoc(data, into, offsetBase) {
  let offset = 0;
  while (offset < data.length) {
    if (data[offset] === 0) break;
    const at = offset;
    const cursor = { at: offset };
    const length = readVwi(data, cursor);
    offset = cursor.at;
    into.set(at + offsetBase, data.subarray(offset, offset + length));
    offset += length;
  }
}

/** Reads one whole index (its entries and its string table). `at` is its first record, or 0xffffffff when absent. */
function readIndex(record, count, at) {
  const entries = [];
  const ctoc = new Map();
  if (at === NONE || at >= count) return { entries, ctoc };
  const main = record(at);
  const { header, view } = indexHeader(main);
  if (at + header.count + header.nctoc >= count) throw damaged();
  let base = 0;
  for (let j = 0; j < header.nctoc; j++) {
    readCtoc(record(at + header.count + 1 + j), ctoc, base);
    base += 0x10000;
  }
  const { controlBytes, tags } = tagSection(main, header.len, view);
  for (let i = at + 1; i <= at + header.count; i++) {
    const data = record(i);
    const { header: part, ordt, view: partView } = indexHeader(data);
    const positions = [];
    for (let j = 0; j < part.count; j++) positions.push(partView.getUint16(part.start + 4 + 2 * j));
    for (const position of positions) {
      const length = data[position];
      let text = binaryString(data.subarray(position + 1, position + 1 + length));
      if (ordt) text = [...text].map((c) => String.fromCharCode((ordt[c.charCodeAt(0)] ?? c.charCodeAt(0)) & 0xff)).join('');
      entries.push({ text, tags: tagMap(controlBytes, tags, data, position + 1 + length) });
    }
  }
  return { entries, ctoc };
}

// ---- the whole book ------------------------------------------------------------------------

const ID_ATTRIBUTE = /^<[^>]*\sid\s*=\s*['"]([^'"]*)['"]/i;
const NAME_ATTRIBUTE = /^<[^>]*\sname\s*=\s*['"]([^'"]*)['"]/i;
const AID_ATTRIBUTE = /^<[^>]+\s(?:aid|AID)\s*=\s*['"]([^'"]+)['"]/;

/**
 * Reads the structure of a KF8 book. `record(i)` returns record i of the Palm database, and
 * `start` is the record where this KF8 book begins (0, or just after BOUNDARY in a combined file).
 * Pure data work, no DOM: the same code is what the tests run against reference output.
 */
export function readKf8(record, count, start) {
  const head = record(start);
  const header = readMobiHeader(head, (why) => new BookError(why ?? 'This file is not a valid Kindle book, or it is damaged.'));
  if (header.encryption !== 0) throw new BookError('This book is protected by DRM (copy protection), so Bookworm cannot open it.', 'drm');
  if (head.length < 0x108) throw damaged('header');
  const at = (offset) => {
    const value = header.h.getUint32(offset);
    return value === NONE ? NONE : value + start;
  };

  const rawBytes = readRawText(record, header, head, start, count);
  if (!rawBytes.length) throw new BookError('This Kindle book has no text.');
  const raw = binaryString(rawBytes);

  // ---- flows: the text, then style sheets and SVG ------------------------------------------
  const flowCount = header.h.getUint32(0xc4);
  const fdstAt = flowCount <= 1 ? NONE : at(0xc0);
  let bounds = [0, raw.length];
  if (fdstAt !== NONE && fdstAt < count) {
    const fdst = record(fdstAt);
    if (ascii(fdst, 0, 4) === 'FDST') {
      const view = new DataView(fdst.buffer, fdst.byteOffset, fdst.byteLength);
      const total = Math.min(view.getUint32(8), Math.floor((fdst.length - 12) / 8));
      bounds = [];
      for (let i = 0; i < total; i++) bounds.push(view.getUint32(12 + i * 8));
      bounds.push(raw.length);
    }
  }
  const flows = [];
  for (let i = 0; i + 1 < bounds.length; i++) flows.push(raw.slice(bounds[i], Math.min(bounds[i + 1], raw.length)));
  const text = flows[0] ?? raw;
  flows[0] = '';

  // ---- skeletons and fragments → the parts of the book --------------------------------------
  const skeletonIndex = readIndex(record, count, at(0xfc));
  const fragmentIndex = readIndex(record, count, at(0xf8));
  if (!skeletonIndex.entries.length || !fragmentIndex.entries.length) throw damaged();
  const skeletons = skeletonIndex.entries.map(({ tags }) => {
    const span = tags.get(6);
    if (!tags.get(1) || !span || span.length < 2) throw damaged();
    return { fragments: tags.get(1)[0], start: span[0], length: span[1] };
  });
  const fragments = fragmentIndex.entries.map(({ text: where, tags }) => {
    const span = tags.get(6);
    const name = fragmentIndex.ctoc.get(tags.get(2)?.[0]);
    if (!span || span.length < 2 || !name || !tags.get(3)) throw damaged();
    const label = binaryString(name);
    const aid = /@aid\s*=\s*['"]?([0-9A-Za-z]+)/.exec(label)?.[1] ?? label.slice(12, -2);
    const insert = Number.parseInt(where, 10);
    if (Number.isNaN(insert)) throw damaged();
    return { insert, aid, file: tags.get(3)[0], start: span[0], length: span[1] };
  });

  const parts = [];
  const extents = []; // where each part sits in the text as stored: [start, end)
  let fragmentAt = 0;
  for (const skeleton of skeletons) {
    let base = skeleton.start + skeleton.length;
    let html = text.slice(skeleton.start, base);
    for (let i = 0; i < skeleton.fragments; i++) {
      const fragment = fragments[fragmentAt];
      if (!fragment) throw damaged();
      const piece = text.slice(base, base + fragment.length);
      let insertAt = fragment.insert - skeleton.start;
      const before = html.slice(0, insertAt);
      const after = html.slice(insertAt);
      if (after.indexOf('>') < after.indexOf('<') || before.lastIndexOf('>') < before.lastIndexOf('<')) {
        // The table points into the middle of a tag (a badly made book): find the tag by its id instead.
        const tag = new RegExp(`<[^>]*\\said\\s*=\\s*['"]${fragment.aid.replace(/[^0-9A-Za-z]/g, '')}['"][^>]*>`, 'i').exec(html);
        if (tag) {
          const close = html.indexOf('>', tag.index + 1);
          if (close > tag.index) insertAt = close + 1 + fragment.start;
        }
      }
      html = html.slice(0, insertAt) + piece + html.slice(insertAt);
      base += fragment.length;
      fragmentAt++;
    }
    parts.push(html);
    extents.push([skeleton.start, base]);
  }

  // ---- the flows after the text: style sheets and SVG ------------------------------------------
  const flowInfo = [null];
  for (let i = 1; i < flows.length; i++) {
    const flow = flows[i];
    const svg = /<svg[^>]*>/i.exec(flow);
    if (svg) {
      if (/<image[^>]*>/i.test(flow)) {
        flows[i] = flow.slice(svg.index); // SVG that wraps a picture is put straight into the page
        flowInfo.push({ type: 'svg', inline: true });
      } else flowInfo.push({ type: 'svg', inline: false });
    } else if (flow.includes('[CDATA[')) {
      flows[i] = `<style type="text/css">\n${flow}\n</style>\n`;
      flowInfo.push({ type: 'css', inline: true });
    } else flowInfo.push({ type: 'css', inline: false });
  }

  // ---- finding a place in the parts -------------------------------------------------------------
  function partAt(position) {
    let low = 0;
    let high = extents.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (position < extents[mid][0]) high = mid - 1;
      else if (position >= extents[mid][1]) low = mid + 1;
      else return mid;
    }
    return -1;
  }

  /** The nearest id (or name, or Kindle's own aid) at or before `position` of the text, in part `index`. */
  function idAt(index, position) {
    const html = parts[index];
    let at = position - extents[index][0];
    const close = html.indexOf('>', at);
    const open = html.indexOf('<', at);
    if (open === at || (close >= 0 && close < open)) at = close + 1;
    let end = Math.min(at, html.length);
    while (end > 0) {
      const closer = html.lastIndexOf('>', end - 1);
      if (closer < 0) break;
      const opener = html.lastIndexOf('<', closer);
      if (opener < 0) break;
      const tag = html.slice(opener, closer + 1);
      end = opener;
      if (/^<body[\s>]/i.test(tag)) return '';
      if (/^<meta\s/i.test(tag)) continue;
      const found = ID_ATTRIBUTE.exec(tag) ?? NAME_ATTRIBUTE.exec(tag);
      if (found) return found[1];
      const aid = AID_ATTRIBUTE.exec(tag);
      if (aid) return `aid-${aid[1]}`;
    }
    return '';
  }

  /** Where a kindle:pos:fid link points: { part, id } or null. */
  function target(fid, offset) {
    const fragment = fragments[fid];
    if (!fragment || Number.isNaN(offset)) return null;
    let position = fragment.insert + offset;
    let part = partAt(position);
    if (part < 0) {
      position = skeletons[fragment.file]?.start ?? -1;
      part = partAt(position);
      if (part < 0) return null;
    }
    return { part, id: idAt(part, position) };
  }

  // ---- metadata and resources ----------------------------------------------------------------------
  const decode = (bytes) => new TextDecoder(header.encodingCode === 65001 ? 'utf-8' : 'windows-1252').decode(bytes);
  const exth = readExth(head, header.headerLength, header.exthFlags);
  const metadata = { title: '', author: '', language: '' };
  if (header.fullNameAt && header.fullNameLength && header.fullNameAt + header.fullNameLength <= head.length) {
    metadata.title = decode(head.subarray(header.fullNameAt, header.fullNameAt + header.fullNameLength)).trim();
  }
  const authors = [];
  let coverOffset = -1;
  for (const { type, data } of exth) {
    if (type === 100) authors.push(decode(data).trim());
    else if (type === 503) metadata.title = decode(data).trim() || metadata.title;
    else if (type === 524) metadata.language = decode(data).trim();
    else if (type === 201 && data.length === 4) coverOffset = new DataView(data.buffer, data.byteOffset, 4).getUint32(0);
  }
  metadata.author = authors.filter(Boolean).join(', ');

  const firstResource = header.firstResource === NONE ? start + header.textRecords + 1 : header.firstResource + start;
  /** Resource number n (1-based, as in kindle:embed:XXXX) as an image, or null. */
  function image(n) {
    const index = firstResource + n - 1;
    if (!(n >= 1) || index <= start + header.textRecords || index >= count) return null;
    const data = record(index);
    const type = imageType(data);
    return type ? { data, type } : null;
  }

  // ---- the markup of one section, with Kindle's own links and resources made ordinary ----------------------------
  const POSITION_LINK = /['"]kindle:pos:fid:([0-9A-V]+):off:([0-9A-V]+)[^'"]*['"]/g;
  const FLOW_LINK = /['"]kindle:flow:([0-9A-V]+)\?mime=([^'"]+)['"]/;
  const partName = (index) => `part${String(index).padStart(4, '0')}.xhtml`;

  /** Rewrites Kindle's own links, flows and resource references in (a slice of) a part's markup. */
  function transform(markup) {
    let html = markup;
    if (html.includes('kindle:pos:fid:')) {
      html = html.replace(/<a\s[^>]*>/gi, (tag) =>
        tag.includes('kindle:pos:fid:')
          ? tag.replace(POSITION_LINK, (whole, fid, offset) => {
              const found = target(fromBase32(fid), fromBase32(offset));
              if (!found) return whole;
              return `"${partName(found.part)}${found.id ? `#${encodeURIComponent(found.id)}` : ''}"`;
            })
          : tag,
      );
    }
    if (html.includes('kindle:flow:')) {
      html = html.replace(/<[^<>]*kindle:flow:[^<>]*>/g, (tag) => {
        const found = FLOW_LINK.exec(tag);
        const number = found ? fromBase32(found[1]) : 0;
        const flow = flowInfo[number];
        if (!flow) return tag;
        if (flow.inline) return flows[number];
        return tag.replace(FLOW_LINK, `"flow/${found[1]}.${flow.type === 'svg' ? 'svg' : 'css'}"`);
      });
    }
    if (html.includes('kindle:embed:')) html = html.replace(/(['"(])kindle:embed:([0-9A-V]+)[^'")]*/g, '$1res/$2');
    // Kindle's own bookkeeping attribute becomes an ordinary id (unless the tag has one), so links can land on it.
    if (/\said\s*=/i.test(html)) {
      html = html.replace(/<[^<>]*\said\s*=[^<>]*>/gi, (tag) => {
        const hasId = /\sid\s*=/i.test(tag);
        return tag.replace(/\said\s*=\s*(['"])([^'"]*)\1/gi, (whole, quote, aid) => (hasId ? '' : ` id="aid-${aid}"`));
      });
    }
    if (/<svg/i.test(html)) {
      html = html.replace(/<svg\b[^>]*>/gi, (tag) => tag.replace(/viewbox=/g, 'viewBox=').replace(/preserveaspectratio=/g, 'preserveAspectRatio='));
    }
    return html;
  }

  // ---- the contents ------------------------------------------------------------------------------------
  const ncx = readIndex(record, count, at(0xf4));
  const outline = ncx.entries.map(({ text: name, tags }) => ({
    name,
    level: tags.get(4)?.[0] ?? -1,
    first: tags.get(22)?.[0] ?? -1,
    last: tags.get(23)?.[0] ?? -1,
    title: ncx.ctoc.has(tags.get(3)?.[0]) ? decode(ncx.ctoc.get(tags.get(3)[0])).trim() : '',
    fid: tags.get(6)?.[0] ?? -1,
    offset: tags.get(6)?.[1] ?? 0,
  }));

  return {
    header,
    metadata,
    coverOffset,
    parts,
    extents,
    flows,
    flowInfo,
    fragments,
    skeletons,
    outline,
    target,
    transform,
    partName,
    image,
    decode,
    exth,
  };
}

// ---- turning it into a book object -----------------------------------------------------------------

const hasContent = (markup) => /<img\b|<image\b|<svg\b|<hr\b/i.test(markup) || markup.replace(/<[^>]*>/g, '').trim().length > 0;

export async function openKf8(palm, start, fileName = '') {
  let core;
  try {
    core = readKf8(palm.record, palm.count, start);
  } catch (error) {
    if (error instanceof BookError) throw error;
    throw damaged('structure');
  }
  const { parts, flows, flowInfo, metadata, decode } = core;
  if (!metadata.title) metadata.title = fileName.replace(/\.(azw3?|mobi|prc|azw4)$/i, '');

  const { partName } = core;
  const partPath = (index) => `${CHAPTER_DIR}${partName(index)}`;

  // ---- sections: one per part; very long parts are cut at paragraph ends ----------------------------------
  const sections = [];
  const splitParts = new Set();
  const anchors = new Map();
  parts.forEach((html, part) => {
    const body = /<body\b[^>]*>/i.exec(html);
    const bodyEnd = html.lastIndexOf('</body>');
    if (html.length <= MAX_SECTION || !body || bodyEnd < body.index + body[0].length) {
      if (hasContent(html)) sections.push({ part, from: 0, to: html.length, head: '', tail: '' });
      return;
    }
    const contentStart = body.index + body[0].length;
    const head = html.slice(0, contentStart);
    const tail = html.slice(bodyEnd);
    const spans = [];
    let begin = contentStart;
    while (bodyEnd - begin > MAX_SECTION) {
      const boundary = /<\/(?:p|div|h[1-6]|blockquote|li)>|<br\s*\/?>/gi;
      boundary.lastIndex = begin + TARGET_SECTION;
      const match = boundary.exec(html);
      const cut = match ? match.index + match[0].length : -1;
      if (cut < 0 || cut >= bodyEnd || cut - begin > MAX_SECTION * 1.5) break;
      spans.push([begin, cut]);
      begin = cut;
    }
    spans.push([begin, bodyEnd]);
    splitParts.add(part);
    for (const [from, to] of spans) {
      if (!hasContent(html.slice(from, to))) continue;
      const index = sections.length;
      sections.push({ part, from, to, head, tail });
      for (const found of html.slice(from, to).matchAll(/\s(id|name|aid)\s*=\s*(["'])([^"']*)\2/gi)) {
        const key = `${part}#${found[1].toLowerCase() === 'aid' ? 'aid-' : ''}${found[3]}`;
        if (!anchors.has(key)) anchors.set(key, index);
      }
    }
  });
  if (!sections.length) throw new BookError('This Kindle book has no text.');
  sections.forEach((section, index) => (section.index = index));

  /** The section that holds `fragment` of part `part` (the first one for a part that was not cut). */
  const sectionFor = (part, fragment = '') => {
    if (splitParts.has(part) && fragment) {
      const found = anchors.get(`${part}#${fragment}`);
      if (found != null) return found;
    }
    const first = sections.find((section) => section.part >= part);
    return (first ?? sections.at(-1)).index;
  };
  const partOfPath = (path) => {
    const match = /^kf8\/part(\d+)\.xhtml$/.exec(path);
    return match ? Number(match[1]) : -1;
  };

  // ---- contents ---------------------------------------------------------------------------------------------
  const resolveEntry = (entry) => {
    if (entry.fid < 0) return null;
    const found = core.target(entry.fid, entry.offset);
    if (!found) return null;
    return { index: sectionFor(found.part, found.id), fragment: found.id };
  };
  const walk = (level, from, to, depth = 0) => {
    const found = [];
    const list = core.outline;
    for (let i = from <= 0 ? 0 : from; i < (to <= 0 ? list.length : Math.min(to, list.length)); i++) {
      const entry = list[i];
      if (entry.level !== level) continue;
      found.push({
        title: entry.title || entry.name,
        target: resolveEntry(entry),
        children: entry.first >= 0 && depth < 24 ? walk(level + 1, entry.first, entry.last + 1, depth + 1) : [],
      });
    }
    return found;
  };
  let items = walk(0, -1, -1);
  let outline = items.length ? buildOutline(items, () => null) : { tree: [], flat: [] };
  if (outline.flat.length < 2) {
    items = [];
    for (const section of sections) {
      const html = parts[section.part].slice(section.from, Math.min(section.to, section.from + 6000));
      const heading = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(html);
      const title = heading ? decode(binaryBytes(heading[2].replace(/<[^>]*>/g, ' '))).replace(/\s+/g, ' ').trim() : '';
      if (title) items.push({ title, target: { index: section.index, fragment: '' } });
    }
    outline = items.length >= 2 ? buildOutline(items, () => null) : { tree: [], flat: [] };
  }

  function flowNumber(path, prefix, extension) {
    if (!path.startsWith(prefix) || !path.endsWith(extension)) return 0;
    return fromBase32(path.slice(prefix.length, -extension.length));
  }

  async function load(index) {
    const section = sections[index];
    const urls = [];
    const prepared = await prepareChapter(decode(binaryBytes(core.transform(section.head + parts[section.part].slice(section.from, section.to) + section.tail))), {
      path: partPath(section.part),
      mime: 'application/xhtml+xml',
      async readStylesheet(path) {
        const number = flowNumber(path, FLOW_PREFIX, '.css');
        return number > 0 && flows[number] != null ? cleanCss(decode(binaryBytes(flows[number]))) : '';
      },
      async imageUrl(path) {
        let blob = null;
        if (path.startsWith(RES_PREFIX)) {
          const found = core.image(fromBase32(path.slice(RES_PREFIX.length)));
          blob = found ? new Blob([found.data], { type: found.type }) : null;
        } else {
          const number = flowNumber(path, FLOW_PREFIX, '.svg');
          if (number > 0 && flows[number]) blob = new Blob([binaryBytes(flows[number])], { type: 'image/svg+xml' });
        }
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        return url;
      },
    });
    return { ...prepared, revoke: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
  }

  return {
    format: 'azw3',
    fixed: false,
    metadata,
    sections: sections.map((section) => ({ index: section.index, size: Math.max(1, section.to - section.from) })),
    outline,
    load,
    resolveLink(fromIndex, path, fragment) {
      // A link to another part of the book (the book's own file names), or to an id inside a part that was cut up.
      if (!path) {
        const part = sections[fromIndex]?.part;
        if (part != null && splitParts.has(part) && fragment) {
          const found = anchors.get(`${part}#${fragment}`);
          if (found != null) return { index: found, fragment };
        }
        return null;
      }
      return this.locate(path, fragment);
    },
    locate(path, fragment = '') {
      const part = partOfPath(path);
      if (part < 0 || part >= parts.length) return null;
      return { index: sectionFor(part, fragment), fragment };
    },
    async cover() {
      if (core.coverOffset >= 0) {
        const found = core.image(core.coverOffset + 1);
        if (found) return new Blob([found.data], { type: found.type });
      }
      return null;
    },
    destroy() {},
  };
}
