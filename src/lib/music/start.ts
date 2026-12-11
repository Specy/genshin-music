/**
 * What runs when the switch (./switch.svelte.ts) is on: the service opened, the return from the
 * accounts site read from the address, and the stores of sync and of who is signed in started.
 * The switch imports this file only when it is on, so that a build with it off loads none of it.
 *
 * The service and the account start at once, whatever the state of the songs' storage: the pages
 * that need no songs (the public Song Library) work while storage is updating or has failed. Sync
 * alone waits for storage to be ready (plan docs/superpowers/plans/
 * 2026-12-09-local-song-storage-implementation.md, R16): it takes locks every tab of the App
 * shares and then reads the songs, and a tab that held them while it waited for storage would hang
 * another tab's saves, which need them. Until sync starts, the person reads as signed out: while
 * storage is more than opening, the switch says so (music.syncWaits) for the public Song Library,
 * and a sign-in asked while sync cannot start is refused (SyncStore.whenStarted).
 *
 * A song the update of the storage could not copy (the move's `skipped` list) holds nothing back:
 * to sync it is a song this device does not hold, and one that is in the person's account comes
 * back from there (plan docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, cut 3).
 */
import { page } from '$app/state';
import { goto } from '$app/navigation';
import { APP_NAME } from '$core/legacyConfig';
import { MUSIC_SERVICE_ORIGIN, MUSIC_SIGN_IN_HERE } from '$lib/sync/config';
import { syncStore } from '$stores/SyncStore.svelte';
import { accountStore } from '$stores/AccountStore.svelte';
import { library, libraryReady } from '$core/Services/library';
import type { StorageState, StorageStatus } from '$core/Services/Database/songStorage';
import type { MusicAppService } from './service';
import type { MusicSource, SwitchInputs } from './switch.svelte';
import { storageNameOf } from './demoChoice';
import {
  countSignInReturn,
  readSignInMark,
  readSignInReturn,
  withoutSignInReturn,
} from './signInReturn';

/** What the switch knows of this start: whether it was stopped since, and what to stop then. */
export interface Running {
  stopped(): boolean;
  started(service: MusicAppService, stop: () => void): void;
  /** Whether sync waits for the songs' storage for more than its open (music.syncWaits). */
  waiting(waits: boolean): void;
}

/** Whether sync waiting for storage in `state` waits for more than the moment of its open. */
function waitsLong(state: StorageState): boolean {
  return state !== 'opening' && state !== 'ready';
}

/**
 * Says whether sync waits long for storage (Running.waiting) as the state changes, until it is
 * ready or the run is stopped. Answers what stops that.
 */
function followWait(status: StorageStatus, running: Running): () => void {
  let following = true;
  const follow = (state: StorageState) => {
    if (!following) return;
    if (running.stopped()) {
      stop();
      return;
    }
    running.waiting(waitsLong(state));
  };
  const stop = status.watch(follow);
  follow(status.state);
  return () => {
    following = false;
    stop();
    if (!running.stopped()) running.waiting(false);
  };
}

async function openMusicService(source: MusicSource): Promise<MusicAppService | null> {
  // import.meta.env.DEV is false in a production build, which drops the demo and its import.
  if (import.meta.env.DEV && source === 'demo') {
    const { openDemoService } = await import('./demoService');
    return openDemoService();
  }
  if (source === 'service' && MUSIC_SERVICE_ORIGIN !== '') {
    const [{ openClientService, withoutSignIn }, { withPublicReadCache }] = await Promise.all([
      import('./clientService'),
      import('./publicReadCache'),
    ]);
    const service = openClientService(MUSIC_SERVICE_ORIGIN);
    // The pages' public reads kept for a page opened again (./publicReadCache.ts).
    return withPublicReadCache(MUSIC_SIGN_IN_HERE ? service : withoutSignIn(service));
  }
  return null;
}

function replaceBrowserAddress(address: URL): void {
  // The address is the page's own, as the browser opened it, with only a return's query taken
  // out: no route to resolve, which is what the rule checks for.
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- see the comment above
  goto(address, { shallow: true, replace: true, state: page.state }).catch((error: unknown) => {
    // Before the router has started; the return is read already, and only stays in the address.
    console.error('music: the address keeps the return', error);
  });
}

/** Starts accounts and sync for `source`; answers false when there is none, or it was stopped. */
export async function startRunning(
  source: Exclude<MusicSource, null>,
  inputs: SwitchInputs,
  running: Running
): Promise<boolean> {
  const service = await openMusicService(source);
  if (service === null || running.stopped()) return false;
  const address = inputs.address?.() ?? new URL(window.location.href);
  const { result: signInReturn } = readSignInReturn(address);
  if (signInReturn !== null) {
    countSignInReturn(signInReturn);
    (inputs.replaceAddress ?? replaceBrowserAddress)(withoutSignInReturn(address));
  }
  running.started(service, () => {
    syncStore.stop();
    accountStore.stop();
  });
  // A sign-in asked from now on waits for sync while it can still start (SyncStore.whenStarted).
  syncStore.expect();
  accountStore.start(service, signInReturn, signInReturn === null ? null : readSignInMark(address));
  // R16: sync once storage is ready, and never for a run stopped meanwhile. The App's start has
  // started the library already; starting it again does nothing. A library that becomes `newer`
  // is never ready, and sync never starts in this tab.
  library.start();
  const stopFollowing = followWait(library.status, running);
  try {
    await libraryReady();
  } finally {
    stopFollowing();
  }
  if (running.stopped()) return false;
  await syncStore.start(service, storageNameOf(APP_NAME), signInReturn !== null);
  if (running.stopped()) return false;
  await accountStore.load();
  return !running.stopped();
}
