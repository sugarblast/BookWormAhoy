// Text anchors for memos in reflowable books.
//
// A passage in a chapter is stored as character offsets into the chapter's text (all text nodes
// joined in reading order, ignoring <script>, <style> and the like). Offsets survive changes of
// text size, theme or layout, because the text itself does not change. The quote and a little text
// on each side are stored as well, so that if a chapter's text ever differs slightly (a newer
// version of Bookworm cleaning it differently) the passage can still be found again.
//
// Highlights are drawn by wrapping the passage in <mark class="bw-memo" data-memo="id"> elements
// (one per text node it covers); `unwrap` takes them out again and joins the text back together.

const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
// Places where only table or list structure is allowed: a <mark> there would change the layout.
const STRUCTURAL = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'COLGROUP', 'UL', 'OL', 'DL', 'SELECT', 'OPTGROUP']);
const CONTEXT = 40;
const SHOW_TEXT = 4;
const ACCEPT = 1;
const SKIP = 3;

/** Every text node under `root` with the offset where it starts, and all the text joined. */
export function collect(root) {
  const nodes = [];
  const starts = [];
  const index = new Map();
  let text = '';
  const walker = root.ownerDocument.createTreeWalker(root, SHOW_TEXT, {
    acceptNode(node) {
      for (let at = node.parentNode; at && at !== root; at = at.parentNode) if (SKIPPED.has(at.nodeName)) return SKIP;
      return ACCEPT;
    },
  });
  while (walker.nextNode()) {
    const node = walker.currentNode;
    index.set(node, nodes.length);
    nodes.push(node);
    starts.push(text.length);
    text += node.data;
  }
  return { nodes, starts, index, text };
}

/** The offset of a point in the DOM (a text node and a position in it, or an element and a child index). */
export function offsetOf(map, container, offset) {
  if (container.nodeType === 3) {
    const at = map.index.get(container);
    return at === undefined ? null : map.starts[at] + Math.min(offset, container.data.length);
  }
  const probe = container.ownerDocument.createRange();
  probe.setStart(container, offset);
  probe.collapse(true);
  for (let i = 0; i < map.nodes.length; i++) if (probe.comparePoint(map.nodes[i], 0) >= 0) return map.starts[i];
  return map.text.length;
}

/** The start and end offsets of a selection, without the blank space around it; null when nothing is selected. */
export function selectionOffsets(map, range) {
  let start = offsetOf(map, range.startContainer, range.startOffset);
  let end = offsetOf(map, range.endContainer, range.endOffset);
  if (start === null || end === null) return null;
  while (start < end && /\s/.test(map.text[start])) start++;
  while (end > start && /\s/.test(map.text[end - 1])) end--;
  return end > start ? { start, end } : null;
}

/** The text around a passage, for finding it again. */
export function contextOf(map, start, end) {
  return { prefix: map.text.slice(Math.max(0, start - CONTEXT), start), suffix: map.text.slice(end, end + CONTEXT) };
}

function pointAt(map, offset, atEnd) {
  let lo = 0;
  let hi = map.nodes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map.starts[mid] <= offset) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  if (atEnd && found > 0 && map.starts[found] === offset) found--; // an end that falls between two nodes belongs to the earlier one
  return [map.nodes[found], offset - map.starts[found]];
}

/** A DOM Range covering the offsets. */
export function rangeAt(map, start, end) {
  const from = pointAt(map, start, false);
  const to = pointAt(map, end, true);
  if (!from || !to) return null;
  const range = from[0].ownerDocument.createRange();
  range.setStart(from[0], from[1]);
  range.setEnd(to[0], to[1]);
  return range;
}

const commonPrefix = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};
const commonSuffix = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
};

/**
 * Where a stored passage is now: its own offsets if the text there is still the quote, otherwise the
 * place where the quote occurs that best matches the stored surroundings. Null when it is gone.
 */
export function resolve(map, anchor) {
  const { text } = map;
  const { quote, start } = anchor;
  if (!quote) return null;
  if (text.slice(start, start + quote.length) === quote) return { start, end: start + quote.length };
  const prefix = anchor.prefix ?? '';
  const suffix = anchor.suffix ?? '';
  let best = null;
  let from = 0;
  for (let found = text.indexOf(quote, from), seen = 0; found >= 0 && seen < 500; found = text.indexOf(quote, from), seen++) {
    const score = commonSuffix(text.slice(Math.max(0, found - prefix.length), found), prefix) + commonPrefix(text.slice(found + quote.length, found + quote.length + suffix.length), suffix);
    const near = Math.abs(found - start);
    if (!best || score > best.score || (score === best.score && near < best.near)) best = { at: found, score, near };
    from = found + 1;
  }
  return best ? { start: best.at, end: best.at + quote.length } : null;
}

/** Wraps the offsets in marks made by `create()`; returns the marks. The `map` is out of date afterwards. */
export function wrap(map, start, end, create) {
  const segments = [];
  let first = 0;
  let lo = 0;
  let hi = map.nodes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map.starts[mid] + map.nodes[mid].data.length <= start) lo = mid + 1;
    else {
      first = mid;
      hi = mid - 1;
    }
  }
  for (let i = first; i < map.nodes.length && map.starts[i] < end; i++) {
    const node = map.nodes[i];
    const from = Math.max(start, map.starts[i]) - map.starts[i];
    const to = Math.min(end, map.starts[i] + node.data.length) - map.starts[i];
    if (to > from) segments.push({ node, from, to });
  }
  const marks = [];
  for (const { node, from, to } of segments) {
    const parent = node.parentNode;
    if (!parent || STRUCTURAL.has(parent.nodeName) || !node.data.slice(from, to).trim()) continue;
    let target = node;
    if (from > 0) target = node.splitText(from);
    if (to - from < target.data.length) target.splitText(to - from);
    const mark = create();
    parent.insertBefore(mark, target);
    mark.append(target);
    marks.push(mark);
  }
  return marks;
}

/** The marks of one memo. */
export const marksOf = (root, id) => [...root.querySelectorAll('mark[data-memo]')].filter((mark) => mark.dataset.memo === id);

/** Takes a memo's marks out and joins the text it split. */
export function unwrap(root, id) {
  for (const mark of marksOf(root, id)) {
    const parent = mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
}
