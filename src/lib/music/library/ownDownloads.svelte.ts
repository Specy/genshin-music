/**
 * What the person's own songs show of the Song Library (the interface study, 3.8 and the additions
 * A6 and A17): which of their songs are Downloads, from which Published Song and version, and
 * whether the author published a newer version since; and what each song says of who it is by and
 * who edited it (songCredits.ts), for the line under its name and the filter by who last edited.
 * The Songs panel's own part (src/lib/components/music/library/OriginFilter.svelte) reads them and
 * asks the service once for the panel, all its Downloads in one call (public.songs.versions takes
 * many); each row reads here and asks nothing. Loaded only while the music switch is on.
 */
import { SvelteMap } from 'svelte/reactivity';
import { songService } from '$core/Services/SongService';
import { library } from '$core/Services/library';
import {
  keepSignedOutEdits,
  rememberedEditors,
  signedOutEdits,
} from '$core/Services/editorIdentity';
import { readLastEditor, type LastEditor } from '$core/Songs/songHistory';
import {
  readMoment,
  readSongLibrary,
  sameSongLibrary,
  sourceOf,
  type PublishedSongSource,
} from '$core/Songs/songLibrary';
import { accountStore } from '$stores/AccountStore.svelte';
import { PUBLISHED_VERSIONS_MAX } from '../contract';
import type { MusicAppService } from '../service';
import { NO_CREDITS, songCredits, type CreditedSong, type SongCredits } from '../songCredits';
import { uneditedDownload } from './unedited.svelte';

/** Each of the person's songs that is a Download, by its ID: what it came from. */
export const downloadsBySong = new SvelteMap<string, PublishedSongSource>();
/** The version the Song Library shows now of each Published Song asked about, by its ID. */
export const versionsShown = new SvelteMap<string, number>();

let reads = 0;

/**
 * What each of the person's songs says of who it is by and who edited it (songCredits.ts), by its
 * ID: only the songs that say anything of it (a `library`, a Last Editor or an `updatedAt`).
 */
export const creditedSongs = new SvelteMap<string, CreditedSong>();
/**
 * What this device remembers of the person's edits, as last read with the songs: the profiles that
 * signed in here, and the moments of the edits made here while nobody was signed in.
 */
const remembered = new (class {
  editors = $state.raw<ReadonlySet<string>>(new Set());
  signedOutEdits = $state.raw<ReadonlySet<number>>(new Set());
})();

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  return a.size === b.size && [...a].every((item) => b.has(item));
}

/** Whether two Last Editors are the same, field for field. */
function sameEditor(a: LastEditor | undefined, b: LastEditor | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.id === b.id && a.notes === b.notes && a.handle === b.handle && a.name === b.name;
}

/** Whether two songs say the same of who they are by and who edited them. */
function sameCredits(a: CreditedSong, b: CreditedSong): boolean {
  return (
    a.updatedAt === b.updatedAt &&
    sameEditor(a.editedBy, b.editedBy) &&
    sameSongLibrary(a.library, b.library)
  );
}

/**
 * Reads again what this device remembers of the person's edits (editorIdentity.ts): after a sign-in
 * or a sign-out, as well as with the songs, since a profile read at a sign-in is remembered then.
 */
export function readRememberedEditors(): void {
  const editors = rememberedEditors();
  const edits = signedOutEdits();
  if (!sameSet(editors, remembered.editors)) remembered.editors = editors;
  if (!sameSet(edits, remembered.signedOutEdits)) remembered.signedOutEdits = edits;
}

/**
 * Whether no song the update of the storage left behind waits to be restored (the move's `skipped`
 * list, which holds sync back too: music/start.ts): false while one does, and when that cannot be
 * read. Such a song is in no list of the person's songs, so pruning by those lists would drop the
 * moment of an edit it holds, and restored from the Backup page it would no longer read as the
 * person's own. The count waits for the move, and none is skipped after it: asked before the songs
 * are listed, a 0 holds for that listing.
 */
async function noSongWaits(): Promise<boolean> {
  try {
    return (await library.copy.skippedCount()) === 0;
  } catch (error) {
    console.warn('library: the songs the update left behind were not counted', error);
    return false;
  }
}

/**
 * Reads again which of the person's songs are Downloads, and what each says of who it is by and
 * who edited it, from the songs themselves. The record of the edits made here while nobody was
 * signed in is pruned of every moment that no stored song has, unless a song the update of the
 * storage left behind still waits to be restored (noSongWaits).
 */
export async function readOwnDownloads(): Promise<void> {
  const read = ++reads;
  const prunes = await noSongWaits();
  const infos = await songService.getSongInfos();
  if (read !== reads) return;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const found = new Map<string, PublishedSongSource>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const credited = new Map<string, CreditedSong>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const moments = new Set<number>();
  for (const { song } of infos) {
    const library = readSongLibrary(song.library);
    const source = sourceOf(library);
    if (source !== undefined) found.set(song.id, source);
    const editedBy = readLastEditor(song.editedBy);
    const updatedAt = readMoment(song.updatedAt);
    if (updatedAt !== undefined) moments.add(updatedAt);
    if (library !== undefined || editedBy !== undefined || updatedAt !== undefined)
      credited.set(song.id, { library, editedBy, updatedAt });
  }
  for (const id of [...downloadsBySong.keys()]) if (!found.has(id)) downloadsBySong.delete(id);
  for (const [id, source] of found) {
    const known = downloadsBySong.get(id);
    if (known?.id !== source.id || known.version !== source.version)
      downloadsBySong.set(id, source);
  }
  for (const id of [...creditedSongs.keys()]) if (!credited.has(id)) creditedSongs.delete(id);
  for (const [id, song] of credited) {
    const known = creditedSongs.get(id);
    if (known === undefined || !sameCredits(known, song)) creditedSongs.set(id, song);
  }
  if (prunes) keepSignedOutEdits(moments);
  readRememberedEditors();
}

/** The profile signed in now, or null while nobody is. */
function signedInProfile(): string | null {
  const state = accountStore.state;
  return state.kind === 'signed-in' ? state.profile.id : null;
}

/**
 * What the person's song `songId` says of who it is by and who edited it, from what the panel read
 * (readOwnDownloads): no call, no read of its own, for a row to ask as it is drawn.
 */
export function creditsOf(songId: string | null): SongCredits {
  if (songId === null) return NO_CREDITS;
  const song = creditedSongs.get(songId);
  if (song === undefined) return NO_CREDITS;
  return songCredits(
    song,
    {
      signedIn: signedInProfile(),
      remembered: remembered.editors,
      signedOutEdits: remembered.signedOutEdits,
    },
    song.library?.receipt === undefined ? undefined : uneditedDownload(songId)
  );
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

/** The Songs panel's filter by who last edited a song: the songs it keeps. */
export interface EditedFilterChoice {
  readonly value: 'you' | 'others';
  readonly keep: (id: string | null) => boolean;
}

export function editedFilter(value: EditedFilterChoice['value']): EditedFilterChoice {
  const kind = value === 'you' ? 'you' : 'other';
  return { value, keep: (id) => creditsOf(id).edited?.kind === kind };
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
