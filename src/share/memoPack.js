// Memos that travel with a shared book. They are written out as one small JSON file, and everything that
// arrives is checked field by field (the other side could send anything), then saved as the receiver's own memos.

import { db } from '../lib/db.js';
import { MEMO_LIMITS, newMemoId } from '../lib/memos.js';
import { MAX_MEMOS, MAX_MEMO_BYTES } from './config.js';
import { ShareError } from './errors.js';

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const whole = (value, min, max) => (Number.isInteger(value) && value >= min && value <= max ? value : null);
const fraction = (value, min, max) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null);

/** One memo reduced to the fields a memo of that kind has, or null when it does not make sense. */
function clean(raw, pdf) {
  if (!raw || typeof raw !== 'object') return null;
  const quote = text(raw.quote, MEMO_LIMITS.quote);
  if (!quote) return null;
  const note = text(raw.note, MEMO_LIMITS.note);
  const createdAt = whole(raw.createdAt, 0, Date.now() + 86_400_000) ?? Date.now();
  if (pdf) {
    if (raw.kind !== 'pdf') return null;
    const page = whole(raw.page, 1, 100_000);
    if (!page || !Array.isArray(raw.rects) || !raw.rects.length || raw.rects.length > 200) return null;
    const rects = raw.rects.map((rect) => (Array.isArray(rect) && rect.length === 4 ? rect.map((n) => fraction(n, -1, 2)) : null));
    if (rects.some((rect) => !rect || rect.includes(null))) return null;
    return { kind: 'pdf', page, quote, note, rects, createdAt };
  }
  if (raw.kind !== 'book') return null;
  const index = whole(raw.index, 0, 100_000);
  const start = whole(raw.start, 0, 100_000_000);
  const end = whole(raw.end, 0, 100_000_000);
  if (index === null || start === null || end === null || end < start) return null;
  return { kind: 'book', index, start, end, quote, prefix: text(raw.prefix, 400), suffix: text(raw.suffix, 400), frac: fraction(raw.frac, 0, 1) ?? 0, note, createdAt };
}

/** The memos of a book as bytes to send. Throws a ShareError when there are too many to send. */
export function packMemos(memos, format) {
  const pdf = format === 'pdf';
  const list = memos.slice(0, MAX_MEMOS).map((memo) => clean(memo, pdf)).filter(Boolean);
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, memos: list }));
  if (bytes.length > MAX_MEMO_BYTES) throw new ShareError('too-big', 'There are too many memos to send with this book.');
  return { bytes, count: list.length };
}

/** Memos from bytes that arrived. Anything that is not a well-formed memo for this kind of book is left out. */
export function unpackMemos(bytes, format) {
  const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!parsed || !Array.isArray(parsed.memos)) throw new Error('not a memo list');
  const pdf = format === 'pdf';
  return parsed.memos.slice(0, MAX_MEMOS).map((memo) => clean(memo, pdf)).filter(Boolean);
}

/** Saves received memos against a book on the shelf, marked as coming from a friend. Returns how many were saved. */
export async function importMemos(bookId, memos) {
  let saved = 0;
  for (const memo of memos) {
    try {
      await db.put('memos', { ...memo, id: newMemoId(), bookId, fromFriend: true, updatedAt: Date.now() });
      saved++;
    } catch {
      break; // the browser is out of room; the book itself is already safe
    }
  }
  return saved;
}
