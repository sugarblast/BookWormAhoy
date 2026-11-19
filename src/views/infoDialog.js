// The small modal window shared by "Dev info" and "Donations" (opened from the shelf footer).
//
// openInfoDialog({ key, title, content }) shows one <dialog class="sheet sheet-narrow"> with a title,
// a close button and the given nodes. Pressing the footer button twice keeps the one window. The window
// closes with Escape, the close button, a click on the dimmed backdrop, or when the screen changes.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

export function openInfoDialog({ key, title, content }) {
  const existing = document.querySelector(`dialog[data-dialog="${key}"]`);
  if (existing?.open) return existing; // pressed twice: keep the one window
  existing?.remove();

  const dialog = h('dialog', { class: 'sheet sheet-narrow', 'aria-labelledby': `${key}-title`, 'data-dialog': key });

  dialog.append(
    h(
      'div',
      { class: 'mb-3 flex items-center justify-between gap-4' },
      h('h2', { id: `${key}-title`, class: 'font-display text-2xl font-semibold tracking-tight' }, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x')),
    ),
    ...content,
  );

  // A click on the dimmed backdrop closes the window. Clicks on the window's own padding also report the
  // dialog as their target, so the position is checked too.
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  // Going to another screen (the browser's back button, opening a book) must not leave the window behind.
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

/** A card that is one link to another site, opening in a new tab. */
export function linkCard({ id, label, handle, url, icon: iconName }) {
  return h(
    'a',
    { class: 'dev-card', href: url, target: '_blank', rel: 'noopener noreferrer', 'data-link': id },
    icon(iconName, 'size-6'),
    h('span', { class: 'min-w-0 flex-1' }, h('span', { class: 'block font-medium text-ink' }, label), h('span', { class: 'block truncate text-sm text-muted' }, handle)),
    icon('external', 'size-4 text-muted'),
    h('span', { class: 'sr-only' }, '(opens in a new tab)'),
  );
}
