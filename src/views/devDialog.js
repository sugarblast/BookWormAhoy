// "Dev info" window, opened from the shelf footer: who built Bookworm and where to find them.
//
// The links open in a new tab and nothing is contacted until one is clicked (they are plain
// links, so no script, image or font is loaded from LinkedIn or GitHub). To change what the
// window shows, edit DEVELOPER below.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

const DEVELOPER = {
  name: 'Samman Regmi',
  links: [
    { id: 'linkedin', label: 'LinkedIn', handle: 'in/samman-regmi', url: 'https://www.linkedin.com/in/samman-regmi/', icon: 'linkedin' },
    { id: 'github', label: 'GitHub', handle: 'sugarblast', url: 'https://github.com/sugarblast', icon: 'github' },
  ],
};

export function openDevDialog() {
  const existing = document.querySelector('dialog[data-dialog="dev-info"]');
  if (existing?.open) return existing; // pressed twice: keep the one window
  existing?.remove();

  const dialog =h('dialog', { class: 'sheet sheet-narrow', 'aria-labelledby': 'dev-info-title', 'data-dialog': 'dev-info' });

  const card = ({ id, label, handle, url, icon: iconName }) =>
    h(
      'a',
      { class: 'dev-card', href: url, target: '_blank', rel: 'noopener noreferrer', 'data-link': id },
      icon(iconName, 'size-6'),
      h('span', { class: 'min-w-0 flex-1' }, h('span', { class: 'block font-medium text-ink' }, label), h('span', { class: 'block truncate text-sm text-muted' }, handle)),
      icon('external', 'size-4 text-muted'),
      h('span', { class: 'sr-only' }, '(opens in a new tab)'),
    );

  dialog.append(
    h(
      'div',
      { class: 'mb-3 flex items-center justify-between gap-4' },
      h('h2', { id: 'dev-info-title', class: 'font-display text-2xl font-semibold tracking-tight' }, 'Dev info'),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x')),
    ),
    h('p', { class: 'mb-4 text-muted' }, `Bookworm is built by ${DEVELOPER.name}. You can find him here:`),
    h('div', { class: 'grid gap-3' }, DEVELOPER.links.map(card)),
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
