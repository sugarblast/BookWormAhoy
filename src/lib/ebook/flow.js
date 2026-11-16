// Shared by the document-style readers (HTML, Markdown, RTF, DOCX, ODT and friends).
//
// Each of those turns its file into a flat list of top-level blocks of HTML. This module cuts the
// list into chapters at headings (or into even parts when there are none), builds the contents,
// resolves links between chapters and prepares one chapter at a time for the reader.
//
// A block is { html, level, title }: level is 1-6 for a heading and 0 for anything else.

import { prepareChapter } from './html.js';
import { buildOutline } from './util.js';

const CHAPTER_PATH = 'doc/text.html';
const MEDIA_DIR = 'doc/';
const MAX_CHARS = 90_000;
const TARGET_CHARS = 40_000;
const OUTLINE_DEPTH = 4;

export const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const textLength = (html) => html.replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/gi, ' ').trim().length;
const hasContent = (block) => textLength(block.html) > 0 || /<img\b|<hr\b|<svg\b|<table\b/i.test(block.html);

export function buildFlowBook({ format, metadata, blocks, css = '', images = new Map(), cover = null, lang = '' }) {
  const usable = blocks.filter((block) => block.html && block.html.trim());

  // Every heading needs an id to link to; keep the ones the file already has.
  let counter = 0;
  for (const block of usable) {
    if (!block.level) continue;
    const existing = /^<[a-z0-9]+\b[^>]*?\sid="([^"]*)"/i.exec(block.html);
    if (existing) block.id = existing[1];
    else {
      block.id = `bw-h${counter++}`;
      block.html = block.html.replace(/^<([a-z0-9]+)/i, `<$1 id="${block.id}"`);
    }
  }

  // ---- chapters -------------------------------------------------------------------------------------------
  const levels = new Array(7).fill(0);
  for (const block of usable) if (block.level) levels[block.level]++;
  let splitLevel = 0;
  for (let level = 1; level <= 6 && !splitLevel; level++) if (levels[level] >= 2) splitLevel = level;

  const groups = [];
  let current = [];
  const hasBody = (list) => list.some((block) => !block.level && hasContent(block));
  for (const block of usable) {
    if (splitLevel && block.level && block.level <= splitLevel && hasBody(current)) {
      groups.push(current);
      current = [];
    }
    current.push(block);
  }
  groups.push(current);

  const sections = [];
  for (const group of groups) {
    const total = group.reduce((sum, block) => sum + textLength(block.html), 0);
    const pieces = [];
    if (total <= MAX_CHARS) pieces.push(group);
    else {
      let piece = [];
      let size = 0;
      for (const block of group) {
        piece.push(block);
        size += textLength(block.html);
        if (size >= TARGET_CHARS) {
          pieces.push(piece);
          piece = [];
          size = 0;
        }
      }
      if (piece.length) pieces.push(piece);
    }
    for (const piece of pieces) {
      if (!piece.some(hasContent)) continue;
      const heading = piece.find((block) => block.level);
      sections.push({ blocks: piece, title: heading?.title ?? '', size: Math.max(1, piece.reduce((sum, block) => sum + textLength(block.html), 0)) });
    }
  }
  sections.forEach((section, index) => (section.index = index));
  if (!sections.length) return null;

  // Where every id lives, for links inside the document.
  const sectionOfId = new Map();
  for (const section of sections) {
    for (const block of section.blocks) {
      for (const found of block.html.matchAll(/\s(?:id|name)="([^"]*)"/g)) if (!sectionOfId.has(found[1])) sectionOfId.set(found[1], section.index);
    }
  }

  // ---- contents ---------------------------------------------------------------------------------------------------
  const items = [];
  const stack = [];
  for (const section of sections) {
    for (const block of section.blocks) {
      if (!block.level || block.level > OUTLINE_DEPTH || !block.title) continue;
      const node = { title: block.title, level: block.level, target: { index: section.index, fragment: block.id }, children: [] };
      while (stack.length && stack.at(-1).level >= node.level) stack.pop();
      (stack.length ? stack.at(-1).children : items).push(node);
      stack.push(node);
    }
  }
  let outline = buildOutline(items, () => null);
  if (outline.flat.length < 2) {
    outline = sections.length >= 2
      ? buildOutline(sections.map((section, n) => ({ title: section.title || `Part ${n + 1}`, target: { index: section.index, fragment: '' } })), () => null)
      : { tree: [], flat: [] };
  }

  async function load(index) {
    const urls = [];
    const markup = `<html${lang ? ` lang="${escapeHtml(lang)}"` : ''}><head>${css ? `<style>${css}</style>` : ''}</head><body>${sections[index].blocks.map((block) => block.html).join('\n')}</body></html>`;
    const prepared = await prepareChapter(markup, {
      path: CHAPTER_PATH,
      mime: 'text/html',
      readStylesheet: async () => '',
      async imageUrl(path) {
        if (!path.startsWith(MEDIA_DIR)) return null;
        const source = images.get(path.slice(MEDIA_DIR.length));
        const blob = typeof source === 'function' ? await source() : source;
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        return url;
      },
    });
    return { ...prepared, revoke: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
  }

  return {
    format,
    fixed: false,
    metadata: { title: metadata.title ?? '', author: metadata.author ?? '', language: metadata.language ?? lang },
    sections: sections.map((section) => ({ index: section.index, size: section.size })),
    outline,
    load,
    resolveLink(fromIndex, path, fragment) {
      if (path || !fragment || !sectionOfId.has(fragment)) return null;
      return { index: sectionOfId.get(fragment), fragment };
    },
    async cover() {
      return typeof cover === 'function' ? cover() : cover;
    },
    destroy() {},
  };
}
