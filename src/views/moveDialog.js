// "Move to folder" window, opened from the folder button on a book.
//
// Lists the main shelf and every folder (the book's current place is marked), plus "New folder…". Choosing a
// place closes the window and calls onMove(folderId | null); "New folder…" asks for a name first (onCreate(name)
// makes the folder and moves the book into it). Folder names are inserted as text only.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { byName } from '../lib/folders.js';
import { promptDialog } from './dialogs.js';

export function openMoveDialog({ book, data, currentId, nameProblem, onMove, onCreate }) {
  const existing = document.querySelector('dialog[data-dialog="move"]');
  if (existing?.open) return existing; // pressed twice: keep the one window
  existing?.remove();

  const dialog = h('dialog', { class: 'sheet sheet-narrow', 'aria-labelledby': 'move-title', 'data-dialog': 'move' });

  const choose = (folderId) => {
    dialog.close();
    if ((folderId ?? null) !== (currentId ?? null)) onMove(folderId);
  };
  const option = (label, iconName, folderId, id) => {
    const here = (folderId ?? null) === (currentId ?? null);
    return h(
      'button',
      { class: 'move-option', type: 'button', 'data-move-to': id, 'aria-current': here ? 'true' : null, onclick: () => choose(folderId) },
      icon(iconName, 'size-5 text-muted'),
      h('span', { class: 'min-w-0 flex-1 truncate' }, label),
      here ? h('span', { class: 'text-sm text-muted' }, 'Here') : null,
    );
  };

  const newFolder = h(
    'button',
    {
      class: 'move-option',
      type: 'button',
      'data-action': 'new-folder-here',
      onclick: async () => {
        const name = await promptDialog({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create and move', validate: nameProblem });
        if (name === null) return;
        dialog.close();
        onCreate(name);
      },
    },
    icon('folderPlus', 'size-5 text-accent'),
    h('span', { class: 'min-w-0 flex-1' }, 'New folder…'),
  );

  dialog.append(
    h(
      'div',
      { class: 'mb-1 flex items-start justify-between gap-4' },
      h('h2', { id: 'move-title', class: 'font-display text-xl font-semibold tracking-tight' }, 'Move to a folder'),
      h('button', { class: 'icon-btn -mr-2 -mt-1', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x')),
    ),
    h('p', { class: 'confirm-subject', 'data-move': 'subject' }, book.title),
    h(
      'div',
      { class: 'move-list', role: 'group', 'aria-label': 'Places for this book' },
      option('Main shelf (no folder)', 'grid', null, 'shelf'),
      ...byName(data).map((folder) => option(folder.name, 'folder', folder.id, folder.id)),
      newFolder,
    ),
  );

  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  const leave = () => dialog.close();
  window.addEventListener('hashchange', leave);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', leave);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
