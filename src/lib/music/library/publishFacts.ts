/**
 * "Worked out from your song" on the page that publishes (the interface study, 3.9): what the
 * Song Library will show of the song, worked out on the device with the song format package that
 * the service itself works it out with, from the copy that is sent (publishedCopyOf), so that the
 * person sees it before sending. The service's own answer is what the library shows. Loaded only
 * by that page, as the package's reading brings its schemas.
 */
import { complexity, keyboardFit, readSong, songFacts } from '@specy/song-format';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { GAMES, PUBLISHED_KINDS, type PublishedFacts } from '../contract';
import { publishedCopyOf } from './publish.svelte';

/**
 * The facts of `song` as the service would work them out, or null for what it would not take as a
 * song to publish: a file the format refuses, or a chart. The service says why when it is sent.
 */
export function workedOutFacts(song: SerializedSong): PublishedFacts | null {
  // The copy as JSON reads it back, as the file the service reads holds it.
  const sent: unknown = JSON.parse(JSON.stringify(publishedCopyOf(song)));
  const read = readSong(sent);
  if (!read.ok || read.song.type === 'vsrg') return null;
  const facts = songFacts(read.song);
  const kind = PUBLISHED_KINDS.find((published) => published === facts.kind);
  const game = GAMES.find((known) => known === read.game);
  if (kind === undefined || game === undefined) return null;
  return {
    game,
    kind,
    instruments: facts.instruments,
    lengthMs: Math.round(facts.lengthMs),
    noteCount: facts.noteCount,
    bpm: facts.bpm,
    complexity: complexity(read.song).level,
    keyboardFit: keyboardFit(read.song).percent,
  };
}
