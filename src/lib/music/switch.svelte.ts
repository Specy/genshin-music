/**
 * THE SWITCH for accounts, sync and the Song Library: whether any of it runs, as musicSourceOf and
 * startMusic below decide it. It is off when no music service is configured (MUSIC_SERVICE_ORIGIN
 * is '' in a build whose deploy sets none) and the demo is not chosen in development: then nothing
 * of it is loaded, started or fetched, and the App behaves as it did before. A page or component
 * that would show any of it asks `music.on` first (or musicComing, while the switch starts), and
 * importing this file costs no more than the answer:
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

/**
 * Whether this page load may turn the switch on, asked before the start ends: a page shows that it
 * is loading until then, and what it shows with the switch off once it is clear that it stays off.
 */
export function musicExpected(inputs: SwitchInputs = BROWSER): boolean {
  return typeof window !== 'undefined' && musicSourceOf(inputs) !== null;
}

/**
 * Whether a page of accounts or of the Song Library draws the shape of what it will show, as it does
 * until the start ends: in the browser while this page load may still turn the switch on, and always
 * where no browser draws it, on the server for a request and as the page is prerendered. Such a page
 * is there only in a build that can turn the switch on (src/lib/music/musicPagesBuilt.ts), and only the browser
 * knows whether it does: a "page not found" written into the page the server gives would be the
 * first thing everyone sees, until the browser takes the page over.
 */
export function musicStarting(inBrowser: boolean, inputs: SwitchInputs = BROWSER): boolean {
  return !music.on && !music.settled && (!inBrowser || musicExpected(inputs));
}

/**
 * Whether a part that every build has, such as the Player's Library tab, draws the shape of what
 * the switch will show rather than what the App showed before: until the start ends, in a build
 * that can turn the switch on. Unlike musicStarting it answers the same on the server, where a
 * build's music service is known from its address alone, so that a prerendered page has what the
 * browser will draw. The demo, chosen in the browser, is the one case the server cannot know.
 */
export function musicComing(inputs: SwitchInputs = BROWSER): boolean {
  if (music.on || music.settled) return false;
  if (inputs.origin !== '') return true;
  return musicExpected(inputs);
}

/** Where accounts, sync and the Song Library talk to, or null when they are off. */
export function musicSourceOf(inputs: SwitchInputs): MusicSource {
  if (inputs.origin !== '') return 'service';
  if (!inputs.development) return null;
  return inputs.demo() ? 'demo' : null;
}

class MusicSwitch {
  /** The service the App talks to; null while all of it is off. */
  service: MusicAppService | null = $state.raw(null);
  /** Whether the start is done: who is signed in, and their profile, are read. */
  ready = $state(false);
  /** Whether a start has ended since the App opened, having turned the switch on or not. */
  settled = $state(false);
  /**
   * Whether the last start turned the switch on and failed before it was ready: what it started
   * is stopped, and the pages say so with a way to try again (startMusic).
   */
  failed = $state(false);
  /**
   * Whether someone is signed in, as sync last said (SyncStore): the parts that only a signed-in
   * person has are loaded and shown only then, so that a page asks it without loading sync.
   */
  signedIn = $state(false);
  /**
   * The songs changed on another device, which the person picks a version of before any change
   * (SyncStore says, as for signedIn): asked by ./songGuard.ts without loading sync.
   */
  changedElsewhere: ReadonlySet<string> = $state.raw(new Set());
  /**
   * Whether sync has read who is signed in on this device (SyncStore says): until then an editor
   * waits before it opens or saves a song, so that no save goes round sync (editorSession.svelte.ts).
   */
  sessionRead = $state(false);
  /**
   * Whether this run's sync waits for the songs' storage, which is updating, waiting for the App's
   * other tabs, failed or newer: more than the moment of its open (./start.ts, plan R16). Until
   * sync starts the person reads as signed out, and sessionRead and ready stay false, so that
   * nothing that needs the device's songs or the session runs; the public Song Library reads as
   * for nobody signed in meanwhile, rather than wait for a session that may not come.
   */
  syncWaits = $state(false);
  /**
   * Counts the changes of who is signed in on this device, by any way and heard from any tab, as
   * sync last said (heardSession): an answer asked for in one session is dropped in another, and a
   * question about a person's songs closes when it ends.
   */
  session = $state(0);

  get on(): boolean {
    return this.service !== null;
  }
}

export const music = new MusicSwitch();

/** Who the session heard is: its kind and its Account, as heardSession writes it. */
const whoOf = (session: { readonly kind: string; readonly profile?: { readonly id: string } }) =>
  `${session.kind}:${session.profile?.id ?? ''}`;

/**
 * Who the last session heard was. Nobody, until sync says otherwise: the App reads as signed out
 * until then (music.signedIn), so that sync's first word that nobody is signed in, as it starts,
 * is no change of session, and drops nothing asked before it.
 */
let sessionHeard: string = whoOf({ kind: 'signed-out' });
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- who waits for the session to end, never shown
const sessionEnds = new Set<() => void>();

/**
 * Sync says who is signed in now (SyncStore, as its state changes in this tab or as another tab
 * tells): when it is another session than the last heard, music.session goes up and whatever
 * waited for the session to end hears it.
 */
export function heardSession(session: {
  readonly kind: string;
  readonly profile?: { readonly id: string };
}): void {
  const who = whoOf(session);
  if (who === sessionHeard) return;
  sessionHeard = who;
  music.session += 1;
  for (const ended of [...sessionEnds]) ended();
}

/** Calls `ended` once, when the session changes; the answer stops waiting. */
export function whenSessionEnds(ended: () => void): () => void {
  const once = () => {
    sessionEnds.delete(once);
    ended();
  };
  sessionEnds.add(once);
  return () => void sessionEnds.delete(once);
}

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
  music.settled = false;
  const run = runs;
  const stopped = () => run !== runs;
  try {
    const { startRunning } = await import('./start');
    if (stopped()) return false;
    const started = await startRunning(source, inputs, {
      stopped,
      started(service, stop) {
        music.service = service;
        stopRunning = stop;
      },
      waiting(waits) {
        if (!stopped()) music.syncWaits = waits;
      },
    });
    if (stopped()) return false;
    music.ready = started;
    return started;
  } catch (error) {
    console.error('music: the start failed', error);
    return false;
  } finally {
    if (!stopped()) {
      music.settled = true;
      if (music.on && !music.ready) {
        stopRunning?.();
        stopRunning = null;
        music.syncWaits = false;
        music.failed = true;
      }
    }
  }
}

export function stopMusic(): void {
  runs += 1;
  stopRunning?.();
  stopRunning = null;
  music.service = null;
  music.ready = false;
  music.failed = false;
  music.signedIn = false;
  music.sessionRead = false;
  music.syncWaits = false;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed in place
  music.changedElsewhere = new Set();
}
