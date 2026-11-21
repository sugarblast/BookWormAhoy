// The always-visible controls button for touch screens.
//
// The reader's top bar, page buttons and slider fade away while you read. With a mouse they come back as soon as the
// pointer moves; a finger has nothing like that, and tapping the page itself is not dependable on every phone. So on
// touch screens (CSS shows it only for `(pointer: coarse)`) a small round button stays in the corner, never fades
// and shows or hides the controls.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

/**
 * @param {HTMLElement} ui   the reader's root element (it carries `data-chrome="shown|hidden"`)
 * @param {{ toggle: () => void }} options
 */
export function createTouchFab(ui, { toggle }) {
  const el = h(
    'button',
    { class: 'touch-fab', type: 'button', 'aria-label': 'Show controls', 'aria-expanded': 'false', title: 'Controls' },
    h('span', { class: 'touch-fab-open' }, icon('menu', 'size-5')),
    h('span', { class: 'touch-fab-close' }, icon('x', 'size-5')),
  );
  el.addEventListener('click', toggle);

  const sync = () => {
    const shown = ui.dataset.chrome === 'shown';
    el.setAttribute('aria-expanded', String(shown));
    el.setAttribute('aria-label', shown ? 'Hide controls' : 'Show controls');
  };
  const observer = new MutationObserver(sync);
  observer.observe(ui, { attributes: true, attributeFilter: ['data-chrome'] });
  sync();
  ui.append(el);

  return {
    el,
    destroy() {
      observer.disconnect();
      el.remove();
    },
  };
}
