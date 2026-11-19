// "Files you can add": the supported file types, shown under the storage bar on the shelf.
// Built from the format table (src/lib/formats.js), so it can never disagree with what the app accepts.

import { h } from '../lib/dom.js';
import { supportedTypes } from '../lib/formats.js';

export function createFileTypes() {
  return h(
    'div',
    { class: 'file-types', 'aria-label': 'Supported file types' },
    h('p', { class: 'text-sm font-medium' }, 'Files you can add'),
    h(
      'ul',
      { class: 'mt-2 flex flex-wrap gap-2', 'data-role': 'types' },
      supportedTypes().map((type) =>
        h(
          'li',
          { class: 'type-chip', 'data-type': type.label },
          h('span', { class: 'font-medium text-ink' }, type.label),
          h('span', { class: 'text-muted' }, type.extensions.map((extension) => `.${extension}`).join(' ')),
        ),
      ),
    ),
    h('p', { class: 'mt-2 text-xs text-muted' }, 'Books with DRM (copy protection), RAR and 7-Zip comics, DjVu and a few other old formats cannot be opened.'),
  );
}
