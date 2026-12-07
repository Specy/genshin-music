/**
 * Dedicated Web Worker for compressing and decompressing song files off the main thread.
 * Kept DOM-free and rune-free so Vite bundles it cleanly as a standalone module worker.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { decodeSongFile, encodeSongFile } from './songFile';

export type SongFileWorkerRequest =
  | { readonly id: number; readonly kind: 'encode'; readonly song: SerializedSong }
  | {
      readonly id: number;
      readonly kind: 'decode';
      readonly bytes: Uint8Array;
      readonly songId: string;
    };

export type SongFileWorkerResponse =
  | {
      readonly id: number;
      readonly kind: 'encode';
      readonly ok: true;
      readonly bytes: Uint8Array<ArrayBuffer>;
    }
  | {
      readonly id: number;
      readonly kind: 'decode';
      readonly ok: true;
      readonly song: SerializedSong | null;
    }
  | { readonly id: number; readonly kind: 'encode' | 'decode'; readonly ok: false };

export interface SongFileWorkerResult {
  readonly response: SongFileWorkerResponse;
  readonly transfer?: Transferable[];
}

/** Handles one worker request; exported so unit tests can exercise the protocol directly. */
export function handleSongFileMessage(request: SongFileWorkerRequest): SongFileWorkerResult {
  try {
    if (request.kind === 'encode') {
      const bytes = encodeSongFile(request.song);
      return {
        response: { id: request.id, kind: 'encode', ok: true, bytes },
        transfer: [bytes.buffer],
      };
    }
    const song = decodeSongFile(request.bytes, request.songId);
    return {
      response: { id: request.id, kind: 'decode', ok: true, song },
    };
  } catch {
    return {
      response: { id: request.id, kind: request.kind, ok: false },
    };
  }
}

interface WorkerPort {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<SongFileWorkerRequest>) => void
  ): void;
  postMessage(message: SongFileWorkerResponse, transfer?: Transferable[]): void;
}

// Guard so importing `handleSongFileMessage` in Node/jsdom tests does not attach a listener to globalThis.
if (
  typeof globalThis !== 'undefined' &&
  typeof (globalThis as { document?: unknown }).document === 'undefined' &&
  typeof globalThis.addEventListener === 'function' &&
  typeof globalThis.postMessage === 'function'
) {
  const port = globalThis as unknown as WorkerPort;
  port.addEventListener('message', (event) => {
    const { response, transfer } = handleSongFileMessage(event.data);
    if (transfer !== undefined) port.postMessage(response, transfer);
    else port.postMessage(response);
  });
}
