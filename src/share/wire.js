// What the two browsers say to each other over the data channel.
//
//   text messages (JSON, always {type, ...}):
//     receiver -> sender   hello {v, agent} | ready | reject {reason} | stored | failed {reason} | cancel
//     sender -> receiver   metadata {v, name, size, mimeType, totalChunks, memos, memoBytes}
//                          memos-begin {size, totalChunks} | complete | denied | busy | cancel
//   binary messages: a 4-byte big-endian chunk number, then up to 64 KB of the book (or of the memos file)
//
// Order of a transfer: hello, metadata, ready, the book's chunks (0, 1, 2, ...), then if memos are included
// memos-begin and their chunks (numbering starts again at 0), then complete, then stored.

import { CHUNK_BYTES, MAX_MEMOS, MAX_MEMO_BYTES, MAX_SHARE_BYTES, PROTOCOL } from './config.js';

export const chunkCount = (size) => Math.ceil(size / CHUNK_BYTES);

export function sendJson(conn, message) {
  conn.send(JSON.stringify(message));
}

/** A chunk ready to send: its number, then its bytes. */
export function frame(index, bytes) {
  const out = new Uint8Array(4 + bytes.byteLength);
  new DataView(out.buffer).setUint32(0, index);
  out.set(new Uint8Array(bytes), 4);
  return out.buffer;
}

/** Reads one incoming message: { json } or { chunk: { index, bytes } }, or null when it is neither. */
export function parse(data) {
  if (typeof data === 'string') {
    if (data.length > 100_000) return null; // control messages are tiny
    try {
      const json = JSON.parse(data);
      return json && typeof json === 'object' && typeof json.type === 'string' ? { json } : null;
    } catch {
      return null;
    }
  }
  const buffer = data instanceof ArrayBuffer ? data : ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null;
  if (!buffer || buffer.byteLength < 4 || buffer.byteLength > CHUNK_BYTES + 4) return null;
  return { chunk: { index: new DataView(buffer).getUint32(0), bytes: new Uint8Array(buffer, 4) } };
}

/** A name that is safe to show and to store: no folders, no control or direction-flipping characters, not endless. */
export function safeName(raw) {
  let name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '')
    .replace(/[\\/]+/g, '_')
    .trim();
  if (name.length > 200) {
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
    name = name.slice(0, 200 - extension.length) + extension;
  }
  return name;
}

const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/** Checks the sender's description of the book. Returns it cleaned, or { error } in plain words. */
export function readMetadata(message) {
  if (message.v !== PROTOCOL) return { error: 'Your friend is using a different version of Bookworm. Ask them to reload the page and make a new link.' };
  const name = safeName(message.name);
  if (!name) return { error: 'The book came without a name.' };
  if (!whole(message.size, 1, Number.MAX_SAFE_INTEGER)) return { error: 'The book has no size.' };
  if (message.size > MAX_SHARE_BYTES) return { error: `That book is bigger than the ${MAX_SHARE_BYTES / 1024 / 1024} MB sharing limit.` };
  if (message.totalChunks !== chunkCount(message.size)) return { error: 'The book’s details do not add up.' };
  const memos = message.memos ?? 0;
  const memoBytes = message.memoBytes ?? 0;
  if (!whole(memos, 0, MAX_MEMOS) || !whole(memoBytes, 0, MAX_MEMO_BYTES) || (memos === 0) !== (memoBytes === 0)) return { error: 'The memos’ details do not add up.' };
  const mimeType = typeof message.mimeType === 'string' && /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/.test(message.mimeType) ? message.mimeType : '';
  return { name, size: message.size, mimeType, totalChunks: message.totalChunks, memos, memoBytes };
}

/** A phrase for who is on the other end ("Chrome on Windows"), shown before the sender approves. */
export function deviceLabel() {
  const ua = navigator.userAgent || '';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'a device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
  return `${browser} on ${os}`;
}

/** What the sender reads out of the other side's "hello" (the other side could say anything, so it is trimmed). */
export const cleanLabel = (value) => String(value ?? '').replace(/[^\w .,()+\-]/g, '').trim().slice(0, 60) || 'a device';

/** Speed over the last couple of seconds, in bytes per second. `samples` is a list of [time ms, bytes]. */
export function windowSpeed(samples, now, bytes) {
  samples.push([now, bytes]);
  while (samples.length > 2 && now - samples[0][0] > 2000) samples.shift();
  const [t0, b0] = samples[0];
  return now > t0 ? Math.max(0, (bytes - b0) / ((now - t0) / 1000)) : 0;
}
