import { BookError } from './errors.js';

/** Parses strict XML or throws a readable BookError. */
export function parseXml(text, what = 'a file') {
  const doc = new DOMParser().parseFromString(text.replace(/^﻿/, ''), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new BookError(`This book has a broken ${what}.`);
  return doc;
}

/** All descendants with a given local name, ignoring XML namespaces and prefixes. */
export const byLocal = (root, name) => [...root.getElementsByTagName('*')].filter((element) => element.localName === name);

export const textOf = (element) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

const IMAGE_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};
export const IMAGE_EXTENSIONS = Object.keys(IMAGE_TYPES);
export const imageTypeFor = (path) => IMAGE_TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream';
export const isImagePath = (path) => /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(path);

/** Builds the outline shape the contents drawer uses: { tree, flat } with depth/parent/children links. */
export function buildOutline(items, resolveTarget) {
  const flat = [];
  const walk = (list, depth, parent) =>
    list
      .map((item) => {
        const node = {
          title: item.title || 'Untitled',
          depth,
          parent,
          children: [],
          target: item.href != null ? resolveTarget(item.href) : (item.target ?? null),
          page: null,
        };
        flat.push(node);
        node.children = walk(item.children ?? [], depth + 1, node);
        return node;
      })
      .filter((node) => {
        if (node.target || node.children.length) return true;
        flat.splice(flat.indexOf(node), 1);
        return false;
      });
  return { tree: walk(items, 0, null), flat };
}

/**
 * createImageBitmap cannot decode an SVG, and many EPUBs (every Standard Ebooks one) use an SVG cover that wraps a
 * picture. An SVG shown through an <img> cannot run scripts or load anything from the network, so it is drawn that way.
 * Its size comes from the viewBox (these covers have no width or height of their own).
 */
async function decodeSvgCover(blob) {
  const text = await blob.text();
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
  const width = Number(box?.[1]);
  const height = Number(box?.[2]);
  if (!(width > 0 && height > 0)) throw new Error('The SVG has no usable size.');
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width, height, close() {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeCover(blob) {
  try {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  } catch (error) {
    if (!/svg/i.test(blob.type)) throw error;
    return decodeSvgCover(blob);
  }
}

/** Downscales a cover image to a shelf-sized JPEG. Resolves null if the image cannot be decoded. */
export async function toCoverBlob(blob, width = 480) {
  try {
    const picture = await decodeCover(blob);
    const scale = Math.min(1, width / picture.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture.source, 0, 0, canvas.width, canvas.height);
    picture.close();
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
  } catch {
    return null;
  }
}
