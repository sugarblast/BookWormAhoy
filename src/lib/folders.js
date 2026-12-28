// Folders: a way to group books on the shelf. Organising only; nothing here is shared or sent anywhere.
//
// Everything is one small record in the `meta` store of the browser's IndexedDB:
//   { id: 'folders', folders: [{ id, name, createdAt }], placed: { [bookId]: folderId } }
// A book is in at most one folder, and folders do not nest. A book that is not in `placed` (or whose folder no
// longer exists) is on the main shelf. The helpers below are plain functions over that object so they are easy to
// test; library.js keeps the current object and calls `save` after each change.

import { db } from './db.js';

export const MAX_FOLDER_NAME = 60;
export const MAX_FOLDERS = 200;
export const FOLDER_ID = /^[A-Za-z0-9-]{1,64}$/;

const KEY = 'folders';
// Control characters and the invisible direction marks that can make a name read differently from what it is.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

export const emptyFolders = () => ({ folders: [], placed: {} });

/** A name as it will be stored: invisible characters removed, spaces collapsed, trimmed, cut to the limit. */
export function cleanName(text) {
  return String(text ?? '')
    .replace(INVISIBLE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FOLDER_NAME)
    .trim();
}

const sameName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/** A sentence for the person when `text` cannot be used as a folder's name, or '' when it can. */
export function nameProblem(data, text, exceptId = null) {
  const name = cleanName(text);
  if (!name) return 'Give the folder a name.';
  if (data.folders.some((folder) => folder.id !== exceptId && sameName(folder.name, name))) return `You already have a folder called “${name}”.`;
  if (!exceptId && data.folders.length >= MAX_FOLDERS) return `That is the most folders Bookworm keeps (${MAX_FOLDERS}).`;
  return '';
}

export function newFolderId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Reads what was saved, keeping only what is well formed (the record could be from an older or damaged copy). */
export function tidy(raw) {
  const data = emptyFolders();
  if (!raw || typeof raw !== 'object') return data;
  const seen = new Set();
  for (const item of Array.isArray(raw.folders) ? raw.folders : []) {
    if (!item || typeof item.id !== 'string' || !FOLDER_ID.test(item.id) || seen.has(item.id)) continue;
    const name = cleanName(item.name);
    if (!name || data.folders.length >= MAX_FOLDERS) continue;
    seen.add(item.id);
    data.folders.push({ id: item.id, name, createdAt: Number(item.createdAt) || 0 });
  }
  if (raw.placed && typeof raw.placed === 'object') {
    for (const [bookId, folderId] of Object.entries(raw.placed)) {
      if (typeof folderId === 'string' && seen.has(folderId)) data.placed[bookId] = folderId;
    }
  }
  return data;
}

export async function loadFolders() {
  try {
    return tidy(await db.get('meta', KEY));
  } catch {
    return emptyFolders();
  }
}

export async function saveFolders(data) {
  await db.put('meta', { id: KEY, folders: data.folders, placed: data.placed });
}

export const findFolder = (data, id) => data.folders.find((folder) => folder.id === id) ?? null;
/** The folder with this name (ignoring capitals), or null. */
export const folderNamed = (data, text) => {
  const name = cleanName(text);
  return data.folders.find((folder) => sameName(folder.name, name)) ?? null;
};
/** The folder a book is in, or null for the main shelf. */
export const folderOf = (data, bookId) => findFolder(data, data.placed[bookId]);
/** Folders by name, A to Z. */
export const byName = (data) => [...data.folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

export function createFolder(data, text) {
  const folder = { id: newFolderId(), name: cleanName(text), createdAt: Date.now() };
  data.folders.push(folder);
  return folder;
}

export function renameFolder(data, id, text) {
  const folder = findFolder(data, id);
  if (folder) folder.name = cleanName(text);
  return folder;
}

/** Deleting a folder never deletes books: they go back to the main shelf. */
export function deleteFolder(data, id) {
  data.folders = data.folders.filter((folder) => folder.id !== id);
  for (const [bookId, folderId] of Object.entries(data.placed)) if (folderId === id) delete data.placed[bookId];
}

/** Puts a book in a folder, or on the main shelf when `folderId` is null. */
export function moveBook(data, bookId, folderId) {
  if (folderId && findFolder(data, folderId)) data.placed[bookId] = folderId;
  else delete data.placed[bookId];
}

export function forgetBook(data, bookId) {
  delete data.placed[bookId];
}
