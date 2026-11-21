// A tap on a phone is acted on from the touch events (see bookView.js and reader.js). The browser then sends the
// ordinary click for the same tap a moment later, and it finds whatever is under the finger *by then*: a tap on the
// right edge that brings the controls back would be followed by a click on the page button that has just appeared.
// This swallows that one follow-up click.

/** @param {HTMLElement} ui the reader's root element */
export function createTapGuard(ui) {
  let at = 0;
  let x = 0;
  let y = 0;
  const swallow = (event) => {
    if (!at || Date.now() - at > 450 || Math.abs(event.clientX - x) > 24 || Math.abs(event.clientY - y) > 24) return;
    at = 0;
    event.stopPropagation();
    event.preventDefault();
  };
  ui.addEventListener('click', swallow, true);
  return {
    /** A tap at this place (page coordinates) has been acted on. */
    handled(clientX, clientY) {
      at = Date.now();
      x = clientX;
      y = clientY;
    },
    destroy() {
      ui.removeEventListener('click', swallow, true);
    },
  };
}
