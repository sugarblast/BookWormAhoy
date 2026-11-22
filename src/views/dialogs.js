// In-app replacements for the browser's own confirm() and prompt() boxes.
//
//   confirmDialog({ title, subject, lines, confirmLabel, cancelLabel, danger }) -> Promise<boolean>
//   promptDialog({ title, label, value, confirmLabel, validate })               -> Promise<string | null>
//
// Both are native <dialog> windows in the same style as the rest of the app. They close with Escape, the
// Cancel button, a click on the dimmed backdrop, or when the screen changes (then the answer is "no").
// Text passed in is always inserted as text, never as HTML (book titles and folder names are user data).

import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

let serial = 0;

function shell(key, title, content) {
  const id = `${key}-${++serial}`;
  const dialog = h('dialog', { class: 'sheet sheet-narrow', 'aria-labelledby': `${id}-title`, 'data-dialog': key });
  dialog.append(h('h2', { id: `${id}-title`, class: 'mb-3 font-display text-xl font-semibold tracking-tight' }, title), ...content);
  return { dialog, id };
}

/** Shows `dialog`, resolves with `answer()` once it closes by any route. */
function openAndWait(dialog, answer) {
  return new Promise((resolve) => {
    // A click on the dimmed backdrop closes the window. Clicks on the window's own padding also report the
    // dialog as their target, so the position is checked too.
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside) dialog.close();
    });
    const leave = () => dialog.close(); // going to another screen must not leave the question behind
    window.addEventListener('hashchange', leave);
    dialog.addEventListener('close', () => {
      window.removeEventListener('hashchange', leave);
      const result = answer();
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * A yes / no question. `subject` is the thing it is about (a book's title, a folder's name) and is shown in its
 * own box; `lines` are plain sentences under it. Cancel has the focus when the answer is destructive, so a quick
 * Enter never deletes anything.
 */
export function confirmDialog({ title, subject = '', lines = [], confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false }) {
  let yes = false;
  const cancel = h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'confirm-no', onclick: () => dialog.close() }, cancelLabel);
  const confirm = h(
    'button',
    {
      class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
      type: 'button',
      'data-action': 'confirm-yes',
      onclick: () => {
        yes = true;
        dialog.close();
      },
    },
    danger ? icon('trash', 'size-4') : null,
    confirmLabel,
  );
  const { dialog, id } = shell('confirm', title, []);
  dialog.append(
    h(
      'div',
      { id: `${id}-body` },
      subject ? h('p', { class: 'confirm-subject', 'data-confirm': 'subject' }, subject) : null,
      ...lines.filter(Boolean).map((line) => h('p', { class: 'confirm-line', 'data-confirm': 'line' }, line)),
    ),
    h('div', { class: 'mt-5 flex flex-wrap justify-end gap-2' }, cancel, confirm),
  );
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-describedby', `${id}-body`);
  const opened = openAndWait(dialog, () => yes);
  (danger ? cancel : confirm).focus();
  return opened;
}

/**
 * Asks for one line of text (a folder's name). `validate(value)` returns a message when the text is not
 * acceptable, or an empty string. Resolves with the text, or null when cancelled.
 */
export function promptDialog({ title, label, value = '', confirmLabel = 'Save', maxLength = 60, validate = () => '' }) {
  let answer = null;
  const error = h('p', { class: 'share-error mt-3', role: 'alert', hidden: true, 'data-prompt': 'error' });
  const input = h('input', {
    class: 'field w-full',
    type: 'text',
    value,
    maxlength: maxLength,
    autocomplete: 'off',
    spellcheck: 'false',
    enterkeyhint: 'done',
    'aria-label': label,
    'data-prompt': 'input',
  });
  const problem = () => validate(input.value);
  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
  };
  input.addEventListener('input', () => showError(''));

  const form = h(
    'form',
    {
      onsubmit: (event) => {
        event.preventDefault();
        const message = problem();
        if (message) {
          showError(message);
          input.focus();
          return;
        }
        answer = input.value;
        dialog.close();
      },
    },
    h('label', { class: 'mb-1.5 block text-sm text-muted' }, label),
    input,
    error,
    h(
      'div',
      { class: 'mt-5 flex flex-wrap justify-end gap-2' },
      h('button', { class: 'btn btn-quiet', type: 'button', 'data-action': 'prompt-cancel', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { class: 'btn btn-primary', type: 'submit', 'data-action': 'prompt-ok' }, confirmLabel),
    ),
  );
  const { dialog } = shell('prompt', title, [form]);
  const opened = openAndWait(dialog, () => answer);
  input.focus();
  input.select();
  return opened;
}
