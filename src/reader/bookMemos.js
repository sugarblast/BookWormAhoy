// Memos in reflowable books (EPUB, MOBI, FB2, text, ...).
//
// This watches the chapter frame that bookView.js builds: it offers "Add memo" when text is selected,
// draws the highlights of the book's memos into each chapter as it opens, and opens a memo when its
// highlight is clicked. Where a memo is stored and how a passage is found again is in lib/anchor.js.

import { collect, contextOf, marksOf, rangeAt, resolve, selectionOffsets, unwrap, wrap } from '../lib/anchor.js';
import { newMemoId } from '../lib/memos.js';
import { squash } from './memoUi.js';

const SETTLE_MS = 220; // wait for a touch selection (dragging its handles) to stop changing before offering the button
const isPhone = () => matchMedia('(max-width: 640px)').matches;

/**
 * @param {object} options
 * @param {HTMLElement} options.stage    the element holding the chapter frame
 * @param {object} options.store         from lib/memos.js
 * @param {object} options.editor        from memoUi.js
 * @param {object} options.bubble        from memoUi.js
 * @param {(message: string) => void} options.notify  shows a short message
 */
export function createBookMemos({ stage, store, editor, bubble, notify }) {
  let doc = null;
  let index = -1;
  let timer = 0;
  let pointerDown = false;
  let swallowedAt = 0;
  const missing = new Set(); // memos whose passage could not be found in the open chapter

  const frame = () => stage.querySelector('iframe');

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(evaluate, SETTLE_MS);
  };

  // A phone does not always report a change of selection from inside the frame (and a selection that was made by a
  // long press can be gone a moment later), so on touch screens the selection is also looked at a few times a second.
  let seen = '';
  const poll = setInterval(() => {
    if (!doc || editor.isOpen || document.visibilityState !== 'visible' || !matchMedia('(pointer: coarse)').matches) return;
    const selection = doc.getSelection();
    const now = selection && !selection.isCollapsed ? selection.toString() : '';
    if (now === seen) return;
    seen = now;
    schedule();
  }, 400);

  /* ---------------------------------------------------------------- *
   * Rectangles (the frame's own coordinates become the page's)
   * ---------------------------------------------------------------- */

  function visible(rect) {
    const root = doc?.documentElement;
    return Boolean(root) && rect.width + rect.height > 0 && rect.right > 0 && rect.left < root.clientWidth && rect.bottom > 0 && rect.top < root.clientHeight;
  }

  function inPage(rect) {
    const origin = frame().getBoundingClientRect();
    return { left: rect.left + origin.left, right: rect.right + origin.left, top: rect.top + origin.top, bottom: rect.bottom + origin.top, width: rect.width, height: rect.height };
  }

  const visibleRects = (rects) => [...rects].filter(visible);

  function union(rects) {
    if (!rects.length) return null;
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const rect of rects) {
      box.left = Math.min(box.left, rect.left);
      box.top = Math.min(box.top, rect.top);
      box.right = Math.max(box.right, rect.right);
      box.bottom = Math.max(box.bottom, rect.bottom);
    }
    return inPage({ ...box, width: box.right - box.left, height: box.bottom - box.top });
  }

  const markRect = (id) => (doc ? union(visibleRects(marksOf(doc.body, id).flatMap((mark) => [...mark.getClientRects()]))) : null);

  /* ---------------------------------------------------------------- *
   * Highlights
   * ---------------------------------------------------------------- */

  const makeMark = (id) => {
    const mark = doc.createElement('mark');
    mark.className = 'bw-memo';
    mark.dataset.memo = id;
    return mark;
  };

  /** Makes the chapter's highlights match the store: draws the new ones, removes the deleted ones. */
  function sync() {
    if (!doc) return;
    const mine = store.items.filter((memo) => memo.kind === 'book' && memo.index === index);
    const known = new Set(mine.map((memo) => memo.id));
    for (const id of new Set([...doc.querySelectorAll('mark[data-memo]')].map((mark) => mark.dataset.memo))) {
      if (!known.has(id)) unwrap(doc.body, id);
    }
    for (const memo of mine) {
      if (!marksOf(doc.body, memo.id).length && !missing.has(memo.id)) {
        const map = collect(doc.body);
        const found = resolve(map, memo);
        const marks = found ? wrap(map, found.start, found.end, () => makeMark(memo.id)) : [];
        if (!marks.length) missing.add(memo.id);
      }
      const hint = squash(memo.note).slice(0, 200);
      for (const mark of marksOf(doc.body, memo.id)) mark.title = hint;
    }
  }

  /** Called by the book view each time a chapter's document has been created. */
  function attach(chapterDoc, chapterIndex) {
    doc = chapterDoc;
    index = chapterIndex;
    missing.clear();
    bubble.hide();
    editor.requestClose();
    sync();

    doc.addEventListener('selectionchange', schedule);
    doc.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') pointerDown = event.button === 0;
      if (editor.isOpen || bubble.shown) swallowedAt = Date.now();
      bubble.hide();
      if (!event.target.closest?.('mark[data-memo]')) editor.requestClose(); // the frame is another document: the editor cannot see this click
    });
    doc.addEventListener('pointerup', () => {
      pointerDown = false;
      setTimeout(evaluate, 0);
    });
    doc.addEventListener('pointercancel', () => (pointerDown = false));
    doc.addEventListener('pointermove', (event) => {
      if (pointerDown && event.buttons === 0) pointerDown = false; // the button was let go outside the frame
    }, { passive: true });
    // A tap on a highlight opens its memo. It is worked out from the touch events as well as from "click", because a
    // phone does not always send a click for a tap on text (the click that follows a tap handled here is ignored).
    let markTouch = null;
    let markTapAt = 0;
    doc.addEventListener('touchstart', (event) => {
      const touch = event.touches.length === 1 ? event.touches[0] : null;
      markTouch = touch
        ? { x: touch.clientX, y: touch.clientY, t: performance.now(), mark: event.target.closest?.('mark[data-memo]'), link: event.target.closest?.('a[data-bw]'), hadSelection: Boolean(doc.getSelection()?.toString()) }
        : null;
    }, { passive: true });
    doc.addEventListener('touchcancel', () => (markTouch = null), { passive: true });
    doc.addEventListener('touchend', (event) => {
      const start = markTouch;
      markTouch = null;
      const end = event.changedTouches[0];
      if (!start?.mark || start.link || start.hadSelection || !end || doc.getSelection()?.toString()) return;
      if (Math.hypot(end.clientX - start.x, end.clientY - start.y) > 10 || performance.now() - start.t > 500) return;
      markTapAt = Date.now();
      open(start.mark.dataset.memo);
    }, { passive: true });
    doc.addEventListener('click', (event) => {
      if (doc.getSelection()?.toString()) return; // the reader is selecting text, not asking for a memo
      if (event.target.closest?.('a[data-bw]')) return; // links keep working inside highlights
      if (Date.now() - markTapAt < 800) return; // the touch events already opened it
      const mark = event.target.closest?.('mark[data-memo]');
      if (mark) open(mark.dataset.memo);
    });
  }

  /* ---------------------------------------------------------------- *
   * Selecting text
   * ---------------------------------------------------------------- */

  /** What is selected right now: its place in the chapter and the rectangles it covers; null when nothing usable is. */
  function readSelection() {
    const selection = doc?.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const map = collect(doc.body);
    const found = selectionOffsets(map, range);
    if (!found) return null;
    const rects = visibleRects(range.getClientRects());
    if (!rects.length) return null;
    return {
      range,
      rects,
      memo: {
        id: newMemoId(),
        kind: 'book',
        index,
        start: found.start,
        end: found.end,
        quote: map.text.slice(found.start, found.end),
        ...contextOf(map, found.start, found.end),
        frac: map.text.length ? found.start / map.text.length : 0,
        note: '',
      },
    };
  }

  function evaluate() {
    clearTimeout(timer);
    if (!doc || pointerDown || editor.isOpen) return;
    const selected = readSelection();
    if (!selected) return bubble.pressing ? undefined : bubble.hideSoon(); // a phone may drop the selection as the button is pressed (or just after a long press)
    bubble.show(inPage(selected.rects[selected.rects.length - 1]), () => begin(selected.memo));
  }

  /** Starts the editor for a new memo on the selected passage. */
  function begin(memo) {
    const chapterDoc = doc;
    bubble.hide();
    editor.open({
      id: memo.id,
      isNew: true,
      quote: memo.quote,
      note: '',
      getRect: () => {
        if (doc !== chapterDoc) return null;
        const range = rangeAt(collect(doc.body), memo.start, memo.end);
        return range ? union(visibleRects(range.getClientRects())) : null;
      },
      save: async (note) => {
        await store.save({ ...memo, note });
        if (doc === chapterDoc) chapterDoc.getSelection()?.removeAllRanges();
      },
    });
  }

  /** The keyboard route to the same thing as the button: add a memo to what is selected. */
  function addFromSelection() {
    if (!doc || editor.isOpen) return false;
    const selected = readSelection();
    if (!selected) return false;
    begin(selected.memo);
    return true;
  }

  /* ---------------------------------------------------------------- *
   * Opening memos
   * ---------------------------------------------------------------- */

  function open(id, { focus = true } = {}) {
    const memo = store.get(id);
    if (!memo) return false;
    bubble.hide();
    return editor.open({
      id,
      isNew: false,
      quote: memo.quote,
      note: memo.note,
      focus,
      getRect: () => markRect(id),
      save: (note) => store.save({ ...store.get(id), note }),
      remove: () => store.remove(id),
    });
  }

  function flash(id) {
    const marks = marksOf(doc.body, id);
    for (const mark of marks) {
      mark.classList.remove('bw-flash');
      void mark.offsetWidth;
      mark.classList.add('bw-flash');
    }
    setTimeout(() => marks.forEach((mark) => mark.classList.remove('bw-flash')), 2000);
  }

  /** After the reader has turned to a memo from the list: show where it is and open it. */
  function reveal(id) {
    if (!doc || !store.get(id)) return;
    if (!marksOf(doc.body, id).length) {
      notify('Bookworm could not find that passage in the text any more, so this is the same place in the section.');
      return;
    }
    flash(id);
    if (!isPhone()) open(id, { focus: false }); // on a phone the memo would cover the passage; tapping the highlight opens it
  }

  /** The text moved (a page turn, a resize): keep what is on the screen in step with it. */
  function refresh() {
    if (!doc) return;
    if (editor.isOpen) editor.reposition();
    if (bubble.shown) evaluate();
  }

  return {
    attach,
    sync,
    open,
    reveal,
    refresh,
    addFromSelection,
    /** True once for the click that only dismissed the editor or the button, so it does not also turn the page. */
    consumeTap() {
      const swallow = swallowedAt && Date.now() - swallowedAt < 1500;
      swallowedAt = 0;
      return Boolean(swallow);
    },
    destroy() {
      clearTimeout(timer);
      clearInterval(poll);
      doc = null;
      bubble.hide();
    },
  };
}
