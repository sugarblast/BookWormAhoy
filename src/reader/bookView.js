// The page surface of the book reader.
//
// One chapter at a time is shown inside a sandboxed iframe (no scripts, same
// origin so this file can lay it out). It is laid out either as pages, using CSS
// columns that are scrolled sideways one viewport at a time, or as one long
// scroll. Text size, typeface, spacing and the theme colours are applied here,
// and the book's own colours and fonts were already stripped by lib/ebook/html.js.

const FAMILIES = {
  serif: '"Literata Variable", Charter, "Iowan Old Style", "Palatino Linotype", Georgia, serif',
  sans: '"Hanken Grotesk Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
};
const LINE_HEIGHTS = { compact: 1.4, normal: 1.62, relaxed: 1.85 };
const BASE_PX = 18;

const escapeAttribute = (text = '') => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let fontFaces = null;
/** The page's own @font-face rules for the reading fonts, so the frame can use them too. */
function fontFaceCss() {
  if (fontFaces != null) return fontFaces;
  const rules = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.type === 5 && /Literata|Hanken/i.test(rule.style.getPropertyValue('font-family'))) rules.push(rule.cssText);
      }
    } catch {
      /* a cross-origin stylesheet: not ours */
    }
  }
  fontFaces = rules.join('\n');
  return fontFaces;
}

export function readTheme() {
  const styles = getComputedStyle(document.documentElement);
  const pick = (name) => styles.getPropertyValue(name).trim();
  return {
    bg: pick('--page-bg') || '#ffffff',
    fg: pick('--ink') || '#161d29',
    link: pick('--accent') || '#1b6b55',
    muted: pick('--muted') || '#5d6878',
    line: pick('--line') || '#d3d8de',
    scheme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  };
}

/**
 * @param {object} options
 * @param {HTMLElement} options.host         element the frame fills
 * @param {object} options.book              from lib/ebook (open, sections, load...)
 * @param {(info) => void} options.onRelocate  called whenever the position changes
 * @param {(link) => void} options.onLink      a link inside the book was clicked
 * @param {(zone) => void} options.onTap       'left' | 'right' | 'center'
 * @param {(event) => void} options.onKey      key presses that happen inside the frame
 * @param {() => void} options.onActivity      the mouse moved inside the frame (so the toolbars can reappear)
 * @param {(doc, index) => void} options.onChapter  a chapter's document has just been created (memo highlights are added here)
 */
export function createBookView({ host, book, onRelocate, onLink, onTap, onKey, onActivity, onChapter }) {
  const iframe = document.createElement('iframe');
  iframe.className = 'book-frame';
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('title', 'Book text');
  host.append(iframe);

  const state = {
    index: -1,
    chapter: null,
    doc: null,
    page: 0,
    pageCount: 1,
    loading: false,
    generation: 0,
    stamp: 0,
    geometry: null,
    options: { flow: 'paged', fontSize: 100, family: 'serif', spacing: 'normal' },
  };

  /* ---------------------------------------------------------------- *
   * Geometry and CSS
   * ---------------------------------------------------------------- */

  function computeGeometry() {
    const W = Math.max(200, host.clientWidth);
    const H = Math.max(200, host.clientHeight);
    const fontPx = (BASE_PX * state.options.fontSize) / 100;
    const minPad = W < 480 ? 20 : 32;
    const columns = state.options.flow === 'paged' && !book.fixed && W >= 1180 ? 2 : 1;
    const colW = Math.min(fontPx * 36, (W - 2 * minPad - (columns - 1) * 2 * minPad) / columns);
    const padH = (W - columns * colW) / (2 * columns);
    const padV = Math.round(Math.min(40, Math.max(20, H * 0.04)));
    return {
      W,
      H,
      fontPx,
      columns,
      colW,
      padH,
      padV,
      gap: 2 * padH,
      contentW: columns * colW + (columns - 1) * 2 * padH,
      contentH: H - 2 * padV,
      measure: Math.min(W - 2 * minPad, fontPx * 38),
      minPad,
    };
  }

  function baseCss(theme, geometry) {
    const { family, spacing } = state.options;
    return `
      ${fontFaceCss()}
      :root { color-scheme: ${theme.scheme}; }
      html { background: ${theme.bg}; color: ${theme.fg}; font-size: ${geometry.fontPx}px; -webkit-text-size-adjust: 100%; }
      body { margin: 0; font-family: ${FAMILIES[family]}; line-height: ${LINE_HEIGHTS[spacing]}; color: ${theme.fg};
        hyphens: auto; -webkit-hyphens: auto; overflow-wrap: break-word; text-rendering: optimizeLegibility; }
      p { margin: 0 0 0.85em; }
      h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.3em 0 0.6em; break-after: avoid; }
      a { color: ${theme.link}; }
      hr { border: 0; border-top: 1px solid ${theme.line}; margin: 1.5em 0; }
      blockquote { margin: 1em 1.5em; }
      ul, ol { padding-left: 1.6em; }
      table { border-collapse: collapse; max-width: 100%; }
      td, th { padding: 0.25em 0.5em; border: 1px solid ${theme.line}; }
      pre { white-space: pre-wrap; }
      ::selection { background: color-mix(in oklab, ${theme.link} 35%, transparent); }
    `;
  }

  function forceCss(theme, geometry) {
    const { W, H, padV, padH, gap, contentW, contentH, colW, measure, minPad } = geometry;
    // The layout of the page itself is set with !important: a book's own rules for its <body>
    // (Calibre books, for instance, give it a class with fixed margins and no padding) must
    // never move the column off-centre or break the page columns.
    const common = `
      html, body { background: ${theme.bg}; }
      img, svg, video { max-width: 100% !important; object-fit: contain; }
      a[data-bw] { cursor: pointer; }
      mark.bw-memo { background: ${theme.scheme === 'dark' ? 'rgb(245 197 66 / 0.30)' : 'rgb(245 197 66 / 0.50)'} !important; color: inherit !important; border-radius: 0.15em; cursor: pointer; }
      ::highlight(bw-read) { background-color: ${theme.scheme === 'dark' ? 'rgb(120 190 255 / 0.30)' : 'rgb(40 120 200 / 0.20)'}; color: inherit; }
      mark.bw-memo.bw-flash { animation: bw-flash 1.8s ease-out 1; }
      @keyframes bw-flash { 0%, 45% { background: rgb(245 197 66 / 0.95); box-shadow: 0 0 0 0.2em rgb(245 197 66 / 0.95); } 100% { box-shadow: 0 0 0 0.2em rgb(245 197 66 / 0); } }
      @media (prefers-reduced-motion: reduce) { mark.bw-memo.bw-flash { animation: none; box-shadow: 0 0 0 0.2em ${theme.link}; } }
    `;
    const blocks = book.fixed
      ? ''
      : `div, section, article, aside, header, footer, nav, main, p, blockquote, figure, pre, table, ul, ol, dl { max-width: 100%; box-sizing: border-box; }`;
    if (book.fixed) {
      return state.options.flow === 'paged'
        ? `${common}
          html { height: ${H}px !important; overflow: hidden !important; touch-action: pan-y pinch-zoom; }
          body { width: ${W}px !important; height: ${H}px !important; margin: 0 !important; padding: 0 !important; display: flex; align-items: center; justify-content: center; }
          img.bw-page { max-width: ${W - 16}px !important; max-height: ${H - 16}px !important; display: block; }`
        : `${common}
          html { overflow-y: auto !important; overflow-x: hidden !important; }
          body { max-width: ${Math.min(W, 1000)}px !important; margin: 0 auto !important; padding: 0 !important; }
          img.bw-page { width: 100%; height: auto; display: block; margin: 0 auto; }`;
    }
    if (state.options.flow === 'paged') {
      return `${common}
        ${blocks}
        html { height: ${H}px !important; overflow: hidden !important; touch-action: pan-y pinch-zoom; }
        body { box-sizing: content-box !important; width: ${contentW}px !important; height: ${contentH}px !important;
          min-width: 0 !important; max-width: none !important; min-height: 0 !important; max-height: none !important;
          margin: 0 !important; padding: ${padV}px ${padH}px !important; float: none !important; position: static !important;
          column-width: ${colW}px !important; column-gap: ${gap}px !important; column-fill: auto !important; orphans: 2; widows: 2; }
        img, svg, video { max-height: ${contentH}px !important; }
        img, figure, tr { break-inside: avoid; }`;
    }
    return `${common}
      ${blocks}
      html { overflow-y: auto !important; overflow-x: hidden !important; }
      body { box-sizing: content-box !important; width: auto !important; min-width: 0 !important; max-width: ${measure}px !important;
        margin-left: auto !important; margin-right: auto !important; margin-top: 0 !important; margin-bottom: 0 !important;
        padding: ${padV}px ${minPad}px ${padV * 2}px !important; float: none !important; position: static !important; }
      img, svg, video { height: auto; }`;
  }

  function documentHtml(chapter, theme, geometry) {
    const lang = escapeAttribute(chapter.lang || book.metadata.language || '');
    const dir = chapter.dir === 'rtl' ? 'rtl' : 'ltr';
    return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style id="bw-base">${baseCss(theme, geometry)}</style>
<style id="bw-book">${chapter.css || ''}</style>
<style id="bw-force">${forceCss(theme, geometry)}</style>
</head><body id="${escapeAttribute(chapter.bodyId)}" class="${escapeAttribute(chapter.bodyClass)}">${chapter.bodyHtml}<!-- ${++state.stamp} --></body></html>`;
  }

  function writeStyles() {
    const doc = state.doc;
    if (!doc) return;
    const theme = readTheme();
    const geometry = (state.geometry = computeGeometry());
    doc.getElementById('bw-base').textContent = baseCss(theme, geometry);
    doc.getElementById('bw-force').textContent = forceCss(theme, geometry);
  }

  /* ---------------------------------------------------------------- *
   * Position
   * ---------------------------------------------------------------- */

  const scroller = () => state.doc?.scrollingElement ?? state.doc?.documentElement;
  const paged = () => state.options.flow === 'paged';

  function fraction() {
    const el = scroller();
    if (!el) return 0;
    if (paged()) return state.page / state.pageCount;
    const room = el.scrollHeight - el.clientHeight;
    return room > 0 ? el.scrollTop / room : 0;
  }

  function measure() {
    const el = scroller();
    if (!el) return;
    if (paged()) {
      const step = state.geometry.W;
      state.pageCount = Math.max(1, Math.ceil((el.scrollWidth - 2) / step));
      state.page = Math.min(state.page, state.pageCount - 1);
    } else {
      state.pageCount = 1;
      state.page = 0;
    }
  }

  function applyPage() {
    const el = scroller();
    if (el && paged()) el.scrollLeft = state.page * state.geometry.W;
  }

  let lastTop = -1;
  function emit() {
    if (!state.doc || state.loading) return;
    const el = scroller();
    lastTop = el.scrollTop;
    const atTop = paged() ? state.page === 0 : el.scrollTop <= 1;
    const atBottom = paged() ? state.page >= state.pageCount - 1 : el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    onRelocate?.({
      index: state.index,
      fraction: fraction(),
      page: state.page,
      pageCount: state.pageCount,
      atStart: state.index === 0 && atTop,
      atEnd: state.index === book.sections.length - 1 && atBottom,
    });
  }

  function findElement(fragment) {
    if (!fragment) return null;
    const doc = state.doc;
    return doc.getElementById(fragment) ?? doc.getElementsByName(fragment)[0] ?? null;
  }

  function findMemo(id) {
    if (!id || !state.doc) return null;
    return [...state.doc.querySelectorAll('mark[data-memo]')].find((mark) => mark.dataset.memo === id) ?? null;
  }

  function place({ fraction: wanted = 0, fragment = '', end = false, memo = '' } = {}) {
    const el = scroller();
    const target = fragment ? findElement(fragment) : memo ? findMemo(memo) : null;
    if (paged()) {
      if (target) {
        const box = target.getClientRects()[0] ?? target.getBoundingClientRect(); // the first line, if the passage runs over several
        const x = box.left + el.scrollLeft;
        state.page = Math.min(state.pageCount - 1, Math.max(0, Math.floor(x / state.geometry.W)));
      } else if (end) state.page = state.pageCount - 1;
      else state.page = Math.min(state.pageCount - 1, Math.max(0, Math.floor(wanted * state.pageCount + 1e-6)));
      applyPage();
    } else if (target) {
      target.scrollIntoView({ block: memo ? 'center' : 'start' });
    } else if (end) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTop = wanted * Math.max(0, el.scrollHeight - el.clientHeight);
    }
  }

  function setPage(page, direction = 0) {
    state.page = Math.min(state.pageCount - 1, Math.max(0, page));
    applyPage();
    if (direction && !reducedMotion() && iframe.animate) {
      iframe.animate(
        [
          { opacity: 0.35, transform: `translateX(${direction * 22}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        { duration: 200, easing: 'cubic-bezier(.2,.7,.2,1)' },
      );
    }
    emit();
  }

  /* ---------------------------------------------------------------- *
   * Loading chapters
   * ---------------------------------------------------------------- */

  function loadFrame(html) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 6000);
      iframe.addEventListener(
        'load',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      iframe.srcdoc = html;
    });
  }

  async function settle(doc) {
    const waits = [...doc.images].filter((image) => !image.complete).map((image) => new Promise((done) => {
      image.addEventListener('load', done, { once: true });
      image.addEventListener('error', done, { once: true });
    }));
    await Promise.race([Promise.all([...waits, doc.fonts?.ready ?? null]), new Promise((done) => setTimeout(done, 3500))]);
  }

  async function open(index, target = {}) {
    if (index < 0 || index >= book.sections.length) return false;
    const token = ++state.generation;
    state.loading = true;
    host.dataset.loading = 'true';
    let chapter;
    try {
      chapter = await book.load(index);
    } catch (error) {
      if (token === state.generation) {
        state.loading = false;
        host.dataset.loading = 'false';
      }
      throw error;
    }
    if (token !== state.generation) {
      chapter.revoke();
      return false;
    }
    const previous = state.chapter;
    const previousIndex = state.index;
    state.index = index;
    state.geometry = computeGeometry();
    await loadFrame(documentHtml(chapter, readTheme(), state.geometry));
    if (token !== state.generation) {
      chapter.revoke();
      state.index = previousIndex;
      return false;
    }
    previous?.revoke();
    state.chapter = chapter;
    state.doc = iframe.contentDocument;
    bind(state.doc);
    onChapter?.(state.doc, index);
    await settle(state.doc);
    if (token !== state.generation) return false;
    writeStyles();
    state.page = 0;
    measure();
    place(target);
    state.loading = false;
    host.dataset.loading = 'false';
    emit();
    state.doc.fonts?.ready?.then(() => token === state.generation && relayout());
    return true;
  }

  /** Re-lays out the current chapter (new size, text size or theme) and stays at the same place. */
  function relayout(keep = null) {
    if (!state.doc || state.loading) return;
    if (keep == null) keep = fraction();
    writeStyles();
    measure();
    place({ fraction: keep });
    emit();
  }

  /* ---------------------------------------------------------------- *
   * Moving
   * ---------------------------------------------------------------- */

  function next() {
    if (state.loading || !state.doc) return false;
    if (paged()) {
      if (state.page < state.pageCount - 1) {
        setPage(state.page + 1, 1);
        return true;
      }
    } else {
      const el = scroller();
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 4) {
        el.scrollBy({ top: Math.round(el.clientHeight * 0.9), behavior: reducedMotion() ? 'auto' : 'smooth' });
        return true;
      }
    }
    if (state.index >= book.sections.length - 1) return false;
    open(state.index + 1, {}).catch(() => {});
    return true;
  }

  function previous() {
    if (state.loading || !state.doc) return false;
    if (paged()) {
      if (state.page > 0) {
        setPage(state.page - 1, -1);
        return true;
      }
    } else {
      const el = scroller();
      if (el.scrollTop > 4) {
        el.scrollBy({ top: -Math.round(el.clientHeight * 0.9), behavior: reducedMotion() ? 'auto' : 'smooth' });
        return true;
      }
    }
    if (state.index <= 0) return false;
    open(state.index - 1, { end: true }).catch(() => {});
    return true;
  }

  /**
   * Scroll layout: reading continues into the neighbouring section when you keep going past
   * its end (or start), the way pages follow each other in a PDF. Returns true when it moved.
   */
  let handoffAt = 0;
  function pullEdge(direction) {
    if (paged() || state.loading || !state.doc) return false;
    const el = scroller();
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    const atTop = el.scrollTop <= 1;
    if (performance.now() - handoffAt < 450) return true; // still settling from the last hand-off
    if (direction > 0 && atBottom && state.index < book.sections.length - 1) {
      handoffAt = performance.now();
      open(state.index + 1, {}).catch(() => {});
      return true;
    }
    if (direction < 0 && atTop && state.index > 0) {
      handoffAt = performance.now();
      open(state.index - 1, { end: true }).catch(() => {});
      return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- *
   * Reading aloud (see bookSpeech.js)
   * ---------------------------------------------------------------- */

  /**
   * Where reading aloud should start: the first character that is on the screen now, as an offset into the text of
   * `map` (from lib/anchor.js collect), or null when that cannot be told. In pages it is the first character on the
   * current page, in the scroll layout the first one below the top edge.
   */
  function firstVisibleOffset(map) {
    const doc = state.doc;
    if (!doc || state.loading || !map.nodes.length) return null;
    const probe = doc.createRange();
    // Viewport positions: a character on an earlier page is left of 0, one on this page or a later one is not.
    const onScreen = paged() ? (rect) => rect.left >= -0.5 : (rect) => rect.bottom > 4;
    const boxes = (node, from, to) => {
      probe.setStart(node, from);
      probe.setEnd(node, to);
      return probe.getClientRects();
    };
    const lastBox = (node) => {
      const rects = boxes(node, 0, node.data.length);
      return rects.length ? rects[rects.length - 1] : null;
    };
    // The first text node (that has a box) whose end is on the screen or after it: nodes come in reading order,
    // so this is a binary search; nodes without a box (hidden text, spaces between tags) are stepped over.
    let lo = 0;
    let hi = map.nodes.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let at = mid;
      let box = null;
      while (at <= hi && !(box = lastBox(map.nodes[at]))) at++;
      if (!box) {
        hi = mid - 1;
      } else if (onScreen(box)) {
        found = at;
        hi = mid - 1;
      } else lo = at + 1;
    }
    if (found < 0) return null;
    const node = map.nodes[found];
    // That node may start on an earlier page: find the first character in it that is on the screen.
    const first = boxes(node, 0, node.data.length)[0];
    if (!first || onScreen(first)) return map.starts[found];
    let a = 0;
    let z = node.data.length - 1;
    while (a < z) {
      const mid = (a + z) >> 1;
      let at = mid;
      let box = null;
      while (at <= z && !(box = boxes(node, at, at + 1)[0])) at++;
      if (!box || onScreen(box)) z = mid;
      else a = at + 1;
    }
    return map.starts[found] + a;
  }

  /**
   * Brings the passage onto the screen: turns to its page (pages) or scrolls it up to the top third (scroll layout).
   * Returns true when the position changed.
   */
  function showRange(range) {
    const el = scroller();
    if (!el || state.loading) return false;
    const box = range.getClientRects()[0] ?? range.getBoundingClientRect();
    if (!box) return false;
    if (paged()) {
      const page = Math.min(state.pageCount - 1, Math.max(0, Math.floor((box.left + el.scrollLeft) / state.geometry.W)));
      if (page === state.page) return false;
      setPage(page, page > state.page ? 1 : -1); // reports the new position before it returns
      return true;
    }
    if (box.top >= 0 && box.bottom <= el.clientHeight * 0.8) return false;
    el.scrollTop += box.top - el.clientHeight * 0.2; // reported on the next scroll event
    return true;
  }

  /** Marks the passage that is being read aloud (the browser's CSS highlight; nothing is added to the book's text). */
  function highlight(range) {
    const win = state.doc?.defaultView;
    const registry = win?.CSS?.highlights;
    if (!registry || typeof win.Highlight !== 'function') return;
    if (range) registry.set('bw-read', new win.Highlight(range));
    else registry.delete('bw-read');
  }

  /* ---------------------------------------------------------------- *
   * Events from inside the frame
   * ---------------------------------------------------------------- */

  function bind(doc) {
    // A tap on a phone is worked out from the touch events below, not from "click": iPhone Safari sends no click for a
    // tap on plain text when the only listener is on the document, so a click-only tap did nothing there.
    let touchTapAt = 0;
    const zoneOf = (clientX) => {
      const x = clientX / (doc.documentElement.clientWidth || 1);
      if (paged() && x < 0.28) return 'left';
      if (paged() && x > 0.72) return 'right';
      return 'center';
    };
    doc.addEventListener('click', (event) => {
      const link = event.target.closest?.('a[data-bw]');
      if (link) {
        event.preventDefault();
        onLink?.({
          kind: link.dataset.bw,
          url: link.dataset.url ?? '',
          path: link.dataset.path ?? '',
          fragment: link.dataset.frag ?? '',
          from: state.index,
        });
        return;
      }
      if (doc.getSelection()?.toString()) return; // the reader is selecting text
      if (event.target.closest?.('mark[data-memo]')) return; // a highlighted memo opens that memo instead (see bookMemos.js)
      if (Date.now() - touchTapAt < 800) return; // the touch events already handled this tap
      onTap?.(zoneOf(event.clientX));
    });
    doc.addEventListener('keydown', (event) => onKey?.(event));
    doc.addEventListener('pointermove', (event) => event.pointerType === 'mouse' && onActivity?.(), { passive: true });
    doc.addEventListener('scroll', () => !paged() && requestAnimationFrame(emit), { passive: true });

    // Scroll layout: a little extra wheel travel at the very end (or start) carries on to the next (or previous) section.
    let pull = { direction: 0, total: 0, at: 0 };
    doc.addEventListener(
      'wheel',
      (event) => {
        if (paged() || event.ctrlKey || state.loading) return;
        const el = scroller();
        const direction = event.deltaY > 0 ? 1 : event.deltaY < 0 ? -1 : 0;
        const atEdge = direction > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : direction < 0 && el.scrollTop <= 1;
        if (!direction || !atEdge) {
          pull = { direction: 0, total: 0, at: 0 };
          return;
        }
        const now = performance.now();
        if (pull.direction !== direction || now - pull.at > 600) pull = { direction, total: 0, at: now };
        pull.total += Math.abs(event.deltaY);
        pull.at = now;
        if (pull.total >= 140 && pullEdge(direction)) pull = { direction: 0, total: 0, at: 0 };
      },
      { passive: true },
    );

    let wheelAt = 0;
    doc.addEventListener(
      'wheel',
      (event) => {
        if (!paged() || event.ctrlKey) return;
        event.preventDefault();
        const now = performance.now();
        const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
        if (Math.abs(delta) < 12 || now - wheelAt < 320) return;
        wheelAt = now;
        if (delta > 0) next();
        else previous();
      },
      { passive: false },
    );

    let touch = null;
    doc.addEventListener('touchstart', (event) => {
      const el = scroller();
      touch = event.touches.length === 1
        ? {
            x: event.touches[0].clientX,
            y: event.touches[0].clientY,
            t: performance.now(),
            last: null,
            // Was the page already at its end / start when the finger went down?
            atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
            atTop: el.scrollTop <= 1,
            target: event.target,
            hadSelection: Boolean(doc.getSelection()?.toString()), // then this touch only dismisses the selection
          }
        : null;
    }, { passive: true });
    doc.addEventListener('touchmove', (event) => {
      if (touch && event.touches[0]) touch.last = { clientX: event.touches[0].clientX, clientY: event.touches[0].clientY };
    }, { passive: true });
    // Some phones end a drag with "touchcancel" (the browser took the gesture over) instead of "touchend": judge it
    // by where the finger had got to. A drag that started at the very edge of the screen is the browser's own
    // back/forward gesture, not a page turn.
    doc.addEventListener('touchcancel', () => {
      const edge = touch && (touch.x < 24 || touch.x > doc.documentElement.clientWidth - 24);
      if (touch?.last && !edge) finishTouch(touch.last, true);
      touch = null;
    }, { passive: true });
    doc.addEventListener('touchend', (event) => {
      if (touch) finishTouch(event.changedTouches[0]);
    }, { passive: true });
    function finishTouch(end, cancelled = false) {
      const dx = end.clientX - touch.x;
      const dy = end.clientY - touch.y;
      const elapsed = performance.now() - touch.t;
      const quick = elapsed < 900;
      const started = touch;
      touch = null;
      // A tap: the finger barely moved and was not held (a long press selects text)
      if (!cancelled && Math.hypot(dx, dy) < 10 && elapsed < 500) {
        if (started.hadSelection || doc.getSelection()?.toString()) return;
        if (started.target?.closest?.('a[data-bw], mark[data-memo]')) return; // links and highlights act on the click that follows
        touchTapAt = Date.now();
        const where = iframe.getBoundingClientRect();
        onTap?.(zoneOf(end.clientX), { x: where.left + end.clientX, y: where.top + end.clientY });
        return;
      }
      if (!paged()) {
        // Scroll layout: a firm pull past the end (or start) of the section moves on.
        const firm = Math.abs(dy) > 70 && Math.abs(dx) < Math.abs(dy) && !doc.getSelection()?.toString();
        if (firm && dy < 0 && started.atBottom) pullEdge(1);
        else if (firm && dy > 0 && started.atTop) pullEdge(-1);
        return;
      }
      if (quick && Math.abs(dx) > 50 && Math.abs(dy) < 70 && Math.abs(dy) < Math.abs(dx) / 1.3) {
        if (dx < 0) next();
        else previous();
      }
    }
  }

  // Some phones do not report every scroll of the frame (or report them late), and the place in the book is saved from
  // those reports. So in the scroll layout the position is also looked at once a second while the page is visible.
  const poll = setInterval(() => {
    if (paged() || !state.doc || state.loading || document.visibilityState !== 'visible') return;
    if (Math.abs(scroller().scrollTop - lastTop) > 1) emit();
  }, 1000);

  return {
    open,
    next,
    previous,
    pullEdge,
    /** Reads the position again and reports it (used just before the place is saved, e.g. when the tab is hidden). */
    sync: () => emit(),
    relayout: () => relayout(),
    setOptions(partial) {
      // Read the position under the old layout (pages or scroll) before it changes.
      const keep = state.doc && !state.loading ? fraction() : null;
      Object.assign(state.options, partial);
      relayout(keep);
    },
    get options() {
      return { ...state.options };
    },
    get index() {
      return state.index;
    },
    get loading() {
      return state.loading;
    },
    /** The chapter's document (for reading aloud). */
    get doc() {
      return state.doc;
    },
    firstVisibleOffset,
    showRange,
    highlight,
    focus() {
      iframe.contentWindow?.focus();
    },
    scrollToFragment(fragment) {
      place({ fragment });
      emit();
    },
    /** Brings a memo's highlight onto the screen (turning to the right page in the paged layout). */
    scrollToMemo(id, fraction = 0) {
      place({ memo: id, fraction });
      emit();
    },
    destroy() {
      clearInterval(poll);
      state.generation++;
      state.chapter?.revoke();
      iframe.remove();
    },
  };
}
