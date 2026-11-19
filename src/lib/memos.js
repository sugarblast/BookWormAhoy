// Memos: a note attached to a highlighted passage, per book. They live in the browser's IndexedDB
// next to reading progress (store `memos`) and are never sent anywhere.
//
// A memo record:
//   { id, bookId, kind, quote, note, createdAt, updatedAt, ...where }
// where `where` depends on the kind of book:
//   kind 'pdf'   page (1-based), rects: [[x, y, w, h], ...] as fractions of the page's width and height
//   kind 'book'  index (section), start / end (character offsets in the section's text), prefix / suffix
//                (a little text on each side, used to find the passage again), frac (start's place in the section)

import { db } from './db.js';

export const MEMO_LIMITS = { quote: 10000, note: 5000 };

export function newMemoId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** How many memos a book has, without opening a reader (used before a book is removed). */
export async function countMemos(bookId) {
  try {
    return (await db.all('memos')).filter((memo) => memo.bookId === bookId).length;
  } catch {
    return 0;
  }
}

export async function deleteMemosOf(bookId) {
  try {
    const mine = (await db.all('memos')).filter((memo) => memo.bookId === bookId);
    await Promise.allSettled(mine.map((memo) => db.delete('memos', memo.id)));
  } catch {
    /* nothing stored, nothing to delete */
  }
}

/** Reading order: PDF by page then position on the page, books by section then position in it. */
export function inReadingOrder(a, b) {
  if (a.kind === 'pdf' && b.kind === 'pdf') return a.page - b.page || (a.rects?.[0]?.[1] ?? 0) - (b.rects?.[0]?.[1] ?? 0) || (a.rects?.[0]?.[0] ?? 0) - (b.rects?.[0]?.[0] ?? 0);
  if (a.kind === 'book' && b.kind === 'book') return a.index - b.index || a.start - b.start;
  return a.createdAt - b.createdAt;
}

/** The memos of one open book, kept in memory and mirrored to IndexedDB. */
export function createMemoStore(bookId) {
  let items = [];
  const listeners = new Set();
  const emit = () => {
    for (const listener of [...listeners]) listener(items);
  };
  const replace = (memo) => {
    items = [...items.filter((item) => item.id !== memo.id), memo].sort(inReadingOrder);
  };

  return {
    async load() {
      try {
        items = (await db.all('memos')).filter((memo) => memo.bookId === bookId).sort(inReadingOrder);
      } catch {
        items = [];
      }
      emit();
      return items;
    },
    get items() {
      return items;
    },
    get(id) {
      return items.find((item) => item.id === id) ?? null;
    },
    /** Adds or updates a memo. Rejects when the browser cannot store it, so the editor can say so. */
    async save(memo) {
      const record = { ...memo, bookId, quote: String(memo.quote).slice(0, MEMO_LIMITS.quote), note: String(memo.note).slice(0, MEMO_LIMITS.note), updatedAt: Date.now() };
      record.createdAt ??= record.updatedAt;
      await db.put('memos', record);
      replace(record);
      emit();
      return record;
    },
    async remove(id) {
      await db.delete('memos', id);
      items = items.filter((item) => item.id !== id);
      emit();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
