// The pieces of the memo feature that both readers share:
//   createBubble   the small "Add memo" button that appears beside selected text
//   createEditor   the little window for writing, editing and deleting one memo
//   createMemoPanel the list of a book's memos shown in the side drawer
// All three are plain DOM; text from books and from the person is only ever inserted as text.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { MEMO_LIMITS } from '../lib/memos.js';

export const squash = (text) => String(text).replace(/\s+/g, ' ').trim();
const isPhone = () => matchMedia('(max-width: 640px)').matches;
const isTouch = () => matchMedia('(pointer: coarse)').matches;

/** Puts a fixed-position element next to a rectangle given in viewport coordinates. */
function placeBeside(el, rect, gap) {
  if (isPhone() && el.classList.contains('memo-pop')) {
    el.style.left = '';
    el.style.top = '';
    return; // on a phone the editor is a sheet along the bottom edge (see style.css)
  }
  const margin = 8;
  const { offsetWidth: width, offsetHeight: height } = el;
  const left = Math.min(Math.max(margin, rect.left + rect.width / 2 - width / 2), Math.max(margin, window.innerWidth - width - margin));
  let top = rect.bottom + gap;
  if (top + height > window.innerHeight - margin) top = rect.top - height - gap;
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - height - margin));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

/**
 * The "Add memo" button for a selection. Pressing it does not disturb the selection.
 *
 * With a mouse it sits beside the selected text. On a touch screen it cannot: the phone draws its own menu
 * (Copy, Look Up, Share...) right beside the selection and that menu is drawn over the page, so a button
 * placed there is hidden behind it. There the button is docked to the top or bottom edge of the screen,
 * whichever is farther from the selected text (the phone's menu stays next to the text).
 */
export function createBubble(host) {
  let press = null;
  let pressedAt = 0;
  let touching = false;
  let firedAt = 0;
  const fire = () => {
    firedAt = Date.now();
    press?.();
  };
  const el = h('button', { class: 'memo-bubble', type: 'button', hidden: true, 'aria-label': 'Add a memo to the selected text' }, icon('memo', 'size-4'), h('span', null, 'Add memo'));
  // A mouse press must not take the selection away.
  for (const type of ['pointerdown', 'mousedown']) {
    el.addEventListener(type, (event) => {
      if (event.pointerType === 'touch') return;
      event.preventDefault();
      pressedAt = Date.now();
    });
  }
  // A finger: handled from the touch events themselves. Cancelling touchstart is what keeps a phone from dropping the
  // selection when the button is pressed, and it stops the browser's own click, so the memo is added on touchend
  // (the selection was already copied when the button appeared). The click handler below is for keyboards and
  // screen readers, which send a click without touches.
  el.addEventListener('touchstart', (event) => {
    event.preventDefault();
    touching = true;
    pressedAt = Date.now();
  }, { passive: false });
  el.addEventListener('touchend', (event) => {
    event.preventDefault();
    touching = false;
    pressedAt = Date.now();
    const point = event.changedTouches[0];
    const box = el.getBoundingClientRect();
    const slack = 12;
    if (point && point.clientX >= box.left - slack && point.clientX <= box.right + slack && point.clientY >= box.top - slack && point.clientY <= box.bottom + slack) fire();
  }, { passive: false });
  el.addEventListener('touchcancel', () => {
    touching = false;
    pressedAt = Date.now();
  }, { passive: true });
  el.addEventListener('click', () => {
    if (Date.now() - firedAt > 700) fire();
  });
  host.append(el);

  function dock(rect) {
    const tall = window.innerHeight;
    const near = (edge) => (edge === 'bottom' ? rect.bottom > tall - 170 : rect.top < 170); // the text is close to that edge
    let edge = el.dataset.dock;
    if (!edge || near(edge)) edge = near('bottom') ? 'top' : 'bottom';
    el.dataset.dock = edge;
    el.style.left = '';
    el.style.top = '';
  }

  let lingerTimer = 0;
  function stopLinger() {
    clearTimeout(lingerTimer);
    lingerTimer = 0;
  }
  function hideNow() {
    stopLinger();
    el.hidden = true;
    delete el.dataset.dock;
    press = null;
  }

  return {
    el,
    get shown() {
      return !el.hidden;
    },
    /** True while the button is being pressed: the phone may drop the selection just then, and the button must stay. */
    get pressing() {
      return touching || Date.now() - pressedAt < 900;
    },
    show(rect, onPress) {
      stopLinger();
      press = onPress;
      el.hidden = false;
      if (isTouch()) dock(rect);
      else {
        delete el.dataset.dock;
        placeBeside(el, rect, 8);
      }
    },
    hide: hideNow,
    /** The selection is gone. A phone sometimes drops one a moment after a long press, so there the button stays a little while. */
    hideSoon() {
      if (!isTouch() || el.hidden) return hideNow();
      if (lingerTimer) return;
      lingerTimer = setTimeout(() => {
        lingerTimer = 0;
        if (touching || Date.now() - pressedAt < 900) return;
        hideNow();
      }, 1600);
    },
  };
}

/**
 * The editor window. `open({ id, getRect, quote, note, isNew, save, remove, focus })`:
 *   focus      false leaves the keyboard where it was (used when jumping to a memo from the list)
 *   getRect()  where the passage is now, in viewport coordinates (null if it is gone)
 *   save(note) stores the memo and resolves; if it rejects the editor says so and stays open
 *   remove()   deletes the memo (only offered when editing an existing one)
 * Clicking elsewhere closes it, unless there are unsaved words in it; Escape and Cancel always close it.
 */
export function createEditor(host, { onClosed } = {}) {
  let current = null;
  let baseline = '';
  let armedDelete = 0;

  const title = h('p', { class: 'memo-pop-title' });
  const quote = h('blockquote', { class: 'memo-pop-quote' });
  const field = h('textarea', { class: 'memo-field', rows: '4', maxlength: String(MEMO_LIMITS.note), placeholder: 'Write a memo…', 'aria-label': 'Memo' });
  const problem = h('p', { class: 'memo-pop-problem', role: 'alert', hidden: true });
  const saveButton = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
  const cancelButton = h('button', { class: 'btn btn-quiet', type: 'button' }, 'Cancel');
  const deleteLabel = h('span', null, 'Delete');
  const deleteButton = h('button', { class: 'btn btn-quiet memo-pop-delete', type: 'button' }, icon('trash', 'size-4'), deleteLabel);
  const el = h(
    'div',
    { class: 'memo-pop', role: 'dialog', 'aria-label': 'Memo', hidden: true },
    title,
    quote,
    field,
    problem,
    h('div', { class: 'memo-pop-actions' }, deleteButton, h('span', { class: 'flex-1' }), cancelButton, saveButton),
  );
  host.append(el);

  const dirty = () => field.value !== baseline;
  const refreshSave = () => {
    saveButton.disabled = !field.value.trim() || (!current?.isNew && !dirty());
  };
  field.addEventListener('input', () => {
    problem.hidden = true;
    refreshSave();
  });

  function disarm() {
    clearTimeout(armedDelete);
    armedDelete = 0;
    deleteLabel.textContent = 'Delete';
  }

  function reposition() {
    if (!current) return;
    const rect = current.getRect();
    // The passage is off the screen (another page, say). Unsaved words are never thrown away for that.
    if (!rect) return dirty() && field.value.trim() ? undefined : close();
    placeBeside(el, rect, 10);
  }

  // On a phone the editor sits along the bottom edge; when the on-screen keyboard covers the page
  // (it does not shrink it in every browser) the sheet is lifted above the keyboard.
  const viewport = window.visualViewport;
  function clearKeyboard() {
    el.style.removeProperty('--memo-kb');
  }
  function fitKeyboard() {
    if (!viewport || !isPhone()) return clearKeyboard();
    el.style.setProperty('--memo-kb', `${Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))}px`);
  }

  let outsideAt = 0;
  function onOutside(event) {
    if (!current || el.contains(event.target) || event.target.closest?.('.memo-bubble')) return;
    outsideAt = Date.now();
    requestClose();
  }

  function close() {
    if (!current) return;
    current = null;
    disarm();
    el.hidden = true;
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('resize', reposition);
    viewport?.removeEventListener('resize', fitKeyboard);
    viewport?.removeEventListener('scroll', fitKeyboard);
    clearKeyboard();
    onClosed?.();
  }

  /** Closes unless there are unsaved words; then the editor gives a little shake instead. */
  function requestClose() {
    if (!current) return true;
    if (dirty() && field.value.trim()) {
      el.classList.remove('is-nudged');
      void el.offsetWidth;
      el.classList.add('is-nudged');
      return false;
    }
    close();
    return true;
  }

  async function save() {
    if (!current || saveButton.disabled) return;
    saveButton.disabled = true;
    try {
      await current.save(field.value.trim());
      close();
    } catch (error) {
      console.error(error);
      problem.textContent = 'Bookworm could not save this memo. Your browser may be out of room.';
      problem.hidden = false;
      refreshSave();
    }
  }

  saveButton.addEventListener('click', save);
  cancelButton.addEventListener('click', close);
  deleteButton.addEventListener('click', async () => {
    if (!current?.remove) return;
    if (!armedDelete) {
      deleteLabel.textContent = 'Really delete?';
      armedDelete = setTimeout(disarm, 3500);
      return;
    }
    disarm();
    try {
      await current.remove();
      close();
    } catch (error) {
      console.error(error);
      problem.textContent = 'Bookworm could not delete this memo.';
      problem.hidden = false;
    }
  });
  // Typing in here must never reach the reader's keyboard shortcuts (arrows turn pages, "f" is full screen, ...).
  el.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save();
    }
  });

  return {
    el,
    get isOpen() {
      return Boolean(current);
    },
    get openId() {
      return current?.id ?? null;
    },
    get isNew() {
      return Boolean(current?.isNew);
    },
    open(options) {
      if (current && !requestClose()) return false;
      current = options;
      baseline = options.note ?? '';
      field.value = baseline;
      title.textContent = options.isNew ? 'New memo' : 'Memo';
      quote.textContent = squash(options.quote);
      problem.hidden = true;
      deleteButton.hidden = options.isNew || !options.remove;
      disarm();
      el.hidden = false;
      refreshSave();
      reposition();
      document.addEventListener('pointerdown', onOutside, true);
      window.addEventListener('resize', reposition);
      viewport?.addEventListener('resize', fitKeyboard);
      viewport?.addEventListener('scroll', fitKeyboard);
      fitKeyboard();
      if (options.focus !== false) {
        field.focus({ preventScroll: true });
        field.setSelectionRange(field.value.length, field.value.length);
      }
      return true;
    },
    reposition,
    requestClose,
    close,
    /** True once if a press outside the window has just been dealt with, so its click does not also turn a page. */
    consumeOutside() {
      const recent = outsideAt && Date.now() - outsideAt < 600;
      outsideAt = 0;
      return Boolean(recent);
    },
    destroy() {
      current = null;
      document.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('resize', reposition);
      viewport?.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('scroll', fitKeyboard);
      clearTimeout(armedDelete);
      el.remove();
    },
  };
}

function formatDate(ms) {
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * The list of memos in the drawer. `describe(memo)` gives the place ("Chapter 3 · 42%", "Page 12");
 * `onGo(memo)` jumps to the passage; `onDelete(memo)` removes it after a second press.
 */
export function createMemoPanel({ host, describe, onGo, onDelete }) {
  function item(memo) {
    let armed = 0;
    const deleteButton = h('button', { class: 'icon-btn memo-del', type: 'button', 'aria-label': 'Delete this memo', title: 'Delete this memo' }, icon('trash', 'size-4'));
    const reset = () => {
      armed = 0;
      deleteButton.classList.remove('is-armed');
      deleteButton.replaceChildren(icon('trash', 'size-4'));
      deleteButton.setAttribute('aria-label', 'Delete this memo');
      deleteButton.title = 'Delete this memo';
    };
    deleteButton.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!armed) {
        deleteButton.classList.add('is-armed');
        deleteButton.replaceChildren(h('span', { class: 'text-xs font-semibold' }, 'Delete?'));
        deleteButton.setAttribute('aria-label', 'Press again to delete this memo');
        deleteButton.title = 'Press again to delete this memo';
        armed = setTimeout(reset, 3500);
      } else {
        clearTimeout(armed);
        onDelete(memo);
      }
    });
    return h(
      'li',
      { class: 'memo-item', dataset: { memo: memo.id } },
      h(
        'button',
        { class: 'memo-go', type: 'button', onclick: () => onGo(memo) },
        h('span', { class: 'memo-where' }, describe(memo)),
        h('span', { class: 'memo-quote' }, squash(memo.quote)),
        h('span', { class: 'memo-note' }, memo.note),
        h('span', { class: 'memo-date' }, formatDate(memo.updatedAt)),
      ),
      deleteButton,
    );
  }

  return {
    render(memos) {
      if (!memos.length) {
        host.replaceChildren(
          h(
            'div',
            { class: 'p-6 text-sm text-muted' },
            h('p', { class: 'font-medium text-ink' }, 'No memos yet'),
            h('p', { class: 'mt-2' }, 'Select some text while you read and choose “Add memo”. Your memos for this book will be listed here.'),
          ),
        );
        return;
      }
      host.replaceChildren(h('ul', { class: 'memo-list' }, memos.map(item)));
    },
  };
}
