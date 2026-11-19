// "Donations" window, opened from the shelf footer, next to "Dev info".
//
// Bookworm is free; this is only a place to say thanks. PayPal and Venmo are plain links that open in a
// new tab, and the Zelle code is a picture served from this site (public/zelle-qr.png), so nothing is
// contacted until someone clicks a link. Bookworm never sees or stores any payment details.
// To change an address, edit DONATE below (and replace public/zelle-qr.png for Zelle).

import { h } from '../lib/dom.js';
import { linkCard, openInfoDialog } from './infoDialog.js';

const DONATE = {
  paypal: { id: 'paypal', label: 'PayPal', handle: 'paypal.me/SammanRegmi', url: 'https://paypal.me/SammanRegmi', icon: 'wallet' },
  venmo: { id: 'venmo', label: 'Venmo', handle: '@Samman-Regmi', url: 'https://venmo.com/u/Samman-Regmi', icon: 'wallet' },
  zelleImage: `${import.meta.env.BASE_URL}zelle-qr.png`,
};

export function openDonateDialog() {
  return openInfoDialog({
    key: 'donations',
    title: 'Donations',
    content: [
      h('p', { class: 'mb-4 text-muted' }, 'Bookworm is free to use. If you would like to help keep it going, you can chip in with any of these. It is entirely optional, and thank you.'),
      h(
        'div',
        { class: 'grid gap-3' },
        linkCard(DONATE.paypal),
        h(
          'figure',
          { class: 'zelle-card', 'data-link': 'zelle' },
          h('img', { class: 'zelle-qr', src: DONATE.zelleImage, alt: 'Zelle QR code', width: 505, height: 628, decoding: 'async' }),
          h('figcaption', { class: 'mt-3 text-center text-sm text-muted' }, 'Zelle: scan this code with your bank’s app.'),
        ),
        linkCard(DONATE.venmo),
      ),
    ],
  });
}
