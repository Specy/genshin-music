/**
 * Which songs the list for choosing songs to move to the Account lets be chosen
 * (src/lib/components/music/MoveSongsList.svelte): never more than there is room for, counting the
 * songs that move with a chosen one, and never a chart without its song.
 */
import type { MoveChoice } from '$lib/sync/engine';

/** `chosen` with `id` and the songs that move with it, or null when the room has no place for them. */
export function chooseOne(
  chosen: ReadonlySet<string>,
  id: string,
  songs: MoveChoice
): Set<string> | null {
  const next = new Set(chosen);
  next.add(id);
  for (const other of songs.together.get(id) ?? []) next.add(other);
  return songs.room !== null && next.size > songs.room ? null : next;
}

/** `chosen` without `id`, nor the songs that cannot move without it (a chart without its song). */
export function unchooseOne(
  chosen: ReadonlySet<string>,
  id: string,
  songs: MoveChoice
): Set<string> {
  const next = new Set(chosen);
  next.delete(id);
  for (const [other, needs] of songs.together) if (needs.includes(id)) next.delete(other);
  return next;
}

/** The songs chosen as the list opens: those `preselected`, in order, while they fit. */
export function firstChosen(songs: MoveChoice, preselected: readonly string[]): Set<string> {
  let chosen = new Set<string>();
  for (const id of preselected)
    if (songs.songs.includes(id)) chosen = chooseOne(chosen, id, songs) ?? chosen;
  return chosen;
}

/**
 * The songs of `chosen` that can still be moved as `songs` are now: a song deleted since, or
 * moved already, is no longer chosen.
 */
export function stillChosen(chosen: ReadonlySet<string>, songs: MoveChoice): Set<string> {
  const there = new Set(songs.songs);
  return new Set([...chosen].filter((id) => there.has(id)));
}

/** Whether the room has a place for every song of `chosen`. */
export function fits(chosen: ReadonlySet<string>, songs: MoveChoice): boolean {
  return songs.room === null || chosen.size <= songs.room;
}
