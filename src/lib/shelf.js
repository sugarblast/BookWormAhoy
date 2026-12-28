// Putting a book into this browser's storage. Shared by "Add books" (device, Dropbox) and by receiving a
// book from a friend, so every way in goes through the same checks.

import { db } from './db.js';
import { detectFormat } from './formats.js';
import { resolveFormat } from './ebook/sniff.js';
import { assertRoom } from './storage.js';

/**
 * Looks inside the file to settle what it is (the name is only a hint, so a RAR archive called .cbz or a Kindle KFX
 * package is refused; a book with DRM is stored like any other and explains itself when opened), checks there is room, and saves it. Returns { id, fileId, format }.
 * A thrown error has `stage`: 'format' (Bookworm cannot read it) or 'store' (no room, or the browser refused).
 * `sample` is the id of a sample book (see samples.js), kept so the same one is not added twice.
 */
export async function saveBook({ name, size, blob, origin, sample }) {
  let format = detectFormat(name, blob.type) ?? 'pdf';
  try {
    format = await resolveFormat(blob, format, name);
  } catch (error) {
    if (error && typeof error === 'object') error.stage = 'format';
    throw error;
  }
  try {
    await assertRoom(size, name);
    const fileId = crypto.randomUUID();
    const record = { id: fileId, name, size, blob, format, addedAt: Date.now(), origin };
    if (sample) record.sample = sample;
    await db.put('files', record);
    return { id: `local:${fileId}`, fileId, format };
  } catch (error) {
    if (error && typeof error === 'object') error.stage = 'store';
    throw error;
  }
}
