// Checks that public/sample-books/ and the list in src/lib/samples.js agree: every listed book has its file, the file is
// exactly `bytes` long and starts like an EPUB (a ZIP whose first entry is "mimetype"), no other file is in the way, and
// every file has a row in SOURCES.md. The app refuses a download whose size differs from `bytes`, so a replaced EPUB
// with an old size would make that book fail to load. Run: node scripts/check-sample-books.mjs

import { readdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SAMPLE_BOOKS } from '../src/lib/samples.js';

const dir = fileURLToPath(new URL('../public/sample-books/', import.meta.url));
const problems = [];

const present = new Set(await readdir(dir));
const sources = await readFile(`${dir}SOURCES.md`, 'utf8').catch(() => '');
if (!sources) problems.push('SOURCES.md is missing');

for (const book of SAMPLE_BOOKS) {
  const file = `${book.id}.epub`;
  present.delete(file);
  let info;
  try {
    info = await stat(`${dir}${file}`);
  } catch {
    problems.push(`${file}: file is missing`);
    continue;
  }
  if (info.size !== book.bytes) problems.push(`${file}: is ${info.size} bytes but samples.js says ${book.bytes}`);
  const head = (await readFile(`${dir}${file}`)).subarray(0, 60).toString('latin1');
  if (!head.startsWith('PK\u0003\u0004') || !head.includes('mimetypeapplication/epub+zip')) problems.push(`${file}: does not start like an EPUB`);
  if (sources && !sources.includes(file)) problems.push(`${file}: has no row in SOURCES.md`);
}
present.delete('SOURCES.md');
for (const extra of present) problems.push(`${extra}: is in public/sample-books/ but not in samples.js`);

const ids = SAMPLE_BOOKS.map((book) => book.id);
if (new Set(ids).size !== ids.length) problems.push('samples.js has a duplicate id');
if (SAMPLE_BOOKS.filter((book) => !book.folder).length !== 1) problems.push('exactly one sample book should be outside the folders');

if (problems.length) {
  console.error(problems.map((line) => `- ${line}`).join('\n'));
  process.exit(1);
}
console.log(`OK: ${SAMPLE_BOOKS.length} sample books, ${SAMPLE_BOOKS.reduce((sum, book) => sum + book.bytes, 0)} bytes.`);
