/**
 * What the App's own pages ask of where a person's songs are kept (the interface study, 3.3), while
 * importing no more than the switch: with it off, each call does what the App did before at once,
 * and what answers it while someone is signed in (./places.ts) is loaded behind a dynamic import.
 */
import type { SongPlace } from '$lib/sync/memory';
import { syncHooks } from '$lib/sync/hooks';
import { music, musicExpected } from './switch.svelte';

/**
 * The Songs panel's filter by place: the songs it keeps, read from sync each time it is asked, so
 * that a list worked out with it follows the songs as they move.
 */
export interface PlaceFilterChoice {
  readonly value: SongPlace;
  readonly keep: (id: string | null) => boolean;
}

/**
 * Says `message`, that the songs `ids` were added with no question, through `say`: while signed
 * in, followed by where sync put them, as it says once it has (a mixed import says how many went
 * where). With the switch off it says `message` at once.
 */
export function sayWithPlace(
  message: string,
  say: (text: string) => void,
  ids: readonly string[]
): void {
  if (!music.on) {
    say(message);
    return;
  }
  const places = Promise.all(ids.map((id) => syncHooks.placeOf(id)));
  if (!music.signedIn) {
    say(message);
    return;
  }
  Promise.all([import('./places'), places]).then(
    ([{ withPlaces }, placed]) => say(withPlaces(message, placed)),
    () => say(message)
  );
}

/** Resolves once the start of the switch has ended, having turned it on or not. */
function startEnded(): Promise<void> {
  return new Promise((resolve) => {
    const stop = $effect.root(() => {
      $effect(() => {
        if (!music.settled) return;
        resolve();
        queueMicrotask(() => stop());
      });
    });
  });
}

/**
 * Calls `remind`, the reminder to back up, unless every song on this device is in the Account of
 * the person signed in, up to date: then the backup is no longer the only copy of them. With the
 * switch off it is called at once; `expected` is whether this page load may turn it on.
 */
export function remindToBackUp(remind: () => void, expected: boolean = musicExpected()): void {
  if (!expected) {
    remind();
    return;
  }
  startEnded()
    .then(async () => {
      if (!music.ready || !music.signedIn) return remind();
      const { songsAllInAccount } = await import('./places');
      if (!(await songsAllInAccount())) remind();
    })
    .catch(() => remind());
}
