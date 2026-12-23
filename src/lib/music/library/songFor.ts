/**
 * Which of the person's songs on this device stands for a Published Song: the one question every
 * page asks of it ("Publish update" in the "⋯" of their own Published Songs and on a song's page,
 * "View in my songs", a library row's "In your songs"), answered here once, by one rule, so that the
 * pages never pick different songs. What each song remembers of the Song Library is its `library`
 * field (src/lib/core/Songs/songLibrary.ts); "Downloaded from X" below is the song and version it was
 * taken from, which its receipt holds, or `downloadedFrom` where it has none (sourceOf). Of the songs
 * that stand for the Published Song X:
 *
 * 1. the song published as X from this device (`publishedAs` X, not Downloaded from X): the
 *    person's own song, as they last published it;
 * 2. the author's own Download of X (`publishedAs` X and Downloaded from X,
 *    libraryOfOwnDownload): their song back;
 * 3. with `'own-or-download'` or `'any'`, a Download of X that remembers no Published Song of its
 *    own: for its author, their song back from before a Download of one's own remembered being
 *    published as it, which only a page that knows the person is X's author, for the App's own
 *    game, asks for;
 * 4. with `'any'`, any other song Downloaded from X, such as a remix of it published as another
 *    song: the person has a song from X.
 *
 * Of songs on the same step, the one Downloaded from X's newest version stands for it, and of songs
 * as new, the one listed last, as the songs are listed in the order they were added.
 */
import { readSongLibrary, sourceOf, type SongLibrary } from '$core/Songs/songLibrary';

/** One of the person's songs as the question reads it: its ID, and what it remembers of the library. */
export interface SongMemory {
  readonly id: string;
  readonly library: SongLibrary | undefined;
}

/** How far the question reaches past the person's own song: see the steps above. */
export type SongForReach = 'own' | 'own-or-download' | 'any';

/** The songs as the question reads them, in the order they are listed, from their stored fields. */
export function songMemoriesOf(
  infos: readonly { readonly song: { readonly id: string; readonly library?: unknown } }[]
): SongMemory[] {
  return infos.map(({ song }) => ({ id: song.id, library: readSongLibrary(song.library) }));
}

/** The step the song with `library` stands for `published` on: 0 when it does not, 4 the first. */
function stepOf(library: SongLibrary | undefined, published: string, reach: SongForReach): number {
  const from = sourceOf(library);
  const as = library?.publishedAs;
  if (as?.id === published) return from?.id === published ? 3 : 4;
  if (from?.id !== published || reach === 'own') return 0;
  if (as === undefined) return 2;
  return reach === 'any' ? 1 : 0;
}

/** The song that stands for each Published Song any of `songs` stands for, by the Published Song's ID. */
export function songsFor(songs: readonly SongMemory[], reach: SongForReach): Map<string, string> {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- one answer's, never shown
  const best = new Map<
    string,
    { readonly id: string; readonly step: number; readonly version: number }
  >();
  for (const song of songs) {
    const named = [song.library?.publishedAs?.id, sourceOf(song.library)?.id];
    for (const [at, published] of named.entries()) {
      if (published === undefined || named.indexOf(published) !== at) continue;
      const step = stepOf(song.library, published, reach);
      if (step === 0) continue;
      const from = sourceOf(song.library);
      const version = from?.id === published ? from.version : 0;
      const had = best.get(published);
      if (had === undefined || step > had.step || (step === had.step && version >= had.version))
        best.set(published, { id: song.id, step, version });
    }
  }
  return new Map([...best].map(([published, song]) => [published, song.id]));
}

/** The song that stands for the Published Song `published`, or null when none does. */
export function songFor(
  published: string,
  songs: readonly SongMemory[],
  reach: SongForReach
): string | null {
  return songsFor(songs, reach).get(published) ?? null;
}
