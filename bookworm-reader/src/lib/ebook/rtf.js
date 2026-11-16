// Rich Text Format (.rtf), as written by Word, WordPad, LibreOffice and many ebook tools.
// Reads text, bold / italic / underline, paragraphs, centred lines, headings (Word heading styles,
// outline levels, or clearly larger lines), tables, links and embedded PNG / JPEG pictures.
// Headers, footers, footnotes and drawn shapes are left out.

import { BookError } from './errors.js';
import { buildFlowBook, escapeHtml } from './flow.js';

const SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'filetbl', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'xmlnstbl', 'latentstyles',
  'themedata', 'colorschememapping', 'datastore', 'pgptbl', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr',
  'footerf', 'footnote', 'private', 'object', 'objdata', 'nonshppict', 'shpinst', 'shp', 'shpgrp', 'bkmkstart', 'bkmkend', 'pnseclvl',
  'defchp', 'defpap', 'template', 'userprops', 'mmathPr', 'wgrffmtfilter', 'fchars', 'lchars', 'stylesheet', 'info', 'pict', 'fldinst',
  'pntxta', 'pntxtb', 'upr', 'ud', 'comment', 'annotation', 'atnid', 'atnauthor', 'ftnsep', 'ftnsepc', 'aftnsep',
  'aftnsepc', 'txfieldtext', 'falt', 'panose', 'fname', 'themelang', 'ignore',
]);
const CODE_PAGES = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 10000: 'macintosh', 65001: 'utf-8' };
const SPECIAL = { emdash: '—', endash: '–', emspace: ' ', enspace: ' ', qmspace: ' ', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', tab: '\t', '~': ' ', _: '‑', '-': '' };

const hexValue = (hex) => {
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
};

export async function openRtf(blob, fileName = '') {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let head = '';
  for (let i = 0; i < Math.min(bytes.length, 8); i++) head += String.fromCharCode(bytes[i]);
  if (!head.startsWith('{\\rtf')) throw new BookError('This file is not a valid RTF document, or it is damaged.');
  let source = '';
  for (let i = 0; i < bytes.length; i += 16384) source += String.fromCharCode(...bytes.subarray(i, i + 16384));

  const images = new Map();
  const info = { title: '', author: '' };
  const styleNames = new Map(); // \s1 -> "heading 1"
  let decoder = new TextDecoder('windows-1252');

  // ---- output ---------------------------------------------------------------------------------------------------------------
  const blocks = [];
  let runs = []; // { text | html, b, i, u, s, size, link }
  let paragraph = { align: '', style: null, outline: -1, inTable: false };
  let table = null; // { rows: [[html]], cells: [html], open: true }
  const sizeVotes = new Map();

  const runHtml = (run) => {
    if (run.html) return run.html;
    let text = escapeHtml(run.text).replace(/\t/g, ' ');
    if (run.b) text = `<strong>${text}</strong>`;
    if (run.i) text = `<em>${text}</em>`;
    if (run.u) text = `<u>${text}</u>`;
    if (run.s) text = `<del>${text}</del>`;
    if (run.sup) text = `<sup>${text}</sup>`;
    if (run.sub) text = `<sub>${text}</sub>`;
    return text;
  };
  const inlineHtml = () => {
    let out = '';
    let link = null;
    let buffer = '';
    for (const run of runs) {
      if ((run.link ?? null) !== link) {
        if (buffer) out += link ? `<a href="${escapeHtml(link)}">${buffer}</a>` : buffer;
        buffer = '';
        link = run.link ?? null;
      }
      buffer += runHtml(run);
    }
    if (buffer) out += link ? `<a href="${escapeHtml(link)}">${buffer}</a>` : buffer;
    return out;
  };

  const flushTable = () => {
    if (!table) return;
    const rows = table.rows.filter((row) => row.length);
    if (rows.length) {
      blocks.push({ html: `<table><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`, level: 0 });
    }
    table = null;
  };

  const endParagraph = () => {
    const text = runs.map((run) => run.text ?? '').join('').trim();
    const hasImage = runs.some((run) => run.html);
    if (!text && !hasImage) {
      runs = [];
      return;
    }
    const html = inlineHtml();
    const sizes = runs.filter((run) => run.text).map((run) => run.size || 24);
    const size = sizes.length ? Math.max(...sizes) : 24;
    const bold = runs.filter((run) => run.text).every((run) => run.b);
    const chars = text.length;
    sizeVotes.set(size, (sizeVotes.get(size) ?? 0) + chars);
    const align = paragraph.align ? ` style="text-align:${paragraph.align}"` : '';
    const styleName = paragraph.style != null ? styleNames.get(paragraph.style) ?? '' : '';
    const named = /^heading\s*([1-6])/i.exec(styleName)?.[1] ?? (/^title$/i.test(styleName) ? '1' : '');
    if (paragraph.inTable) {
      table ??= { rows: [], cells: [] };
      table.pending = (table.pending ? `${table.pending}<br>` : '') + html;
    } else {
      flushTable();
      blocks.push({ html: `<p${align}>${html}</p>`, level: 0, text, size, bold, chars, named: named ? Number(named) : paragraph.outline >= 0 ? Math.min(paragraph.outline + 1, 6) : 0, raw: html, align: paragraph.align });
    }
    runs = [];
  };

  // ---- the parser ---------------------------------------------------------------------------------------------------------------
  const stack = [];
  let state = { skip: false, b: false, i: false, u: false, s: false, sup: false, sub: false, size: 0, uc: 1, dest: '', link: null, field: false, capture: null };
  let pendingBytes = [];
  let pendingSkip = 0;
  let imageCount = 0;
  let pict = null;

  const emitText = (text) => {
    if (!text || state.skip) return;
    if ((state.sheet || state.info) && !state.capture) return;
    if (state.capture) {
      state.capture.text += text;
      return;
    }
    runs.push({ text, b: state.b, i: state.i, u: state.u, s: state.s, sup: state.sup, sub: state.sub, size: state.size, link: state.link });
  };
  const flushBytes = () => {
    if (!pendingBytes.length) return;
    const bytesNow = Uint8Array.from(pendingBytes);
    pendingBytes = [];
    emitText(decoder.decode(bytesNow));
  };

  const word = (name, parameter) => {
    switch (name) {
      case 'ansicpg':
        try {
          decoder = new TextDecoder(CODE_PAGES[parameter] ?? 'windows-1252');
        } catch {
          decoder = new TextDecoder('windows-1252');
        }
        return;
      case 'par':
      case 'sect':
        if (state.skip) return;
        if (paragraph.inTable && !state.capture) {
          if (runs.length) runs.push({ html: '<br>' });
          return;
        }
        endParagraph();
        return;
      case 'line':
        if (!state.skip) runs.push({ html: '<br>' });
        return;
      case 'page':
      case 'column':
        return;
      case 'pard':
        paragraph = { align: '', style: null, outline: -1, inTable: false };
        return;
      case 'plain':
        state.b = state.i = state.u = state.s = state.sup = state.sub = false;
        state.size = 0;
        return;
      case 'intbl':
        paragraph.inTable = true;
        return;
      case 'trowd':
        table ??= { rows: [], cells: [] };
        table.cells = [];
        return;
      case 'cell':
      case 'nestcell': {
        if (state.skip) return;
        endParagraph();
        table ??= { rows: [], cells: [] };
        table.cells.push(table.pending ?? '');
        table.pending = '';
        return;
      }
      case 'row':
      case 'nestrow':
        if (table) {
          table.rows.push(table.cells);
          table.cells = [];
        }
        return;
      case 'qc': paragraph.align = 'center'; return;
      case 'qr': paragraph.align = 'right'; return;
      case 'ql': paragraph.align = ''; return;
      case 'b': state.b = parameter !== 0; return;
      case 'i': state.i = parameter !== 0; return;
      case 'ul': case 'uldb': case 'ulw': state.u = parameter !== 0; return;
      case 'ulnone': state.u = false; return;
      case 'strike': case 'striked': state.s = parameter !== 0; return;
      case 'super': state.sup = true; state.sub = false; return;
      case 'sub': state.sub = true; state.sup = false; return;
      case 'nosupersub': state.sup = state.sub = false; return;
      case 'fs': state.size = parameter ?? 0; return;
      case 's': paragraph.style = parameter; return;
      case 'outlinelevel': paragraph.outline = parameter ?? -1; return;
      case 'uc': state.uc = parameter ?? 1; return;
      default:
        if (name in SPECIAL && !state.skip) emitText(SPECIAL[name]);
    }
  };

  const length = source.length;
  let at = 0;
  while (at < length) {
    const char = source[at];
    if (char === '{') {
      flushBytes();
      stack.push({ ...state });
      at++;
    } else if (char === '}') {
      flushBytes();
      if (state.capture && state.capture.depth === stack.length) state.capture.done(state.capture.text);
      const closing = state;
      state = stack.pop() ?? state;
      if (closing.dest === 'pict' && pict) {
        if (pict.hex.length > 32 && pict.type && !state.skip) {
          const name = `r${imageCount++}.${pict.type}`;
          images.set(name, new Blob([hexValue(pict.hex)], { type: pict.type === 'png' ? 'image/png' : 'image/jpeg' }));
          runs.push({ html: `<img src="${name}" alt="">` });
        }
        pict = null;
      }
      at++;
    } else if (char === '\\') {
      const next = source[at + 1];
      if (next === undefined) break;
      if (next === "'") {
        const value = Number.parseInt(source.substr(at + 2, 2), 16);
        at += 4;
        if (pendingSkip > 0) pendingSkip--;
        else if (!state.skip && !Number.isNaN(value)) pendingBytes.push(value);
      } else if (/[a-zA-Z]/.test(next)) {
        flushBytes();
        let end = at + 1;
        while (end < length && /[a-zA-Z]/.test(source[end])) end++;
        const name = source.slice(at + 1, end);
        let parameter = null;
        const numeric = /^-?\d+/.exec(source.slice(end, end + 12));
        if (numeric) {
          parameter = Number(numeric[0]);
          end += numeric[0].length;
        }
        if (source[end] === ' ') end++;
        at = end;
        if (name === 'bin' && parameter > 0) {
          at += parameter; // raw binary data follows: skip it
          continue;
        }
        if (name === 'u' && parameter !== null) {
          const code = parameter < 0 ? parameter + 65536 : parameter;
          if (!state.skip) emitText(String.fromCharCode(code));
          pendingSkip = state.uc;
          continue;
        }
        if (pendingSkip > 0 && name) pendingSkip = 0;
        // a destination: the first control word of a group names it
        if (state.dest === '' && SKIP_DESTINATIONS.has(name) && stack.length) {
          state.dest = name;
          if (name === 'fldinst') {
            state.capture = {
              text: '',
              depth: stack.length,
              done: (text) => {
                const link = /HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i.exec(text)?.[1];
                fieldLink = link ?? fieldLink;
              },
            };
            state.skip = false;
          } else if (name === 'stylesheet') {
            state.skip = false;
            state.sheet = true;
          } else if (name === 'info') {
            state.skip = false;
            state.info = true;
          } else if (name === 'pict') {
            pict = { type: '', hex: '' };
            state.skip = true;
          } else {
            state.skip = true;
          }
          continue;
        }
        if (state.dest === 'pict' && pict) {
          if (name === 'pngblip') pict.type = 'png';
          else if (name === 'jpegblip') pict.type = 'jpg';
          continue;
        }
        if (state.sheet && name === 's' && parameter !== null) {
          state.styleNumber = parameter;
          state.capture = { text: '', depth: stack.length, done: (text) => styleNames.set(parameter, text.replace(/;\s*$/, '').trim()) };
          continue;
        }
        if (state.info && (name === 'title' || name === 'author')) {
          const key = name;
          state.capture = { text: '', depth: stack.length, done: (text) => (info[key] = text.trim()) };
          continue;
        }
        if (name === 'field') {
          fieldLink = null;
          continue;
        }
        if (name === 'fldrslt') {
          state.link = fieldLink;
          continue;
        }
        word(name, parameter);
      } else if (next === '*') {
        // an ignorable destination: skip the group unless we know it
        const named = /^\\\*\s*\\([a-zA-Z]+)/.exec(source.slice(at, at + 40));
        if (named && (named[1] === 'fldinst' || named[1] === 'shppict')) {
          at += 2;
        } else {
          state.skip = true;
          state.dest = 'ignored';
          at += 2;
        }
      } else if (next === '\\' || next === '{' || next === '}') {
        flushBytes();
        emitText(next);
        at += 2;
      } else if (next === '\n' || next === '\r') {
        flushBytes();
        word('par');
        at += 2;
      } else {
        flushBytes();
        if (next in SPECIAL) emitText(SPECIAL[next]);
        at += 2;
      }
    } else if (char === '\r' || char === '\n') {
      at++;
    } else {
      // plain text, up to the next control character
      let end = at;
      while (end < length && source[end] !== '\\' && source[end] !== '{' && source[end] !== '}' && source[end] !== '\r' && source[end] !== '\n') end++;
      let text = source.slice(at, end);
      at = end;
      if (pict && state.dest === 'pict') {
        pict.hex += text.replace(/[^0-9a-fA-F]/g, '');
        continue;
      }
      if (pendingSkip > 0 && text) {
        const drop = Math.min(pendingSkip, text.length);
        text = text.slice(drop);
        pendingSkip -= drop;
      }
      if (state.skip && !state.capture) continue;
      flushBytes();
      // bytes above 127 outside \'hh escapes are decoded with the document's code page
      if (/[^\x00-\x7f]/.test(text)) text = decoder.decode(Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff));
      emitText(text);
    }
  }
  flushBytes();
  endParagraph();
  flushTable();

  // ---- headings: the document's own, or lines much larger than the body text -------------------------------------------------
  let bodySize = 24;
  let best = 0;
  for (const [size, votes] of sizeVotes) {
    if (votes > best) {
      best = votes;
      bodySize = size;
    }
  }
  const sized = (block) => block.size >= bodySize * 1.35 && block.chars <= 100 && !block.named;
  const finalBlocks = blocks.map((block) => {
    if (!block.text) return { html: block.html, level: 0 };
    let level = block.named;
    if (!level && sized(block)) level = block.size >= bodySize * 1.8 ? 1 : 2;
    if (!level) return { html: block.html, level: 0 };
    const align = block.align ? ` style="text-align:${block.align}"` : '';
    return { html: `<h${level}${align}>${block.raw}</h${level}>`, level, title: block.text.replace(/\s+/g, ' ') };
  });

  const book = buildFlowBook({
    format: 'rtf',
    metadata: { title: info.title || fileName.replace(/\.rtf$/i, ''), author: info.author },
    blocks: finalBlocks,
    images,
  });
  if (!book) throw new BookError('This RTF document has no text.');
  return book;
}

let fieldLink = null;
