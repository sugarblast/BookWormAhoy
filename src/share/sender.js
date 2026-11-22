// The sending side of a share: one book, one link, one approval.
//
//   const sender = createSender({ blob, name, mimeType, memos: { bytes, count } | null, onChange })
//   sender.start()   makes the link (contacts the PeerJS service)
//   sender.allow()   the person agreed to send to whoever just opened the link
//   sender.deny()    they did not
//   sender.cancel()  stop (also ends the link)
//
// onChange gets { phase, link, agent, sent, total, speed, message, confirmed }, where phase is
//   'idle' | 'starting' | 'waiting' (link ready) | 'asking' (someone opened it: allow or deny?)
//   | 'sending' | 'done' | 'failed' | 'ended' (cancelled or denied)
//
// A link works for one approved transfer. Before approval a second visitor is told it is busy (and a visitor
// who leaves without an answer frees the link again); after approval, or when the sender stops, the link is dead.

import { CHUNK_BYTES, HIGH_WATER, LINK_PREFIX, LOW_WATER, PROTOCOL, STALL_MS, shareLink } from './config.js';
import { ShareError } from './errors.js';
import { closeAfterFlush, newId, openPeer, peerError } from './peer.js';
import { chunkCount, cleanLabel, frame, parse, sendJson, windowSpeed } from './wire.js';

const plain = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').slice(0, 200);

export function createSender({ blob, name, mimeType = '', memos = null, onChange }) {
  const memoBytes = memos && memos.count > 0 ? memos.bytes : null;
  const total = blob.size + (memoBytes?.length ?? 0);
  let state = { phase: 'idle', link: null, agent: null, sent: 0, total, speed: 0, message: '', confirmed: false };
  let peer = null;
  let conn = null;
  let over = false; // finished, one way or another
  let approved = false; // the person tapped Send (or Don't send): this link is used up
  let pumping = false;
  let finishing = false; // everything is sent; waiting to hear that it was saved
  let sentBytes = 0;
  let lastMove = 0;
  let ticker = null;
  let helloTimer = null;
  const samples = [];

  const set = (patch) => {
    state = { ...state, ...patch };
    onChange(state);
  };

  function end(phase, message = '', extra = {}) {
    if (over) return;
    over = true;
    clearInterval(ticker);
    clearTimeout(helloTimer);
    set({ phase, message, speed: 0, ...(phase === 'done' ? { sent: total } : {}), ...extra });
    const [c, p] = [conn, peer];
    conn = peer = null;
    closeAfterFlush(c, p);
  }

  async function start() {
    if (state.phase !== 'idle') return;
    set({ phase: 'starting' });
    let opened;
    try {
      opened = await openPeer(newId(LINK_PREFIX));
    } catch (error) {
      return end('failed', error.message);
    }
    if (over) {
      try {
        opened.destroy(); // stopped while it was still connecting
      } catch {
        /* already gone */
      }
      return;
    }
    peer = opened;
    peer.on('connection', onConnection);
    // Only a link that is still waiting needs the service; a transfer in progress runs directly between the two browsers.
    peer.on('disconnected', () => {
      if (state.phase === 'waiting') end('failed', 'The link stopped working because the connection to the PeerJS service dropped. Make a new link.');
    });
    peer.on('error', (error) => {
      if (state.phase === 'waiting') end('failed', peerError(error).message);
    });
    set({ phase: 'waiting', link: shareLink(peer.id) });
  }

  function onConnection(next) {
    if (over) {
      next.close();
      return;
    }
    if (conn || approved) {
      next.on('open', () => {
        try {
          sendJson(next, { type: 'busy' });
        } catch {
          /* it left already */
        }
        setTimeout(() => next.close(), 400);
      });
      return;
    }
    conn = next;
    helloTimer = setTimeout(() => {
      // Someone connected but never said hello: free the link for a real visitor.
      if (conn === next && state.phase === 'waiting') {
        conn = null;
        next.close();
      }
    }, 10_000);
    next.on('data', (data) => onData(next, data));
    next.on('close', () => onClose(next));
    next.on('error', () => onClose(next));
  }

  function onClose(closed) {
    if (closed !== conn || over) return;
    conn = null;
    clearTimeout(helloTimer);
    if (state.phase === 'asking') {
      set({ phase: 'waiting', agent: null, message: 'Your friend left before you answered. The link still works.' });
    } else if (state.phase === 'sending') {
      end('failed', 'The connection dropped before the book arrived. Make a new link to try again.');
    }
  }

  function onData(from, data) {
    if (from !== conn || over) return;
    const message = parse(data)?.json;
    if (!message) return;
    switch (message.type) {
      case 'hello':
        if (state.phase !== 'waiting') return;
        clearTimeout(helloTimer);
        set({ phase: 'asking', agent: cleanLabel(message.agent), message: '' });
        break;
      case 'ready':
        if (state.phase === 'sending') pump();
        break;
      case 'reject':
        end('failed', `Your friend's Bookworm cannot take this book: ${plain(message.reason) || 'no reason given'}`);
        break;
      case 'stored':
        if (state.phase === 'sending' && finishing) end('done', '', { confirmed: true });
        break;
      case 'failed':
        end('failed', `The book arrived, but your friend's Bookworm could not save it: ${plain(message.reason) || 'no reason given'}`);
        break;
      case 'cancel':
        end('ended', 'Your friend cancelled the transfer.');
        break;
    }
  }

  function allow() {
    if (state.phase !== 'asking' || !conn) return;
    approved = true;
    lastMove = performance.now();
    set({ phase: 'sending', sent: 0, speed: 0, message: '' });
    ticker = setInterval(tick, 250);
    sendJson(conn, { type: 'metadata', v: PROTOCOL, name, size: blob.size, mimeType, totalChunks: chunkCount(blob.size), memos: memoBytes ? memos.count : 0, memoBytes: memoBytes?.length ?? 0 });
  }

  function deny() {
    if (state.phase !== 'asking' || !conn) return;
    approved = true;
    try {
      sendJson(conn, { type: 'denied' });
    } catch {
      /* it left already */
    }
    end('ended', 'You did not send it. The link no longer works.');
  }

  function cancel() {
    if (over) return;
    try {
      if (conn?.open) sendJson(conn, { type: 'cancel' });
    } catch {
      /* it left already */
    }
    end('ended', 'Sharing stopped. The link no longer works.');
  }

  /** Progress and speed twice a second, and giving up when nothing has moved for too long. */
  function tick() {
    const channel = conn?.dataChannel;
    if (over || !channel) return;
    const now = performance.now();
    // What has been handed to the network and left the queue is as close to "arrived" as the sender can know.
    const delivered = Math.max(state.sent, sentBytes - channel.bufferedAmount);
    if (delivered > state.sent) lastMove = now;
    if (finishing) {
      if (now - lastMove > 30_000) end('done', 'The book was sent, but your friend’s Bookworm did not confirm that it was saved.', { confirmed: false });
    } else if (now - lastMove > STALL_MS) {
      end('failed', 'The transfer stalled, so it was stopped. Keep this tab open on both devices and make a new link to try again.');
      return;
    }
    set({ sent: delivered, speed: windowSpeed(samples, now, delivered) });
  }

  /** Resolves when the data channel has room. Over HIGH_WATER it waits for the channel's own "buffered amount low" signal. */
  function room() {
    return new Promise((resolve, reject) => {
      const channel = conn?.dataChannel;
      if (over || !channel) return reject(new ShareError('closed', 'The connection closed.'));
      if (channel.bufferedAmount <= HIGH_WATER) return resolve();
      let poll = null;
      const settle = (fn, value) => {
        clearInterval(poll);
        channel.removeEventListener('bufferedamountlow', onLow);
        fn(value);
      };
      const onLow = () => settle(resolve);
      channel.addEventListener('bufferedamountlow', onLow);
      poll = setInterval(() => {
        // Belt and braces, in case a browser never sends the event.
        if (over || conn?.dataChannel !== channel) settle(reject, new ShareError('closed', 'The connection closed.'));
        else if (channel.bufferedAmount <= LOW_WATER) settle(resolve);
      }, 250);
    });
  }

  /** Reads the book in slices and sends each one, pausing whenever the channel is backed up. */
  async function pump() {
    if (pumping || over) return;
    pumping = true;
    try {
      conn.dataChannel.bufferedAmountLowThreshold = LOW_WATER;
      let index = 0;
      for (let at = 0; at < blob.size; at += CHUNK_BYTES) {
        await room();
        if (over) return;
        const bytes = await blob.slice(at, Math.min(blob.size, at + CHUNK_BYTES)).arrayBuffer();
        if (over) return;
        conn.send(frame(index++, bytes));
        sentBytes += bytes.byteLength;
      }
      if (memoBytes) {
        await room();
        if (over) return;
        sendJson(conn, { type: 'memos-begin', size: memoBytes.length, totalChunks: chunkCount(memoBytes.length) });
        index = 0;
        for (let at = 0; at < memoBytes.length; at += CHUNK_BYTES) {
          await room();
          if (over) return;
          const piece = memoBytes.slice(at, Math.min(memoBytes.length, at + CHUNK_BYTES));
          conn.send(frame(index++, piece.buffer));
          sentBytes += piece.length;
        }
      }
      if (over) return;
      finishing = true;
      lastMove = performance.now();
      sendJson(conn, { type: 'complete' });
    } catch (error) {
      end('failed', error instanceof ShareError ? 'The connection dropped before the book arrived. Make a new link to try again.' : 'Something went wrong while sending. Make a new link to try again.');
    }
  }

  return {
    start,
    allow,
    deny,
    cancel,
    get state() {
      return state;
    },
  };
}
