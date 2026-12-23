/**
 * Runs song-file gzip compression and decompression in a lazy, reusable Web Worker so large
 * songs do not block the main thread. Follows the ready-handshake, silence-watchdog, and
 * recoverable-worker lifecycle: a worker that errors or falls silent falls back synchronously for
 * in-flight calls and is replaced on the next request. Where Web Workers are unavailable (SSR,
 * tests), calls run directly on the calling thread.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { decodeSongFile, encodeSongFile } from './songFile';
import SongFileWorker from './songFile.worker?worker';
import type { SongFileWorkerRequest, SongFileWorkerResponse } from './songFileWorkerService';

/** How long a worker with requests in flight may stay silent before being treated as dead. */
export const SONG_FILE_WORKER_SILENCE_MS = 30_000;

/** How long an idle worker stays warm before being terminated to free memory. */
export const SONG_FILE_WORKER_IDLE_MS = 60_000;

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

export interface SongFileCodecOptions {
  readonly idleMs?: number;
  readonly silenceMs?: number;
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

interface WorkerState {
  readonly worker: SongFileWorkerLike;
  /** Whether the worker has announced its listener; until then requests are held in order. */
  ready: boolean;
  readonly held: SongFileWorkerRequest[];
}

export function createSongFileCodec(
  createWorker: () => SongFileWorkerLike | null,
  options: SongFileCodecOptions = {}
): SongFileCodec {
  const idleMs = options.idleMs ?? SONG_FILE_WORKER_IDLE_MS;
  const silenceMs = options.silenceMs ?? SONG_FILE_WORKER_SILENCE_MS;

  let state: WorkerState | null = null;
  let nextId = 1;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Map<number, PendingEntry>();

  function clearTimers(): void {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function resolveFallback(entry: PendingEntry): void {
    if (entry.kind === 'encode') entry.resolve(entry.fallback());
    else entry.resolve(entry.fallback());
  }

  /**
   * The worker said something or was given work: arm the silence watchdog while requests wait,
   * and arm the idle timer once nothing is in flight.
   */
  function heard(): void {
    clearTimers();
    const active = state;
    if (active === null) return;
    if (pending.size > 0) {
      if (silenceMs > 0) {
        watchdogTimer = setTimeout(() => {
          watchdogTimer = null;
          failAndReset(active);
        }, silenceMs);
      }
    } else if (idleMs > 0) {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        end(active);
      }, idleMs);
    }
  }

  /** Ends a worker so the next request starts a fresh one. */
  function end(target: WorkerState): void {
    if (state !== target) return;
    clearTimers();
    state = null;
    target.worker.terminate();
  }

  /** Terminates a failed or silent worker and resolves every waiting request synchronously. */
  function failAndReset(target: WorkerState): void {
    if (state !== target) return;
    end(target);
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) resolveFallback(entry);
  }

  function postToWorker(target: WorkerState, request: SongFileWorkerRequest): void {
    try {
      // Structured-cloned rather than transferred so callers that retain `bytes` (e.g. kept.ts)
      // never see a detached buffer.
      target.worker.postMessage(request);
    } catch {
      // Non-cloneable input (e.g. a reactive proxy) or closed worker: fall back per call without
      // tearing down a healthy worker.
      const entry = pending.get(request.id);
      if (entry === undefined) return;
      pending.delete(request.id);
      resolveFallback(entry);
    }
  }

  function ensureWorker(): WorkerState | null {
    if (state !== null) return state;
    let created: SongFileWorkerLike | null;
    try {
      created = createWorker();
    } catch {
      return null;
    }
    if (created === null) return null;

    const next: WorkerState = { worker: created, ready: false, held: [] };
    state = next;

    created.addEventListener('message', (event) => {
      if (state !== next) return;
      const data = event.data;
      if ('type' in data) {
        if (data.type === 'ready' && !next.ready) {
          next.ready = true;
          for (const queued of next.held.splice(0)) {
            if (state !== next) return;
            if (pending.has(queued.id)) postToWorker(next, queued);
          }
          heard();
        }
        return;
      }
      const entry = pending.get(data.id);
      if (entry === undefined) return;
      pending.delete(data.id);
      if (entry.kind === 'encode') {
        entry.resolve(data.ok && data.kind === 'encode' ? data.bytes : entry.fallback());
      } else {
        entry.resolve(data.ok && data.kind === 'decode' ? data.song : entry.fallback());
      }
      heard();
    });
    // A worker that fails to load or dies answers nothing: fall back for waiting requests and let
    // the next call start a fresh worker.
    created.addEventListener('error', () => failAndReset(next));
    created.addEventListener('messageerror', () => failAndReset(next));

    return next;
  }

  function enqueue(request: SongFileWorkerRequest, entry: PendingEntry): void {
    const active = ensureWorker();
    if (active === null) {
      resolveFallback(entry);
      return;
    }
    pending.set(request.id, entry);
    if (active.ready) postToWorker(active, request);
    else active.held.push(request);
    heard();
  }

  function encode(song: SerializedSong): Promise<Uint8Array<ArrayBuffer>> {
    return new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
      const id = nextId++;
      enqueue(
        { id, kind: 'encode', song },
        { kind: 'encode', resolve, fallback: () => encodeSongFile(song) }
      );
    });
  }

  function decode(bytes: Uint8Array, songId: string): Promise<SerializedSong | null> {
    return new Promise<SerializedSong | null>((resolve) => {
      const id = nextId++;
      enqueue(
        { id, kind: 'decode', bytes, songId },
        { kind: 'decode', resolve, fallback: () => decodeSongFile(bytes, songId) }
      );
    });
  }

  function dispose(): void {
    if (state !== null) end(state);
    else clearTimers();
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) resolveFallback(entry);
  }

  return { encode, decode, dispose };
}

const defaultCodec = createSongFileCodec(() => {
  if (typeof Worker === 'undefined') return null;
  return new SongFileWorker();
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
