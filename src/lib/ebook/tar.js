// A small TAR reader for comic archives (.cbt). It walks the 512-byte headers using Blob slices, so
// a big archive is never loaded into memory whole, and then returns single files on demand.

import { BookError } from './errors.js';

const utf8 = new TextDecoder('utf-8');
const BLOCK = 512;

const field = (bytes, from, length) => {
  const slice = bytes.subarray(from, from + length);
  const end = slice.indexOf(0);
  return utf8.decode(end < 0 ? slice : slice.subarray(0, end));
};

function sizeOf(bytes) {
  if (bytes[124] & 0x80) {
    // base-256 numbers, used for very large files
    let value = 0;
    for (let i = 125; i < 136; i++) value = value * 256 + bytes[i];
    return value;
  }
  return Number.parseInt(field(bytes, 124, 12).trim() || '0', 8) || 0;
}

export async function openTar(blob) {
  const entries = new Map();
  let at = 0;
  let longName = '';
  let paxName = '';
  let zeroBlocks = 0;
  let sawHeader = false;
  while (at + BLOCK <= blob.size && zeroBlocks < 2) {
    const header = new Uint8Array(await blob.slice(at, at + BLOCK).arrayBuffer());
    if (header.every((byte) => byte === 0)) {
      zeroBlocks++;
      at += BLOCK;
      continue;
    }
    zeroBlocks = 0;
    if (!sawHeader && field(header, 257, 5) !== 'ustar' && !/^[0-7 ]*$/.test(field(header, 148, 8).replace(/\0/g, ''))) {
      throw new BookError('This file is not a valid TAR archive, or it is damaged.');
    }
    sawHeader = true;
    const size = sizeOf(header);
    const type = String.fromCharCode(header[156] || 48);
    const dataAt = at + BLOCK;
    const next = dataAt + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'L') {
      longName = field(new Uint8Array(await blob.slice(dataAt, dataAt + size).arrayBuffer()), 0, size);
    } else if (type === 'x') {
      const text = utf8.decode(new Uint8Array(await blob.slice(dataAt, dataAt + size).arrayBuffer()));
      paxName = /(?:^|\n)\d+ path=([^\n]*)/.exec(text)?.[1] ?? '';
    } else if (type === '0' || type === '\0') {
      const prefix = field(header, 345, 155);
      const name = longName || paxName || (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
      longName = '';
      paxName = '';
      if (name && !name.endsWith('/')) entries.set(name, { dataAt, size });
    }
    at = next;
  }
  if (!sawHeader) throw new BookError('This file is not a valid TAR archive, or it is damaged.');

  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    async blob(name, type = '') {
      const entry = entries.get(name);
      if (!entry) throw new BookError(`The archive is missing a file it refers to (${name}).`);
      return blob.slice(entry.dataAt, entry.dataAt + entry.size, type);
    },
    async text(name) {
      return utf8.decode(new Uint8Array(await (await this.blob(name)).arrayBuffer()));
    },
  };
}
