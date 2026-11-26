// Read aloud, as the two readers use it: the engine, the player bar and the top-bar button in one piece.
//
//   const readAloud = createReadAloud({ ui, source, hover, onUse, notify });
//   topbar.insertBefore(readAloud.button, ...)       // shown from the "sm" width up; phones use the corner menu instead
//   readAloud.startOrStop()                          // the button, and the phone menu's Read aloud
//   readAloud.key()                                  // the R key: start, pause or resume
//   readAloud.active                                 // reading, paused or getting ready
//
// Returns null when the browser cannot speak at all (then the readers show no Read aloud anywhere).

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { supported } from '../lib/speech.js';
import { createSpeechEngine } from './speechEngine.js';
import { createSpeechBar } from './speechBar.js';

export function createReadAloud({ ui, source, hover, onUse = () => {}, notify = () => {}, onChange = () => {} }) {
  if (!supported()) return null;
  const engine = createSpeechEngine({ source, notify });
  const bar = createSpeechBar({ host: ui.querySelector('.reader-main') ?? ui, engine, hover, onUse });

  const button = h(
    'button',
    {
      class: 'icon-btn hidden sm:inline-grid',
      type: 'button',
      'data-action': 'read-aloud',
      'aria-label': 'Read aloud',
      title: 'Read aloud (R)',
      'aria-pressed': 'false',
      onclick: () => {
        api.startOrStop();
        onUse();
      },
    },
    icon('headphones'),
  );

  const api = {
    engine,
    button,
    get active() {
      return engine.status !== 'idle';
    },
    startOrStop() {
      if (engine.status === 'idle') engine.start();
      else engine.stop();
    },
    key() {
      engine.toggle();
    },
    destroy() {
      off();
      bar.destroy();
      engine.destroy();
      delete ui.dataset.reading;
    },
  };

  const off = engine.onChange((snap) => {
    const active = snap.status !== 'idle';
    button.setAttribute('aria-pressed', String(active));
    const label = active ? 'Stop reading aloud' : 'Read aloud';
    button.setAttribute('aria-label', label);
    button.title = active ? 'Stop reading aloud (R pauses)' : 'Read aloud (R)';
    if (active) ui.dataset.reading = 'on';
    else delete ui.dataset.reading;
    onChange(snap);
  });

  return api;
}
