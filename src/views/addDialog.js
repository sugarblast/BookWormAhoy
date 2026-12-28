// "Add books" window: pick where the books come from (this device, Google Drive,
// Dropbox) or drop files on it. Also shows how much browser storage is left.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { ACCEPT } from '../lib/formats.js';
import { createStorageMeter } from './storageMeter.js';

/**
 * sources: { drive: true | 'soon' | false, dropbox: boolean }   ('soon' shows a disabled "Coming soon" tile)
 * handlers: { onFiles(files), onDrive(), onDropbox(), onDriveIntent(), onDropboxIntent(), isDropboxReady() }
 *
 * The *Intent handlers fire when someone points at, focuses or presses a source's tile,
 * just before the click. They let a source warm up its third-party script in time for the
 * click without contacting Google or Dropbox for people who only add files from this device.
 * A touch screen cannot point, and a finger's press and tap are only a few milliseconds apart, so there
 * the Dropbox script is fetched as soon as this window opens (see privacy.html). Browsers on phones only
 * allow Dropbox's window to open straight from a tap, so a tap that comes before the script has loaded does
 * not close this window: it says Dropbox is getting ready and the next tap opens it.
 */
export function openAddDialog({ sources, onFiles, onDrive, onDropbox, onSamples, onDriveIntent, onDropboxIntent, isDropboxReady }) {
  const meter = createStorageMeter();
  const input = h('input', { type: 'file', accept: ACCEPT, multiple: true, class: 'hidden', 'aria-label': 'Choose book files from this device' });

  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'add-books-title' });
  const finish = (action) => {
    dialog.close();
    action();
  };

  const tile = (label, hint, iconName, onclick, id, onIntent) => {
    const hintEl = h('span', { class: 'tile-hint' }, hint);
    const el = h('button', { class: 'tile', type: 'button', 'data-source': id, onclick: (event) => onclick(event, { el, hintEl, hint }) }, icon(iconName, 'size-7'), h('span', null, label), hintEl);
    if (onIntent) for (const type of ['pointerenter', 'pointerdown', 'focus']) el.addEventListener(type, () => onIntent(), { passive: true });
    return el;
  };

  // Dropbox's window must open from inside the tap. If its script has not arrived yet, wait for it here, in this
  // window, instead of closing the window and opening Dropbox's later (which a phone's browser would block).
  const dropboxTile = (event, { el, hintEl, hint }) => {
    if (!isDropboxReady || isDropboxReady()) return finish(onDropbox);
    hintEl.textContent = 'Getting Dropbox ready\u2026';
    el.setAttribute('aria-busy', 'true');
    Promise.resolve(onDropboxIntent?.()).then(
      () => {
        el.removeAttribute('aria-busy');
        hintEl.textContent = 'Ready. Tap again to open Dropbox';
      },
      () => {
        el.removeAttribute('aria-busy');
        hintEl.textContent = 'Could not load Dropbox. Check your connection, then tap to retry';
      },
    );
  };

  // A source that is not switched on yet: visible and focusable so people (and screen readers) can see it
  // is planned, but it does nothing, loads nothing and keeps the window open.
  const soonTile = (label, id) =>
    h(
      'button',
      { class: 'tile', type: 'button', 'data-source': id, 'aria-disabled': 'true', title: `${label} is coming soon`, onclick: (event) => event.preventDefault() },
      icon(id, 'size-7'),
      h('span', null, label),
      h('span', { class: 'tile-hint' }, 'Coming soon'),
    );

  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    if (files.length) finish(() => onFiles(files));
  });

  const dropzone = h(
    'div',
    { class: 'dropzone', 'data-over': 'false' },
    icon('upload', 'size-7'),
    h('p', { class: 'font-medium text-ink' }, 'Drop books here'),
    h('p', { class: 'text-sm' }, 'or choose where they are below'),
  );
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.dataset.over = 'true';
  });
  dropzone.addEventListener('dragleave', () => (dropzone.dataset.over = 'false'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.dataset.over = 'false';
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length) finish(() => onFiles(files));
  });

  const tiles = h(
    'div',
    { class: 'tiles' },
    // (a null here is dropped below: native append() would print it as the word "null")
    tile('This device', 'Files on this computer or phone', 'monitor', () => input.click(), 'device'),
    sources.drive === 'soon'
      ? soonTile('Google Drive', 'drive')
      : sources.drive
        ? tile('Google Drive', 'Pick books in Google\'s window', 'drive', () => finish(onDrive), 'drive', onDriveIntent)
        : null,
    sources.dropbox ? tile('Dropbox', 'Pick books, saved to this browser', 'dropbox', dropboxTile, 'dropbox', onDropboxIntent) : null,
    // Ten free public-domain books that ship with the site: a way to look around before adding your own.
    onSamples ? tile('Sample books', 'Ten free classics to try', 'bookOpen', () => finish(onSamples), 'samples') : null,
  );

  const parts = [
    h(
      'div',
      { class: 'mb-4 flex items-center justify-between gap-4' },
      h('h2', { id: 'add-books-title', class: 'font-display text-2xl font-semibold tracking-tight' }, 'Add books'),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x')),
    ),
    dropzone,
    h('p', { class: 'mb-2 mt-5 text-sm text-muted' }, 'Add from'),
    tiles,
    h('div', { class: 'mt-6 border-t border-line pt-4' }, meter.el),
    input,
  ];
  dialog.append(...parts.filter(Boolean)); // native append() would print a null as the word "null"

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close(); // click on the dimmed backdrop
  });
  dialog.addEventListener('close', () => {
    meter.destroy();
    dialog.remove();
  });

  document.body.append(dialog);
  dialog.showModal();
  meter.refresh();
  if (sources.dropbox && !matchMedia('(hover: hover)').matches) onDropboxIntent?.(); // touch screen: nothing to point with, so get ready now
  return dialog;
}
