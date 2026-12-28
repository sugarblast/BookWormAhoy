// The shelf: connect screen, "Continue reading", search, sort and the cover grid.

import { clear, createMenu, debounce, formatBytes, formatRelative, h, hashString, toast } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { currentTheme, nextTheme, setTheme, settings, THEME_LABELS } from '../lib/settings.js';
import { connect, disconnect, ensureToken, getAuthStatus, onAuthChange, preloadGis } from '../lib/auth.js';
import { isDriveConfigured, isDropboxConfigured } from '../config.js';
import { getAccount } from '../lib/drive.js';
import { pickBooks, preloadPicker } from '../lib/picker.js';
import { chooseFromDropbox, downloadFromDropbox, isDropboxReady, preloadDropbox } from '../lib/dropbox.js';
import { assertRoom } from '../lib/storage.js';
import { formatLabel, supportedList, whyNotSupported } from '../lib/formats.js';
import { saveBook } from '../lib/shelf.js';
import { addSampleBooks } from '../lib/sampleBooks.js';
import { SAMPLE_BOOKS, SAMPLE_CREDIT } from '../lib/samples.js';
import { createSampleNudge } from './sampleNudge.js';
import { openAddDialog } from './addDialog.js';
import { openDevDialog } from './devDialog.js';
import { openDonateDialog } from './donateDialog.js';
import { createFileTypes } from './fileTypes.js';
import { createStorageMeter } from './storageMeter.js';
import { bookCache, bookFromProgress, bookHref, driveBook, localBook } from '../lib/books.js';
import { db } from '../lib/db.js';
import { fractionRead, isStarted, loadAllProgress } from '../lib/progress.js';
import { forgetCover, requestCover } from '../lib/covers.js';
import { countMemos, deleteMemosOf } from '../lib/memos.js';
import { byName, cleanName, createFolder, deleteFolder, emptyFolders, findFolder, folderOf, forgetBook, loadFolders, moveBook, nameProblem, renameFolder, saveFolders } from '../lib/folders.js';
import { confirmDialog, promptDialog } from './dialogs.js';
import { openMoveDialog } from './moveDialog.js';

// The logo ships in public/; BASE_URL keeps the path right on any host or sub-path.
const LOGO_URL = `${import.meta.env.BASE_URL}logo.webp`;

const CLOTH = ['#23594a', '#26364f', '#6b2a2f', '#8a6a24', '#44505c', '#4b3556', '#1f5f66', '#5a4632'];
const clothFor = (book) => CLOTH[hashString(book.id) % CLOTH.length];
const THEME_ICONS = { light: 'sun', sepia: 'tone', dark: 'moon' };
// What a book carries while it is dragged onto a folder (see folderItem).
const BOOK_DRAG = 'application/x-bookworm-book';
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
// Where a book stored in this browser came from: the label under its cover, and what is true when it is removed.
const ORIGIN_LABELS = { dropbox: 'From Dropbox', shared: 'From a friend', sample: 'Sample book' };
const ORIGIN_KEPT = {
  dropbox: 'The original stays in your Dropbox.',
  shared: 'Your friend keeps their own copy.',
  sample: 'You can add it again anytime from Add books.',
};
// A message for the next shelf screen (leaving a folder it was deleted from clears the toasts of the old one).
let carryToast = null;
const SORTS = [
  ['recent', 'Recently read'],
  ['title', 'Title A to Z'],
  ['modified', 'Newest first'],
  ['size', 'Largest first'],
];

/* ------------------------------------------------------------------ *
 * Covers
 * ------------------------------------------------------------------ */

function placeholderCover(book) {
  return h(
    'div',
    { class: 'cover-ph', style: { '--cc': clothFor(book) } },
    h('div', { class: 'cover-ph-title' }, book.title),
    h('div', { class: 'cover-ph-rule' }),
  );
}

/** "Page 12 of 240" for PDFs and comics, "42% read" for reflowable books. */
function progressText(record) {
  if (record.unit === 'percent') return `${Math.round((record.fraction ?? fractionRead(record)) * 100)}% read`;
  return `Page ${record.page} of ${record.numPages}`;
}

function bookCover(book, record) {
  const face = h('div', { class: 'book-face' }, placeholderCover(book));
  const cover = h('div', { class: 'book-cover' }, face);
  if (isStarted(record)) {
    // Ribbon length is progress: a short tab just started, nearly the whole cover when almost done.
    const length = 12 + fractionRead(record) * 76;
    cover.append(
      h('div', { class: 'ribbon-wrap', style: { height: `${length}%` }, 'aria-hidden': 'true' }, h('div', { class: 'ribbon' })),
    );
  }
  return { cover, face };
}

/** Lazily renders real covers for the items that scroll into view. */
function createCoverLoader(onAuthError) {
  const faces = new WeakMap();
  const tokens = new Set();
  let urls = [];
  let observer = null;

  async function load(face) {
    const book = faces.get(face);
    if (!book) return;
    const token = { cancelled: false };
    tokens.add(token);
    try {
      const blob = await requestCover(book, token);
      if (!blob || token.cancelled) return;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = h('img', { src: url, alt: '', decoding: 'async' });
      // Portrait pages fill the cover; landscape ones (slides, spreads) are shown whole instead of cropped.
      img.addEventListener(
        'load',
        () => {
          if (img.naturalWidth / img.naturalHeight > 0.9) face.dataset.fit = 'contain';
        },
        { once: true },
      );
      face.replaceChildren(img);
    } catch (error) {
      if (error?.name === 'AuthError') onAuthError(error);
    } finally {
      tokens.delete(token);
    }
  }

  function reset() {
    observer?.disconnect();
    for (const token of tokens) token.cancelled = true;
    tokens.clear();
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          load(entry.target);
        }
      },
      { rootMargin: '400px 0px' },
    );
  }

  reset();
  return {
    reset,
    attach(face, book) {
      faces.set(face, book);
      observer.observe(face);
    },
    destroy() {
      observer?.disconnect();
      for (const token of tokens) token.cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

/* ------------------------------------------------------------------ *
 * View
 * ------------------------------------------------------------------ */

export function mountLibrary(root, { restoreScroll = 0, folderId = null } = {}) {
  const state = {
    ready: false,
    drive: [],
    local: [],
    progress: new Map(),
    folders: emptyFolders(),
    // null = the main shelf, otherwise the id of the folder being shown (#/folder/<id>)
    folderId: folderId == null ? null : String(folderId),
    query: '',
    sort: settings.get('sort'),
    authProblem: false,
    account: null,
    transfer: null,
  };
  let destroyed = false;
  let scrollRestored = false;

  const loader = createCoverLoader(() => {
    if (!state.authProblem) {
      state.authProblem = true;
      renderBanner();
    }
  });

  /* ---- header ---- */

  const themeButton = h('button', { class: 'icon-btn', type: 'button', onclick: () => { setTheme(nextTheme()); renderThemeButton(); } });
  function renderThemeButton() {
    const theme = currentTheme();
    themeButton.replaceChildren(icon(THEME_ICONS[theme]));
    themeButton.setAttribute('aria-label', `Theme: ${THEME_LABELS[theme]}. Switch to ${THEME_LABELS[nextTheme()]}.`);
    themeButton.title = themeButton.getAttribute('aria-label');
  }

  const accountButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Google Drive account' });
  // Nothing to connect to unless Google Drive was switched on when the site was built.
  const accountHost = h('div', { class: 'relative', hidden: !isDriveConfigured() }, accountButton);
  function renderAccountButton() {
    const initial = state.account?.displayName?.trim()?.[0]?.toUpperCase();
    accountButton.replaceChildren(
      getAuthStatus() === 'signed-in' && initial
        ? h('span', { class: 'grid size-7 place-items-center rounded-full bg-accent text-sm font-semibold text-accent-ink' }, initial)
        : icon('cloud'),
    );
  }
  createMenu({
    anchor: accountButton,
    host: accountHost,
    onOpen: () => warmGoogle(),
    getItems() {
      const status = getAuthStatus();
      if (status === 'signed-in') {
        return [
          { note: state.account?.emailAddress ?? 'Google Drive connected' },
          { label: 'Add from Google Drive…', onSelect: () => openFromDrive() },
          { label: 'Switch account', onSelect: () => doConnect({ chooseAccount: true }) },
          { separator: true },
          { label: 'Disconnect', onSelect: () => doDisconnect() },
          { label: 'Disconnect and revoke access', onSelect: () => doDisconnect({ revoke: true }) },
        ];
      }
      if (status === 'expired') {
        return [
          { label: 'Reconnect Google Drive', onSelect: () => doConnect() },
          { separator: true },
          { label: 'Forget this connection', onSelect: () => doDisconnect() },
        ];
      }
      return [{ label: 'Add from Google Drive…', onSelect: () => openFromDrive() }];
    },
  });

  const searchInput = h('input', {
    type: 'search',
    class: 'field w-full pl-10',
    placeholder: 'Search your library',
    'aria-label': 'Search your library',
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: debounce(() => {
      state.query = searchInput.value.trim();
      renderContent();
    }, 120),
  });
  const sortSelect = h(
    'select',
    {
      class: 'field',
      'aria-label': 'Sort books',
      onchange: () => {
        state.sort = sortSelect.value;
        settings.set('sort', state.sort);
        renderContent();
      },
    },
    SORTS.map(([value, label]) => h('option', { value, selected: value === state.sort }, label)),
  );

  const header = h(
    'header',
    { class: 'sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur' },
    h(
      'div',
      { class: 'mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-8' },
      h(
        'a',
        { href: '#/', class: 'order-1 flex items-center gap-2 rounded-md font-display text-xl font-semibold tracking-tight' },
        h('img', { class: 'size-9 rounded-[0.6rem] shadow-sm', src: LOGO_URL, width: 36, height: 36, alt: '' }),
        'Bookworm',
      ),
      h(
        'div',
        { class: 'order-3 flex w-full gap-2 sm:order-2 sm:w-auto sm:max-w-xl sm:flex-1 sm:pl-6' },
        h(
          'label',
          { class: 'relative block min-w-0 flex-1' },
          h('span', { class: 'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted' }, icon('search', 'size-4')),
          searchInput,
        ),
        sortSelect,
      ),
      h(
        'div',
        { class: 'order-2 ml-auto flex items-center gap-1 sm:order-3 sm:gap-2' },
        // Always in the top bar, whether the shelf is empty or full.
        h(
          'button',
          { class: 'btn btn-primary btn-compact', type: 'button', 'aria-label': 'Add books', title: 'Add books', dataset: { action: 'add-books' }, onclick: () => openAdd() },
          icon('plus', 'size-4'),
          h('span', { class: 'hidden sm:inline' }, 'Add books'),
        ),
        themeButton,
        accountHost,
      ),
    ),
  );

  const bannerSlot = h('div', { class: 'empty:hidden' });
  const contentSlot = h('div');
  const main = h(
    'main',
    { class: 'mx-auto w-full max-w-[1400px] px-4 pb-14 pt-6 sm:px-8' },
    bannerSlot,
    contentSlot,
  );

  // Legal pages ship with the site (public/privacy.html, public/terms.html). They open
  // in a new tab so nothing about the shelf, an upload or a transfer is interrupted.
  // BASE_URL keeps the link right on any host or sub-path (the build uses a relative base).
  const legalLink = (file, label) =>
    h(
      'a',
      {
        class: 'legal-link',
        href: `${import.meta.env.BASE_URL}${file}`,
        target: '_blank',
        rel: 'noopener noreferrer',
      },
      label,
      icon('external', 'size-3.5'),
      h('span', { class: 'sr-only' }, '(opens in a new tab)'),
    );
  // "Dev info" and "Donations" are buttons, not links: it opens a small window on this page (no new tab, no navigation).
  const devInfoButton = h('button', { class: 'legal-link', type: 'button', 'aria-haspopup': 'dialog', onclick: () => openDevDialog() }, 'Dev info');
  const donationsButton = h('button', { class: 'legal-link', type: 'button', 'aria-haspopup': 'dialog', onclick: () => openDonateDialog() }, 'Donations');
  const footer = h(
    'footer',
    { class: 'mx-auto w-full max-w-[1400px] px-4 pb-10 sm:px-8' },
    h(
      'div',
      { class: 'flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line pt-4 text-sm text-muted' },
      h('nav', { class: 'flex flex-wrap items-center gap-x-6 gap-y-1', 'aria-label': 'Legal' }, legalLink('privacy.html', 'Privacy Policy'), legalLink('terms.html', 'Terms of Service')),
      devInfoButton,
      donationsButton,
    ),
  );

  // Dropping books anywhere on the shelf adds them.
  const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  main.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  main.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    addLocalFiles([...event.dataTransfer.files]);
  });

  const meter = createStorageMeter();
  const refreshMeter = debounce(() => !destroyed && meter.refresh(), 250);
  root.replaceChildren(header, main, footer);
  renderThemeButton();
  renderAccountButton();

  const unsubscribeAuth = onAuthChange(() => {
    renderAccountButton();
    renderBanner();
  });
  const onKeydown = (event) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName ?? '');
    if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      searchInput.focus();
    }
  };
  document.addEventListener('keydown', onKeydown);

  /* ---- data ---- */

  async function readLocal() {
    try {
      state.local = (await db.all('files')).map(localBook);
    } catch {
      state.local = [];
    }
  }

  async function init() {
    const [progress, , saved, folders] = await Promise.all([
      loadAllProgress(),
      readLocal(),
      db.get('meta', 'driveBooks').catch(() => null),
      loadFolders(),
    ]);
    if (destroyed) return;
    state.folders = folders;
    // A link to a folder that no longer exists (deleted, or from another browser) goes to the main shelf.
    if (state.folderId !== null && !findFolder(state.folders, state.folderId)) {
      location.replace('#/');
      return;
    }
    // While Google Drive is switched off its books stay saved but out of sight; they return when it is on.
    const driveOn = isDriveConfigured();
    state.progress = driveOn ? progress : new Map([...progress].filter(([id]) => !id.startsWith('drive:')));
    state.drive = driveOn ? (saved?.files ?? []).map(driveBook) : [];
    state.ready = true;
    render();
    if (carryToast) {
      toast(carryToast);
      carryToast = null;
    }
    db.delete('meta', 'driveList').catch(() => {}); // cache from the old "list the whole Drive" design
    // Google's scripts are loaded only for people who already connected Drive, or once they
    // open a Google Drive entry point (see warmGoogle). Browsing the shelf contacts no one.
    if (getAuthStatus() !== 'signed-out') warmGoogle();
    if (getAuthStatus() === 'signed-in') loadAccount();
  }

  /** Fetch Google's sign-in (and, when signed in, picker) scripts so the popup can open straight from a click. */
  function warmGoogle() {
    if (!isDriveConfigured()) return;
    preloadGis();
    if (getAuthStatus() === 'signed-in') preloadPicker().catch(() => {});
  }

  function loadAccount() {
    getAccount()
      .then((account) => {
        state.account = account;
        if (!destroyed) renderAccountButton();
      })
      .catch(() => {});
  }

  function saveDriveBooks() {
    const files = state.drive.map((book) => ({ id: book.fileId, name: book.name, size: book.size, modifiedTime: book.modified, format: book.format }));
    return db.put('meta', { id: 'driveBooks', files, savedAt: Date.now() }).catch(() => {});
  }

  let picking = false;
  /** "Open from Google Drive": sign in if needed, show Google's picker, put the chosen books on the shelf. */
  async function openFromDrive() {
    if (picking || destroyed || !isDriveConfigured()) return;
    picking = true;
    try {
      let token;
      if (getAuthStatus() === 'signed-in') {
        token = await ensureToken({ minTtlMs: 120_000 });
      } else {
        await connect();
        state.authProblem = false;
        token = await ensureToken({ minTtlMs: 120_000 });
        loadAccount();
      }
      const { files, skipped } = await pickBooks({ token });
      if (destroyed) return;
      if (skipped.length) toast(skippedMessage(skipped), { kind: 'error', timeout: 9000 });
      if (!files.length) return;
      const shelf = new Map(state.drive.map((book) => [book.fileId, book]));
      const before = shelf.size;
      for (const file of files) shelf.set(file.id, driveBook(file));
      state.drive = [...shelf.values()];
      await saveDriveBooks();
      await placeInOpenFolder(files.map((file) => `drive:${file.id}`));
      render();
      const added = shelf.size - before;
      toast(added ? `Added ${added === 1 ? '1 book' : `${added} books`} from Google Drive.` : 'Those books are already on your shelf.');
    } catch (error) {
      toast(error?.message ?? 'Could not open the Google Drive picker.', { kind: 'error' });
    } finally {
      picking = false;
    }
  }

  async function doConnect({ chooseAccount = false } = {}) {
    if (!isDriveConfigured()) return;
    try {
      await connect({ chooseAccount });
      state.authProblem = false;
      toast('Connected to Google Drive.');
      loadAccount();
      render();
    } catch (error) {
      toast(error?.message ?? 'Could not connect to Google Drive.', { kind: 'error' });
    }
  }

  async function doDisconnect({ revoke = false } = {}) {
    if (
      revoke &&
      !(await confirmDialog({
        title: 'Cancel Bookworm’s access?',
        lines: ['Bookworm will stop having access to your Google account. Your books stay on the shelf, but you will have to pick the Drive files again.'],
        confirmLabel: 'Revoke access',
        cancelLabel: 'Keep access',
        danger: true,
      }))
    )
      return;
    await disconnect({ revoke });
    state.account = null;
    state.authProblem = false;
    renderAccountButton();
    render();
    toast(revoke ? 'Access revoked and disconnected from Google Drive.' : 'Disconnected from Google Drive.');
  }

  function openAdd() {
    openAddDialog({
      sources: { drive: isDriveConfigured() ? true : 'soon', dropbox: isDropboxConfigured() },
      onFiles: (files) => addLocalFiles(files),
      onDrive: () => openFromDrive(),
      onDropbox: () => openFromDropbox(),
      onSamples: () => openSamples(),
      // Each source's script is fetched only when someone reaches for that source, so it is
      // ready for the click (popups must open from a click) but untouched otherwise.
      onDriveIntent: () => warmGoogle(),
      onDropboxIntent: () => (isDropboxConfigured() ? preloadDropbox() : Promise.resolve()),
      isDropboxReady,
    });
  }

  /** Copies books into this browser's storage, refusing any that clearly will not fit. */
  async function storeFiles(entries, origin) {
    let added = 0;
    const ids = [];
    for (const { name, size, blob } of entries) {
      try {
        const saved = await saveBook({ name, size, blob, origin });
        ids.push(saved.id);
        added++;
      } catch (error) {
        if (error?.stage === 'format') toast(`${name}: ${error.message}`, { kind: 'error', timeout: 9000 });
        else toast(error?.name === 'StorageFullError' ? error.message : `Could not store ${name}. Your browser may be out of space.`, { kind: 'error', timeout: 9000 });
      }
    }
    if (added) {
      await placeInOpenFolder(ids);
      await readLocal();
      if (!destroyed) render();
    }
    return added;
  }

  /** One message for the files Bookworm cannot open (it explains why when there is just one). */
  function skippedMessage(names) {
    if (names.length === 1) return whyNotSupported(names[0], '');
    return `Skipped ${names.length} files Bookworm cannot open: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', and more' : ''}. It reads ${supportedList()}.`;
  }

  async function addLocalFiles(files) {
    const books = files.filter((file) => !whyNotSupported(file.name, file.type));
    const skipped = files.filter((file) => !books.includes(file)).map((file) => file.name);
    if (skipped.length) toast(skippedMessage(skipped), { kind: 'error', timeout: 9000 });
    if (!books.length) {
      if (!skipped.length) toast(`Choose one or more books: ${supportedList()}.`, { kind: 'error' });
      return;
    }
    const added = await storeFiles(books.map((file) => ({ name: file.name, size: file.size, blob: file })), 'device');
    if (added) toast(added === 1 ? 'Added 1 book to this browser.' : `Added ${added} books to this browser.`);
  }

  let transferring = false;
  /** Dropbox's window, then each chosen book is downloaded into this browser. */
  async function openFromDropbox() {
    if (transferring || destroyed || !isDropboxConfigured()) return;
    let chosen;
    try {
      chosen = await chooseFromDropbox();
    } catch (error) {
      toast(error?.message ?? 'Could not open Dropbox.', { kind: 'error' });
      return;
    }
    if (!chosen.length) return;
    transferring = true;
    let added = 0;
    try {
      for (const [index, file] of chosen.entries()) {
        state.transfer = { label: 'Saving from Dropbox', name: file.name, index: index + 1, total: chosen.length, fraction: 0 };
        renderBanner();
        try {
          if (file.bytes) await assertRoom(file.bytes, file.name);
          const blob = await downloadFromDropbox(file, {
            onProgress: (fraction) => {
              state.transfer = { ...state.transfer, fraction };
              renderBanner();
            },
          });
          added += await storeFiles([{ name: file.name, size: blob.size, blob }], 'dropbox');
        } catch (error) {
          toast(`${file.name}: ${error?.message ?? 'could not be saved.'}`, { kind: 'error', timeout: 9000 });
        }
      }
    } finally {
      state.transfer = null;
      transferring = false;
      renderBanner();
    }
    if (added) toast(added === 1 ? 'Saved 1 book from Dropbox to this browser.' : `Saved ${added} books from Dropbox to this browser.`);
  }

  let sampleRun = null; // the AbortController of a sample-books download in progress
  /**
   * "Sample books": copies the bundled public-domain books into this browser, nine of them into genre folders
   * (see lib/sampleBooks.js). Leaving this screen cancels it; pressing the button again adds only what is missing.
   */
  async function openSamples() {
    if (transferring || destroyed) return;
    transferring = true;
    const run = (sampleRun = new AbortController());
    let result;
    try {
      result = await addSampleBooks({
        have: new Set(state.local.map((book) => book.sample).filter(Boolean)),
        folders: state.folders,
        persist: persistFolders,
        signal: run.signal,
        onProgress: (step) => {
          state.transfer = { label: 'Adding sample books', ...step };
          renderBanner();
        },
      });
    } finally {
      state.transfer = null;
      transferring = false;
      sampleRun = null;
      renderBanner();
    }
    if (destroyed) return;
    await readLocal();
    if (destroyed) return;
    const { added, already, failed, aborted } = result;
    if (added.length || already) settings.set('sampleNudge', true); // the notice has done its job, even if they remove the books later
    if (aborted && !added.length) return;
    const message = failed.length
      ? `${failed[0]}${failed.length > 1 ? ` (${plural(failed.length, 'sample book')} could not be added.)` : ''}${added.length ? ` Added ${plural(added.length, 'sample book')}.` : ''}`
      : added.length
        ? `Added ${plural(added.length, 'sample book')}. ${SAMPLE_CREDIT}`
        : already === SAMPLE_BOOKS.length
          ? 'The sample books are already on your shelf.'
          : '';
    const kind = failed.length ? 'error' : 'info';
    // The books were sorted into the main shelf and its folders, so show that screen even if a folder was open.
    if (added.length && !failed.length && state.folderId !== null) {
      carryToast = message;
      location.hash = '#/';
      return;
    }
    render();
    if (message) toast(message, { kind, timeout: failed.length ? 9000 : 8000 });
  }

  /** The sharing window and its code are fetched when someone first presses a Share button. */
  async function openShare(book) {
    try {
      const { openShareDialog } = await import('./shareDialog.js');
      if (!destroyed) await openShareDialog({ book });
    } catch {
      toast('Could not load the sharing window. Check your connection and try again.', { kind: 'error' });
    }
  }

  /** A sentence for the removal question when the book has memos, since those go with it. */
  const memoWarning = (count) => (count ? `Its ${count === 1 ? '1 memo' : `${count} memos`} will be deleted too.` : '');

  async function removeLocal(book) {
    const memos = await countMemos(book.id);
    const ok = await confirmDialog({
      title: 'Remove this book?',
      subject: book.title,
      lines: [
        'It will be removed from this browser.',
        ORIGIN_KEPT[book.origin] ?? 'The original file on your device is not touched.',
        memoWarning(memos),
      ],
      confirmLabel: 'Remove book',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (!ok || destroyed) return;
    await Promise.allSettled([db.delete('files', book.fileId), db.delete('progress', book.id), forgetCover(book.id), deleteMemosOf(book.id)]);
    state.progress.delete(book.id);
    bookCache.delete(book.id);
    await forgetPlace(book.id);
    await readLocal();
    if (!destroyed) render();
  }

  async function removeDrive(book) {
    const memos = await countMemos(book.id);
    const ok = await confirmDialog({
      title: 'Take this book off your shelf?',
      subject: book.title,
      lines: ['The file stays in your Google Drive.', memoWarning(memos)],
      confirmLabel: 'Take off shelf',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (!ok || destroyed) return;
    await Promise.allSettled([db.delete('progress', book.id), forgetCover(book.id), deleteMemosOf(book.id)]);
    state.progress.delete(book.id);
    bookCache.delete(book.id);
    state.drive = state.drive.filter((item) => item.id !== book.id);
    await saveDriveBooks();
    await forgetPlace(book.id);
    if (!destroyed) render();
  }

  /* ---- folders ---- */

  async function persistFolders() {
    try {
      await saveFolders(state.folders);
    } catch {
      toast('Could not save your folders. Your browser may be out of space.', { kind: 'error' });
    }
  }

  /** A removed book leaves its folder too. */
  async function forgetPlace(bookId) {
    if (!state.folders.placed[bookId]) return;
    forgetBook(state.folders, bookId);
    await persistFolders();
  }

  /** Books added while a folder is open go into it. */
  async function placeInOpenFolder(ids) {
    if (state.folderId === null || !ids.length || !findFolder(state.folders, state.folderId)) return;
    for (const id of ids) moveBook(state.folders, id, state.folderId);
    await persistFolders();
  }

  const booksIn = (folderId) => allBooks().filter((book) => folderOf(state.folders, book.id)?.id === folderId);

  async function newFolderFlow() {
    const name = await promptDialog({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create folder', validate: (text) => nameProblem(state.folders, text) });
    if (name === null || destroyed) return;
    const folder = createFolder(state.folders, name);
    await persistFolders();
    render();
    toast(`Created the folder “${folder.name}”.`);
  }

  async function renameFolderFlow(folder) {
    const name = await promptDialog({ title: 'Rename folder', label: 'Folder name', value: folder.name, confirmLabel: 'Save', validate: (text) => nameProblem(state.folders, text, folder.id) });
    if (name === null || destroyed || cleanName(name) === folder.name) return;
    renameFolder(state.folders, folder.id, name);
    await persistFolders();
    render();
  }

  async function deleteFolderFlow(folder) {
    const count = booksIn(folder.id).length;
    const ok = await confirmDialog({
      title: 'Delete this folder?',
      subject: folder.name,
      lines: [count ? `${plural(count, 'book')} will go back to your main shelf. No books are removed.` : 'It is empty. No books are removed.'],
      confirmLabel: 'Delete folder',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (!ok || destroyed) return;
    deleteFolder(state.folders, folder.id);
    await persistFolders();
    carryToast = `Deleted the folder “${folder.name}”.`;
    if (state.folderId === folder.id) {
      location.hash = '#/'; // the screen changes, and the new one shows the message
    } else {
      render();
      toast(carryToast);
      carryToast = null;
    }
  }

  async function moveToFolder(book, folderId) {
    moveBook(state.folders, book.id, folderId);
    await persistFolders();
    render();
    const folder = findFolder(state.folders, folderId);
    toast(folder ? `Moved “${book.title}” to “${folder.name}”.` : `Moved “${book.title}” to the main shelf.`);
  }

  function openMove(book) {
    openMoveDialog({
      book,
      data: state.folders,
      currentId: folderOf(state.folders, book.id)?.id ?? null,
      nameProblem: (text) => nameProblem(state.folders, text),
      onMove: (folderId) => moveToFolder(book, folderId),
      onCreate: async (name) => {
        const folder = createFolder(state.folders, name);
        await moveToFolder(book, folder.id);
      },
    });
  }

  /** Dragging a book onto a folder tile (or onto "Library" while a folder is open) moves it. */
  function dropTarget(el, folderId) {
    const accepts = (event) => [...(event.dataTransfer?.types ?? [])].includes(BOOK_DRAG);
    el.addEventListener('dragover', (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      el.dataset.drop = 'true';
    });
    el.addEventListener('dragleave', (event) => {
      if (!el.contains(event.relatedTarget)) delete el.dataset.drop;
    });
    el.addEventListener('drop', (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      delete el.dataset.drop;
      const book = allBooks().find((item) => item.id === event.dataTransfer.getData(BOOK_DRAG));
      if (book && (folderOf(state.folders, book.id)?.id ?? null) !== folderId) moveToFolder(book, folderId);
    });
  }

  /* ---- rendering ---- */

  function allBooks() {
    return [...state.local, ...state.drive];
  }

  /**
   * The books for the screen being shown: the main shelf has the books that are in no folder; a folder has its own.
   * Searching on the main shelf looks through every folder too, so nothing is hard to find.
   */
  function booksHere() {
    return allBooks().filter((book) => {
      const folder = folderOf(state.folders, book.id);
      if (state.folderId !== null) return folder?.id === state.folderId;
      return state.query ? true : !folder;
    });
  }

  /** Folder tiles for the main shelf (none inside a folder; while searching, only the ones whose name matches). */
  function visibleFolders() {
    if (state.folderId !== null) return [];
    const tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    return byName(state.folders).filter((folder) => tokens.every((token) => folder.name.toLowerCase().includes(token)));
  }

  function visibleBooks() {
    const tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = booksHere().filter((book) => {
      const title = book.title.toLowerCase();
      return tokens.every((token) => title.includes(token));
    });
    const modified = (book) => (book.modified ? Date.parse(book.modified) : 0);
    const lastRead = (book) => state.progress.get(book.id)?.updatedAt ?? 0;
    const order = {
      recent: (a, b) => lastRead(b) - lastRead(a) || modified(b) - modified(a),
      title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }),
      modified: (a, b) => modified(b) - modified(a),
      size: (a, b) => b.size - a.size,
    };
    return matches.sort(order[state.sort] ?? order.recent);
  }

  function bookItem(book, { showOpened = false } = {}) {
    const record = state.progress.get(book.id);
    const { cover, face } = bookCover(book, record);
    loader.attach(face, book);

    const kind = book.format && book.format !== 'pdf' ? formatLabel(book.format) : null;
    const meta = isStarted(record)
      ? progressText(record)
      : [book.source === 'local' ? (ORIGIN_LABELS[book.origin] ?? 'This device') : null, kind, formatBytes(book.size)].filter(Boolean).join(', ');
    // A search on the main shelf also finds books inside folders, so say where one is.
    const inFolder = state.folderId === null && state.query ? folderOf(state.folders, book.id) : null;
    const link = h(
      'a',
      { class: 'book-link', href: bookHref(book), draggable: 'true', ondragstart: (event) => {
        event.dataTransfer.setData(BOOK_DRAG, book.id);
        event.dataTransfer.effectAllowed = 'move';
      } },
      cover,
      h('div', { class: 'book-title', title: book.title }, book.title),
      meta ? h('div', { class: 'book-meta' }, meta) : null,
      inFolder ? h('div', { class: 'book-meta', 'data-in-folder': inFolder.id }, `In ${inFolder.name}`) : null,
      showOpened && record ? h('div', { class: 'book-meta' }, `Opened ${formatRelative(record.updatedAt)}`) : null,
    );
    const item = h('div', { class: 'book' }, link);
    const local = book.source === 'local';
    item.append(
      h(
        'button',
        { class: 'book-move', type: 'button', 'aria-label': `Move ${book.title} to a folder`, title: 'Move to a folder', 'aria-haspopup': 'dialog', onclick: () => openMove(book) },
        icon('folder', 'size-4'),
      ),
    );
    // Only books stored in this browser can be shared: a Google Drive book is not here to send.
    if (local) {
      item.append(
        h(
          'button',
          { class: 'book-share', type: 'button', 'aria-label': `Share ${book.title} with a friend`, title: 'Share with a friend', 'aria-haspopup': 'dialog', onclick: () => openShare(book) },
          icon('share', 'size-4'),
        ),
      );
    }
    item.append(
      h(
        'button',
        {
          class: 'book-remove',
          type: 'button',
          'aria-label': local ? `Remove ${book.title} from this browser` : `Take ${book.title} off the shelf`,
          onclick: () => (local ? removeLocal(book) : removeDrive(book)),
        },
        icon('x', 'size-4'),
      ),
    );
    return item;
  }

  function folderItem(folder) {
    const count = booksIn(folder.id).length;
    const item = h(
      'div',
      { class: 'folder-item', 'data-folder': folder.id },
      h(
        'a',
        { class: 'folder-link', href: `#/folder/${folder.id}`, 'aria-label': `Open the folder ${folder.name}, ${plural(count, 'book')}` },
        h('div', { class: 'folder-face', 'aria-hidden': 'true' }, icon('folder', 'size-12')),
        h('div', { class: 'book-title', title: folder.name }, folder.name),
        h('div', { class: 'book-meta' }, plural(count, 'book')),
      ),
    );
    dropTarget(item, folder.id);
    return item;
  }

  /** The top of a folder's page: a way back, the name, and Rename / Delete. */
  function folderHeading(folder, count) {
    const back = h('a', { class: 'folder-back', href: '#/', 'data-action': 'back-to-library' }, icon('arrowLeft', 'size-4'), 'Library');
    dropTarget(back, null);
    return h(
      'div',
      { class: 'mb-5' },
      back,
      h(
        'div',
        { class: 'mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2' },
        h('h2', { class: 'font-display text-2xl font-semibold tracking-tight', 'data-folder-title': folder.id }, folder.name, h('span', { class: 'ml-3 font-sans text-sm font-normal text-muted' }, count)),
        h(
          'div',
          { class: 'flex flex-wrap gap-2' },
          h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'rename-folder', onclick: () => renameFolderFlow(folder) }, icon('pencil', 'size-4'), 'Rename'),
          h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'delete-folder', onclick: () => deleteFolderFlow(folder) }, icon('trash', 'size-4'), 'Delete folder'),
        ),
      ),
    );
  }

  function heading(text, extra) {
    return h(
      'div',
      { class: 'mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2' },
      h('h2', { class: 'font-display text-2xl font-semibold tracking-tight' }, text, extra?.count != null ? h('span', { class: 'ml-3 font-sans text-sm font-normal text-muted' }, extra.count) : null),
      extra?.actions ?? null,
    );
  }

  function renderBanner() {
    if (destroyed) return;
    const hasDriveBooks = state.drive.length > 0 || [...state.progress.keys()].some((id) => id.startsWith('drive:'));
    const needsReconnect = hasDriveBooks && (state.authProblem || getAuthStatus() === 'expired');
    const transfer = state.transfer;
    bannerSlot.replaceChildren(
      ...(transfer
        ? [
            h(
              'div',
              { class: 'mb-8 rounded-lg border border-line bg-surface px-4 py-3', role: 'status' },
              h('p', { class: 'truncate text-sm' }, `${transfer.label} (${transfer.index} of ${transfer.total}): ${transfer.name}`),
              h('div', { class: 'meter-track mt-2' }, h('div', { class: 'transfer-fill', style: { width: `${Math.round(transfer.fraction * 100)}%` } })),
            ),
          ]
        : []),
      ...(needsReconnect
        ? [
            h(
              'div',
              { class: 'mb-8 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-line bg-surface px-4 py-3', role: 'status' },
              icon('alert', 'size-5 text-accent'),
              h('p', { class: 'min-w-0 flex-1 text-sm' }, 'Your Google Drive session timed out. Covers and books from Drive cannot load until you reconnect.'),
              h('button', { class: 'btn btn-primary', type: 'button', onclick: () => doConnect() }, 'Reconnect Google Drive'),
            ),
          ]
        : []),
    );
  }

  function hero() {
    const names = ['this device', isDriveConfigured() ? 'Google Drive' : null, isDropboxConfigured() ? 'Dropbox' : null].filter(Boolean);
    const sourcesText = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];

    return h(
      'section',
      { class: 'mx-auto grid max-w-4xl items-center gap-8 py-12 md:grid-cols-[1fr_auto] md:gap-14 md:py-24' },
      h(
        'div',
        { class: 'max-w-2xl' },
        h('h1', { class: 'max-w-[16ch] font-display text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl' }, 'Read PDFs and ebooks like books.'),
        h(
          'p',
          { class: 'mt-5 max-w-[46ch] text-lg text-muted' },
          `Add ${supportedList()} files from ${sourcesText}. Bookworm gives each one a cover, remembers your place, and opens it in a calm reader with a table of contents. It runs entirely in this browser tab, with no Bookworm server in between.`,
        ),
        h(
          'div',
          { class: 'mt-8 flex flex-wrap items-center gap-3' },
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openAdd() }, icon('plus', 'size-4'), 'Add books'),
          // For a first visit with nothing at hand: ten free books to look around with.
          // (.sample-cta: its icon hops and a ring pulses a few times, so the button is noticed)
          h('button', { class: 'btn btn-quiet sample-cta', type: 'button', 'data-action': 'sample-books', onclick: () => openSamples() }, icon('bookOpen', 'size-4'), `Try ${SAMPLE_BOOKS.length} sample books`),
        ),
      ),
      // Decorative: the name is already in the header and the heading. Above the text on phones, beside it on wider screens.
      h('img', { class: 'order-first size-28 rounded-[1.6rem] shadow-lg md:order-none md:size-44 md:rounded-[2.4rem]', src: LOGO_URL, width: 176, height: 176, alt: '' }),
    );
  }

  function emptyMessage(title, body, action) {
    return h(
      'div',
      { class: 'mx-auto max-w-md py-16 text-center' },
      h('p', { class: 'font-display text-xl font-semibold' }, title),
      h('p', { class: 'mt-2 text-muted' }, body),
      action ?? null,
    );
  }

  function renderContent() {
    if (destroyed || !state.ready) return;
    loader.reset();

    const hasAnything = allBooks().length > 0 || state.progress.size > 0 || state.folders.folders.length > 0;
    if (!hasAnything) {
      contentSlot.replaceChildren(hero());
      return;
    }

    const sections = [];
    const searching = state.query.length > 0;
    const books = visibleBooks();
    const clearSearch = h('button', { class: 'btn btn-quiet mt-6', type: 'button', onclick: () => { searchInput.value = ''; state.query = ''; renderContent(); } }, 'Clear search');

    // Inside a folder: just that folder's books.
    const folder = state.folderId === null ? null : findFolder(state.folders, state.folderId);
    if (state.folderId !== null && !folder) {
      location.replace('#/');
      return;
    }
    if (folder) {
      let body;
      if (!books.length && searching) body = emptyMessage(`No books in this folder match "${state.query}"`, 'Check the spelling, or search for a different word from the title.', clearSearch);
      else if (!books.length) body = emptyMessage('This folder is empty', 'Use the folder button on a book to move it here, or use Add books while this folder is open.');
      else body = h('div', { class: 'shelf' }, books.map((book) => bookItem(book)));
      sections.push(h('section', { 'aria-label': `Folder ${folder.name}` }, folderHeading(folder, plural(books.length, 'book')), body));
      contentSlot.replaceChildren(...sections);
      return;
    }

    if (!searching) {
      const resuming = [...state.progress.values()]
        .filter(isStarted)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 10);
      if (resuming.length) {
        sections.push(
          h(
            'section',
            { class: 'mb-14', 'aria-label': 'Continue reading' },
            heading('Continue reading'),
            h(
              'div',
              { class: 'flex gap-6 overflow-x-auto px-1 pb-4 pt-2 sm:gap-8' },
              resuming.map((record) => h('div', { class: 'w-36 flex-none sm:w-44' }, bookItem(bookFromProgress(record), { showOpened: true }))),
            ),
          ),
        );
      }
    }

    const folders = visibleFolders();
    const count = [folders.length ? plural(folders.length, 'folder') : null, plural(books.length, 'book')].filter(Boolean).join(', ');
    const newFolderButton = h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'new-folder', onclick: () => newFolderFlow() }, icon('folderPlus', 'size-4'), 'New folder');

    let body;
    if (!books.length && !folders.length && searching) {
      body = emptyMessage(`No books match "${state.query}"`, 'Check the spelling, or search for a different word from the title.', clearSearch);
    } else if (!books.length && !folders.length) {
      body = emptyMessage('Your shelf is empty', 'Use Add books to bring in PDFs and ebooks.');
    } else {
      body = h('div', { class: 'shelf' }, [...folders.map(folderItem), ...books.map((book) => bookItem(book))]);
    }

    // The animated "sample books are here" notice, until it is closed or the books are added.
    if (!searching && !settings.get('sampleNudge') && !state.local.some((book) => book.sample)) {
      sections.push(createSampleNudge({ count: SAMPLE_BOOKS.length, onAdd: () => openSamples(), onDismiss: () => settings.set('sampleNudge', true) }));
    }
    sections.push(h('section', { 'aria-label': 'Library' }, heading('Library', { count, actions: newFolderButton }), body));
    sections.push(h('section', { class: 'mt-16 min-h-24 max-w-xl', 'aria-label': 'Storage' }, meter.el));
    sections.push(h('section', { class: 'mt-6 max-w-xl', 'aria-label': 'Supported file types' }, createFileTypes()));
    contentSlot.replaceChildren(...sections);
    refreshMeter();
  }

  function render() {
    if (destroyed) return;
    renderBanner();
    renderContent();
    if (!scrollRestored && state.ready) {
      scrollRestored = true;
      if (restoreScroll) requestAnimationFrame(() => window.scrollTo(0, restoreScroll));
    }
  }

  init();

  return function destroy() {
    destroyed = true;
    sampleRun?.abort();
    loader.destroy();
    meter.destroy();
    refreshMeter.cancel();
    unsubscribeAuth();
    document.removeEventListener('keydown', onKeydown);
    clear(root);
  };
}
