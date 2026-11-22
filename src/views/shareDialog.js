// "Share with a friend" window, opened from the button on a book that is stored in this browser.
//
// One book at a time, one link, one approval: the person ticks that they may share the book, makes a link,
// sends it to a friend, and when the friend opens it taps "Send the book". The book then goes straight from this
// browser to the friend's (see src/share/). Closing the window, or leaving the shelf, ends the link.

import { formatBytes, h, toast } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { db } from '../lib/db.js';
import { formatLabel } from '../lib/formats.js';
import { titleFromName } from '../lib/books.js';
import { MAX_SHARE_BYTES } from '../share/config.js';
import { packMemos } from '../share/memoPack.js';
import { createSender } from '../share/sender.js';
import { confirmDialog } from './dialogs.js';

const LIVE = ['starting', 'waiting', 'asking', 'sending'];
const BADGES = {
  idle: null,
  starting: ['wait', 'Connecting'],
  waiting: ['wait', 'Waiting for your friend'],
  asking: ['alert', 'Your friend is here'],
  sending: ['busy', 'Sending'],
  done: ['ok', 'Sent'],
  failed: ['bad', 'Stopped'],
  ended: ['bad', 'Stopped'],
};
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export async function openShareDialog({ book }) {
  const existing = document.querySelector('dialog[data-dialog="share"]');
  if (existing?.open) return existing; // pressed twice: keep the one window

  let record = null;
  let memoList = [];
  try {
    record = await db.get('files', book.fileId);
    memoList = (await db.all('memos')).filter((memo) => memo.bookId === book.id);
  } catch {
    /* handled below */
  }
  if (!record?.blob) {
    toast('Bookworm could not read this book from the browser’s storage, so it cannot be shared.', { kind: 'error' });
    return null;
  }

  const title = titleFromName(record.name);
  const tooBig = record.blob.size > MAX_SHARE_BYTES;
  let pack = { bytes: new Uint8Array(), count: 0 };
  try {
    pack = packMemos(memoList, record.format);
  } catch {
    /* too many memos to send: the option is simply not offered */
  }
  let includeMemos = false;
  let rights = false;
  let sender = null;
  let shown = '';

  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'share-title', 'data-dialog': 'share' });
  const body = h('div');
  let progress = null; // pieces of the "sending" view that update in place

  const live = () => Boolean(sender) && LIVE.includes(sender.state.phase);

  let asking = false;
  async function requestClose() {
    if (live()) {
      if (asking) return;
      asking = true;
      const sending = sender.state.phase === 'sending';
      const stop = await confirmDialog({
        title: sending ? 'Stop sending?' : 'Stop sharing?',
        lines: [sending ? 'Your friend will not get the whole book.' : 'The link will stop working.'],
        confirmLabel: sending ? 'Stop sending' : 'Stop sharing',
        cancelLabel: sending ? 'Keep sending' : 'Keep sharing',
        danger: true,
      });
      asking = false;
      if (!stop || !dialog.open) return;
    }
    dialog.close();
  }

  /* ---- pieces ---- */

  const check = (label, hint, checked, onChange) =>
    h(
      'label',
      { class: 'share-check' },
      h('input', { type: 'checkbox', checked, onchange: (event) => onChange(event.target.checked) }),
      h('span', null, h('span', { class: 'block text-ink' }, label), hint ? h('span', { class: 'block text-sm text-muted' }, hint) : null),
    );

  const badge = (phase) => {
    const [tone, label] = BADGES[phase] ?? [];
    return label ? h('span', { class: 'share-badge', 'data-tone': tone, role: 'status' }, h('span', { class: 'share-dot', 'aria-hidden': 'true' }), label) : null;
  };

  const keepOpen = () => h('p', { class: 'share-note' }, icon('alert', 'size-4'), h('span', null, 'Keep this tab open or the transfer cancels.'));

  function newSender() {
    sender = createSender({
      blob: record.blob,
      name: record.name,
      mimeType: record.blob.type || '',
      memos: includeMemos && pack.count ? pack : null,
      onChange: render,
    });
    return sender;
  }

  /* ---- views ---- */

  function setupView() {
    const create = h('button', { class: 'btn btn-primary', type: 'button', disabled: !rights, 'data-action': 'create-link', onclick: () => newSender().start() }, icon('link', 'size-4'), 'Create link');
    return [
      h('p', { class: 'text-muted' }, 'Send this book to a friend. It goes straight from this browser to theirs, and nothing is uploaded or kept anywhere. The link works once, and you approve before anything is sent.'),
      tooBig
        ? h('p', { class: 'share-error', role: 'alert', 'data-share': 'too-big' }, `This book is ${formatBytes(record.blob.size)}. Sharing works for books up to ${MAX_SHARE_BYTES / 1024 / 1024} MB.`)
        : h(
            'div',
            { class: 'mt-4 grid gap-3' },
            pack.count > 0 ? check(`Include my memos (${pack.count})`, 'They are added to your friend’s copy as memos from a friend.', includeMemos, (value) => (includeMemos = value)) : null,
            check('I own this book or have the right to share it.', null, rights, (value) => {
              rights = value;
              create.disabled = !rights;
            }),
            h('div', { class: 'mt-1' }, create),
            h('p', { class: 'text-xs text-muted' }, 'Making a link contacts the free PeerJS connection service and Google’s STUN server, which can see your internet address. The book never passes through them.'),
          ),
    ];
  }

  function copyButton(link) {
    const label = h('span', null, 'Copy link');
    const button = h('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'copy-link', 'aria-live': 'polite' }, icon('link', 'size-4'), label);
    let timer = null;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        const field = body.querySelector('input[data-share="link"]');
        field?.select();
        document.execCommand?.('copy');
      }
      label.textContent = 'Link copied';
      clearTimeout(timer);
      timer = setTimeout(() => (label.textContent = 'Copy link'), 2200);
    });
    return button;
  }

  function waitingView(state) {
    const field = h('input', { class: 'field w-full', type: 'text', readonly: true, value: state.link, 'aria-label': 'Share link', 'data-share': 'link', onfocus: (event) => event.target.select() });
    return [
      h('p', { class: 'text-muted' }, 'Send this link to your friend and ask them to open it. It works once.'),
      h('div', { class: 'mt-3' }, field),
      h(
        'div',
        { class: 'mt-3 flex flex-wrap gap-2' },
        copyButton(state.link),
        navigator.share
          ? h(
              'button',
              {
                class: 'btn btn-quiet',
                type: 'button',
                onclick: () => navigator.share({ title: 'A book on Bookworm', text: 'I am sharing a book with you on Bookworm. Open this link while I keep my window open.', url: state.link }).catch(() => {}),
              },
              icon('share', 'size-4'),
              'Send link…',
            )
          : null,
      ),
      state.message ? h('p', { class: 'mt-3 text-sm text-muted', 'data-share': 'note' }, state.message) : null,
      h('p', { class: 'share-note' }, icon('alert', 'size-4'), h('span', null, 'Keep this window open until your friend has the book. Closing it ends the link.')),
    ];
  }

  function askingView(state) {
    return [
      h('h3', { class: 'font-display text-lg font-semibold', 'data-share': 'asking' }, 'Someone opened your link'),
      h('p', { class: 'mt-1 text-muted' }, `${state.agent} wants “${title}”. Only send it if this is the person you gave the link to. The link stops working after this.`),
      h(
        'div',
        { class: 'mt-4 flex flex-wrap gap-2' },
        h('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'allow', onclick: () => sender.allow() }, icon('share', 'size-4'), 'Send the book'),
        h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'deny', onclick: () => sender.deny() }, 'Don’t send'),
      ),
    ];
  }

  function sendingView() {
    const fill = h('div', { class: 'transfer-fill', style: { width: '0%' } });
    const track = h('div', { class: 'meter-track mt-3', role: 'progressbar', 'aria-label': 'Sending', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, fill);
    const amount = h('span', { 'data-share': 'amount' });
    const speed = h('span', { 'data-share': 'speed' });
    progress = { fill, track, amount, speed };
    return [
      h('p', { class: 'text-muted' }, `Sending “${title}”…`),
      track,
      h('p', { class: 'mt-2 flex flex-wrap justify-between gap-x-4 text-sm text-muted' }, amount, speed),
      keepOpen(),
      h('div', { class: 'mt-4' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'cancel', onclick: requestClose }, 'Cancel')),
    ];
  }

  function doneView(state) {
    return [
      h('p', { 'data-share': 'done' }, state.confirmed ? `“${title}” is now on your friend’s shelf.` : state.message),
      state.confirmed && includeMemos && pack.count ? h('p', { class: 'mt-1 text-sm text-muted' }, `Your ${pack.count === 1 ? 'memo went' : `${pack.count} memos went`} along with it.`) : null,
      h('p', { class: 'mt-1 text-sm text-muted' }, 'The link no longer works.'),
      h('div', { class: 'mt-4' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => dialog.close() }, 'Close')),
    ];
  }

  function stoppedView(state) {
    return [
      h('p', { class: 'share-error', role: 'alert', 'data-share': 'stopped' }, state.message),
      h(
        'div',
        { class: 'mt-4 flex flex-wrap gap-2' },
        h(
          'button',
          {
            class: 'btn btn-primary',
            type: 'button',
            'data-action': 'again',
            onclick: () => {
              sender = null;
              render({ phase: 'idle' });
            },
          },
          'Make a new link',
        ),
        h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => dialog.close() }, 'Close'),
      ),
    ];
  }

  /* ---- drawing ---- */

  function updateProgress(state) {
    if (!progress || state.phase !== 'sending') return;
    const percent = state.total ? Math.min(100, Math.round((state.sent / state.total) * 100)) : 0;
    progress.fill.style.width = `${percent}%`;
    progress.track.setAttribute('aria-valuenow', String(percent));
    progress.amount.textContent = `${megabytes(state.sent)} of ${megabytes(state.total)}`;
    progress.speed.textContent = state.speed ? `${(state.speed / 1024 / 1024).toFixed(1)} MB/s` : '';
  }

  function render(state) {
    // Rebuild only when something other than the progress numbers changed, so buttons keep their focus.
    const key = [state.phase, state.message, state.agent, state.link, state.confirmed].join('|');
    if (key !== shown) {
      shown = key;
      progress = null;
      const views = { idle: setupView, waiting: waitingView, asking: askingView, sending: sendingView, done: doneView, failed: stoppedView, ended: stoppedView };
      const view = views[state.phase];
      body.replaceChildren(
        ...[
          h(
            'div',
            { class: 'mb-4 flex flex-wrap items-center justify-between gap-2' },
            h('p', { class: 'min-w-0 truncate text-sm text-muted', title: `${title}, ${formatLabel(record.format) || 'PDF'}, ${formatBytes(record.blob.size)}` }, `${title} · ${formatLabel(record.format) || 'PDF'}, ${formatBytes(record.blob.size)}`),
            badge(state.phase),
          ),
          ...(view ? view(state) : [h('p', { class: 'text-muted' }, 'Connecting…')]),
        ].filter(Boolean), // native replaceChildren would print a null as the word "null"
      );
    }
    updateProgress(state);
  }

  /* ---- the window ---- */

  dialog.append(
    h(
      'div',
      { class: 'mb-3 flex items-center justify-between gap-4' },
      h('h2', { id: 'share-title', class: 'font-display text-2xl font-semibold tracking-tight' }, 'Share with a friend'),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: requestClose }, icon('x')),
    ),
    body,
  );
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault(); // Escape: ask first while a link is live
    requestClose();
  });
  // A click on the dimmed backdrop closes the window, but never while a link is live (too easy to hit by accident).
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog || live()) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  const warnBeforeLeaving = (event) => {
    if (!live()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  // Going to another screen (back button, opening a book) ends the link: it only lives while this window does.
  const leave = () => {
    if (live()) toast('Sharing stopped because you left the shelf.');
    dialog.close();
  };
  window.addEventListener('beforeunload', warnBeforeLeaving);
  window.addEventListener('hashchange', leave);
  dialog.addEventListener('close', () => {
    sender?.cancel();
    window.removeEventListener('beforeunload', warnBeforeLeaving);
    window.removeEventListener('hashchange', leave);
    dialog.remove();
  });

  document.body.append(dialog);
  render({ phase: 'idle' });
  dialog.showModal();
  return dialog;
}
