// The screen a share link opens (#/receive/<id>). Nothing is contacted until the person taps Receive.
//
// Receive connects to the sender through the free PeerJS service, waits for the sender to approve, takes the
// book in, and puts it on the shelf through the same checks as "Add books" (format, DRM, room left).

import { formatBytes, h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { titleFromName } from '../lib/books.js';
import { whyNotSupported } from '../lib/formats.js';
import { saveBook } from '../lib/shelf.js';
import { assertRoom } from '../lib/storage.js';
import { LINK_ID, MAX_SHARE_BYTES } from '../share/config.js';
import { importMemos, unpackMemos } from '../share/memoPack.js';
import { createReceiver } from '../share/receiver.js';

const LOGO_URL = `${import.meta.env.BASE_URL}logo.webp`;
const LIVE = ['connecting', 'waiting', 'receiving', 'saving'];
const BADGES = {
  connecting: ['wait', 'Connecting'],
  waiting: ['wait', 'Waiting for your friend'],
  receiving: ['busy', 'Receiving'],
  saving: ['busy', 'Saving'],
  done: ['ok', 'Received'],
  declined: ['bad', 'Declined'],
  failed: ['bad', 'Stopped'],
  ended: ['bad', 'Stopped'],
};
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Why this device will not take the book, or nothing. The first message is for this screen, the second for the sender. */
async function accept(meta) {
  const why = whyNotSupported(meta.name, meta.mimeType);
  if (why) throw Object.assign(new Error(why), { forSender: 'Bookworm cannot open this kind of file.' });
  try {
    await assertRoom(meta.size, meta.name);
  } catch (error) {
    throw Object.assign(new Error(error.message), { forSender: 'There is not enough room in their browser.' });
  }
}

/** Saves the finished book (and the memos that came with it) on the shelf. */
async function store({ name, size, blob, memoBytes }) {
  const saved = await saveBook({ name, size, blob, origin: 'shared' });
  let memos = 0;
  let memosProblem = false;
  if (memoBytes) {
    try {
      memos = await importMemos(saved.id, unpackMemos(memoBytes, saved.format));
    } catch {
      memosProblem = true; // the book is on the shelf; only its memos were unreadable
    }
  }
  return { ...saved, title: titleFromName(name), memos, memosProblem };
}

export function mountReceive(root, { peerId }) {
  document.title = 'Receive a book · Bookworm';
  let receiver = null;
  let shown = '';
  let progress = null;
  let destroyed = false;

  const live = () => Boolean(receiver) && LIVE.includes(receiver.state.phase);
  const card = h('div', { class: 'mx-auto w-full max-w-lg rounded-xl border border-line bg-surface p-6 shadow-sm', 'data-view': 'receive' });
  const warnBeforeLeaving = (event) => {
    if (!live()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  window.addEventListener('beforeunload', warnBeforeLeaving);

  const badge = (phase) => {
    const [tone, label] = BADGES[phase] ?? [];
    return label ? h('p', { class: 'mb-4' }, h('span', { class: 'share-badge', 'data-tone': tone, role: 'status' }, h('span', { class: 'share-dot', 'aria-hidden': 'true' }), label)) : null;
  };
  const backLink = (label = 'Back to library') => h('a', { class: 'btn btn-quiet', href: '#/' }, label);
  const keepOpen = () => h('p', { class: 'share-note' }, icon('alert', 'size-4'), h('span', null, 'Keep this tab open or the transfer cancels.'));

  function begin() {
    receiver = createReceiver({ peerId, accept, store, onChange: render });
    receiver.start();
  }

  /* ---- views ---- */

  function readyView() {
    return [
      h('h1', { class: 'font-display text-2xl font-semibold tracking-tight' }, 'A friend wants to send you a book'),
      h('p', { class: 'mt-2 text-muted' }, 'Tap Receive to connect to their device. They will be asked to approve, and then the book goes straight to your shelf. Nothing has been contacted yet.'),
      h(
        'div',
        { class: 'mt-5 flex flex-wrap gap-2' },
        h('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'receive', onclick: begin }, icon('share', 'size-4'), 'Receive'),
        backLink('Not now'),
      ),
      h(
        'p',
        { class: 'mt-5 text-xs text-muted' },
        `Receiving contacts the free PeerJS connection service and Google’s STUN server, which can see your internet address. The book itself goes directly between your devices, up to ${MAX_SHARE_BYTES / 1024 / 1024} MB, and is checked like any book you add. Only accept books from people you know.`,
      ),
    ];
  }

  function connectingView() {
    return [h('p', { class: 'text-muted' }, 'Calling your friend…'), keepOpen(), h('div', { class: 'mt-4' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'cancel', onclick: () => receiver.cancel() }, 'Cancel'))];
  }

  function waitingView() {
    return [
      h('p', { class: 'text-muted', 'data-receive': 'waiting' }, 'Connected. Waiting for your friend to approve. They need to tap “Send the book” on their side.'),
      keepOpen(),
      h('div', { class: 'mt-4' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'cancel', onclick: () => receiver.cancel() }, 'Cancel')),
    ];
  }

  function receivingView(state) {
    const fill = h('div', { class: 'transfer-fill', style: { width: '0%' } });
    const track = h('div', { class: 'meter-track mt-3', role: 'progressbar', 'aria-label': 'Receiving', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, fill);
    const amount = h('span', { 'data-receive': 'amount' });
    const speed = h('span', { 'data-receive': 'speed' });
    progress = { fill, track, amount, speed };
    const { meta } = state;
    return [
      h('p', { class: 'font-medium', 'data-receive': 'incoming' }, titleFromName(meta.name)),
      h('p', { class: 'text-sm text-muted' }, `${meta.name} · ${formatBytes(meta.size)}${meta.memos ? `, with ${meta.memos === 1 ? '1 memo' : `${meta.memos} memos`} from your friend` : ''}`),
      track,
      h('p', { class: 'mt-2 flex flex-wrap justify-between gap-x-4 text-sm text-muted' }, amount, speed),
      keepOpen(),
      h('div', { class: 'mt-4' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'cancel', onclick: () => receiver.cancel() }, 'Cancel')),
    ];
  }

  function doneView({ result }) {
    return [
      h('h1', { class: 'font-display text-2xl font-semibold tracking-tight', 'data-receive': 'done' }, 'Added to your shelf'),
      h('p', { class: 'mt-2 text-muted' }, `“${result.title}” is ready to read.`),
      result.memos ? h('p', { class: 'mt-1 text-sm text-muted' }, `${result.memos === 1 ? '1 memo' : `${result.memos} memos`} from your friend came with it. You will find ${result.memos === 1 ? 'it' : 'them'} in the book’s Memos tab.`) : null,
      result.memosProblem ? h('p', { class: 'mt-1 text-sm text-muted' }, 'The memos that came with it could not be read, but the book is on your shelf.') : null,
      h('div', { class: 'mt-5 flex flex-wrap gap-2' }, h('a', { class: 'btn btn-primary', href: `#/read/local/${encodeURIComponent(result.fileId)}`, 'data-action': 'open-book' }, icon('bookOpen', 'size-4'), 'Open book'), backLink()),
    ];
  }

  function stoppedView(state) {
    return [
      h('p', { class: state.phase === 'declined' ? 'text-muted' : 'share-error', role: 'alert', 'data-receive': 'stopped' }, state.message),
      h(
        'div',
        { class: 'mt-5 flex flex-wrap gap-2' },
        state.phase === 'failed' || state.phase === 'ended' ? h('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'again', onclick: begin }, 'Try again') : null,
        backLink(),
      ),
    ];
  }

  /* ---- drawing ---- */

  function updateProgress(state) {
    if (!progress || state.phase !== 'receiving') return;
    const percent = state.total ? Math.min(100, Math.round((state.received / state.total) * 100)) : 0;
    progress.fill.style.width = `${percent}%`;
    progress.track.setAttribute('aria-valuenow', String(percent));
    progress.amount.textContent = `${megabytes(state.received)} of ${megabytes(state.total)}`;
    progress.speed.textContent = state.speed ? `${(state.speed / 1024 / 1024).toFixed(1)} MB/s` : '';
  }

  function render(state) {
    if (destroyed) return;
    const key = [state.phase, state.message, state.meta?.name].join('|');
    if (key !== shown) {
      shown = key;
      progress = null;
      const views = { ready: readyView, connecting: connectingView, waiting: waitingView, receiving: receivingView, saving: () => [h('p', { class: 'text-muted' }, 'Adding it to your shelf…')], done: doneView, declined: stoppedView, failed: stoppedView, ended: stoppedView };
      card.replaceChildren(...[badge(state.phase), ...views[state.phase](state)].filter(Boolean)); // native replaceChildren would print a null as the word "null"
    }
    updateProgress(state);
  }

  /* ---- the screen ---- */

  const header = h(
    'header',
    { class: 'border-b border-line bg-bg/85' },
    h(
      'div',
      { class: 'mx-auto flex w-full max-w-[1400px] items-center gap-2 px-4 py-3 sm:px-8' },
      h('a', { href: '#/', class: 'flex items-center gap-2 rounded-md font-display text-xl font-semibold tracking-tight' }, h('img', { class: 'size-9 rounded-[0.6rem] shadow-sm', src: LOGO_URL, width: 36, height: 36, alt: '' }), 'Bookworm'),
    ),
  );
  root.replaceChildren(header, h('main', { class: 'mx-auto w-full max-w-[1400px] px-4 py-10 sm:px-8' }, card));

  if (!LINK_ID.test(peerId)) {
    card.replaceChildren(
      h('h1', { class: 'font-display text-2xl font-semibold tracking-tight', 'data-receive': 'invalid' }, 'This link does not look right'),
      h('p', { class: 'mt-2 text-muted' }, 'Ask your friend to make a new link and send it again. Nothing was contacted.'),
      h('div', { class: 'mt-5' }, backLink()),
    );
  } else {
    render({ phase: 'ready' });
  }

  return function destroy() {
    destroyed = true;
    receiver?.cancel(); // leaving this screen ends the transfer
    window.removeEventListener('beforeunload', warnBeforeLeaving);
  };
}
