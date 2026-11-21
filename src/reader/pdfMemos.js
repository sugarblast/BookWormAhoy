// Memos in PDFs.
//
// The text of a PDF page is laid over the page image by PDF.js, so selecting works like selecting
// any text. A memo is stored as its page number plus the rectangles of the selected lines, written
// as fractions of the page's width and height; that makes them independent of zoom and window size.
// The highlights are drawn in a layer of their own inside each page's element.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { MEMO_LIMITS, newMemoId } from '../lib/memos.js';
import { squash } from './memoUi.js';

const SETTLE_MS = 220; // wait for a touch selection (dragging its handles) to stop changing before offering the button
const MAX_RECTS = 300;
const isPhone = () => matchMedia('(max-width: 640px)').matches;
const round = (n) => Math.round(n * 10000) / 10000;

/**
 * @param {object} options
 * @param {HTMLElement} options.container  PDF.js' scrolling container
 * @param {HTMLElement} options.viewerEl   the element holding the pages
 * @param {(page: number) => HTMLElement | undefined} options.getPageDiv  a page's element, even while PDF.js has it out of the document
 * @param {object} options.store           from lib/memos.js
 * @param {object} options.editor          from memoUi.js
 * @param {object} options.bubble          from memoUi.js
 * @param {(message: string) => void} options.notify  shows a short message
 */
export function createPdfMemos({ container, viewerEl, getPageDiv, store, editor, bubble, notify }) {
  let timer = 0;
  let pointerDown = false;
  let swallowedAt = 0;
  let frame = 0;
  let destroyed = false;
  const drawn = new Set(); // pages that have had a highlight layer put on them

  // The page that is showing (null while PDF.js keeps it out of the document, as it does with the other pages in the one-page layout).
  const pageElement = (page) => viewerEl.querySelector(`.page[data-page-number="${page}"]`);
  // Any page's element. PDF.js renders the pages next to the current one without showing them, and no render
  // event comes when one of those is shown later, so layers are put on pages whether or not they are showing.
  const pageDiv = (page) => getPageDiv?.(page) ?? pageElement(page);
  const memosOn = (page) => store.items.filter((memo) => memo.kind === 'pdf' && memo.page === page);

  /* ---------------------------------------------------------------- *
   * Rectangles
   * ---------------------------------------------------------------- */

  const inView = (rect) => {
    const area = container.getBoundingClientRect();
    return rect.width + rect.height > 0 && rect.right > area.left && rect.left < area.right && rect.bottom > area.top && rect.top < area.bottom;
  };

  function union(rects) {
    if (!rects.length) return null;
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const rect of rects) {
      box.left = Math.min(box.left, rect.left);
      box.top = Math.min(box.top, rect.top);
      box.right = Math.max(box.right, rect.right);
      box.bottom = Math.max(box.bottom, rect.bottom);
    }
    return { ...box, width: box.right - box.left, height: box.bottom - box.top };
  }

  /** Where a memo's rectangles are on the screen now (only the parts in view); null when its page is not showing. */
  function screenRects(memo) {
    const page = pageElement(memo.page);
    const box = page?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return [];
    return memo.rects
      .map(([x, y, w, ht]) => ({ left: box.left + x * box.width, top: box.top + y * box.height, right: box.left + (x + w) * box.width, bottom: box.top + (y + ht) * box.height, width: w * box.width, height: ht * box.height }))
      .filter(inView);
  }

  const memoRect = (memo) => union(screenRects(memo));

  /** The text pieces a selection covers on one page, one rectangle per piece (viewport coordinates). */
  function pieceRects(range, page) {
    const out = [];
    const walker = document.createTreeWalker(page.querySelector('.textLayer') ?? page, NodeFilter.SHOW_TEXT);
    const box = page.getBoundingClientRect();
    while (walker.nextNode() && out.length < MAX_RECTS * 4) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || !node.data.trim()) continue;
      const piece = document.createRange();
      piece.selectNodeContents(node);
      if (node === range.startContainer) piece.setStart(node, range.startOffset);
      if (node === range.endContainer) piece.setEnd(node, range.endOffset);
      if (piece.collapsed) continue;
      for (const rect of piece.getClientRects()) {
        // pieces that stray outside the page are artefacts of how the text layer is built
        if (rect.width > 0.5 && rect.height > 0.5 && rect.height < box.height * 0.2 && rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom) {
          out.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
        }
      }
    }
    return out;
  }

  /** Joins the pieces of a line (and drops repeats) so a highlight is a few clean bars, not one per word. */
  function toLines(pieces) {
    const sorted = [...pieces].sort((a, b) => a.top - b.top || a.left - b.left);
    const lines = [];
    for (const piece of sorted) {
      const height = piece.bottom - piece.top;
      const line = lines.find((candidate) => {
        const shared = Math.min(candidate.bottom, piece.bottom) - Math.max(candidate.top, piece.top);
        const smaller = Math.min(candidate.bottom - candidate.top, height);
        return shared > smaller * 0.5 && piece.left <= candidate.right + smaller * 0.7 && piece.right >= candidate.left - smaller * 0.7;
      });
      if (line) {
        line.left = Math.min(line.left, piece.left);
        line.right = Math.max(line.right, piece.right);
        line.top = Math.min(line.top, piece.top);
        line.bottom = Math.max(line.bottom, piece.bottom);
      } else lines.push({ ...piece });
    }
    return lines
      .sort((a, b) => a.top - b.top || a.left - b.left)
      .slice(0, MAX_RECTS)
      .map((line) => ({ ...line, width: line.right - line.left, height: line.bottom - line.top }));
  }

  /* ---------------------------------------------------------------- *
   * Highlights
   * ---------------------------------------------------------------- */

  function layerFor(page, memos) {
    const badges = [];
    const rects = [];
    for (const memo of memos) {
      for (const [x, y, w, ht] of memo.rects) {
        rects.push(
          h('div', {
            class: 'memo-rect',
            dataset: { memo: memo.id },
            'aria-hidden': 'true',
            style: `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${ht * 100}%`,
          }),
        );
      }
      const [x, y, w] = memo.rects[0] ?? [0, 0, 0];
      badges.push(
        h(
          'button',
          {
            class: 'memo-badge',
            type: 'button',
            dataset: { memo: memo.id },
            'aria-label': `Open memo: ${squash(memo.note).slice(0, 80) || squash(memo.quote).slice(0, 80)}`,
            title: squash(memo.note).slice(0, 200),
            style: `left:${(x + w) * 100}%;top:${y * 100}%`,
            onclick: (event) => {
              event.stopPropagation();
              open(memo.id);
            },
          },
          icon('memo', 'size-3'),
        ),
      );
    }
    return h('div', { class: 'memo-layer', dataset: { page: String(page) } }, rects, badges);
  }

  const signature = (memos) => memos.map((memo) => `${memo.id}:${memo.updatedAt}`).join(',');

  /** Puts a page's highlights on it (and takes away ones that are no longer wanted). PDF.js empties a page when it redraws it, so this runs after every render. */
  function drawPage(pageNumber) {
    if (destroyed) return;
    const element = pageDiv(pageNumber);
    if (!element) return;
    const memos = memosOn(pageNumber);
    const old = element.querySelector(':scope > .memo-layer');
    const sig = signature(memos);
    if (old && old.dataset.sig === sig) return; // already up to date
    old?.remove();
    if (!memos.length) return drawn.delete(pageNumber);
    const layer = layerFor(pageNumber, memos);
    layer.dataset.sig = sig;
    element.append(layer);
    drawn.add(pageNumber);
  }

  /** After the memos changed, or the pages did: bring every page that has highlights (or had them) up to date. */
  function redraw() {
    const pages = new Set(store.items.filter((memo) => memo.kind === 'pdf').map((memo) => memo.page));
    for (const page of drawn) pages.add(page);
    for (const page of pages) drawPage(page);
  }

  /** Resolves once the page is showing with its highlights on it (or after a few seconds, if that never happens). */
  function whenDrawn(page) {
    return new Promise((resolve) => {
      const started = Date.now();
      const look = () => {
        if (destroyed || pageElement(page)?.querySelector(':scope > .memo-layer') || Date.now() - started > 4000) return resolve();
        setTimeout(look, 80);
      };
      look();
    });
  }

  /* ---------------------------------------------------------------- *
   * Selecting text
   * ---------------------------------------------------------------- */

  const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement);

  /** What is selected: the memo to create (on the page where the selection starts) and where to put the button. */
  function readSelection() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const page = elementOf(range.startContainer)?.closest('.page[data-page-number]');
    if (!page || !viewerEl.contains(page)) return null;
    const quote = squash(selection.toString()).slice(0, MEMO_LIMITS.quote);
    if (!quote) return null;
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const lines = toLines(pieceRects(range, page));
    if (!lines.length) return null;
    const last = [...lines].reverse().find(inView);
    if (!last) return null;
    return {
      anchor: last,
      memo: {
        id: newMemoId(),
        kind: 'pdf',
        page: Number(page.dataset.pageNumber),
        quote,
        note: '',
        rects: lines.map((line) => [round((line.left - box.left) / box.width), round((line.top - box.top) / box.height), round(line.width / box.width), round(line.height / box.height)]),
      },
    };
  }

  function evaluate() {
    clearTimeout(timer);
    if (destroyed || pointerDown || editor.isOpen) return;
    const selected = readSelection();
    if (!selected) return bubble.pressing ? undefined : bubble.hideSoon(); // a phone may drop the selection as the button is pressed (or just after a long press)
    const { anchor } = selected;
    bubble.show(anchor, () => begin(selected.memo));
  }

  function begin(memo) {
    bubble.hide();
    editor.open({
      id: memo.id,
      isNew: true,
      quote: memo.quote,
      note: '',
      getRect: () => memoRect(memo),
      save: async (note) => {
        await store.save({ ...memo, note });
        document.getSelection()?.removeAllRanges();
      },
    });
  }

  /** The keyboard route to the same thing as the button: add a memo to what is selected. */
  function addFromSelection() {
    if (editor.isOpen) return false;
    const selected = readSelection();
    if (!selected) return false;
    begin(selected.memo);
    return true;
  }

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(evaluate, SETTLE_MS);
  };
  // A phone does not always report a change of selection (and a selection made by a long press can be gone a moment
  // later), so on touch screens the selection is also looked at a few times a second.
  let seen = '';
  const poll = setInterval(() => {
    if (destroyed || editor.isOpen || document.visibilityState !== 'visible' || !matchMedia('(pointer: coarse)').matches) return;
    const selection = document.getSelection();
    const now = selection && !selection.isCollapsed ? selection.toString() : '';
    if (now === seen) return;
    seen = now;
    schedule();
  }, 400);
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse') pointerDown = event.button === 0;
    if (bubble.shown) swallowedAt = Date.now();
    if (!event.target.closest?.('.memo-badge')) bubble.hide();
  };
  const onPointerUp = () => {
    pointerDown = false;
    setTimeout(evaluate, 0);
  };
  const onPointerMove = (event) => {
    if (pointerDown && event.buttons === 0) pointerDown = false;
  };
  /** Brings what is on screen up to date once the browser has laid out whatever just changed. */
  const refreshSoon = () => {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      refresh();
    });
  };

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
      getRect: () => {
        const current = store.get(id);
        return current ? memoRect(current) : null;
      },
      save: (note) => store.save({ ...store.get(id), note }),
      remove: () => store.remove(id),
    });
  }

  // A click on highlighted text opens its memo. The text layer covers the page, so this works out
  // from the pointer's place which highlight was hit.
  /** The memo whose highlight a click or tap landed on (the newest where they overlap), or null. */
  function memoAt(event) {
    if (!document.getSelection()?.isCollapsed) return null;
    if (event.target.closest?.('a, button, input, textarea')) return null;
    const page = event.target.closest?.('.page[data-page-number]');
    const box = page?.getBoundingClientRect();
    if (!box?.width) return null;
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const slack = 0.002;
    let hit = null;
    for (const memo of memosOn(Number(page.dataset.pageNumber))) {
      if (memo.rects.some(([rx, ry, rw, rh]) => x >= rx - slack && x <= rx + rw + slack && y >= ry - slack && y <= ry + rh + slack)) hit = memo;
    }
    return hit;
  }
  const onClick = (event) => {
    const hit = memoAt(event);
    if (hit) open(hit.id);
  };

  function flash(id) {
    const rects = [...viewerEl.querySelectorAll('.memo-rect')].filter((el) => el.dataset.memo === id);
    for (const rect of rects) {
      rect.classList.remove('is-flash');
      void rect.offsetWidth;
      rect.classList.add('is-flash');
    }
    setTimeout(() => rects.forEach((rect) => rect.classList.remove('is-flash')), 2000);
    return rects;
  }

  /** After the reader has turned to a memo from the list: bring it into view, light it up and open it. */
  function reveal(id) {
    const memo = store.get(id);
    if (!memo) return;
    const rects = flash(id);
    if (!rects.length) return notify('That page is still loading. Try again in a moment.');
    rects[0].scrollIntoView({ block: 'center', inline: 'nearest' });
    if (!isPhone()) open(id, { focus: false }); // on a phone the memo would cover the passage; tapping the highlight opens it
  }

  /** The page moved (scroll, zoom, a page turn): keep what is on the screen in step with it. */
  function refresh() {
    if (destroyed) return;
    redraw(); // cheap when nothing changed; catches pages PDF.js has just put on show
    if (editor.isOpen) editor.reposition();
    if (bubble.shown) evaluate();
  }

  container.addEventListener('scroll', refreshSoon, { passive: true });
  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('click', onClick);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('selectionchange', schedule);

  return {
    drawPage,
    redraw,
    whenDrawn,
    open,
    reveal,
    refresh,
    refreshSoon,
    addFromSelection,
    memoAt,
    /** True once for the tap that only dismissed the Add memo button or the memo window, so it does not also turn the page. */
    consumeTap() {
      const swallow = swallowedAt && Date.now() - swallowedAt < 600;
      swallowedAt = 0;
      return Boolean(swallow) || editor.consumeOutside();
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      clearInterval(poll);
      cancelAnimationFrame(frame);
      container.removeEventListener('scroll', refreshSoon);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('click', onClick);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('selectionchange', schedule);
      bubble.hide();
    },
  };
}
