// Reads a book aloud, sentence by sentence, with the voices the browser already has (see lib/speech.js).
//
// The engine knows nothing about PDFs or ebooks. It is given a `source` that hands it the text:
//
//   source.lang                  the book's language ('' when unknown)
//   source.begin()               -> Promise<Sentence[]>  the sentences from what is on the screen now
//   source.next()                -> Promise<Sentence[] | null>  the following chapter or page; null at the very end
//   source.reveal(sentence)      show the sentence that is about to be spoken (turn the page, highlight it)
//   source.clear()               take the highlight away
//   source.prefetch?()           get the following chapter or page ready while this one is spoken
//   source.emptyMessage?()       what to tell the reader when there is nothing to read
//
// A Sentence is { text, ...whatever the source needs to find it again }.
//
// Why it is built this way, because browsers differ a lot here:
//  * Each sentence is its own utterance. Chrome stops a long utterance after about fifteen seconds, and pausing in
//    the middle of one is unreliable everywhere, so "pause" stops the voice and "resume" says the sentence again.
//  * A reference to the utterance in use is kept: Chrome can discard a speaking utterance and then never report that
//    it has finished.
//  * iPhone and iPad only start speaking when it is asked for during a tap, so start() first speaks a silent
//    utterance before anything is loaded.
//  * Every callback checks a counter ("token") so that a sentence that was cancelled can never move the reading on.

import { settings } from '../lib/settings.js';
import { chooseVoice, cleanRate, isOnline, supported } from '../lib/speech.js';

const GAP = 60; // Chrome sometimes drops a speak() made straight after cancel(): wait a moment
const MOVE_QUIET = 600; // after the reader turns a page or jumps, wait this long before reading from the new place
const MAX_BLANK = 40; // blank pages or chapters skipped in a row before giving up

export function createSpeechEngine({ source, notify = () => {} }) {
  const synth = window.speechSynthesis;
  const listeners = new Set();
  let status = 'idle'; // 'idle' | 'loading' | 'playing' | 'paused'
  let list = [];
  let pos = 0;
  let token = 0;
  let utterance = null;
  let gapTimer = 0;
  let watchdog = 0;
  let moveTimer = 0;
  let moveResume = null; // while a page turn by the reader is being settled: whether to carry on speaking after it (null: none)
  let strikes = 0; // sentences in a row that failed
  let retried = false;
  let lock = null;
  let lockRequest = null;
  let destroyed = false;

  const voices = () => (supported() ? synth.getVoices() : []);
  const wantedLang = () => source.lang || navigator.language || '';
  const currentVoice = () => chooseVoice(voices(), settings.get('speechVoice'), wantedLang());

  function snapshot() {
    const voice = currentVoice();
    return {
      status,
      rate: cleanRate(settings.get('speechRate')),
      voiceUri: settings.get('speechVoice') || '',
      voice,
      online: isOnline(voice),
    };
  }
  const emit = () => listeners.forEach((fn) => fn(snapshot()));
  function setStatus(next) {
    if (status === next) return;
    status = next;
    if (status === 'playing' || status === 'loading') holdScreen();
    else freeScreen();
    emit();
  }

  /* ---------------- keeping the screen on ----------------
   * Phones stop speaking when the screen turns itself off, so while reading the screen is asked to stay on. */
  function holdScreen() {
    if (lock || lockRequest || !navigator.wakeLock?.request) return;
    lockRequest = navigator.wakeLock.request('screen').then(
      (sentinel) => {
        lockRequest = null;
        if (status === 'playing' || status === 'loading') {
          lock = sentinel;
          sentinel.addEventListener?.('release', () => {
            if (lock === sentinel) lock = null;
          });
        } else Promise.resolve(sentinel.release?.()).catch(() => {});
      },
      () => {
        lockRequest = null; // refused (low battery, no permission): reading still works
      },
    );
  }
  function freeScreen() {
    const held = lock;
    lock = null;
    if (held) Promise.resolve(held.release?.()).catch(() => {});
  }

  /* ---------------- speaking ---------------- */

  function unlock() {
    try {
      const quiet = new SpeechSynthesisUtterance(' ');
      quiet.volume = 0;
      synth.speak(quiet);
    } catch {
      /* nothing to unlock */
    }
  }

  function voicesReady(ms = 800) {
    if (voices().length) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        synth.removeEventListener?.('voiceschanged', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      synth.addEventListener?.('voiceschanged', done);
    });
  }

  function say(index, interrupt) {
    const mine = ++token;
    clearTimeout(gapTimer);
    clearTimeout(watchdog);
    pos = Math.max(0, Math.min(list.length - 1, index));
    const sentence = list[pos];
    if (!sentence) return;
    setStatus('playing');
    const run = () => {
      if (mine !== token || destroyed) return;
      try {
        source.reveal(sentence);
      } catch {
        /* a sentence that cannot be shown is still read */
      }
      speakNow(sentence, mine);
    };
    if (interrupt) {
      synth.cancel();
      gapTimer = setTimeout(run, GAP);
    } else run();
  }

  function speakNow(sentence, mine) {
    const u = new SpeechSynthesisUtterance(sentence.text);
    const voice = currentVoice();
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else if (source.lang) u.lang = source.lang;
    const rate = cleanRate(settings.get('speechRate'));
    u.rate = rate;
    u.pitch = 1;
    u.volume = 1;
    u.onend = () => {
      if (mine !== token) return;
      clearTimeout(watchdog);
      strikes = 0;
      retried = false;
      advance();
    };
    u.onerror = (event) => {
      if (mine !== token) return;
      clearTimeout(watchdog);
      failed(event?.error);
    };
    utterance = u; // keep it referenced until it has ended
    synth.speak(u);
    // Some browsers never report the end of a sentence. Say it once more, then give up.
    watchdog = setTimeout(() => {
      if (mine !== token) return;
      if (!retried) {
        retried = true;
        say(pos, true);
      } else failed('stalled');
    }, Math.max(10000, (sentence.text.length * 120) / rate + 6000));
  }

  function failed(code) {
    if (code === 'canceled' || code === 'interrupted') {
      // Not our own cancel (those are ignored by the token): something else, such as another tab, took the voice.
      setStatus('paused');
      return;
    }
    if (code === 'not-allowed') return fail('Your browser did not let Bookworm start speaking. Tap Read aloud again.');
    if (code === 'network') return fail('The online voice could not be reached. Pick a voice on this device instead.');
    if (code === 'language-unavailable' || code === 'voice-unavailable') return fail('That voice is not available here. Pick another voice.');
    strikes++;
    if (strikes >= 3) return fail('Your browser could not read this aloud. Try a different voice.');
    advance(); // skip a sentence that would not play
  }

  function fail(message) {
    stopAll();
    notify(message);
  }

  function advance() {
    if (pos + 1 < list.length) say(pos + 1, false);
    else nextUnit(false);
  }

  async function nextUnit(interrupt) {
    const mine = ++token;
    clearTimeout(watchdog);
    let units = null;
    try {
      for (let tries = 0; tries < MAX_BLANK; tries++) {
        units = await source.next();
        if (mine !== token) return;
        if (!units || units.length) break;
      }
    } catch {
      if (mine === token) fail('Bookworm could not get the next part of the book to read.');
      return;
    }
    if (!units?.length) {
      source.clear();
      list = [];
      setStatus('idle');
      notify(units === null ? 'That is the end of the book.' : 'There is no more text to read.');
      return;
    }
    list = units;
    source.prefetch?.();
    say(0, interrupt);
  }

  /** (Re)loads the text from what is on the screen. `play` false leaves the reading paused at that place. */
  async function load({ play }) {
    const mine = ++token;
    moveResume = null;
    clearTimeout(gapTimer);
    clearTimeout(watchdog);
    synth.cancel();
    setStatus('loading');
    let units;
    try {
      await voicesReady();
      units = await source.begin();
      for (let tries = 0; mine === token && units && !units.length && tries < MAX_BLANK; tries++) units = await source.next();
    } catch {
      if (mine === token) fail('Bookworm could not get the text to read here.');
      return;
    }
    if (mine !== token) return;
    if (!units?.length) {
      source.clear();
      setStatus('idle');
      notify(source.emptyMessage?.() ?? 'There is no text here that Bookworm can read aloud.');
      return;
    }
    list = units;
    pos = 0;
    source.prefetch?.();
    if (play) say(0, true);
    else setStatus('paused');
  }

  function stopAll() {
    token++;
    clearTimeout(gapTimer);
    clearTimeout(watchdog);
    clearTimeout(moveTimer);
    moveResume = null;
    if (supported()) synth.cancel();
    source.clear();
    list = [];
    pos = 0;
    strikes = 0;
    retried = false;
    utterance = null;
    setStatus('idle');
  }

  /* ---------------- what the reader can do ---------------- */

  const api = {
    get status() {
      return status;
    },
    get lang() {
      return wantedLang();
    },
    snapshot,
    voices,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Must be called from a tap or key press (phones only let speech start then). */
    start() {
      if (destroyed || status === 'loading' || status === 'playing') return;
      unlock();
      load({ play: true });
    },
    pause() {
      if (status !== 'playing') return;
      if (moveResume !== null) {
        moveResume = false; // a page turn is being settled: it will stay paused on the new page
        setStatus('paused');
        return;
      }
      token++;
      clearTimeout(gapTimer);
      clearTimeout(watchdog);
      synth.cancel();
      setStatus('paused');
    },
    resume() {
      if (status !== 'paused') return;
      if (moveResume !== null) {
        moveResume = true;
        setStatus('playing');
      } else say(pos, true);
    },
    /** Start, pause or resume: the R key. */
    toggle() {
      if (status === 'idle') api.start();
      else if (status === 'playing') api.pause();
      else if (status === 'paused') api.resume();
    },
    stop() {
      if (status !== 'idle') stopAll();
    },
    /** One sentence forward (1) or back (-1). */
    skip(delta) {
      if ((status !== 'playing' && status !== 'paused') || moveResume !== null) return;
      if (delta > 0 && pos + 1 >= list.length) {
        synth.cancel();
        nextUnit(true);
        return;
      }
      say(Math.max(0, pos + delta), true);
    },
    setRate(rate) {
      settings.set('speechRate', cleanRate(rate));
      emit();
      if (status === 'playing') say(pos, true);
    },
    setVoice(uri) {
      settings.set('speechVoice', uri || '');
      emit();
      if (status === 'playing') say(pos, true);
    },
    /** The reader turned a page or jumped somewhere: carry on from what is now on the screen. */
    userMoved() {
      if (destroyed || (status !== 'playing' && status !== 'paused')) return;
      // The voice stops now: what it was reading is no longer on the screen, and its next sentence must not pull
      // the page back. A moment after the last move (a swipe can be several) reading starts again from the screen.
      if (moveResume === null) moveResume = status === 'playing';
      token++;
      clearTimeout(gapTimer);
      clearTimeout(watchdog);
      synth.cancel();
      clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        const play = moveResume;
        moveResume = null;
        if (status === 'playing' || status === 'paused') load({ play: Boolean(play) });
      }, MOVE_QUIET);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener('visibilitychange', onVisible);
      stopAll();
      listeners.clear();
    },
  };

  // Phones can silence the voice while the page is in the background: when it is back, carry on.
  function onVisible() {
    if (document.visibilityState !== 'visible' || status !== 'playing') return;
    holdScreen();
    if (!synth.speaking && !synth.pending) say(pos, true);
  }
  document.addEventListener('visibilitychange', onVisible);

  return api;
}
