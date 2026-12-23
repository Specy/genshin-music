/**
 * The Selection of a Songs Panel (CONTEXT.md, "Selection") in plain values: what a folder's
 * checkbox shows, which ticked songs still exist, what the panel lists while selecting, and the
 * ticked songs by where they are kept. No runes: the panel reads these through `$derived`.
 */

/** What a folder's checkbox shows: every one of its listed songs ticked, some of them, or none. */
export type FolderTick = 'all' | 'some' | 'none';

export function folderTick(
  listedIds: readonly (string | null)[],
  ticked: { has(id: string): boolean }
): FolderTick {
  let on = 0;
  let total = 0;
  for (const id of listedIds) {
    if (id === null) continue;
    total++;
    if (ticked.has(id)) on++;
  }
  if (on === 0) return 'none';
  return on === total ? 'all' : 'some';
}

/** The ticked songs that still exist, in the order they were ticked. */
export function stillTicked(
  ticked: Iterable<string>,
  existingIds: { has(id: string): boolean }
): string[] {
  return [...ticked].filter((id) => existingIds.has(id));
}

/**
 * The songs a panel lists while selecting: `passing`, those its search and filters let through, in
 * the order it lists them, then every ticked song of `songs` that they did not, in the order of
 * `songs`. `songs` holds only the songs the panel may ever list (its excluded types left out), so
 * a ticked song is never listed on a page that does not list its kind.
 */
export function listedWithTicked<S extends { readonly id: string | null }>(
  songs: readonly S[],
  passing: readonly S[],
  ticked: { has(id: string): boolean }
): S[] {
  const passed = new Set(passing.map((song) => song.id));
  const extra = songs.filter(
    (song) => song.id !== null && ticked.has(song.id) && !passed.has(song.id)
  );
  return extra.length === 0 ? [...passing] : [...passing, ...extra];
}

/** The ticked songs split by where they are kept: only on this device, or in the account. */
export function byPlace(
  ticked: readonly string[],
  inAccount: { has(id: string): boolean }
): { readonly device: string[]; readonly account: string[] } {
  const device: string[] = [];
  const account: string[] = [];
  for (const id of ticked) (inAccount.has(id) ? account : device).push(id);
  return { device, account };
}
