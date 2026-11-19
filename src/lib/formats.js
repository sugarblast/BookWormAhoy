// The file types Bookworm knows about, and how each one is recognised.
//
// PDFs go through PDF.js. Everything else ("books") is read by the small,
// dependency-free engines in ./ebook/ and shown by the book reader.

export const FORMATS = {
  pdf: { label: 'PDF', extensions: ['pdf'], mimes: ['application/pdf'], supported: true },
  epub: { label: 'EPUB', extensions: ['epub'], mimes: ['application/epub+zip'], supported: true },
  // Palm-database books. A .azw or .prc can be MOBI 6, KF8 or both, so ./ebook/mobi.js checks inside.
  mobi: { label: 'MOBI', extensions: ['mobi', 'prc', 'pdb'], mimes: ['application/x-mobipocket-ebook'], supported: true },
  azw3: { label: 'AZW3', extensions: ['azw3', 'azw'], mimes: ['application/vnd.amazon.ebook', 'application/vnd.amazon.mobi8-ebook'], supported: true },
  fb2: {
    label: 'FB2',
    extensions: ['fb2', 'fbz', 'fb2.zip'],
    mimes: ['application/x-fictionbook+xml', 'application/x-fictionbook', 'application/fb2+zip'],
    supported: true,
  },
  // .cbr and .cb7 are listed here because many of them are really ZIP files; ./ebook/sniff.js checks.
  cbz: { label: 'CBZ', extensions: ['cbz', 'cbr', 'cb7'], mimes: ['application/vnd.comicbook+zip', 'application/x-cbz', 'application/vnd.comicbook-rar', 'application/x-cbr'], supported: true },
  cbt: { label: 'CBT', extensions: ['cbt'], mimes: ['application/x-cbt'], supported: true, listed: false, with: 'cbz' },
  txt: { label: 'TXT', extensions: ['txt', 'text'], mimes: ['text/plain'], supported: true },
  html: { label: 'HTML', extensions: ['html', 'htm', 'xhtml', 'xht'], mimes: ['text/html', 'application/xhtml+xml'], supported: true },
  htmlz: { label: 'HTMLZ', extensions: ['htmlz'], mimes: ['application/x-htmlz'], supported: true, listed: false, with: 'html' },
  txtz: { label: 'TXTZ', extensions: ['txtz'], mimes: ['application/x-txtz'], supported: true, listed: false, with: 'txt' },
  markdown: { label: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'], mimes: ['text/markdown', 'text/x-markdown'], supported: true },
  rtf: { label: 'RTF', extensions: ['rtf'], mimes: ['application/rtf', 'text/rtf'], supported: true },
  docx: { label: 'DOCX', extensions: ['docx'], mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], supported: true },
  odt: { label: 'ODT', extensions: ['odt'], mimes: ['application/vnd.oasis.opendocument.text'], supported: true },
  tcr: { label: 'TCR', extensions: ['tcr'], mimes: ['application/x-tcr'], supported: true, listed: false, with: 'txt' },

  // Recognised only so Bookworm can explain why it will not open them.
  kfx: {
    label: 'KFX',
    extensions: ['kfx'],
    mimes: [],
    supported: false,
    hint: 'Kindle KFX books are not supported. KFX is a closed format that is almost always DRM-protected, so there is nothing Bookworm can read.',
  },
  azw4: {
    label: 'AZW4',
    extensions: ['azw4'],
    mimes: [],
    supported: false,
    hint: 'Kindle AZW4 (print replica) books are not supported. They hold a fixed-layout PDF. Extract the PDF with the free Calibre app and add that instead.',
  },
  topaz: {
    label: 'Topaz',
    extensions: ['azw1', 'tpz'],
    mimes: [],
    supported: false,
    hint: 'Kindle Topaz books are an old format Bookworm cannot read. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.',
  },
  doc: {
    label: 'DOC',
    extensions: ['doc', 'wpd'],
    mimes: ['application/msword'],
    supported: false,
    hint: 'Old Word (.doc) files are not supported. Save the file as DOCX, RTF or PDF and add that instead.',
  },
  djvu: {
    label: 'DjVu',
    extensions: ['djvu', 'djv'],
    mimes: ['image/vnd.djvu', 'image/x-djvu'],
    supported: false,
    hint: 'DjVu files are not supported. Convert the file to PDF and add that instead.',
  },
  lit: { label: 'LIT', extensions: ['lit'], mimes: ['application/x-ms-reader'], supported: false, hint: 'Microsoft Reader (LIT) books are not supported. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.' },
  lrf: { label: 'LRF', extensions: ['lrf', 'lrx'], mimes: [], supported: false, hint: 'Sony LRF books are not supported. If the book has no DRM, convert it to EPUB with the free Calibre app and add that instead.' },
  chm: { label: 'CHM', extensions: ['chm'], mimes: ['application/vnd.ms-htmlhelp'], supported: false, hint: 'Compiled HTML Help (CHM) files are not supported. Convert the file to EPUB or PDF with Calibre and add that instead.' },
  ereader: { label: 'eReader', extensions: ['pml', 'pmlz', 'rb', 'snb', 'ibooks'], mimes: [], supported: false, hint: 'This ebook format (eReader PML, Rocket eBook, Shanda Bambook or Apple iBooks) is not supported. If the book has no DRM, convert it to EPUB or PDF with the free Calibre app and add that instead.' },
};

/** 'epub', 'pdf', ... or null when the name and type match nothing known. */
export function detectFormat(name = '', mime = '') {
  const lower = name.toLowerCase();
  let best = null;
  let bestLength = 0;
  for (const [key, format] of Object.entries(FORMATS)) {
    for (const extension of format.extensions) {
      if (lower.endsWith(`.${extension}`) && extension.length > bestLength) {
        best = key;
        bestLength = extension.length;
      }
    }
  }
  if (best) return best;
  const type = mime.toLowerCase().split(';')[0].trim();
  if (type) for (const [key, format] of Object.entries(FORMATS)) if (format.mimes.includes(type)) return key;
  return null;
}

export const isSupported = (key) => Boolean(key && FORMATS[key]?.supported);
export const isBookFormat = (key) => isSupported(key) && key !== 'pdf';
export const formatLabel = (key) => FORMATS[key]?.label ?? '';

/** "Moby_Dick.epub" -> "Moby_Dick" (only strips an extension Bookworm knows). */
export function stripExtension(name = '') {
  const lower = name.toLowerCase();
  let cut = 0;
  for (const format of Object.values(FORMATS)) {
    for (const extension of format.extensions) {
      if (lower.endsWith(`.${extension}`) && extension.length + 1 > cut) cut = extension.length + 1;
    }
  }
  return cut ? name.slice(0, name.length - cut) : name;
}

const supportedFormats = () => Object.values(FORMATS).filter((format) => format.supported);
const listedFormats = () => supportedFormats().filter((format) => format.listed !== false);

/** Value for <input accept>. */
export const ACCEPT = supportedFormats()
  .flatMap((format) => [...format.mimes, ...format.extensions.map((extension) => `.${extension}`)])
  .join(',');

/** Extensions for Dropbox's Chooser. */
export const DROPBOX_EXTENSIONS = supportedFormats().flatMap((format) => format.extensions.map((extension) => `.${extension}`));

/**
 * MIME types for Google's picker. Drive labels many ebook uploads with a generic
 * type, so zip and octet-stream are included and the picked files are filtered
 * by name afterwards.
 */
export const PICKER_MIMES = [
  ...new Set([
    ...supportedFormats().flatMap((format) => format.mimes),
    'application/zip',
    'application/x-zip-compressed',
    'application/octet-stream',
  ]),
].join(',');

/**
 * What the shelf shows under the storage bar: one entry per listed format with every extension it opens
 * (a secondary format such as TXTZ is shown with the format it belongs to, via `with`).
 */
export function supportedTypes() {
  return listedFormats().map((format) => {
    const key = Object.keys(FORMATS).find((name) => FORMATS[name] === format);
    const related = supportedFormats().filter((other) => other.with === key);
    const extensions = [format, ...related].flatMap((one) => one.extensions);
    return { label: format.label, extensions: [...new Set(extensions)] };
  });
}

/** Human list for messages: "PDF, EPUB, MOBI, AZW3, FB2, CBZ, TXT, HTML, Markdown, RTF, DOCX and ODT". */
export function supportedList() {
  const labels = listedFormats().map((format) => format.label);
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

/** Why a file cannot be added, or '' when it can. */
export function whyNotSupported(name, mime) {
  const key = detectFormat(name, mime);
  if (isSupported(key)) return '';
  if (key) return FORMATS[key].hint;
  return `${name} is not a format Bookworm can open. It reads ${supportedList()}.`;
}
