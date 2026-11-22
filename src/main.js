// CSS order matters: PDF.js's own stylesheet first, ours after so our
// theme overrides win.
import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import '@fontsource-variable/literata';
import '@fontsource-variable/hanken-grotesk';

import { applyTheme } from './lib/settings.js';
import { getApiKey, getClientId, isDriveConfigured, isDriveSwitchedOn, isDropboxConfigured } from './config.js';
import { mountLibrary } from './views/library.js';
import { h } from './lib/dom.js';

applyTheme();

// Which cloud sources this build has (no values are printed). Handy when a tile is missing.
const driveStatus = isDriveConfigured()
  ? 'on'
  : !isDriveSwitchedOn()
    ? 'coming soon (set VITE_GOOGLE_DRIVE=on to switch it on)'
    : `off (the build is missing ${[getClientId() ? '' : 'GOOGLE_CLIENT_ID', getApiKey() ? '' : 'GOOGLE_API_KEY'].filter(Boolean).join(' and ')})`;
console.info(`[Bookworm] Google Drive: ${driveStatus}; Dropbox: ${isDropboxConfigured() ? 'on' : 'off'}.`);

const app = document.getElementById('app');
let unmount = null;
let view = null;
let routeToken = 0;
let libraryScroll = 0;

// Hash routing (#/, #/folder/<id>, #/read/<drive|local>/<id> and #/receive/<id>) so any static host works
// without rewriting unknown paths to index.html.
async function route() {
  const token = ++routeToken;
  if (view === 'library') libraryScroll = window.scrollY;
  unmount?.();
  unmount = null;
  app.replaceChildren();
  document.getElementById('toasts')?.replaceChildren(); // messages belong to the screen they came from

  // A link a friend sent: #/receive/<id>. Nothing is contacted until the person taps Receive.
  const receive = location.hash.match(/^#\/receive\/([^/?#]*)/);
  if (receive) {
    view = 'receive';
    document.title = 'Bookworm';
    try {
      const { mountReceive } = await import('./views/receive.js');
      if (token !== routeToken) return;
      let peerId = '';
      try {
        peerId = decodeURIComponent(receive[1]);
      } catch {
        /* a malformed link: the screen says it does not look right */
      }
      unmount = mountReceive(app, { peerId });
    } catch (error) {
      if (token !== routeToken) return;
      app.replaceChildren(
        h(
          'div',
          { class: 'mx-auto max-w-md p-8 text-center' },
          h('p', { class: 'font-display text-xl' }, 'This page failed to load.'),
          h('p', { class: 'mt-2 text-muted' }, error?.message ?? 'Check your connection and reload the page.'),
          h('a', { class: 'btn btn-primary mt-6', href: '#/' }, 'Back to library'),
        ),
      );
    }
    return;
  }

  // A folder on the shelf: the library itself, showing only that folder's books. An id that matches no folder
  // sends the person back to the main shelf (the library checks once the folders are loaded).
  const folder = location.hash.match(/^#\/folder\/([^/?#]*)/);
  if (folder) {
    let folderId = '';
    try {
      folderId = decodeURIComponent(folder[1]);
    } catch {
      /* a malformed link: treated as a folder that does not exist */
    }
    view = 'library';
    document.title = 'Bookworm';
    unmount = mountLibrary(app, { restoreScroll: libraryScroll, folderId });
    return;
  }

  const match = location.hash.match(/^#\/read\/(drive|local)\/([^/?#]+)/);
  if (!match) {
    view = 'library';
    document.title = 'Bookworm';
    unmount = mountLibrary(app, { restoreScroll: libraryScroll });
    return;
  }

  view = 'reader';
  if (match[1] === 'drive' && !isDriveConfigured()) {
    // A saved link to a Drive book while Drive is switched off.
    document.title = 'Bookworm';
    app.replaceChildren(
      h(
        'div',
        { class: 'mx-auto max-w-md p-8 text-center' },
        h('p', { class: 'font-display text-xl' }, 'Google Drive is coming soon.'),
        h('p', { class: 'mt-2 text-muted' }, 'This book lives in Google Drive, which is not switched on yet. Books from your device are unaffected.'),
        h('a', { class: 'btn btn-primary mt-6', href: '#/' }, 'Back to library'),
      ),
    );
    return;
  }
  try {
    // The reader (and the PDF viewer inside it) is only fetched when needed.
    const { mountReader } = await import('./reader/index.js');
    if (token !== routeToken) return;
    unmount = mountReader(app, { source: match[1], fileId: decodeURIComponent(match[2]) });
  } catch (error) {
    if (token !== routeToken) return;
    app.replaceChildren(
      h(
        'div',
        { class: 'mx-auto max-w-md p-8 text-center' },
        h('p', { class: 'font-display text-xl' }, 'The reader failed to load.'),
        h('p', { class: 'mt-2 text-muted' }, error?.message ?? 'Check your connection and reload the page.'),
        h('a', { class: 'btn btn-primary mt-6', href: '#/' }, 'Back to library'),
      ),
    );
  }
}

window.addEventListener('hashchange', route);
route();
