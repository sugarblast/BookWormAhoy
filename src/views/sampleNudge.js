// The "sample books are here" notice: a small animated card at the top of the shelf for someone who has not tried
// the ten free books yet. It is drawn with CSS (the book icon hops, a ring pulses, a few sparks twinkle) rather than
// with an image, so it follows the light, sepia and dark themes and costs nothing to load. The movement runs a few
// times and then rests, and stops entirely for people who ask their device for less motion (see style.css).
//
// The shelf decides when to show it (library.js): not before the sample books are added or the notice is closed,
// never while searching or inside a folder. Pressing the button adds the books; the cross closes the notice for good.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

export function createSampleNudge({ count, onAdd, onDismiss }) {
  const card = h(
    'aside',
    { class: 'sample-nudge', 'aria-label': 'Sample books', 'data-nudge': 'sample-books' },
    // Decorative only: the words next to it say everything.
    h('span', { class: 'sample-nudge-art', 'aria-hidden': 'true' }, h('span', { class: 'sample-nudge-ring' }), icon('bookOpen', 'sample-nudge-icon size-6'), h('i', { class: 'sample-nudge-spark' }), h('i', { class: 'sample-nudge-spark' }), h('i', { class: 'sample-nudge-spark' })),
    h(
      'div',
      { class: 'sample-nudge-body' },
      h('p', { class: 'sample-nudge-title' }, h('span', { class: 'sample-nudge-new' }, 'New'), `${count} free books to try`),
      h('p', { class: 'sample-nudge-text' }, 'Frankenstein, Dracula, Sherlock Holmes and more, sorted into genre folders. Free to read, and kept only in this browser.'),
    ),
    h('button', { class: 'btn btn-primary sample-nudge-add', type: 'button', 'data-action': 'nudge-add', onclick: () => onAdd() }, 'Add them'),
    h(
      'button',
      {
        class: 'icon-btn sample-nudge-close',
        type: 'button',
        'aria-label': 'Close this notice',
        'data-action': 'nudge-close',
        onclick: () => {
          onDismiss();
          card.remove();
        },
      },
      icon('x', 'size-4'),
    ),
  );
  return card;
}
