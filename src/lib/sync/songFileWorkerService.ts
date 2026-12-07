/**
 * Pure worker service and message protocol for compressing and decompressing song files off the
 * main thread. Kept separate from the dedicated worker entrypoint (./songFile.worker.ts) so unit
 * tests can exercise the service directly without touching worker globals.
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
  /**
   * The worker's first message, once its listener is attached: the client holds outbound requests
   * until this arrives.
   */
  | { readonly type: 'ready' }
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
  readonly response: Exclude<SongFileWorkerResponse, { readonly type: 'ready' }>;
  readonly transfer?: Transferable[];
}

/** Handles one worker request; exported so tests can exercise the protocol directly. */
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

/** The part of a dedicated worker's global scope the service uses. */
export interface SongFileWorkerScope {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<SongFileWorkerRequest>) => void
  ): void;
  postMessage(message: SongFileWorkerResponse, transfer?: Transferable[]): void;
}

/** Runs the service in a dedicated worker's global scope and announces readiness. */
export function startSongFileWorker(scope: SongFileWorkerScope): void {
  scope.addEventListener('message', (event) => {
    const request = event.data;
    if (!request || typeof request !== 'object') return;
    if (request.kind !== 'encode' && request.kind !== 'decode') return;
    const { response, transfer } = handleSongFileMessage(request);
    if (transfer !== undefined) scope.postMessage(response, transfer);
    else scope.postMessage(response);
  });
  scope.postMessage({ type: 'ready' });
}
