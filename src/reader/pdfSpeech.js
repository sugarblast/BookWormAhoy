// Reading aloud for PDFs: one page at a time, from the page on the screen, turning the page as the voice goes on.
//
// The text of a page comes from PDF.js (the same words the search and selection use). PDFs have no real paragraphs,
// so a larger gap between two lines is taken as the start of a new one, and a word cut by a hyphen at the end of a
// line is joined up again. A page with no text (a scan, or only pictures) is skipped.

import { sentencesOf } from '../lib/speech.js';

const QUIET = 700; // ms in which a page turn that we made ourselves is not mistaken for the reader's
const KEEP_PAGES = 5;

/** The paragraphs of a page, from the text items PDF.js reports (see getTextContent). */
export function paragraphsOf(items) {
  const lines = [];
  let text = '';
  let y = null;
  const push = () => {
    if (text.trim()) lines.push({ y: y ?? 0, text: text.trim() });
    text = '';
    y = null;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue; // markers, not text
    const itemY = item.transform?.[5] ?? 0;
    if (text && y !== null && Math.abs(itemY - y) > 2.5) push();
    if (y === null) y = itemY;
    text += item.str;
    if (item.hasEOL) push();
  }
  push();
  if (!lines.length) return [];

  const gaps = lines.slice(1).map((line, i) => Math.abs(lines[i].y - line.y)).filter((gap) => gap > 0).sort((a, b) => a - b);
  const typical = gaps.length ? gaps[Math.floor((gaps.length - 1) * 0.25)] : 0; // the usual line spacing (paragraph gaps are the larger ones)
  const paragraphs = [];
  let current = '';
  lines.forEach((line, i) => {
    const bigGap = i > 0 && typical > 0 && Math.abs(lines[i - 1].y - line.y) > typical * 1.6;
    if (current && bigGap) {
      paragraphs.push(current);
      current = '';
    }
    if (!current) current = line.text;
    else if (/\p{L}-$/u.test(current) && /^\p{Ll}/u.test(line.text)) current = current.slice(0, -1) + line.text; // a word cut by a hyphen
    else current += ` ${line.text}`;
  });
  if (current) paragraphs.push(current);
  return paragraphs;
}

/**
 * @param {object} options
 * @param {() => object} options.getPdf        the PDF.js document
 * @param {() => object} options.getViewer     the PDF.js viewer (currentPageNumber)
 * @param {() => number} options.getNumPages
 * @param {() => void} options.onMoved         the reader turned a page or jumped (not the reading itself)
 */
export function createPdfSpeech({ getPdf, getViewer, getNumPages, onMoved }) {
  const cache = new Map(); // page number -> Promise<Sentence[]>
  let current = 0;
  let quietUntil = 0;
  let lastPage = 0;
  let moving = false; // inside a page change that reading aloud itself asked for
  let reported = false; // ...and PDF.js has already reported it

  function sentencesFor(pageNumber) {
    if (cache.has(pageNumber)) return cache.get(pageNumber);
    const made = (async () => {
      const page = await getPdf().getPage(pageNumber);
      const content = await page.getTextContent();
      const sentences = [];
      for (const paragraph of paragraphsOf(content.items)) {
        for (const sentence of sentencesOf(paragraph, 0, '')) sentences.push({ text: sentence.text, page: pageNumber });
      }
      return sentences;
    })();
    cache.set(pageNumber, made);
    made.catch(() => cache.delete(pageNumber)); // a failed page is tried again next time
    while (cache.size > KEEP_PAGES) cache.delete(cache.keys().next().value);
    return made;
  }

  return {
    lang: '',
    async begin() {
      current = getViewer().currentPageNumber;
      return sentencesFor(current);
    },
    async next() {
      if (current >= getNumPages()) return null;
      current += 1;
      return sentencesFor(current);
    },
    prefetch() {
      if (current < getNumPages()) sentencesFor(current + 1).catch(() => {});
    },
    reveal(sentence) {
      const viewer = getViewer();
      if (!viewer || viewer.currentPageNumber === sentence.page) return;
      moving = true;
      reported = false;
      try {
        viewer.currentPageNumber = sentence.page;
      } finally {
        moving = false;
      }
      if (!reported) quietUntil = performance.now() + QUIET; // PDF.js reports it a moment later: that is ours
    },
    clear() {},
    emptyMessage: () => 'There is no text on this page that Bookworm can read aloud. It may be a scan or only pictures.',
    /** Called with every page change that PDF.js reports. */
    pageChanged(pageNumber) {
      const moved = pageNumber !== lastPage;
      lastPage = pageNumber;
      if (moving) {
        reported = true;
        return;
      }
      if (moved && performance.now() >= quietUntil) onMoved();
    },
    destroy() {
      cache.clear();
    },
  };
}
