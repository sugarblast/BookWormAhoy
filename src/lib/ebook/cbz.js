// Comic book archives: a ZIP (.cbz) or a TAR (.cbt) of page images. Each image is one page.
// (Files named .cbr that are really ZIP or TAR files open here too; see ../ebook/sniff.js.)

import { BookError } from './errors.js';
import { openZip } from './zip.js';
import { openTar } from './tar.js';
import { byLocal, imageTypeFor, isImagePath, textOf } from './util.js';
import { naturalCompare } from './paths.js';

/** The reader for any archive that offers names(), blob(name, type) and text(name). */
async function comicFrom(archive, format) {
  const pages = archive
    .names()
    .filter((name) => isImagePath(name) && !/(^|\/)(__MACOSX|\.)/.test(name) && !/\.svg$/i.test(name))
    .sort(naturalCompare);
  if (!pages.length) throw new BookError('This comic archive has no page images.');

  let metadata = { title: '', author: '', language: '' };
  const infoName = archive.names().find((name) => /(^|\/)comicinfo\.xml$/i.test(name));
  if (infoName) {
    try {
      const doc = new DOMParser().parseFromString(await archive.text(infoName), 'application/xml');
      const get = (name) => textOf(byLocal(doc.documentElement, name)[0]);
      const series = get('Series');
      const number = get('Number');
      metadata = {
        title: get('Title') || [series, number && `#${number}`].filter(Boolean).join(' '),
        author: get('Writer'),
        language: get('LanguageISO'),
      };
    } catch {
      /* the metadata file is optional */
    }
  }

  async function load(index) {
    const path = pages[index];
    const url = URL.createObjectURL(await archive.blob(path, imageTypeFor(path)));
    return {
      css: '',
      bodyHtml: `<img class="bw-page" src="${url}" alt="Page ${index + 1}">`,
      bodyClass: 'cbz',
      bodyId: '',
      lang: '',
      dir: '',
      text: '',
      revoke: () => URL.revokeObjectURL(url),
    };
  }

  return {
    format,
    fixed: true,
    metadata,
    sections: pages.map((path, index) => ({ index, size: 1 })),
    outline: { tree: [], flat: [] },
    load,
    cover: () => archive.blob(pages[0], imageTypeFor(pages[0])),
    destroy() {},
  };
}

export async function openCbz(blob) {
  return comicFrom(await openZip(blob), 'cbz');
}

export async function openCbt(blob) {
  return comicFrom(await openTar(blob), 'cbt');
}
