// Helpers for reading aloud: no page or reader code in here, so each piece can be tested on its own.
//
// Bookworm uses the speech voices that the browser and the device already have (the Web Speech API). It never sends
// text anywhere itself. Some browsers list "online" voices next to the ones on the device (Chrome's Google voices,
// Edge's Microsoft "Natural" voices); those turn the text into speech on the provider's servers, so Bookworm only
// picks a voice that runs on the device unless the reader chooses an online one on purpose.

export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
/** A sentence longer than this is read in pieces: some browsers cut a long utterance off after about fifteen seconds. */
export const MAX_PIECE = 220;

export function supported() {
  return typeof window !== 'undefined' && Boolean(window.speechSynthesis) && typeof window.SpeechSynthesisUtterance === 'function';
}

export const formatRate = (rate) => `${Number(rate)}×`;

/** The next speed in the list after `rate` (the nearest one if `rate` is not in it), wrapping round to the first. */
export function nextRate(rate) {
  let nearest = 0;
  RATES.forEach((value, i) => {
    if (Math.abs(value - rate) < Math.abs(RATES[nearest] - rate)) nearest = i;
  });
  return RATES[(nearest + 1) % RATES.length];
}

export function cleanRate(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= RATES[0] && n <= RATES[RATES.length - 1] ? n : 1;
}

/* ================================================================ *
 * Text
 * ================================================================ */

// Soft hyphens, zero-width characters and direction marks are in books for the eye; a voice should not see them.
const INVISIBLE = /[­​-‏‪-‮⁠-⁤﻿]/g;

/** Text as it is handed to the voice: invisible characters removed, runs of spaces and line breaks made into one space. */
export function tidyText(text) {
  return String(text ?? '')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const hasWords = (text) => /[\p{L}\p{N}]/u.test(text);

const segmenters = new Map();
function segmenterFor(lang) {
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return null;
  const key = lang || '';
  if (segmenters.has(key)) return segmenters.get(key);
  let made = null;
  for (const tag of key ? [key, undefined] : [undefined]) {
    try {
      made = new Intl.Segmenter(tag, { granularity: 'sentence' });
      break;
    } catch {
      /* an odd language tag: try the browser's own */
    }
  }
  segmenters.set(key, made);
  return made;
}

// Where a sentence really goes on: "Mr. Smith", "Dr. Who", an initial in "J. R. R. Tolkien".
const KEEP_GOING = /(?:\b(?:Mr|Mrs|Ms|Mx|Dr|Prof|Sr|Jr|St|Mt|vs|e\.g|i\.e|Fig|Vol|Gen|Col|Lt|Capt|Sgt|Rev|Hon)|\b\p{Lu})\.$/u;

/** [from, to] pairs covering `raw`, one per sentence. */
function sentenceSpans(raw, lang) {
  const spans = [];
  const segmenter = segmenterFor(lang);
  if (segmenter) {
    for (const part of segmenter.segment(raw)) spans.push([part.index, part.index + part.segment.length]);
  } else {
    const pattern = /[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g;
    for (let m = pattern.exec(raw); m; m = pattern.exec(raw)) spans.push([m.index, m.index + m[0].length]);
  }
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && KEEP_GOING.test(raw.slice(last[0], last[1]).trimEnd())) last[1] = span[1];
    else merged.push([...span]);
  }
  return merged;
}

/** Cuts [from, to) of `raw` into pieces of about MAX_PIECE characters, at a comma, semicolon or space where it can. */
function pieces(raw, from, to) {
  const out = [];
  let at = from;
  while (to - at > MAX_PIECE) {
    const window = raw.slice(at, at + MAX_PIECE);
    let cut = -1;
    for (const found of window.matchAll(/[,;:—–)]\s/g)) if (found.index > MAX_PIECE * 0.4) cut = found.index + 1;
    if (cut < 0) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = MAX_PIECE;
    out.push([at, at + cut]);
    at += cut;
  }
  out.push([at, to]);
  return out;
}

/**
 * The sentences of one block of text (a paragraph, a heading, a list item). `base` is where `raw` starts in the
 * chapter's text, so that each sentence says where it is: `{ start, end, text }` (start and end are positions in
 * the chapter text, text is what the voice will say). Sentences with no letters or digits in them are left out.
 */
export function sentencesOf(raw, base = 0, lang = '') {
  const out = [];
  for (const [from, to] of sentenceSpans(raw, lang)) {
    for (const [a, b] of pieces(raw, from, to)) {
      let start = a;
      let end = b;
      while (start < end && /\s/.test(raw[start])) start++;
      while (end > start && /\s/.test(raw[end - 1])) end--;
      const text = tidyText(raw.slice(start, end));
      if (text && hasWords(text)) out.push({ start: base + start, end: base + end, text });
    }
  }
  return out;
}

/* ================================================================ *
 * Voices
 * ================================================================ */

export const isOnline = (voice) => voice?.localService === false;

const normalLang = (tag) => String(tag || '').toLowerCase().replace(/_/g, '-');
export const baseLang = (tag) => normalLang(tag).split('-')[0];

// Voices on Apple devices that are jokes (a robot, whispering, church bells) and not for reading a book.
const NOVELTY = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred)\b/i;
// Older, flatter voices that Apple still lists.
const FLAT = /^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;
const NICE = /\b(natural|neural|premium|enhanced|siri|studio|wavenet)\b/i;

/** How well a voice suits reading `lang` aloud; -1 when it does not speak that language at all. */
export function rankVoice(voice, lang) {
  const wanted = normalLang(lang);
  const own = normalLang(voice.lang);
  let score;
  if (!wanted) score = 50;
  else if (own === wanted) score = 100;
  else if (baseLang(own) === baseLang(wanted)) score = 60;
  else return -1;
  if (NOVELTY.test(voice.name)) return -1;
  if (NICE.test(voice.name)) score += 25;
  if (FLAT.test(voice.name)) score -= 15;
  if (voice.default) score += 8;
  return score;
}

/** The voice to use when the reader has not chosen one: the best voice for the language that runs on the device. */
export function autoVoice(voices, lang, { online = false } = {}) {
  let best = null;
  let bestScore = -1;
  voices.forEach((voice) => {
    if (!online && isOnline(voice)) return;
    const score = rankVoice(voice, lang);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  });
  return best;
}

/** The voice the reader picked (by its id), else the automatic choice, else null (the browser's own default for the language). */
export function chooseVoice(voices, savedUri, lang) {
  if (savedUri) {
    const saved = voices.find((voice) => voice.voiceURI === savedUri);
    if (saved) return saved;
  }
  return autoVoice(voices, lang);
}

/** Voices for a list: those on the device and those online, each with the ones in the book's language first. */
export function groupVoices(voices, lang) {
  const order = (a, b) => {
    const ar = rankVoice(a, lang) > 0 ? 0 : 1;
    const br = rankVoice(b, lang) > 0 ? 0 : 1;
    return ar - br || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name);
  };
  const usable = voices.filter((voice) => !NOVELTY.test(voice.name));
  return {
    device: usable.filter((voice) => !isOnline(voice)).sort(order),
    online: usable.filter(isOnline).sort(order),
  };
}
