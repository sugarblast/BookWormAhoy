// The small player that appears while a book is being read aloud: back a sentence, pause or play, forward a
// sentence, speed, voice, stop. It sits above the bottom bar and fades with the other controls.
//
// The voice list comes from the browser. Voices that run on the device are listed first; "online" voices (the
// browser sends the text to its provider to make the speech) are listed apart and marked, with a note shown when one
// is chosen. Names are inserted as text only.

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { formatRate, groupVoices, isOnline, nextRate } from '../lib/speech.js';

const ONLINE_NOTE =
  'This is an online voice. Your browser sends the text it is reading to the voice’s provider (for example Google or Microsoft) to turn it into speech. Bookworm itself sends nothing.';

/**
 * @param {object} options
 * @param {HTMLElement} options.host     where the bar goes (the reader's main area)
 * @param {object} options.engine        from speechEngine.js
 * @param {object} [options.hover]       pointer handlers that keep the controls from fading while the mouse is on them
 * @param {() => void} [options.onUse]   a control was used (the controls stay a few seconds longer)
 */
export function createSpeechBar({ host, engine, hover = {}, onUse = () => {} }) {
  const button = (action, label, iconName, extra = {}) =>
    h('button', { class: 'icon-btn', type: 'button', 'data-action': action, 'aria-label': label, title: label, ...extra }, icon(iconName));

  const back = button('speech-back', 'Back one sentence', 'skipBack', { onclick: () => (engine.skip(-1), onUse()) });
  const play = button('speech-play', 'Pause reading', 'pause', { onclick: () => (engine.toggle(), onUse()) });
  const forward = button('speech-forward', 'Forward one sentence', 'skipForward', { onclick: () => (engine.skip(1), onUse()) });
  const rate = h('button', { class: 'speech-rate', type: 'button', 'data-action': 'speech-rate', onclick: () => (engine.setRate(nextRate(engine.snapshot().rate)), onUse()) }, '1×');
  const voice = button('speech-voice', 'Voice', 'volume', { 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => (popup ? closeVoices() : openVoices()) });
  const stop = button('speech-stop', 'Stop reading aloud', 'x', { onclick: () => (engine.stop(), onUse()) });
  const live = h('span', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const el = h('div', { class: 'chrome speech-bar', role: 'group', 'aria-label': 'Read aloud', 'data-speech-bar': '', hidden: true, ...hover }, back, play, forward, rate, voice, stop, live);
  host.append(el);

  /* ---------------- voice list ---------------- */
  let popup = null;

  function optionFor(item) {
    return h('option', { value: item.voiceURI }, `${item.name} (${item.lang})`);
  }

  function openVoices() {
    closeVoices();
    const snap = engine.snapshot();
    const groups = groupVoices(engine.voices(), engine.lang);
    const note = h('p', { class: 'speech-note', 'data-speech': 'note', hidden: true }, ONLINE_NOTE);
    const select = h('select', { class: 'field w-full', 'aria-label': 'Voice', 'data-speech': 'voice' });
    select.append(h('option', { value: '' }, 'Automatic (on this device)'));
    if (groups.device.length) select.append(h('optgroup', { label: 'On this device' }, ...groups.device.map(optionFor)));
    if (groups.online.length) select.append(h('optgroup', { label: 'Online voices (more natural, but the text is sent out)' }, ...groups.online.map(optionFor)));
    select.value = [...select.options].some((option) => option.value === snap.voiceUri) ? snap.voiceUri : '';
    const sync = () => {
      const chosen = engine.voices().find((item) => item.voiceURI === select.value);
      note.hidden = !isOnline(chosen);
    };
    select.addEventListener('change', () => {
      engine.setVoice(select.value);
      sync();
      onUse();
    });
    popup = h(
      'div',
      { class: 'menu speech-pop', role: 'dialog', 'aria-label': 'Reading voice', 'data-speech': 'popup' },
      h('label', { class: 'mb-1.5 block text-sm text-muted' }, 'Voice'),
      select,
      engine.voices().length ? null : h('p', { class: 'speech-note' }, 'This browser does not list its voices, so it will use its own default.'),
      note,
    );
    sync();
    popup.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      closeVoices();
      voice.focus();
    });
    el.append(popup);
    voice.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    select.focus();
  }

  function closeVoices() {
    if (!popup) return;
    popup.remove();
    popup = null;
    voice.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  function onOutside(event) {
    if (popup && !popup.contains(event.target) && !voice.contains(event.target)) closeVoices();
  }

  /* ---------------- follows the engine ---------------- */
  const SAYS = { loading: 'Getting ready to read', playing: 'Reading aloud', paused: 'Paused' };
  function render(snap) {
    const idle = snap.status === 'idle';
    el.hidden = idle;
    el.dataset.status = snap.status;
    if (idle) closeVoices();
    const playing = snap.status === 'playing';
    play.replaceChildren(icon(playing ? 'pause' : 'play'));
    const label = playing ? 'Pause reading' : snap.status === 'loading' ? 'Getting ready' : 'Resume reading';
    play.setAttribute('aria-label', label);
    play.title = label;
    play.disabled = snap.status === 'loading';
    back.disabled = forward.disabled = snap.status === 'loading';
    rate.textContent = formatRate(snap.rate);
    rate.setAttribute('aria-label', `Reading speed ${formatRate(snap.rate)}. Change the speed.`);
    rate.title = 'Reading speed';
    live.textContent = SAYS[snap.status] ?? '';
  }
  const off = engine.onChange(render);
  render(engine.snapshot());

  return {
    el,
    destroy() {
      off();
      closeVoices();
      el.remove();
    },
  };
}
