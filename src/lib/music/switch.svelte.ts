/**
 * THE SWITCH for accounts, sync and the Song Library: whether any of it runs, as musicSourceOf and
 * startMusic below decide it. It is off when no music service is configured (MUSIC_SERVICE_ORIGIN
 * is '' in every build today) and the demo is not chosen in development: then nothing of it is
 * loaded, started or fetched, and the App behaves as it did before. A page or component that would
 * show any of it asks `music.on` first, and importing this file costs no more than the answer:
 * what runs when it is on (./start.ts) is loaded behind a dynamic import.
 */
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import type { MusicAppService } from './service';
import { demoChosen } from './demoChoice';

export type MusicSource = 'service' | 'demo' | null;

export interface SwitchInputs {
  readonly origin: string;
  readonly development: boolean;
  /** Whether the demo is chosen: asked only in development with no service configured. */
  readonly demo: () => boolean;
  /** The address the App opened at, read once the switch is on; the browser's when left out. */
  readonly address?: () => URL;
  /** Puts an address in the place of the one the App opened at, without a navigation. */
  readonly replaceAddress?: (address: URL) => void;
}

const BROWSER: SwitchInputs = {
  origin: MUSIC_SERVICE_ORIGIN,
  development: import.meta.env.DEV,
  demo: demoChosen,
};

/** Where accounts, sync and the Song Library talk to, or null when they are off. */
export function musicSourceOf(inputs: SwitchInputs): MusicSource {
  if (inputs.origin !== '') return 'service';
  if (!inputs.development) return null;
  return inputs.demo() ? 'demo' : null;
}

class MusicSwitch {
  /** The service the App talks to; null while all of it is off. */
  service: MusicAppService | null = $state.raw(null);

  get on(): boolean {
    return this.service !== null;
  }
}

export const music = new MusicSwitch();

/** Counts the starts and stops: a start that sees a later one gives up. */
let runs = 0;
let stopRunning: (() => void) | null = null;

/**
 * Starts accounts and sync when the switch is on, and answers whether it did: called when the App
 * opens. With the switch off it returns before anything is loaded, read or fetched; stopped before
 * it is done, it starts nothing more.
 */
export async function startMusic(inputs: SwitchInputs = BROWSER): Promise<boolean> {
  const source = musicSourceOf(inputs);
  if (source === null) return false;
  stopMusic();
  const run = runs;
  const stopped = () => run !== runs;
  const { startRunning } = await import('./start');
  if (stopped()) return false;
  return startRunning(source, inputs, {
    stopped,
    started(service, stop) {
      music.service = service;
      stopRunning = stop;
    },
  });
}

export function stopMusic(): void {
  runs += 1;
  stopRunning?.();
  stopRunning = null;
  music.service = null;
}
