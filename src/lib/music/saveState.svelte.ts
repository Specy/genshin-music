/**
 * What the Composer's Save button says of where its song is (ADR-0025), while signed in: the song's
 * mark (./placeMarks.svelte.ts), and in words, changes not saved on this device first, then where
 * the saved song is and what pressing Save does about it.
 */
import { syncStore } from '$stores/SyncStore.svelte';
import { t } from '$i18n/binding.svelte';
import { placeMarkOf } from './placeMarks.svelte';
import { saveText, type PlaceMarkView } from './places';

export interface SaveState {
  /** The saved song's mark, or null for a song never saved. */
  readonly view: PlaceMarkView | null;
  /** What the button says in words, a line each: its title and its accessible name. */
  readonly lines: readonly string[];
}

/**
 * The Save button's state for the stored song `id` named `name`, with changes not saved (`unsaved`).
 * Read in a derived: the marks are followed by SaveState.svelte, and read from the sync state until.
 */
export function saveStateOf(id: string | null, name: string, unsaved: boolean): SaveState {
  const view = placeMarkOf(id);
  const lines = [
    ...(unsaved ? [t('composer:unsaved_changes')] : []),
    ...(view === null ? [] : [saveText(view, name, syncStore.state.activity)]),
  ];
  return { view, lines };
}
