/**
 * What runs when the switch (./switch.svelte.ts) is on: the service opened, the return from the
 * accounts site read from the address, and the stores of sync and of who is signed in started.
 * The switch imports this file only when it is on, so that a build with it off loads none of it.
 */
import { page } from '$app/state';
import { goto } from '$app/navigation';
import { APP_NAME } from '$core/legacyConfig';
import { MUSIC_SERVICE_ORIGIN, MUSIC_SIGN_IN_HERE } from '$lib/sync/config';
import { syncStore } from '$stores/SyncStore.svelte';
import { accountStore } from '$stores/AccountStore.svelte';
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
  // What an editor saves through while someone is signed in (./editorSync.svelte.ts, and with it
  // ./places.ts, which asks a new song's name and place) is loaded before the switch is on, so that
  // no save made then waits for code on a connection that does not answer.
  const [service] = await Promise.all([openMusicService(source), import('./editorSync.svelte')]);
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
  accountStore.start(service, signInReturn, signInReturn === null ? null : readSignInMark(address));
  await syncStore.start(service, storageNameOf(APP_NAME), signInReturn !== null);
  if (running.stopped()) return false;
  await accountStore.load();
  return !running.stopped();
}
