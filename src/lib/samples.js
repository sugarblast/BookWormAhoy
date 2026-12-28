// Sample books: ten free, public-domain ebooks that ship with the site (public/sample-books/), so a first visit
// has something to open. They are served from this site like its logo, so adding them contacts no one else.
// "Sample books" in the Add books window copies them into this browser like any other book (see sampleBooks.js).
//
// Where they come from and why they are free to use: public/sample-books/SOURCES.md.
// `bytes` must equal the size of the file; `node scripts/check-sample-books.mjs` checks it.

export const SAMPLE_CREDIT = 'Free public-domain editions from Standard Ebooks.';

/**
 * id:     the file name without ".epub" in public/sample-books/ (and the key that stops a book being added twice)
 * name:   the file name the book is saved under; the shelf shows it without ".epub", so it carries the author
 * folder: the genre folder it goes in, or null for the main shelf (one famous book stays out of the folders)
 */
export const SAMPLE_BOOKS = [
  { id: 'frankenstein', name: 'Frankenstein - Mary Shelley.epub', folder: null, bytes: 685650 },
  { id: 'the-adventures-of-sherlock-holmes', name: 'The Adventures of Sherlock Holmes - Arthur Conan Doyle.epub', folder: 'Mystery & Detective', bytes: 1501387 },
  { id: 'the-moonstone', name: 'The Moonstone - Wilkie Collins.epub', folder: 'Mystery & Detective', bytes: 1346639 },
  { id: 'the-time-machine', name: 'The Time Machine - H. G. Wells.epub', folder: 'Science Fiction', bytes: 530168 },
  { id: 'flatland', name: 'Flatland - Edwin A. Abbott.epub', folder: 'Science Fiction', bytes: 879109 },
  { id: 'dracula', name: 'Dracula - Bram Stoker.epub', folder: 'Gothic & Horror', bytes: 570717 },
  { id: 'dr-jekyll-and-mr-hyde', name: 'The Strange Case of Dr Jekyll and Mr Hyde - Robert Louis Stevenson.epub', folder: 'Gothic & Horror', bytes: 328832 },
  { id: 'the-call-of-the-wild', name: 'The Call of the Wild - Jack London.epub', folder: 'Adventure & Fantasy', bytes: 1291751 },
  { id: 'the-wonderful-wizard-of-oz', name: 'The Wonderful Wizard of Oz - L. Frank Baum.epub', folder: 'Adventure & Fantasy', bytes: 606828 },
  { id: 'around-the-world-in-eighty-days', name: 'Around the World in Eighty Days - Jules Verne.epub', folder: 'Adventure & Fantasy', bytes: 1286053 },
];

/** Where a sample book is served from. BASE_URL keeps the path right on any host or sub-path (the build uses a relative base). */
export const sampleUrl = (book) => `${import.meta.env.BASE_URL}sample-books/${book.id}.epub`;

/**
 * Downloads one sample book from this site. `onProgress(0..1)` is called as bytes arrive. Throws an Error with a
 * plain sentence (`.network = true` when the site could not be reached at all) or an AbortError when `signal` fires.
 */
export async function fetchSample(book, { onProgress, signal } = {}) {
  const title = book.name.replace(/\.epub$/i, '');
  let response;
  try {
    response = await fetch(sampleUrl(book), { signal, credentials: 'omit' });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw Object.assign(new Error('Could not download the sample books. Check your connection and try again.'), { network: true });
  }
  if (!response.ok) throw new Error(`Could not download “${title}” (the site answered ${response.status}).`);

  const chunks = [];
  let loaded = 0;
  try {
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        onProgress?.(Math.min(1, loaded / book.bytes));
      }
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      chunks.push(bytes);
      loaded = bytes.length;
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw Object.assign(new Error('The download was interrupted. Check your connection and try again.'), { network: true });
  }
  // A page that is not the book (an error page, a half-sent file) never has exactly the book's size.
  if (loaded !== book.bytes) throw new Error(`“${title}” did not download completely. Try again.`);
  onProgress?.(1);
  return new Blob(chunks, { type: 'application/epub+zip' });
}
