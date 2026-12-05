/**
 * What the person's own songs show of the Song Library (the interface study, 3.8 and the additions
 * A6 and A17): which of their songs are Downloads, from which Published Song and version, and
 * whether the author published a newer version since. The Songs panel's own part
 * (src/lib/components/music/library/OriginFilter.svelte) reads them and asks the service once for
 * the panel, all its Downloads in one call (public.songs.versions takes many); each row reads
 * here and asks nothing. Loaded only while the music switch is on.
 */
import { SvelteMap } from 'svelte/reactivity';
import { songService } from '$core/Services/SongService';
import { readSongLibrary, type PublishedSongSource } from '$core/Songs/songLibrary';
import { PUBLISHED_VERSIONS_MAX } from '../contract';
import type { MusicAppService } from '../service';

/** Each of the person's songs that is a Download, by its ID: what it came from. */
export const downloadsBySong = new SvelteMap<string, PublishedSongSource>();
/** The version the Song Library shows now of each Published Song asked about, by its ID. */
export const versionsShown = new SvelteMap<string, number>();

let reads = 0;

/** Reads again which of the person's songs are Downloads, from the songs themselves. */
export async function readOwnDownloads(): Promise<void> {
  const read = ++reads;
  const songs = await songService.getSongs();
  if (read !== reads) return;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const found = new Map<string, PublishedSongSource>();
  for (const song of songs) {
    const source = readSongLibrary(song.library)?.downloadedFrom;
    if (source !== undefined && song.id !== null) found.set(song.id, source);
  }
  for (const id of [...downloadsBySong.keys()]) if (!found.has(id)) downloadsBySong.delete(id);
  for (const [id, source] of found) {
    const known = downloadsBySong.get(id);
    if (known?.id !== source.id || known.version !== source.version)
      downloadsBySong.set(id, source);
  }
}

/** The number of the newest question about each Published Song: an older answer is not used. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping of the questions, never shown
const askedLast = new Map<string, number>();
let questions = 0;

/**
 * Asks the service which version of each Published Song in `ids` it shows now, as few calls as the
 * Contract allows (PUBLISHED_VERSIONS_MAX in each), one after another. A song no longer shown is
 * forgotten; an answer about a song asked again since is not used, as the later answer is newer.
 * Answers the songs no call answered, to be asked again another time.
 */
export async function askVersions(
  service: MusicAppService,
  ids: readonly string[]
): Promise<string[]> {
  const unique = ids.filter((id, at) => ids.indexOf(id) === at);
  const question = ++questions;
  for (const id of unique) askedLast.set(id, question);
  const unanswered: string[] = [];
  for (let start = 0; start < unique.length; start += PUBLISHED_VERSIONS_MAX) {
    const asked = unique.slice(start, start + PUBLISHED_VERSIONS_MAX);
    let answer: Awaited<ReturnType<typeof service.public.songs.versions>>;
    try {
      answer = await service.public.songs.versions({ ids: asked });
    } catch (error) {
      console.error('library: the versions were not read', error);
      answer = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    const current = asked.filter((id) => askedLast.get(id) === question);
    if (!answer.ok) {
      unanswered.push(...current);
      continue;
    }
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one answer's, never shown
    const shown = new Map(answer.value.songs.map((song) => [song.id, song.version]));
    for (const id of current) {
      const version = shown.get(id);
      if (version === undefined) versionsShown.delete(id);
      else versionsShown.set(id, version);
    }
  }
  return unanswered;
}

/** The Songs panel's filter by where a song came from (A17): the songs it keeps. */
export interface OriginFilterChoice {
  readonly value: 'mine' | 'downloads';
  readonly keep: (id: string | null) => boolean;
}

export function originFilter(value: OriginFilterChoice['value']): OriginFilterChoice {
  return {
    value,
    keep: (id) => (id !== null && downloadsBySong.has(id)) === (value === 'downloads'),
  };
}

/** The Published Song the person's song `songId` was Downloaded from, or null when it is none. */
export function downloadOf(songId: string | null): PublishedSongSource | null {
  return songId === null ? null : (downloadsBySong.get(songId) ?? null);
}

/**
 * The Published Song whose newer version the Song Library shows, for the person's song `songId`:
 * one Downloaded from a version older than the one shown now, while the person has no copy of that
 * one already. Null for any other song, and before the versions were asked.
 */
export function newerVersionOf(songId: string | null): PublishedSongSource | null {
  const source = downloadOf(songId);
  if (source === null) return null;
  const shown = versionsShown.get(source.id);
  if (shown === undefined || shown <= source.version) return null;
  for (const other of downloadsBySong.values())
    if (other.id === source.id && other.version >= shown) return null;
  return { id: source.id, version: shown };
}
