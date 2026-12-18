/**
 * What the App's own pages ask of where a person's songs are kept (the interface study, 3.3), while
 * importing no more than the switch: with it off, each call does what the App did before at once,
 * and what answers it while someone is signed in (./places.ts) is loaded behind a dynamic import.
 */
import type { SongPlace } from '$lib/sync/memory';
import type { AddedSong, ChosenPlace } from '$lib/sync/engine';
import { syncHooks } from '$lib/sync/hooks';
import { asyncPromptStore } from '$stores/AsyncPromptStore.svelte';
import { t } from '$i18n/binding.svelte';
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

/**
 * A new song's name, and the place chosen for it with the Account it was asked for: undefined
 * with the switch off, where no place is asked.
 */
export interface NewSongName {
  readonly name: string;
  readonly place: ChosenPlace | undefined;
}

/**
 * Asks a new song's name, and while signed in where to keep it (the interface study, 3.3): the
 * App's prompt with the choice under the name, starting where sync's rule says. The answer's
 * place goes to songsStore.addSong, and holds only for the Account it was asked for: asked while
 * nobody is signed in, it is this device. With the switch off, or nobody signed in, it is the
 * prompt as it always was, and nothing more is loaded.
 */
export async function askSongName(question: string): Promise<NewSongName | null> {
  const placeholder = t('question:song_name_placeholder');
  const places = music.on && music.signedIn ? await import('./places').catch(() => null) : null;
  if (!music.on || (music.signedIn && places === null)) {
    const answer = await asyncPromptStore.promptSong(question, null, { placeholder });
    return answer === null ? null : { name: answer.name, place: undefined };
  }
  const account = places?.signedInAccount() ?? null;
  const start = places?.promptedPlace() ?? null;
  // With the place to choose, Cancel and Ok both sit on the right, Ok in the accent colour.
  const answer = await asyncPromptStore.promptSong(
    question,
    start?.place ?? null,
    start === null ? { placeholder } : { actions: 'end', emphasis: 'main', placeholder }
  );
  if (answer === null) return null;
  // What the choice shows as the name is answered, but the device once the Allowance is full: the
  // choice can still show "In my account" then, to say why it is full (PlaceChoice). Sync checks
  // the Account and the room once more as it keeps the song (SyncEngine.songAdded).
  const available = places?.promptedPlace()?.accountAvailable ?? false;
  const place = answer.place !== null && available ? answer.place : 'device';
  return { name: answer.name, place: { place, account } };
}

/**
 * Says why a song added with askSongName's answer is not where the person chose, once sync has
 * placed it (`added`, from syncHooks.songAdded): another Account signed in, or no room.
 */
export function sayNotKept(added: Promise<AddedSong | null>): void {
  added
    .then(async (song) => {
      const notKept = song?.notKept;
      if (notKept === undefined || notKept === null) return;
      const places = await import('./places');
      places.sayNotKept(notKept);
    })
    .catch((error: unknown) => console.error('music: where a new song went', error));
}

/**
 * Says that the song `name` was not deleted, as songsStore.removeAsked found under sync's lock: it
 * was written, or changed on another device, while the person was asked.
 */
export function sayNotRemoved(name: string): void {
  import('./places').then(
    (places) => places.sayNotRemoved(name),
    (error: unknown) => console.error('music: a song not deleted', error)
  );
}

/**
 * Says that the folder `folderName` was not deleted: `songNames`, songs in it, changed while the
 * person was asked, and stay in it.
 */
export function sayFolderNotRemoved(folderName: string, songNames: readonly string[]): void {
  import('./places').then(
    (places) => places.sayFolderNotRemoved(folderName, songNames),
    (error: unknown) => console.error('music: a folder not deleted', error)
  );
}

/**
 * Says that the chart `name` a generation made was written or changed elsewhere since, so that a
 * new roll was kept as a chart of its own rather than written over it.
 */
export function sayRollKeptApart(name: string): void {
  import('./places').then(
    (places) => places.sayRollKeptApart(name),
    (error: unknown) => console.error('music: a roll kept apart', error)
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
