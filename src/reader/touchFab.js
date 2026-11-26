// The always-visible controls button for touch screens, and the menu that grows out of it.
//
// The reader's top bar, page buttons and slider fade away while you read. With a mouse they come back as soon as the
// pointer moves; a finger has nothing like that, and tapping the page itself is not dependable on every phone. So on
// touch screens (CSS shows it only for `(pointer: coarse)`) a small round button stays in the corner, never fades
// and shows or hides the controls.
//
// On a phone the top bar has no room for everything (Memos, Full screen and Read aloud do not fit), so with the
// controls showing, those appear as a short stack of labelled buttons above the round button. The stack is made
// visible by CSS only on narrow touch screens (the top bar has the same buttons from the "sm" width up).

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

/** Full screen for one element does not exist on iPhone's Safari (it only has it for video). */
export const fullscreenAvailable = (el) => Boolean(document.fullscreenEnabled && typeof el?.requestFullscreen === 'function');

// A tap on the page that brings the controls up can be followed by the browser's own click, which then lands on
// whatever has just appeared under the finger. Presses this soon after the controls appear are not meant.
const SETTLE = 450;

/**
 * @param {HTMLElement} ui   the reader's root element (it carries `data-chrome="shown|hidden"`)
 * @param {object} options
 * @param {() => void} options.toggle        show or hide the controls
 * @param {() => void} [options.onUse]       a menu button was used (the controls stay a few seconds longer)
 * @param {Array} [options.actions]          the menu, listed from top to bottom. Each is
 *   { id, label (text or function), icon (name or function), run(), visible?(), pressed?(), badge?() }
 */
export function createTouchFab(ui, { toggle, onUse = () => {}, actions = [] }) {
  const el = h(
    'button',
    { class: 'touch-fab', type: 'button', 'aria-label': 'Show controls', 'aria-expanded': 'false', title: 'Controls' },
    h('span', { class: 'touch-fab-open' }, icon('menu', 'size-5')),
    h('span', { class: 'touch-fab-close' }, icon('x', 'size-5')),
  );
  el.addEventListener('click', toggle);

  let shownAt = 0;
  const rows = actions.map((action) => {
    const iconHost = h('span', { class: 'touch-action-icon' });
    const text = h('span', { class: 'touch-action-text' });
    const badge = h('span', { class: 'touch-action-badge', hidden: true });
    const button = h(
      'button',
      {
        class: 'touch-action',
        type: 'button',
        'data-touch-action': action.id,
        onclick: () => {
          if (performance.now() - shownAt < SETTLE) return;
          action.run();
          onUse();
          refresh();
        },
      },
      iconHost,
      text,
      badge,
    );
    return { action, button, iconHost, text, badge, shownIcon: '' };
  });
  const stack = h('div', { class: 'touch-actions', role: 'group', 'aria-label': 'More controls', 'data-touch-actions': '', hidden: true }, rows.map((row) => row.button));

  const valueOf = (value) => (typeof value === 'function' ? value() : value);

  /** Brings the stack up to date: which buttons show, their wording, their count. */
  function refresh() {
    for (const row of rows) {
      const { action, button } = row;
      const visible = action.visible ? Boolean(action.visible()) : true;
      button.hidden = !visible;
      if (!visible) continue;
      const label = valueOf(action.label);
      const count = action.badge ? Number(action.badge()) || 0 : 0;
      row.text.textContent = label;
      button.setAttribute('aria-label', count ? `${label} (${count})` : label);
      if (action.pressed) button.setAttribute('aria-pressed', String(Boolean(action.pressed())));
      row.badge.textContent = count > 99 ? '99+' : String(count);
      row.badge.hidden = !count;
      const name = valueOf(action.icon);
      if (name !== row.shownIcon) {
        row.shownIcon = name;
        row.iconHost.replaceChildren(icon(name, 'size-5'));
      }
    }
    stack.hidden = rows.every((row) => row.button.hidden);
  }

  const sync = () => {
    const shown = ui.dataset.chrome === 'shown';
    el.setAttribute('aria-expanded', String(shown));
    el.setAttribute('aria-label', shown ? 'Hide controls' : 'Show controls');
    if (shown && !stack.dataset.shown) shownAt = performance.now();
    if (shown) stack.dataset.shown = '1';
    else delete stack.dataset.shown;
    refresh();
  };
  const observer = new MutationObserver(sync);
  observer.observe(ui, { attributes: true, attributeFilter: ['data-chrome'] });
  sync();
  ui.append(stack, el);

  return {
    el,
    stack,
    refresh,
    destroy() {
      observer.disconnect();
      stack.remove();
      el.remove();
    },
  };
}
