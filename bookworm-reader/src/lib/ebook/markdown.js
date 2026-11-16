// Markdown (.md, .markdown): converted to HTML by the small converter below (headings, paragraphs,
// emphasis, links, lists, quotes, code, tables, rules), then read like any other web page.
// Pictures that point at the web are not fetched; the reader shows their description instead.

import { BookError } from './errors.js';
import { escapeHtml } from './flow.js';
import { bookFromHtml, decodeMarkup } from './htmlbook.js';

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const LIST = /^( {0,3})([*+-]|\d{1,9}[.)])[ \t]+(?=\S)/;
const QUOTE = /^ {0,3}>/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const RAW_HTML = /^ {0,3}<(?:\/?[a-zA-Z][\w-]*[\s/>]|!--)/;
const REFERENCE = /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+["'(].*["')])?\s*$/;

const isBlank = (line) => !line.trim();
const indentOf = (line) => /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length;

function inline(text, refs) {
  const stash = [];
  const keep = (html) => `\u0001${stash.push(html) - 1}\u0002`;

  let out = text
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, (_, char) => keep(escapeHtml(char)))
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code) => keep(`<code>${escapeHtml(code.trim())}</code>`))
    .replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/gi, (_, url) => keep(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`))
    .replace(/<\/?[a-zA-Z][^<>]*>/g, (tag) => keep(tag))
    .replace(/&(?!#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const target = (url) => escapeHtml(url.replace(/^<|>$/g, ''));
  const imageTag = (alt, url) => keep(`<img src="${target(url)}" alt="${escapeHtml(alt)}">`);
  const linkOpen = (url) => keep(`<a href="${target(url)}">`);
  const linkClose = keep('</a>');

  out = out
    .replace(/!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_, alt, url) => imageTag(alt, url))
    .replace(/!\[([^\]]*)\]\[([^\]]*)\]/g, (whole, alt, id) => (refs.has((id || alt).toLowerCase()) ? imageTag(alt, refs.get((id || alt).toLowerCase())) : whole))
    .replace(/\[([^\]]+)\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_, label, url) => `${linkOpen(url)}${label}${linkClose}`)
    .replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (whole, label, id) => (refs.has((id || label).toLowerCase()) ? `${linkOpen(refs.get((id || label).toLowerCase()))}${label}${linkClose}` : whole))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, (_, before, url) => `${before}${linkOpen(url)}${url}${linkClose}`);

  out = out
    .replace(/\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)([\s\S]+?)(?<=\S)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/\*(?=\S)([\s\S]+?)(?<=\S)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?=\S)([\s\S]+?)(?<=\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]+?)(?<=\S)~~/g, '<del>$1</del>')
    .replace(/(?: {2,}|\\)\n/g, '<br>\n');

  // restore (kept pieces never contain markers of a later piece, but loop anyway for safety)
  for (let pass = 0; pass < 3 && /\u0001\d+\u0002/.test(out); pass++) out = out.replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)]);
  return out;
}

/** GitHub-style heading ids ("Part One: The Tower" -> "part-one-the-tower"), so [links](#part-one-the-tower) work. */
function headingId(html, refs) {
  const base = html.replace(/<[^>]*>/g, '').toLowerCase().replace(/&[a-z#0-9]+;/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-') || 'section';
  const seen = refs.slugs.get(base) ?? 0;
  refs.slugs.set(base, seen + 1);
  return seen ? `${base}-${seen}` : base;
}

function splitRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function renderBlocks(lines, refs) {
  const out = [];
  let i = 0;
  const startsBlock = (line, next) =>
    FENCE.test(line) || ATX.test(line) || RULE.test(line) || QUOTE.test(line) || RAW_HTML.test(line) ||
    (LIST.test(line) && (!/^\s*\d/.test(line) || /^\s*1[.)]/.test(line))) ||
    (line.includes('|') && next != null && TABLE_DELIMITER.test(next) && next.includes('-') && next.includes('|'));

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const code = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const atx = ATX.exec(line);
    if (atx) {
      const html = inline(atx[2], refs);
      out.push(`<h${atx[1].length} id="${headingId(html, refs)}">${html}</h${atx[1].length}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && !isBlank(lines[i]) && (QUOTE.test(lines[i]) || inner.length)) inner.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      out.push(`<blockquote>${renderBlocks(inner, refs)}</blockquote>`);
      continue;
    }

    if (RAW_HTML.test(line)) {
      const raw = [];
      while (i < lines.length && !isBlank(lines[i])) raw.push(lines[i++]);
      out.push(raw.join('\n'));
      continue;
    }

    const list = LIST.exec(line);
    if (list) {
      const ordered = /\d/.test(list[2]);
      const start = ordered ? Number.parseInt(list[2], 10) : 1;
      const items = [];
      let loose = false;
      while (i < lines.length) {
        const marker = LIST.exec(lines[i]);
        if (!marker || /\d/.test(marker[2]) !== ordered) break;
        const contentIndent = marker[0].replace(/\t/g, '    ').length;
        const body = [lines[i].slice(marker[0].length)];
        i++;
        let pendingBlank = false;
        while (i < lines.length) {
          const next = lines[i];
          if (isBlank(next)) {
            pendingBlank = true;
            body.push('');
            i++;
            continue;
          }
          if (indentOf(next) >= contentIndent) {
            if (pendingBlank) loose = true;
            body.push(next.replace(/\t/g, '    ').slice(contentIndent));
            pendingBlank = false;
            i++;
          } else if (!pendingBlank && !LIST.test(next) && !startsBlock(next, lines[i + 1])) {
            body.push(next.trim()); // a lazy continuation line
            i++;
          } else {
            break;
          }
        }
        while (body.length && isBlank(body.at(-1))) body.pop();
        const following = i < lines.length ? LIST.exec(lines[i]) : null;
        if (pendingBlank && following && /\d/.test(following[2]) === ordered) loose = true;
        items.push(body);
      }
      const tag = ordered ? 'ol' : 'ul';
      const html = items
        .map((body) => {
          let inner = renderBlocks(body, refs);
          if (!loose) inner = inner.replace(/<p>([\s\S]*?)<\/p>/g, '$1');
          inner = inner.replace(/^\[( |x|X)\]\s+/, (_, mark) => (mark === ' ' ? '☐ ' : '☑ '));
          return `<li>${inner}</li>`;
        })
        .join('');
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${html}</${tag}>`);
      continue;
    }

    if (line.includes('|') && lines[i + 1] != null && TABLE_DELIMITER.test(lines[i + 1]) && lines[i + 1].includes('-') && lines[i + 1].includes('|')) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map((cell) => (/^:-+:$/.test(cell) ? 'center' : /-:$/.test(cell) ? 'right' : /^:-/.test(cell) ? 'left' : ''));
      i += 2;
      const rows = [];
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
      const cell = (tag, text, column) => `<${tag}${align[column] ? ` style="text-align:${align[column]}"` : ''}>${inline(text, refs)}</${tag}>`;
      out.push(
        `<table><thead><tr>${header.map((text, n) => cell('th', text, n)).join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${header.map((_, n) => cell('td', row[n] ?? '', n)).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
      continue;
    }

    if (indentOf(line) >= 4) {
      const code = [];
      while (i < lines.length && (indentOf(lines[i]) >= 4 || isBlank(lines[i]))) code.push(lines[i++].replace(/^( {4}|\t)/, ''));
      while (code.length && isBlank(code.at(-1))) code.pop();
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    // a paragraph, or a heading underlined with === or ---
    const paragraph = [line];
    i++;
    let setext = 0;
    while (i < lines.length && !isBlank(lines[i])) {
      if (/^ {0,3}=+\s*$/.test(lines[i])) setext = 1;
      else if (/^ {0,3}-+\s*$/.test(lines[i])) setext = 2;
      if (setext) {
        i++;
        break;
      }
      if (startsBlock(lines[i], lines[i + 1])) break;
      paragraph.push(lines[i++]);
    }
    const text = paragraph.map((row) => row.replace(/^\s+/, '')).join('\n').replace(/\s+$/, '');
    if (setext) {
      const html = inline(text.replace(/\n/g, ' '), refs);
      out.push(`<h${setext} id="${headingId(html, refs)}">${html}</h${setext}>`);
    } else {
      out.push(`<p>${inline(text, refs)}</p>`);
    }
  }
  return out.join('\n');
}

/** Markdown source to { html, meta } where meta holds the title and author from a front-matter block. */
export function markdownToHtml(source) {
  let text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const meta = {};
  const front = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(text);
  if (front) {
    for (const row of front[1].split('\n')) {
      const pair = /^(title|author|authors|lang|language)\s*:\s*["']?(.*?)["']?\s*$/i.exec(row);
      if (pair) meta[pair[1].toLowerCase().replace(/^authors$/, 'author').replace(/^lang$/, 'language')] = pair[2];
    }
    text = text.slice(front[0].length);
  }
  const refs = new Map();
  refs.slugs = new Map();
  const lines = text.split('\n').filter((line) => {
    const found = REFERENCE.exec(line);
    if (!found) return true;
    refs.set(found[1].toLowerCase(), found[2]);
    return false;
  });
  return { html: renderBlocks(lines, refs), meta };
}

export async function openMarkdown(blob, fileName = '') {
  const source = decodeMarkup(new Uint8Array(await blob.arrayBuffer()));
  if (!source.trim()) throw new BookError('This Markdown file is empty.');
  const { html, meta } = markdownToHtml(source);
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  return bookFromHtml(doc, { format: 'markdown', fileName, metadata: meta });
}
