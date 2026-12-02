/**
 * Opening one of the person's songs in the Player from a page that has no Player of its own: the
 * Song Library's check on a song the person already Downloaded. The song's ID travels with the one
 * navigation to /player made for it, in that history entry's state (`page.state`), not in a slot
 * that outlives it: a navigation that never arrives hands nothing over, and no other page (the Theme
 * page's preview of the Player) reads it. The Player takes it once and clears it from the entry, so
 * that Back and Forward do not hand it over again, and plays it only if the person has done nothing
 * there yet. Only the music parts hand a song over, and the Player loads this file only while the
 * music switch is on.
 */
import { goto, replaceState } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import { music } from '$lib/music/switch.svelte';

/** Opens the person's song `id` in the Player; nothing with the switch off. */
export async function openInPlayer(id: string): Promise<void> {
  if (!music.on) return;
  await goto(resolve('/player'), { state: { handedSong: id } });
}

/** What the Player gives for a song handed to it. */
export interface HandedPlayer {
  /** Settles once the Player's own instrument is in. */
  readonly ready: Promise<unknown>;
  /** Whether the Player is still there and the person has done nothing in it yet. */
  readonly untouched: () => boolean;
  readonly play: (song: RecordedSong | ComposedSong) => void;
}

/**
 * Plays the song `id` handed to this navigation, once the Player is ready, and answers whether it
 * did: not when the song is no longer among the person's songs, is no song the Player plays, or
 * the person began anything in the Player before it was ready.
 */
export async function playHandedSong(id: string, player: HandedPlayer): Promise<boolean> {
  if (page.state.handedSong === id) replaceState('', {});
  let song: RecordedSong | ComposedSong | null = null;
  try {
    const stored = await songService.getSongById(id);
    const parsed = stored === null ? null : songService.parseSong(stored);
    if (parsed instanceof RecordedSong || parsed instanceof ComposedSong) song = parsed;
  } catch (error) {
    console.error('player: the song handed over did not open', error);
  }
  await player.ready;
  if (song === null || !player.untouched()) return false;
  player.play(song);
  return true;
}
