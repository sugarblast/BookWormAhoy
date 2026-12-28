// Settings for sharing a book with a friend (see docs/DETAILS.md, "Sharing a book").
//
// How it works: two browsers talk to each other directly (WebRTC). The free public PeerJS service only
// introduces them ("signalling": a few small messages) and Google's public STUN server tells each side how it
// looks from the internet. The book itself never goes through a server of ours, or through any relay.

/** The largest book that can be shared. Ebooks are small; this also keeps a phone's memory safe. */
export const MAX_SHARE_BYTES = 25 * 1024 * 1024;

/** Memos travel as one small JSON file next to the book. */
export const MAX_MEMO_BYTES = 2 * 1024 * 1024;
export const MAX_MEMOS = 2000;

/** The book is read and sent in slices of this size (well under the 256 KB every browser accepts). */
export const CHUNK_BYTES = 64 * 1024;

/** Sending pauses while this much is waiting in the data channel, and carries on once it has drained to LOW_WATER. */
export const HIGH_WATER = 8 * 1024 * 1024;
export const LOW_WATER = 1024 * 1024;

export const PROTOCOL = 1;

/** Giving up: no direct connection in this long, or nothing moved for this long during a transfer. */
export const CONNECT_TIMEOUT_MS = 30_000;
export const STALL_MS = 25_000;

/**
 * Only Google's public STUN server is used. PeerJS's own default also lists a free relay (TURN) server, which
 * would pass the (encrypted) book through a third party when a direct connection is impossible. That is left
 * out on purpose so that "the book goes straight from one browser to the other" stays true. The cost: on some
 * networks (mobile data, strict Wi-Fi) two devices cannot reach each other, and Bookworm says so. To allow
 * the relay, remove the `config` option in peer.js and update privacy.html to say so.
 */
export const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

/** Share links look like  <site>#/receive/bw-xxxxxxxxxxxxxxxxxxxx  (20 random letters and digits). */
export const LINK_PREFIX = 'bw-';
export const LINK_ID = /^bw-[a-z2-7]{20}$/;
export const shareLink = (id) => `${location.href.split('#')[0]}#/receive/${id}`;
