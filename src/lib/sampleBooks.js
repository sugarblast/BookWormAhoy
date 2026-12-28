// "Sample books": copies the ten bundled public-domain books (samples.js) into this browser and sorts nine of them
// into genre folders. The shelf calls this and shows the result; nothing here touches the screen.
//
// A book already on the shelf (by its sample id) is skipped, so pressing the button twice adds nothing twice,
// and pressing it after removing a few brings back just those. A folder that already has the right name is
// reused rather than duplicated.

import { SAMPLE_BOOKS, fetchSample } from './samples.js';
import { saveBook } from './shelf.js';
import { createFolder, folderNamed, moveBook, nameProblem } from './folders.js';

/** Puts a saved sample book in its genre folder (made on first use), or leaves it on the main shelf when it has none. */
function place(data, bookId, book) {
  if (!book.folder) return false;
  let folder = folderNamed(data, book.folder);
  if (!folder) {
    if (nameProblem(data, book.folder)) return false; // too many folders already: the book simply stays on the shelf
    folder = createFolder(data, book.folder);
  }
  moveBook(data, bookId, folder.id);
  return true;
}

/**
 * have:     Set of sample ids already on the shelf
 * folders:  the shelf's folder data (folders.js); changed here, and `persist()` is awaited after each book is placed so
 *           an interrupted run still leaves the books that arrived in their folders
 * onProgress({ name, index, total, fraction }): index counts from 1 over the books still to add; fraction is 0..1 over all their bytes
 * signal:   an AbortSignal; aborting stops after cancelling the download in progress
 *
 * Returns { added: [bookId], already: number, failed: [message], full: boolean, aborted: boolean }.
 * It never throws: a book that cannot be added is reported in `failed` and the next one is tried, except when the browser
 * is out of room or the site cannot be reached (then every other book would fail the same way, so it stops).
 */
export async function addSampleBooks({ have = new Set(), folders, persist, onProgress, signal } = {}) {
  const result = { added: [], already: 0, failed: [], full: false, aborted: false };
  const todo = SAMPLE_BOOKS.filter((book) => !have.has(book.id));
  result.already = SAMPLE_BOOKS.length - todo.length;
  const totalBytes = todo.reduce((sum, book) => sum + book.bytes, 0) || 1;
  let doneBytes = 0;

  for (const [index, book] of todo.entries()) {
    if (signal?.aborted) {
      result.aborted = true;
      break;
    }
    const report = (fraction) => onProgress?.({ name: book.name.replace(/\.epub$/i, ''), index: index + 1, total: todo.length, fraction: (doneBytes + fraction * book.bytes) / totalBytes });
    report(0);
    try {
      const blob = await fetchSample(book, { signal, onProgress: report });
      const saved = await saveBook({ name: book.name, size: blob.size, blob, origin: 'sample', sample: book.id });
      result.added.push(saved.id);
      try {
        if (place(folders, saved.id, book)) await persist?.();
      } catch {
        /* the book is saved; it just stays on the main shelf */
      }
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') {
        result.aborted = true;
        break;
      }
      const title = book.name.replace(/\.epub$/i, '');
      // Bookworm's own "no room" sentence is already plain; a raw browser quota error is not.
      const noRoom = error?.name === 'StorageFullError' || error?.stage === 'store';
      result.failed.push(error?.name === 'StorageFullError' ? error.message : noRoom ? `Could not store “${title}”. Your browser may be out of space.` : error?.message || `Could not add “${title}”.`);
      if (noRoom) {
        result.full = true;
        break;
      }
      if (error?.network) break;
    }
    doneBytes += book.bytes;
  }
  return result;
}
