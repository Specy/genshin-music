/**
 * Runs song-file gzip compression and decompression in a lazy, reusable Web Worker so large
 * songs do not block the main thread. Falls back cleanly to the synchronous helpers in ./songFile.ts
 * whenever Web Workers are unavailable (SSR, tests) or fail.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { decodeSongFile, encodeSongFile } from './songFile';
import type { SongFileWorkerRequest, SongFileWorkerResponse } from './songFile.worker';

/** How long an idle worker stays warm before being terminated to free memory. */
const IDLE_TERMINATE_MS = 60_000;

export interface SongFileWorkerLike {
  postMessage(message: SongFileWorkerRequest): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<SongFileWorkerResponse>) => void
  ): void;
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void;
  terminate(): void;
}

export interface SongFileCodec {
  encode(song: SerializedSong): Promise<Uint8Array<ArrayBuffer>>;
  decode(bytes: Uint8Array, id: string): Promise<SerializedSong | null>;
  dispose(): void;
}

type PendingEntry =
  | {
      readonly kind: 'encode';
      readonly resolve: (bytes: Uint8Array<ArrayBuffer>) => void;
      readonly fallback: () => Uint8Array<ArrayBuffer>;
    }
  | {
      readonly kind: 'decode';
      readonly resolve: (song: SerializedSong | null) => void;
      readonly fallback: () => SerializedSong | null;
    };

export function createSongFileCodec(
  createWorker: () => SongFileWorkerLike | null,
  idleMs = IDLE_TERMINATE_MS
): SongFileCodec {
  let worker: SongFileWorkerLike | null = null;
  let disabled = false;
  let nextId = 1;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Map<number, PendingEntry>();

  function clearIdle(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdle(): void {
    clearIdle();
    if (worker === null || pending.size > 0 || idleMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (pending.size === 0 && worker !== null) {
        worker.terminate();
        worker = null;
      }
    }, idleMs);
  }

  function failAllAndDisable(): void {
    clearIdle();
    const broken = worker;
    worker = null;
    disabled = true;
    broken?.terminate();
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) {
      if (entry.kind === 'encode') entry.resolve(entry.fallback());
      else entry.resolve(entry.fallback());
    }
  }

  function ensureWorker(): SongFileWorkerLike | null {
    if (disabled) return null;
    if (worker !== null) return worker;
    let created: SongFileWorkerLike | null;
    try {
      created = createWorker();
    } catch {
      disabled = true;
      return null;
    }
    if (created === null) {
      disabled = true;
      return null;
    }
    created.addEventListener('message', (event) => {
      const data = event.data;
      const entry = pending.get(data.id);
      if (entry === undefined) return;
      pending.delete(data.id);
      if (entry.kind === 'encode') {
        entry.resolve(data.ok && data.kind === 'encode' ? data.bytes : entry.fallback());
      } else {
        entry.resolve(data.ok && data.kind === 'decode' ? data.song : entry.fallback());
      }
      scheduleIdle();
    });
    created.addEventListener('error', failAllAndDisable);
    created.addEventListener('messageerror', failAllAndDisable);
    worker = created;
    return worker;
  }

  function encode(song: SerializedSong): Promise<Uint8Array<ArrayBuffer>> {
    const active = ensureWorker();
    if (active === null) return Promise.resolve(encodeSongFile(song));
    clearIdle();
    const id = nextId++;
    return new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
      pending.set(id, { kind: 'encode', resolve, fallback: () => encodeSongFile(song) });
      try {
        active.postMessage({ id, kind: 'encode', song });
      } catch {
        // Non-cloneable input (e.g. a reactive proxy) or closed worker: fall back without hanging.
        pending.delete(id);
        scheduleIdle();
        resolve(encodeSongFile(song));
      }
    });
  }

  function decode(bytes: Uint8Array, songId: string): Promise<SerializedSong | null> {
    const active = ensureWorker();
    if (active === null) return Promise.resolve(decodeSongFile(bytes, songId));
    clearIdle();
    const id = nextId++;
    return new Promise<SerializedSong | null>((resolve) => {
      pending.set(id, { kind: 'decode', resolve, fallback: () => decodeSongFile(bytes, songId) });
      try {
        // Structured-cloned rather than transferred so callers that retain `bytes` (e.g. kept.ts)
        // never see a detached buffer.
        active.postMessage({ id, kind: 'decode', bytes, songId });
      } catch {
        pending.delete(id);
        scheduleIdle();
        resolve(decodeSongFile(bytes, songId));
      }
    });
  }

  function dispose(): void {
    clearIdle();
    const active = worker;
    worker = null;
    active?.terminate();
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) {
      if (entry.kind === 'encode') entry.resolve(entry.fallback());
      else entry.resolve(entry.fallback());
    }
  }

  return { encode, decode, dispose };
}

const defaultCodec = createSongFileCodec(() => {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./songFile.worker.ts', import.meta.url), { type: 'module' });
});

/** Compresses a song file in a background Web Worker (falls back synchronously if unavailable). */
export function encodeSongFileInWorker(song: SerializedSong): Promise<Uint8Array<ArrayBuffer>> {
  return defaultCodec.encode(song);
}

/** Decompresses and validates a song file in a background Web Worker (falls back synchronously if unavailable). */
export function decodeSongFileInWorker(
  bytes: Uint8Array,
  id: string
): Promise<SerializedSong | null> {
  return defaultCodec.decode(bytes, id);
}
