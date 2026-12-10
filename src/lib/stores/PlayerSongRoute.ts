/**
 * Opening a song in the Player from a page that has no Player of its own: the Song Library's check
 * on a song the person already Downloaded, and a song's page, which opens the person's copy in a
 * mode (Practice and Approach) or plays the Published Song itself without keeping it (Play). What
 * is handed travels with the one navigation to /player made for it, in that history entry's state
 * (`page.state`), not in a slot that outlives it: a navigation that never arrives hands nothing
 * over, and no other page (the Theme page's preview of the Player) reads it. A song that is not
 * the person's is held here in memory under a name the entry carries, so that a reload or another
 * tab hands nothing. The Player takes it once and clears it from the entry, so that Back and
 * Forward do not hand it over again, and plays it only if the person has done nothing there yet.
 * Only the music parts hand a song over, and the Player loads this file only while the music
 * switch is on.
 */
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import { music } from '$lib/music/switch.svelte';
import { sayIfDamaged } from './storageMessages';

/** What a navigation hands to the Player (app.d.ts, PageState). */
export type HandedSong = NonNullable<App.PageState['handedSong']>;

/** The Player's modes a song handed over starts in. */
export type HandedMode = 'play' | 'practice' | 'approaching';

/** Opens the person's song `id` in the Player, in `mode`; nothing with the switch off. */
export async function openInPlayer(id: string, mode: HandedMode = 'play'): Promise<void> {
  if (!music.on) return;
  const handedSong: HandedSong = mode === 'play' ? { id } : { id, mode };
  await goto(resolve('/player'), { state: { handedSong } });
}

/** Shows the person's song `id` in the Player's Songs panel without playing it; nothing with the switch off. */
export async function revealInPlayer(id: string): Promise<void> {
  if (!music.on) return;
  await goto(resolve('/player'), { state: { handedSong: { reveal: id } } });
}

/** The song not the person's that the last such navigation hands over, by the name it carries. */
const unsaved = new Map<string, RecordedSong | ComposedSong>();
let handings = 0;

/**
 * Plays `song`, which is not among the person's songs, in the Player, which keeps nothing of it;
 * nothing with the switch off. Only the last one handed over is held, and only while its
 * navigation may still hand it over: one that failed, or ended anywhere but at the entry that
 * carries it, lets it go.
 */
export async function playUnsavedInPlayer(song: RecordedSong | ComposedSong): Promise<void> {
  if (!music.on) return;
  handings += 1;
  const name = `unsaved-${handings}`;
  unsaved.clear();
  unsaved.set(name, song);
  try {
    await goto(resolve('/player'), { state: { handedSong: { unsaved: name } } });
  } catch (error) {
    console.error('player: the song was not handed over', error);
  } finally {
    const arrived = page.state.handedSong;
    if (arrived === undefined || !('unsaved' in arrived) || arrived.unsaved !== name)
      unsaved.delete(name);
  }
}

/** What the Player gives for a song handed to it. */
export interface HandedPlayer {
  /** Settles once the Player's own instrument is in. */
  readonly ready: Promise<unknown>;
  /** Whether the Player is still there and the person has done nothing in it yet. */
  readonly untouched: () => boolean;
  readonly play: (song: RecordedSong | ComposedSong, mode: HandedMode) => void;
  /** Opens the Songs panel, expands the folder holding `id` and centers its row without playing. */
  readonly reveal?: (id: string) => void;
}

/**
 * Plays or reveals the song handed to this navigation, and answers whether it did:
 * not when the song is no longer among the person's songs (or no longer held, for one not theirs),
 * is no song the Player plays, or the person began anything in the Player before it was ready.
 */
export async function playHandedSong(handed: HandedSong, player: HandedPlayer): Promise<boolean> {
  if (page.state.handedSong === handed) {
    const { handedSong: _cleared, ...rest } = page.state;
    await goto('', { shallow: true, replace: true, state: rest });
  }
  if ('reveal' in handed) {
    if (!player.untouched() || player.reveal === undefined) return false;
    player.reveal(handed.reveal);
    return true;
  }
  let song: RecordedSong | ComposedSong | null = null;
  let mode: HandedMode = 'play';
  if ('unsaved' in handed) {
    song = unsaved.get(handed.unsaved) ?? null;
    unsaved.delete(handed.unsaved);
  } else {
    mode = handed.mode ?? 'play';
    try {
      const stored = await songService.getSongById(handed.id);
      const parsed = stored === null ? null : songService.parseSong(stored);
      if (parsed instanceof RecordedSong || parsed instanceof ComposedSong) song = parsed;
    } catch (error) {
      // A damaged song (its notes gone) is said, with where to restore it; the Player stays empty.
      if (!sayIfDamaged(error)) console.error('player: the song handed over did not open', error);
    }
  }
  await player.ready;
  if (song === null || !player.untouched()) return false;
  player.play(song, mode);
  return true;
}
