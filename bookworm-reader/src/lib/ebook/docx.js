// Word documents (.docx). Reads paragraphs, headings (from heading styles or outline levels),
// bold / italic / underline, lists, tables, links, footnotes and embedded pictures. Page layout,
// headers and footers, text boxes and comments are left out. Password-protected files are refused.

import { BookError } from './errors.js';
import { buildFlowBook, escapeHtml } from './flow.js';
import { dirname } from './paths.js';
import { imageTypeFor, isImagePath, parseXml } from './util.js';
import { openZip } from './zip.js';

const kids = (element) => (element ? [...element.children] : []);
const child = (element, name) => kids(element).find((node) => node.localName === name);
const attr = (element, name) => {
  if (!element) return '';
  for (const found of element.attributes) if (found.localName === name) return found.value;
  return '';
};
const isOn = (element) => Boolean(element) && !['0', 'false', 'off'].includes(attr(element, 'val').toLowerCase());
const plainText = (html) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export async function openDocx(blob, fileName = '') {
  const zip = await openZip(blob);
  if (!zip.has('word/document.xml')) {
    if (zip.has('EncryptedPackage') || zip.names().some((name) => /encryptedpackage/i.test(name))) {
      throw new BookError('This Word document is password-protected, so Bookworm cannot open it.', 'drm');
    }
    throw new BookError('This file is not a valid Word (.docx) document, or it is damaged.');
  }
  const document = parseXml(await zip.text('word/document.xml'), 'document');
  const optional = async (name) => (zip.has(name) ? parseXml(await zip.text(name), name) : null);

  // ---- relationships: pictures and links ---------------------------------------------------------------------------------
  const relationships = new Map();
  const relsDoc = await optional('word/_rels/document.xml.rels');
  if (relsDoc) {
    for (const rel of kids(relsDoc.documentElement)) relationships.set(attr(rel, 'Id'), { target: attr(rel, 'Target'), external: attr(rel, 'TargetMode') === 'External' });
  }

  // ---- styles: names, outline levels, emphasis and list membership ----------------------------------------------------------------
  const styles = new Map();
  let language = '';
  const stylesDoc = await optional('word/styles.xml');
  if (stylesDoc) {
    const defaults = child(child(stylesDoc.documentElement, 'docDefaults'), 'rPrDefault');
    language = attr(child(child(defaults, 'rPr'), 'lang'), 'val');
    for (const style of kids(stylesDoc.documentElement).filter((node) => node.localName === 'style')) {
      const pPr = child(style, 'pPr');
      const rPr = child(style, 'rPr');
      const numPr = child(pPr, 'numPr');
      styles.set(attr(style, 'styleId'), {
        name: attr(child(style, 'name'), 'val'),
        basedOn: attr(child(style, 'basedOn'), 'val'),
        outline: child(pPr, 'outlineLvl') ? Number(attr(child(pPr, 'outlineLvl'), 'val')) : -1,
        bold: child(rPr, 'b') ? isOn(child(rPr, 'b')) : null,
        italic: child(rPr, 'i') ? isOn(child(rPr, 'i')) : null,
        numId: numPr ? attr(child(numPr, 'numId'), 'val') : null,
        ilvl: numPr && child(numPr, 'ilvl') ? Number(attr(child(numPr, 'ilvl'), 'val')) : null,
      });
    }
  }
  const styleChain = (id) => {
    const chain = [];
    for (let at = id, guard = 0; at && styles.has(at) && guard < 12; at = styles.get(at).basedOn, guard++) chain.push(styles.get(at));
    return chain;
  };
  const headingLevel = (id, outline) => {
    if (outline >= 0 && outline <= 5) return outline + 1;
    for (const style of styleChain(id)) {
      const named = /^(?:heading|titre|überschrift|título|encabezado|rubrik|kop|titolo|nagłówek|заголовок)\s*([1-6])$/i.exec(style.name);
      if (named) return Number(named[1]);
      if (/^title$/i.test(style.name)) return 1;
      if (style.outline >= 0 && style.outline <= 5) return style.outline + 1;
    }
    const byId = /^heading([1-6])$/i.exec(id ?? '');
    return byId ? Number(byId[1]) : 0;
  };

  // ---- numbering: which list levels are bulleted --------------------------------------------------------------------------------------
  const abstractFormats = new Map(); // abstractNumId -> ilvl -> numFmt
  const numberToAbstract = new Map();
  const numberingDoc = await optional('word/numbering.xml');
  if (numberingDoc) {
    for (const node of kids(numberingDoc.documentElement)) {
      if (node.localName === 'abstractNum') {
        const levels = new Map();
        for (const lvl of kids(node).filter((item) => item.localName === 'lvl')) levels.set(Number(attr(lvl, 'ilvl')), attr(child(lvl, 'numFmt'), 'val'));
        abstractFormats.set(attr(node, 'abstractNumId'), levels);
      } else if (node.localName === 'num') {
        numberToAbstract.set(attr(node, 'numId'), attr(child(node, 'abstractNumId'), 'val'));
      }
    }
  }
  const isOrdered = (numId, level) => {
    const format = abstractFormats.get(numberToAbstract.get(numId))?.get(level) ?? 'decimal';
    return format !== 'bullet' && format !== 'none';
  };

  // ---- pictures ------------------------------------------------------------------------------------------------------------------------
  const images = new Map();
  const imageNames = new Map();
  const pictureFor = (relId, alt = '') => {
    const rel = relationships.get(relId);
    if (!rel || rel.external) return '';
    const path = rel.target.startsWith('/') ? rel.target.slice(1) : `${dirname('word/document.xml')}${rel.target}`.replace(/[^/]+\/\.\.\//g, '');
    if (!isImagePath(path) || !zip.has(path)) return '';
    if (!imageNames.has(path)) {
      const name = `m${imageNames.size}.${path.split('.').pop().toLowerCase()}`;
      imageNames.set(path, name);
      images.set(name, () => zip.blob(path, imageTypeFor(path)));
    }
    return `<img src="${imageNames.get(path)}" alt="${escapeHtml(alt)}">`;
  };

  // ---- footnotes ---------------------------------------------------------------------------------------------------------------------------
  const footnotesDoc = await optional('word/footnotes.xml');
  const footnoteNodes = new Map();
  if (footnotesDoc) for (const note of kids(footnotesDoc.documentElement)) footnoteNodes.set(attr(note, 'id'), note);
  const usedNotes = [];

  // ---- inline content ---------------------------------------------------------------------------------------------------------------------
  function runContent(run, out) {
    const props = child(run, 'rPr');
    const styleId = attr(child(props, 'rStyle'), 'val');
    const chain = styleChain(styleId);
    const inherited = (key) => chain.find((style) => style[key] !== null && style[key] !== undefined)?.[key];
    const bold = child(props, 'b') ? isOn(child(props, 'b')) : inherited('bold') === true;
    const italic = child(props, 'i') ? isOn(child(props, 'i')) : inherited('italic') === true;
    const underline = child(props, 'u') && attr(child(props, 'u'), 'val') !== 'none';
    const strike = isOn(child(props, 'strike')) || isOn(child(props, 'dstrike'));
    const vertical = attr(child(props, 'vertAlign'), 'val');
    const wrap = (text) => {
      let html = text;
      if (bold) html = `<strong>${html}</strong>`;
      if (italic) html = `<em>${html}</em>`;
      if (underline) html = `<u>${html}</u>`;
      if (strike) html = `<del>${html}</del>`;
      if (vertical === 'superscript') html = `<sup>${html}</sup>`;
      if (vertical === 'subscript') html = `<sub>${html}</sub>`;
      return html;
    };
    let text = '';
    const flush = () => {
      if (text) out.push(wrap(escapeHtml(text)));
      text = '';
    };
    const walk = (node) => {
      for (const part of kids(node)) {
        switch (part.localName) {
          case 't': text += part.textContent; break;
          case 'tab': text += ' '; break;
          case 'noBreakHyphen': text += '‑'; break;
          case 'br':
          case 'cr':
            if (attr(part, 'type') !== 'page') {
              flush();
              out.push('<br>');
            }
            break;
          case 'drawing':
          case 'pict': {
            flush();
            const blip = [...part.getElementsByTagName('*')].find((item) => item.localName === 'blip' || item.localName === 'imagedata');
            const relId = blip ? (blip.localName === 'blip' ? attr(blip, 'embed') : attr(blip, 'id')) : '';
            const docPr = [...part.getElementsByTagName('*')].find((item) => item.localName === 'docPr');
            if (relId) out.push(pictureFor(relId, attr(docPr, 'descr')));
            break;
          }
          case 'footnoteReference': {
            flush();
            const id = attr(part, 'id');
            if (footnoteNodes.has(id)) {
              if (!usedNotes.includes(id)) usedNotes.push(id);
              const number = usedNotes.indexOf(id) + 1;
              out.push(`<sup><a id="fnref-${id}" href="#fn-${id}">${number}</a></sup>`);
            }
            break;
          }
          case 'AlternateContent': {
            const choice = child(part, 'Choice') ?? child(part, 'Fallback');
            if (choice) walk(choice);
            break;
          }
          default:
        }
      }
    };
    walk(run);
    flush();
  }

  function inlineOf(parent) {
    const out = [];
    for (const node of kids(parent)) {
      switch (node.localName) {
        case 'r':
          runContent(node, out);
          break;
        case 'hyperlink': {
          const inner = inlineOf(node);
          const rel = relationships.get(attr(node, 'id'));
          const anchor = attr(node, 'anchor');
          if (rel?.external && rel.target) out.push(`<a href="${escapeHtml(rel.target)}">${inner}</a>`);
          else if (anchor) out.push(`<a href="#${escapeHtml(anchor)}">${inner}</a>`);
          else out.push(inner);
          break;
        }
        case 'bookmarkStart': {
          const name = attr(node, 'name');
          if (name && !name.startsWith('_GoBack')) out.push(`<a id="${escapeHtml(name)}"></a>`);
          break;
        }
        case 'ins':
        case 'smartTag':
        case 'fldSimple':
        case 'sdtContent':
          out.push(inlineOf(node));
          break;
        case 'sdt':
          out.push(inlineOf(child(node, 'sdtContent')));
          break;
        default:
      }
    }
    return out.join('');
  }

  // ---- block content -----------------------------------------------------------------------------------------------------------------------------
  function paragraphOf(p) {
    const props = child(p, 'pPr');
    const styleId = attr(child(props, 'pStyle'), 'val');
    const outline = child(props, 'outlineLvl') ? Number(attr(child(props, 'outlineLvl'), 'val')) : -1;
    const html = inlineOf(p);
    const align = attr(child(props, 'jc'), 'val');
    const numPr = child(props, 'numPr');
    let numId = numPr ? attr(child(numPr, 'numId'), 'val') : null;
    let ilvl = numPr && child(numPr, 'ilvl') ? Number(attr(child(numPr, 'ilvl'), 'val')) : null;
    if (numId == null) {
      const fromStyle = styleChain(styleId).find((style) => style.numId != null);
      if (fromStyle) {
        numId = fromStyle.numId;
        ilvl = fromStyle.ilvl;
      }
    }
    return { html, level: headingLevel(styleId, outline), align: align === 'center' || align === 'right' ? align : '', numId: numId && numId !== '0' ? numId : null, ilvl: ilvl ?? 0 };
  }

  const hasText = (html) => plainText(html) || /<img\b/.test(html);

  function blocksOf(container) {
    const out = [];
    let list = [];
    const flushList = () => {
      if (!list.length) return;
      let html = '';
      const open = [];
      for (const item of list) {
        const tag = item.ordered ? 'ol' : 'ul';
        const level = Math.min(item.level, open.length);
        while (open.length > level + 1) html += `</li></${open.pop()}>`;
        if (open.length === level + 1) html += '</li>';
        while (open.length < level + 1) {
          html += `<${tag}>`;
          open.push(tag);
        }
        html += `<li>${item.html}`;
      }
      while (open.length) html += `</li></${open.pop()}>`;
      out.push({ html, level: 0 });
      list = [];
    };
    for (const node of kids(container)) {
      if (node.localName === 'p') {
        const p = paragraphOf(node);
        if (!hasText(p.html)) continue;
        if (p.numId && !p.level) {
          if (list.length && list[0].numId !== p.numId) flushList();
          list.push({ html: p.html, level: p.ilvl, ordered: isOrdered(p.numId, p.ilvl), numId: p.numId });
          continue;
        }
        flushList();
        if (p.level) out.push({ html: `<h${p.level}${p.align ? ` style="text-align:${p.align}"` : ''}>${p.html}</h${p.level}>`, level: p.level, title: plainText(p.html) });
        else out.push({ html: `<p${p.align ? ` style="text-align:${p.align}"` : ''}>${p.html}</p>`, level: 0 });
      } else if (node.localName === 'tbl') {
        flushList();
        const rows = kids(node)
          .filter((row) => row.localName === 'tr')
          .map((row) => {
            const header = Boolean(child(child(row, 'trPr'), 'tblHeader'));
            const cells = kids(row)
              .filter((cell) => cell.localName === 'tc')
              .map((cell) => {
                const tcPr = child(cell, 'tcPr');
                const merge = child(tcPr, 'vMerge');
                if (merge && attr(merge, 'val') !== 'restart') return '';
                const span = Number(attr(child(tcPr, 'gridSpan'), 'val')) || 1;
                const tag = header ? 'th' : 'td';
                const inner = blocksOf(cell).map((block) => block.html.replace(/^<h[1-6]\b[^>]*>([\s\S]*)<\/h[1-6]>$/, '<p><strong>$1</strong></p>')).join('');
                return `<${tag}${span > 1 ? ` colspan="${span}"` : ''}>${inner}</${tag}>`;
              });
            return `<tr>${cells.join('')}</tr>`;
          });
        if (rows.length) out.push({ html: `<table><tbody>${rows.join('')}</tbody></table>`, level: 0 });
      } else if (node.localName === 'sdt') {
        flushList();
        out.push(...blocksOf(child(node, 'sdtContent')));
      }
    }
    flushList();
    return out;
  }

  const blocks = blocksOf(child(document.documentElement, 'body'));

  if (usedNotes.length) {
    blocks.push({ html: '<h2>Notes</h2>', level: 2, title: 'Notes' });
    usedNotes.forEach((id, n) => {
      const noteHtml = blocksOf(footnoteNodes.get(id)).map((block) => block.html.replace(/^<p\b[^>]*>|<\/p>$/g, '')).join('<br>');
      blocks.push({ html: `<p id="fn-${id}"><a href="#fnref-${id}">${n + 1}</a> ${noteHtml}</p>`, level: 0 });
    });
  }

  // ---- metadata ---------------------------------------------------------------------------------------------------------------------------------
  let title = '';
  let author = '';
  const core = await optional('docProps/core.xml');
  if (core) {
    const find = (local) => [...core.documentElement.getElementsByTagName('*')].find((node) => node.localName === local)?.textContent.trim() ?? '';
    title = find('title');
    author = find('creator');
    language = find('language') || language;
  }

  const book = buildFlowBook({
    format: 'docx',
    metadata: { title: title || fileName.replace(/\.docx$/i, ''), author, language },
    blocks,
    images,
    lang: language,
  });
  if (!book) throw new BookError('This Word document has no text.');
  return book;
}
