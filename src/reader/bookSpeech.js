// Reading aloud for ebooks: where the text comes from, and how the page follows the voice.
//
// The current chapter's text is taken from the page frame (lib/anchor.js collect, the same text memos use), cut into
// blocks (paragraphs, headings, list items, table cells, lines of a poem) and then into sentences (lib/speech.js).
// Each sentence remembers where it is in the chapter, so that it can be highlighted and its page turned to.
// Reading starts at the first sentence on the screen and carries on through the following chapters.

import { collect, rangeAt } from '../lib/anchor.js';
import { sentencesOf } from '../lib/speech.js';

const BLOCKS = new Set([
  'P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TD', 'TH', 'DT', 'DD', 'PRE', 'SECTION', 'ARTICLE',
  'ASIDE', 'HEADER', 'FOOTER', 'FIGCAPTION', 'CAPTION', 'SUMMARY',
]);
const NOTE_MARK = /^[\[(]?[\d*†‡]{1,3}[\])]?$/; // "1", "[2]", "*": a footnote's number is not read out
const QUIET = 700; // ms in which a page turn or scroll that we made ourselves is not mistaken for the reader's

const blockOf = (node, root) => {
  for (let el = node.parentNode; el && el !== root; el = el.parentNode) if (BLOCKS.has(el.nodeName)) return el;
  return root;
};

/** Text that is not part of the story: navigation, hidden elements, footnote numbers. */
function skipped(node, root) {
  for (let el = node.parentNode; el && el !== root; el = el.parentNode) {
    if (el.nodeName === 'NAV' || el.hidden || el.getAttribute?.('aria-hidden') === 'true') return true;
    if (el.nodeName === 'SUP' && NOTE_MARK.test(node.data.trim())) return true;
  }
  return false;
}

/** Runs of text nodes that belong together: [{ start, end }] in positions of the chapter's text. */
function blocksOf(doc, map) {
  const root = doc.body;
  // A <br> ends a line of a poem or an address: the text after it starts a new block.
  const afterBreak = new Set();
  for (const br of root.querySelectorAll('br')) {
    let lo = 0;
    let hi = map.nodes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (br.compareDocumentPosition(map.nodes[mid]) & 4) hi = mid; // 4: the node follows the <br>
      else lo = mid + 1;
    }
    if (lo < map.nodes.length) afterBreak.add(lo);
  }
  const blocks = [];
  let current = null;
  map.nodes.forEach((node, i) => {
    if (skipped(node, root)) {
      current = null;
      return;
    }
    const block = blockOf(node, root);
    if (!current || current.block !== block || afterBreak.has(i)) {
      current = { block, start: map.starts[i], end: map.starts[i] };
      blocks.push(current);
    }
    current.end = map.starts[i] + node.data.length;
  });
  return blocks;
}

/**
 * @param {object} options
 * @param {object} options.view      the book view (bookView.js)
 * @param {object} options.book      the opened book (sections, metadata)
 * @param {() => void} options.onMoved  the reader turned a page or jumped (not the reading itself)
 */
export function createBookSpeech({ view, book, onMoved }) {
  let map = null;
  let chapter = -1; // the chapter the sentences were made from
  let language = '';
  let quietUntil = 0;
  let lastSpot = '';
  let moving = false; // inside a page turn that reading aloud itself asked for
  let reported = false; // ...and that turn has already been reported

  function prepare() {
    const doc = view.doc;
    if (!doc?.body) return [];
    map = collect(doc.body);
    chapter = view.index;
    language = doc.documentElement.lang || book.metadata?.language || '';
    const sentences = [];
    for (const block of blocksOf(doc, map)) sentences.push(...sentencesOf(map.text.slice(block.start, block.end), block.start, language));
    return sentences;
  }

  function rangeFor(start, end) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const range = map && rangeAt(map, start, end);
      // A memo that was added meanwhile splits text nodes: look at the chapter again (its text has not changed).
      if (range && range.startContainer.isConnected && range.endContainer.isConnected) return range;
      if (view.doc?.body) map = collect(view.doc.body);
    }
    return null;
  }

  return {
    get lang() {
      return language;
    },
    async begin() {
      const all = prepare();
      const at = view.firstVisibleOffset(map);
      if (at == null) return all;
      const from = all.findIndex((sentence) => sentence.start >= at);
      return from < 0 ? [] : all.slice(from);
    },
    async next() {
      const target = view.index + 1;
      if (target >= book.sections.length) return null;
      quietUntil = Infinity;
      try {
        await view.open(target, {});
      } finally {
        quietUntil = performance.now() + QUIET;
      }
      return prepare();
    },
    reveal(sentence) {
      if (view.index !== chapter) return; // the reader has gone elsewhere: the engine is about to start again from there
      const range = rangeFor(sentence.start, sentence.end);
      if (!range) return;
      // Turning to the sentence's page is reported straight away (pages) or a moment later (scrolling). Reports of
      // our own move must not be taken for the reader's, but the reader's own move must never be missed.
      moving = true;
      reported = false;
      let moved = false;
      try {
        moved = view.showRange(range);
      } finally {
        moving = false;
      }
      if (moved && !reported) quietUntil = performance.now() + QUIET;
      view.highlight(range);
    },
    clear() {
      view.highlight(null);
    },
    emptyMessage: () => 'There is no text on this page that Bookworm can read aloud.',
    /** Called with every report of the reading position (see bookView onRelocate). */
    relocated(info) {
      const spot = `${info.index}:${info.page}:${Math.round(info.fraction * 5000)}`;
      const moved = spot !== lastSpot; // saving the place reports the same position again: that is not a move
      lastSpot = spot;
      if (moving) {
        reported = true;
        return;
      }
      if (moved && performance.now() >= quietUntil) onMoved();
    },
    destroy() {
      view.highlight(null);
    },
  };
}
