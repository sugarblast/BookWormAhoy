// OpenDocument text (.odt, from LibreOffice, OpenOffice, Google Docs and others). Reads paragraphs,
// headings, bold / italic / underline, lists, tables, links, footnotes and embedded pictures.
// Page layout, headers and footers, text frames with their own text and drawings are left out.
// Password-protected files are refused.

import { BookError } from './errors.js';
import { buildFlowBook, escapeHtml } from './flow.js';
import { imageTypeFor, isImagePath, parseXml } from './util.js';
import { openZip } from './zip.js';

const kids = (element) => (element ? [...element.children] : []);
const attr = (element, name) => {
  if (!element) return '';
  for (const found of element.attributes) if (found.localName === name) return found.value;
  return '';
};
const plainText = (html) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const descendants = (element, local) => [...element.getElementsByTagName('*')].filter((node) => node.localName === local);

export async function openOdt(blob, fileName = '') {
  const zip = await openZip(blob);
  if (!zip.has('content.xml')) throw new BookError('This file is not a valid OpenDocument text (.odt) file, or it is damaged.');
  if (zip.has('META-INF/manifest.xml') && /encryption-data/.test(await zip.text('META-INF/manifest.xml'))) {
    throw new BookError('This document is password-protected, so Bookworm cannot open it.', 'drm');
  }
  const content = parseXml(await zip.text('content.xml'), 'document');
  const stylesDoc = zip.has('styles.xml') ? parseXml(await zip.text('styles.xml'), 'styles file') : null;

  // ---- styles: emphasis, alignment, headings and list kinds -----------------------------------------------------------------------------
  const styles = new Map();
  const listStyles = new Map(); // name -> level -> 'bullet' | 'number'
  for (const doc of [stylesDoc, content]) {
    if (!doc) continue;
    for (const node of doc.documentElement.getElementsByTagName('*')) {
      if (node.localName === 'style' && attr(node, 'name')) {
        const text = kids(node).find((item) => item.localName === 'text-properties');
        const paragraph = kids(node).find((item) => item.localName === 'paragraph-properties');
        const underline = attr(text, 'text-underline-style');
        const position = attr(text, 'text-position');
        styles.set(attr(node, 'name'), {
          parent: attr(node, 'parent-style-name'),
          bold: attr(text, 'font-weight') ? /bold|[6-9]00/.test(attr(text, 'font-weight')) : null,
          italic: attr(text, 'font-style') ? /italic|oblique/.test(attr(text, 'font-style')) : null,
          underline: underline ? underline !== 'none' : null,
          strike: attr(text, 'text-line-through-style') ? attr(text, 'text-line-through-style') !== 'none' : null,
          position: position ? (/^sub|^-/.test(position) ? 'sub' : /^super|^\d/.test(position) ? 'super' : '') : null,
          align: attr(paragraph, 'text-align'),
          display: attr(node, 'display-name'),
        });
      } else if (node.localName === 'list-style') {
        const levels = new Map();
        for (const level of kids(node)) {
          const number = Number(attr(level, 'level')) || 1;
          if (level.localName === 'list-level-style-bullet' || level.localName === 'list-level-style-image') levels.set(number, 'bullet');
          else if (level.localName === 'list-level-style-number') levels.set(number, 'number');
        }
        listStyles.set(attr(node, 'name'), levels);
      }
    }
  }
  const chain = (name) => {
    const found = [];
    for (let at = name, guard = 0; at && styles.has(at) && guard < 12; at = styles.get(at).parent, guard++) found.push(styles.get(at));
    return found;
  };
  const resolve = (name, key) => chain(name).find((style) => style[key] !== null && style[key] !== undefined && style[key] !== '')?.[key];

  // ---- pictures ------------------------------------------------------------------------------------------------------------------------------
  const images = new Map();
  const imageNames = new Map();
  const pictureFor = (href, alt) => {
    const path = href.replace(/^\.\//, '');
    if (!isImagePath(path) || !zip.has(path)) return '';
    if (!imageNames.has(path)) {
      const name = `m${imageNames.size}.${path.split('.').pop().toLowerCase()}`;
      imageNames.set(path, name);
      images.set(name, () => zip.blob(path, imageTypeFor(path)));
    }
    return `<img src="${imageNames.get(path)}" alt="${escapeHtml(alt)}">`;
  };

  const notes = [];

  // ---- inline content ------------------------------------------------------------------------------------------------------------------------------
  function inlineOf(parent, base = '') {
    let out = '';
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) {
        out += escapeHtml(node.textContent.replace(/\s+/g, ' '));
        continue;
      }
      if (node.nodeType !== 1) continue;
      switch (node.localName) {
        case 'span': {
          const name = attr(node, 'style-name');
          let html = inlineOf(node);
          if (resolve(name, 'bold')) html = `<strong>${html}</strong>`;
          if (resolve(name, 'italic')) html = `<em>${html}</em>`;
          if (resolve(name, 'underline')) html = `<u>${html}</u>`;
          if (resolve(name, 'strike')) html = `<del>${html}</del>`;
          const position = resolve(name, 'position');
          if (position === 'super') html = `<sup>${html}</sup>`;
          else if (position === 'sub') html = `<sub>${html}</sub>`;
          out += html;
          break;
        }
        case 'a': {
          const href = attr(node, 'href');
          const inner = inlineOf(node);
          out += href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
          break;
        }
        case 's': out += '&nbsp;'.repeat(Number(attr(node, 'c')) || 1); break;
        case 'tab': out += ' '; break;
        case 'line-break': out += '<br>'; break;
        case 'bookmark':
        case 'bookmark-start': {
          const name = attr(node, 'name');
          if (name) out += `<a id="${escapeHtml(name)}"></a>`;
          break;
        }
        case 'frame': {
          const image = descendants(node, 'image')[0];
          if (image && attr(image, 'href')) out += pictureFor(attr(image, 'href'), plainText(descendants(node, 'desc')[0]?.textContent ?? '') || plainText(descendants(node, 'title')[0]?.textContent ?? ''));
          break;
        }
        case 'note': {
          const body = kids(node).find((item) => item.localName === 'note-body');
          if (body) {
            notes.push(body);
            out += `<sup><a id="fnref-${notes.length}" href="#fn-${notes.length}">${notes.length}</a></sup>`;
          }
          break;
        }
        case 'database-display':
        case 'sequence':
        case 'page-number':
        case 'date':
        case 'title':
        case 'initial-creator':
          out += inlineOf(node);
          break;
        default:
          if (!['annotation', 'annotation-end', 'change-start', 'change-end', 'change', 'tracked-changes', 'soft-page-break', 'rect', 'line', 'custom-shape', 'object', 'object-ole'].includes(node.localName)) out += inlineOf(node);
      }
    }
    return out || base;
  }

  // ---- block content --------------------------------------------------------------------------------------------------------------------------------
  const listKind = (styleName, depth) => {
    const kind = listStyles.get(styleName)?.get(depth);
    return kind === 'number' ? 'ol' : 'ul';
  };

  function listHtml(list, inheritedStyle = '', depth = 1) {
    const styleName = attr(list, 'style-name') || inheritedStyle;
    const tag = listKind(styleName, depth);
    const items = kids(list)
      .filter((item) => item.localName === 'list-item' || item.localName === 'list-header')
      .map((item) => {
        let html = '';
        let afterText = false;
        for (const part of kids(item)) {
          if (part.localName === 'list') {
            html += listHtml(part, styleName, depth + 1);
            afterText = false;
          } else if (part.localName === 'p' || part.localName === 'h') {
            html += (afterText ? '<br>' : '') + inlineOf(part);
            afterText = true;
          }
        }
        return `<li>${html}</li>`;
      });
    return `<${tag}>${items.join('')}</${tag}>`;
  }

  function blocksOf(container) {
    const out = [];
    for (const node of kids(container)) {
      switch (node.localName) {
        case 'h': {
          const level = Math.min(Math.max(Number(attr(node, 'outline-level')) || 1, 1), 6);
          const html = inlineOf(node);
          if (plainText(html)) out.push({ html: `<h${level}>${html}</h${level}>`, level, title: plainText(html) });
          break;
        }
        case 'p': {
          const html = inlineOf(node);
          if (!plainText(html) && !/<img\b/.test(html)) break;
          const styleName = attr(node, 'style-name');
          const display = chain(styleName).map((style) => style.display || '').join('|');
          const align = resolve(styleName, 'align');
          const titled = /(^|\|)Title$/i.test(styleName) || /(^|\|)Title$/i.test(display) || /^Title$/i.test(chain(styleName).at(-1)?.display ?? '');
          if (titled) out.push({ html: `<h1>${html}</h1>`, level: 1, title: plainText(html) });
          else out.push({ html: `<p${align === 'center' || align === 'right' ? ` style="text-align:${align}"` : ''}>${html}</p>`, level: 0 });
          break;
        }
        case 'list':
          out.push({ html: listHtml(node), level: 0 });
          break;
        case 'table': {
          const rows = descendants(node, 'table-row').map((row) => {
            const inHeader = kids(row.parentElement).length && row.parentElement.localName === 'table-header-rows';
            const cells = kids(row)
              .filter((cell) => cell.localName === 'table-cell')
              .map((cell) => {
                const span = Number(attr(cell, 'number-columns-spanned')) || 1;
                const tag = inHeader ? 'th' : 'td';
                const inner = blocksOf(cell).map((block) => block.html.replace(/^<h[1-6]\b[^>]*>([\s\S]*)<\/h[1-6]>$/, '<p><strong>$1</strong></p>')).join('');
                return `<${tag}${span > 1 ? ` colspan="${span}"` : ''}>${inner}</${tag}>`;
              });
            return `<tr>${cells.join('')}</tr>`;
          });
          if (rows.length) out.push({ html: `<table><tbody>${rows.join('')}</tbody></table>`, level: 0 });
          break;
        }
        case 'section':
        case 'index-body':
        case 'table-of-content':
        case 'alphabetical-index':
        case 'illustration-index':
        case 'user-index':
        case 'bibliography':
        case 'table-index':
          out.push(...blocksOf(node));
          break;
        case 'index-title':
          out.push(...blocksOf(node));
          break;
        default:
      }
    }
    return out;
  }

  const body = descendants(content.documentElement, 'text').find((node) => node.parentElement?.localName === 'body');
  if (!body) throw new BookError('This OpenDocument file is not a text document, so Bookworm cannot read it.');
  const blocks = blocksOf(body);

  if (notes.length) {
    blocks.push({ html: '<h2>Notes</h2>', level: 2, title: 'Notes' });
    notes.forEach((note, n) => {
      const text = blocksOf(note).map((block) => block.html.replace(/^<p\b[^>]*>|<\/p>$/g, '')).join('<br>');
      blocks.push({ html: `<p id="fn-${n + 1}"><a href="#fnref-${n + 1}">${n + 1}</a> ${text}</p>`, level: 0 });
    });
  }

  // ---- metadata ------------------------------------------------------------------------------------------------------------------------------------
  let title = '';
  let author = '';
  let language = '';
  if (zip.has('meta.xml')) {
    try {
      const meta = parseXml(await zip.text('meta.xml'), 'metadata file');
      const find = (local) => descendants(meta.documentElement, local)[0]?.textContent.trim() ?? '';
      title = find('title');
      author = find('creator') || find('initial-creator');
      language = find('language');
    } catch {
      /* the metadata file is optional */
    }
  }

  const book = buildFlowBook({
    format: 'odt',
    metadata: { title: title || fileName.replace(/\.odt$/i, ''), author, language },
    blocks,
    images,
    lang: language,
  });
  if (!book) throw new BookError('This document has no text.');
  return book;
}
