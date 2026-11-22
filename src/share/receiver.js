// The receiving side: connects to a link, waits for the sender's approval, takes in the book and hands it on.
//
//   const receiver = createReceiver({ peerId, accept(meta), store({ name, size, blob, memoBytes }), onChange })
//   receiver.start()   connects (contacts the PeerJS service); call it when the person taps Receive
//   receiver.cancel()
//
// accept() may throw an Error whose message says why the book cannot be taken (then the sender is told and
// nothing is transferred). store() saves the finished book and returns whatever the screen wants to show.
// onChange gets { phase, meta, received, total, speed, message, result }, where phase is
//   'ready' | 'connecting' | 'waiting' (for the sender to approve) | 'receiving' | 'saving'
//   | 'done' | 'declined' | 'failed' | 'ended' (cancelled)
//
// Everything the other side sends is treated as untrusted: sizes are checked against what it announced and
// against the limit, chunk numbers must arrive in order, and nothing is saved unless it all adds up.

import { CONNECT_TIMEOUT_MS, PROTOCOL, STALL_MS } from './config.js';
import { closeAfterFlush, connectFailed, newId, openPeer, peerError } from './peer.js';
import { chunkCount, deviceLabel, parse, readMetadata, sendJson, windowSpeed } from './wire.js';

function join(parts, length) {
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

export function createReceiver({ peerId, accept, store, onChange }) {
  let state = { phase: 'ready', meta: null, received: 0, total: 0, speed: 0, message: '', result: null };
  let peer = null;
  let conn = null;
  let over = false;
  // hello (waiting for the book's details) > accepting > file > after-file > memos > after-memos > saving
  let stage = 'hello';
  let meta = null;
  const parts = [];
  const memoParts = [];
  let nextIndex = 0;
  let fileGot = 0;
  let memoGot = 0;
  let lastMove = 0;
  let connectTimer = null;
  let ticker = null;
  const samples = [];

  const set = (patch) => {
    state = { ...state, ...patch };
    onChange(state);
  };
  const tell = (message) => {
    try {
      if (conn?.open) sendJson(conn, message);
    } catch {
      /* it left already */
    }
  };

  function end(phase, message = '', extra = {}) {
    if (over) return;
    over = true;
    clearTimeout(connectTimer);
    clearInterval(ticker);
    parts.length = memoParts.length = 0;
    set({ phase, message, speed: 0, ...extra });
    const [c, p] = [conn, peer];
    conn = peer = null;
    closeAfterFlush(c, p);
  }

  /** The other side broke the rules (or the data does not add up): tell it, save nothing. */
  function bad(message = 'The other device sent something Bookworm did not expect, so nothing was saved.') {
    tell({ type: 'failed', reason: 'protocol' });
    end('failed', message);
  }

  async function start() {
    if (state.phase !== 'ready') return;
    set({ phase: 'connecting' });
    let opened;
    try {
      opened = await openPeer(newId('bwr-'));
    } catch (error) {
      return end('failed', error.message);
    }
    if (over) {
      try {
        opened.destroy();
      } catch {
        /* already gone */
      }
      return;
    }
    peer = opened;
    // Once connected the service is no longer needed, so only a failure while connecting matters.
    peer.on('error', (error) => {
      if (state.phase === 'connecting') end('failed', peerError(error).message);
    });
    const next = peer.connect(peerId, { serialization: 'raw', reliable: true, label: 'bookworm-share' });
    if (!next) return end('failed', connectFailed().message);
    conn = next;
    connectTimer = setTimeout(() => end('failed', connectFailed().message), CONNECT_TIMEOUT_MS);
    next.on('open', () => {
      clearTimeout(connectTimer);
      sendJson(next, { type: 'hello', v: PROTOCOL, agent: deviceLabel() });
      lastMove = performance.now();
      ticker = setInterval(tick, 250);
      set({ phase: 'waiting' });
    });
    next.on('data', onData);
    next.on('close', onClose);
    next.on('error', (error) => end('failed', peerError(error).message));
  }

  function onClose() {
    if (over || stage === 'saving') return; // a book that is already complete is still saved
    end('failed', state.phase === 'receiving' ? 'The connection dropped before the whole book arrived, so nothing was saved. Ask your friend for a new link.' : 'The connection closed. Your friend may have closed their window. Ask them for a new link.');
  }

  function onData(data) {
    if (over) return;
    const packet = parse(data);
    if (!packet) return bad();
    if (packet.json) onMessage(packet.json);
    else onChunk(packet.chunk);
  }

  function onMessage(message) {
    switch (message.type) {
      case 'busy':
        return end('failed', 'Someone else is already using this link, or it was already used. Ask your friend for a new one.');
      case 'denied':
        return end('declined', 'Your friend chose not to send the book.');
      case 'cancel':
        return end('failed', 'Your friend stopped sharing before the book arrived. Nothing was saved.');
      case 'metadata':
        return offer(message);
      case 'memos-begin':
        if (stage !== 'after-file' || !meta.memoBytes || message.size !== meta.memoBytes || message.totalChunks !== chunkCount(message.size)) return bad();
        stage = 'memos';
        nextIndex = 0;
        return undefined;
      case 'complete':
        return finish();
      default:
        return bad();
    }
  }

  async function offer(message) {
    if (stage !== 'hello' || state.phase !== 'waiting') return bad();
    const read = readMetadata(message);
    if (read.error) {
      tell({ type: 'reject', reason: read.error });
      return end('failed', read.error);
    }
    stage = 'accepting';
    try {
      await accept(read);
    } catch (error) {
      const reason = error?.message || 'This book cannot be added.';
      tell({ type: 'reject', reason: error?.forSender || reason });
      return end('failed', reason);
    }
    if (over) return undefined;
    meta = read;
    stage = 'file';
    nextIndex = 0;
    lastMove = performance.now();
    set({ phase: 'receiving', meta, received: 0, total: meta.size + meta.memoBytes, speed: 0 });
    tell({ type: 'ready' });
    return undefined;
  }

  function onChunk({ index, bytes }) {
    if (stage !== 'file' && stage !== 'memos') return bad();
    if (index !== nextIndex) return bad('Some of the book arrived out of order, so nothing was saved.');
    nextIndex++;
    lastMove = performance.now();
    if (stage === 'file') {
      fileGot += bytes.byteLength;
      if (fileGot > meta.size) return bad('More data arrived than your friend announced, so nothing was saved.');
      parts.push(bytes);
      if (fileGot === meta.size) stage = 'after-file';
    } else {
      memoGot += bytes.byteLength;
      if (memoGot > meta.memoBytes) return bad('More data arrived than your friend announced, so nothing was saved.');
      memoParts.push(bytes);
      if (memoGot === meta.memoBytes) stage = 'after-memos';
    }
    return undefined;
  }

  async function finish() {
    const complete = (stage === 'after-file' && meta.memoBytes === 0) || stage === 'after-memos';
    if (!complete) return bad('The transfer ended early, so nothing was saved.');
    stage = 'saving';
    clearInterval(ticker);
    set({ phase: 'saving', received: meta.size + meta.memoBytes, speed: 0 });
    const blob = new Blob(parts, { type: meta.mimeType });
    const memoBytes = meta.memoBytes ? join(memoParts, meta.memoBytes) : null;
    let result;
    try {
      result = await store({ name: meta.name, size: blob.size, blob, memoBytes });
    } catch (error) {
      const reason = error?.stage === 'format' || error?.name === 'StorageFullError' ? error.message : 'Your browser could not store the book. It may be out of space.';
      tell({ type: 'failed', reason });
      return end('failed', reason);
    }
    tell({ type: 'stored' });
    end('done', '', { result });
    return undefined;
  }

  function tick() {
    if (over || (stage !== 'file' && stage !== 'after-file' && stage !== 'memos' && stage !== 'after-memos')) return;
    const now = performance.now();
    if (now - lastMove > STALL_MS) {
      tell({ type: 'cancel' });
      return end('failed', 'Nothing arrived for a while, so the transfer stopped and nothing was saved. Ask your friend for a new link.');
    }
    const received = fileGot + memoGot;
    set({ received, speed: windowSpeed(samples, now, received) });
    return undefined;
  }

  function cancel() {
    if (over) return;
    tell({ type: 'cancel' });
    end('ended', 'Cancelled. Nothing was saved.');
  }

  return {
    start,
    cancel,
    get state() {
      return state;
    },
  };
}
