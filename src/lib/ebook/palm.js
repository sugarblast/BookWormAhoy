// Shared low-level pieces for the Palm-database family: MOBI/PRC/AZW (MOBI 6), AZW3 (KF8)
// and plain PalmDOC. A Palm database is a table of records; the first holds headers, the
// next ones hold the (compressed) text, and after those come the images and other resources.

import { BookError } from './errors.js';

export const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));

/** Bytes to a string with one character per byte, so offsets in the book's own markup stay valid. */
export function binaryString(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/** A binary string (one char per byte) back to bytes. */
export function binaryBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

export function imageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  return '';
}

// ---- PalmDOC compression ---------------------------------------------------------------

export function palmDecompress(input) {
  let buffer = new Uint8Array(Math.max(4096 * 2, input.length * 8));
  let length = 0;
  const ensure = (extra) => {
    if (length + extra <= buffer.length) return;
    const bigger = new Uint8Array(Math.max(buffer.length * 2, length + extra));
    bigger.set(buffer.subarray(0, length));
    buffer = bigger;
  };
  let i = 0;
  while (i < input.length) {
    const c = input[i++];
    if (c === 0 || (c >= 0x09 && c <= 0x7f)) {
      ensure(1);
      buffer[length++] = c;
    } else if (c <= 0x08) {
      ensure(c);
      for (let n = 0; n < c && i < input.length; n++) buffer[length++] = input[i++];
    } else if (c >= 0xc0) {
      ensure(2);
      buffer[length++] = 0x20;
      buffer[length++] = c ^ 0x80;
    } else {
      const pair = (c << 8) | (input[i++] ?? 0);
      const distance = (pair >> 3) & 0x7ff;
      const count = (pair & 7) + 3;
      if (!distance || distance > length) continue; // damaged back-reference: skip it
      ensure(count);
      for (let n = 0; n < count; n++) {
        buffer[length] = buffer[length - distance];
        length++;
      }
    }
  }
  return buffer.slice(0, length);
}

// ---- HUFF/CDIC compression (some older Mobipocket books) ---------------------------------

/** Reads the HUFF and CDIC records and returns a function that unpacks one text record. */
export function huffcdicUnpacker(huff, cdics) {
  const invalid = () => new BookError('This MOBI book uses a compression table that is damaged.');
  const hv = new DataView(huff.buffer, huff.byteOffset, huff.byteLength);
  if (ascii(huff, 0, 8) !== 'HUFF\u0000\u0000\u0000\u0018') throw invalid();
  const off1 = hv.getUint32(8);
  const off2 = hv.getUint32(12);

  const dict1 = [];
  for (let i = 0; i < 256; i++) {
    const v = hv.getUint32(off1 + i * 4);
    const codelen = v & 0x1f;
    const term = v & 0x80;
    if (!codelen || (codelen <= 8 && !term)) throw invalid();
    dict1.push({ codelen, term, maxcode: (((v >>> 8) + 1) * 2 ** (32 - codelen)) - 1 });
  }
  const mincode = [0];
  const maxcode = [0];
  for (let codelen = 1; codelen <= 32; codelen++) {
    const lo = hv.getUint32(off2 + (codelen - 1) * 8);
    const hi = hv.getUint32(off2 + (codelen - 1) * 8 + 4);
    mincode[codelen] = lo * 2 ** (32 - codelen);
    maxcode[codelen] = (hi + 1) * 2 ** (32 - codelen) - 1;
  }

  const dictionary = [];
  for (const cdic of cdics) {
    if (ascii(cdic, 0, 8) !== 'CDIC\u0000\u0000\u0000\u0010') throw invalid();
    const cv = new DataView(cdic.buffer, cdic.byteOffset, cdic.byteLength);
    const phrases = cv.getUint32(8);
    const bits = cv.getUint32(12);
    const n = Math.min(2 ** bits, phrases - dictionary.length);
    for (let i = 0; i < n; i++) {
      const at = 16 + cv.getUint16(16 + i * 2);
      const blen = cv.getUint16(at);
      dictionary.push({ slice: cdic.subarray(at + 2, at + 2 + (blen & 0x7fff)), done: Boolean(blen & 0x8000), bytes: null });
    }
  }

  const peek32 = (data, bit) => {
    const at = bit >> 3;
    const shift = bit & 7;
    const b = (i) => data[at + i] ?? 0;
    const value = ((b(0) * 256 + b(1)) * 256 + b(2)) * 256 + b(3);
    return ((value << shift) | (b(4) >> (8 - shift))) >>> 0;
  };

  function unpack(data, depth = 0) {
    if (depth > 32) throw invalid();
    const out = [];
    let size = 0;
    let bit = 0;
    let left = data.length * 8;
    while (true) {
      const code = peek32(data, bit);
      let { codelen, term, maxcode: top } = dict1[code >>> 24];
      if (!term) {
        while (code < mincode[codelen]) codelen++;
        top = maxcode[codelen];
      }
      bit += codelen;
      left -= codelen;
      if (left < 0) break;
      const index = Math.floor((top - code) / 2 ** (32 - codelen));
      const entry = dictionary[index];
      if (!entry) throw invalid();
      if (!entry.bytes) {
        entry.bytes = entry.done ? entry.slice : unpack(entry.slice, depth + 1);
        entry.done = true;
      }
      out.push(entry.bytes);
      size += entry.bytes.length;
    }
    const joined = new Uint8Array(size);
    let at = 0;
    for (const piece of out) {
      joined.set(piece, at);
      at += piece.length;
    }
    return joined;
  }
  return (data) => unpack(data);
}

// ---- the Palm database and the MOBI header -------------------------------------------------

/** Splits a Palm database into records. `ident` is the 8-byte type such as BOOKMOBI or TEXtREAd. */
export function openPalm(bytes, invalid) {
  if (bytes.length < 90) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ident = ascii(bytes, 60, 8);
  if (ident !== 'BOOKMOBI' && ident !== 'TEXtREAd') throw invalid();
  const count = view.getUint16(76);
  if (!count || 78 + count * 8 > bytes.length) throw invalid();
  const offsets = [];
  for (let i = 0; i < count; i++) offsets.push(view.getUint32(78 + i * 8));
  offsets.push(bytes.length);
  for (let i = 0; i < offsets.length - 1; i++) if (offsets[i] > offsets[i + 1] || offsets[i] > bytes.length) throw invalid();
  return { ident, count, record: (i) => bytes.subarray(offsets[i], offsets[i + 1]) };
}

/** The EXTH metadata block after a MOBI header: a list of { type, data }. */
export function readExth(head, headerLength, exthFlags) {
  const entries = [];
  const at = 16 + headerLength;
  if (!(exthFlags & 0x40) || at + 12 > head.length || ascii(head, at, 4) !== 'EXTH') return entries;
  const h = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const total = h.getUint32(at + 8);
  let cursor = at + 12;
  for (let n = 0; n < total && cursor + 8 <= head.length; n++) {
    const type = h.getUint32(cursor);
    const size = h.getUint32(cursor + 4);
    if (size < 8 || cursor + size > head.length) break;
    entries.push({ type, data: head.subarray(cursor + 8, cursor + size) });
    cursor += size;
  }
  return entries;
}

/** How many bytes at the end of a text record are bookkeeping, not text. */
export function trailingSize(data, flags) {
  let trimmed = 0;
  const varintAt = (end) => {
    let value = 0;
    let shift = 0;
    for (let at = end - 1; at >= 0; at--) {
      const byte = data[at];
      value |= (byte & 0x7f) << shift;
      shift += 7;
      if (byte & 0x80 || shift >= 28) break;
    }
    return value;
  };
  for (let rest = flags >> 1; rest; rest >>= 1) {
    if (rest & 1) trimmed += varintAt(data.length - trimmed);
  }
  if (flags & 1) trimmed += (data[data.length - trimmed - 1] & 3) + 1;
  return Math.min(trimmed, data.length);
}

/**
 * Reads the header fields every Palm/MOBI flavour shares from the record that starts a book
 * (record 0 of a MOBI 6 or KF8-only file, or the record after BOUNDARY in a combined file).
 */
export function readMobiHeader(head, invalid) {
  if (head.length < 132 || ascii(head, 16, 4) !== 'MOBI') throw invalid('This file has no MOBI header, so Bookworm cannot read it.');
  const h = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const headerLength = h.getUint32(20);
  return {
    h,
    compression: h.getUint16(0),
    textRecords: h.getUint16(8),
    encryption: h.getUint16(12),
    headerLength,
    encodingCode: h.getUint32(28),
    version: h.getUint32(36),
    fullNameAt: h.getUint32(84),
    fullNameLength: h.getUint32(88),
    firstResource: h.getUint32(108),
    exthFlags: h.getUint32(128),
    extraFlags: headerLength >= 0xe4 && head.length >= 0xf4 && (h.getUint32(0x68) >= 5 || h.getUint32(36) >= 5) ? h.getUint32(0xf0) & 0xffff : 0,
  };
}

export const COMPRESSION_MESSAGE =
  'This MOBI uses a compression method that Bookworm cannot read. Convert it to EPUB with the free Calibre app and add that instead.';

/**
 * Builds the function that turns one stored text record into text, for compression 1 (none),
 * 2 (PalmDOC) or 17480 (HUFF/CDIC). `start` is the record number of this book's first record.
 */
export function textUnpacker(head, header, record, start, count) {
  if (header.compression === 1) return (data) => data.slice();
  if (header.compression === 2) return palmDecompress;
  if (header.compression === 17480) {
    const huffAt = header.h.getUint32(0x70) + start;
    const huffCount = header.h.getUint32(0x74);
    if (!huffCount || huffAt + huffCount > count) throw new BookError(COMPRESSION_MESSAGE, 'unsupported');
    const cdics = [];
    for (let i = 1; i < huffCount; i++) cdics.push(record(huffAt + i));
    return huffcdicUnpacker(record(huffAt), cdics);
  }
  throw new BookError(COMPRESSION_MESSAGE, 'unsupported');
}

/** Joins the text records of the book that starts at record `start` into one byte array. */
export function readRawText(record, header, head, start, count) {
  const unpack = textUnpacker(head, header, record, start, count);
  const pieces = [];
  let total = 0;
  for (let i = 1; i <= header.textRecords && start + i < count; i++) {
    let data = record(start + i);
    data = data.subarray(0, data.length - trailingSize(data, header.extraFlags));
    const text = unpack(data);
    pieces.push(text);
    total += text.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}
