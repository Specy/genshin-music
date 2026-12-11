/**
 * A Download (CONTEXT.md): a Published Song taken into the person's own songs. Its file is fetched
 * at the version the list named, converted when it was made for the other game, and kept on this
 * device by default (songsStore.addSong with `'device'`, leaving the person's Allowance and last
 * choice untouched; they can still move it to their account later). The song remembers the
 * Published Song and the version it came from, by the Library Receipt the service hands out with
 * the file (libraryOfDownload, ADR 0027), and the service counts the Download, signed in or not. Downloaded by its author, signed in, and made for this App's game, it
 * is their song back: it also remembers being published as it (libraryOfOwnDownload), so that it is
 * published again as it. One converted from the other game is a Download as any, which publishes as
 * a new song crediting it, as the library takes a song's new file only for its own game.
 */
import { SvelteSet } from 'svelte/reactivity';
import { convertedSongLostNotes, isForeignSong, songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import {
  libraryOfDownload,
  libraryOfOwnDownload,
  readLibraryReceipt,
  readSongLibrary,
  sourceOf,
  type LibraryReceipt,
  type PublishedSongSource,
} from '$core/Songs/songLibrary';
import { accountStore } from '$stores/AccountStore.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { readSongFile } from './kept';
import { songMemoriesOf, songsFor } from './songFor';
import type { LibrarySong, MusicError } from '../contract';
import type { MusicAppService } from '../service';

/** What a Download or a listen read of a Published Song's file: null for a file that is no song. */
export type FileAnswer =
  | {
      readonly ok: true;
      readonly song: SerializedSong;
      /** The receipt answered with the file; none when the file is the copy kept on this device. */
      readonly receipt: LibraryReceipt | undefined;
    }
  | { readonly ok: false; readonly error: MusicError | null };

/**
 * The song a Published Song's file holds, as it was published, of whichever game it was made for:
 * read as a listen reads it (readSongFile, ./kept.ts), the copy kept first, the Reader Pass carried,
 * and kept once read.
 */
export async function publishedSongFile(
  service: MusicAppService,
  song: Pick<LibrarySong, 'id' | 'version'>
): Promise<FileAnswer> {
  const read = await readSongFile(service, song);
  return read.ok
    ? { ok: true, song: read.song, receipt: read.receipt }
    : { ok: false, error: read.error };
}

export type DownloadOutcome =
  | {
      readonly ok: true;
      /** The song's ID among the person's songs. */
      readonly songId: string;
      /** Whether converting it from the other game left notes that no instrument here plays. */
      readonly lostNotes: boolean;
      /** Whether the person already had a song from it, which is then the song: nothing was added. */
      readonly already: boolean;
    }
  | { readonly ok: false; readonly error: MusicError | null };

/** The Download of each Published Song under way, by its ID: one at a time for the whole App. */
const underWay = new Map<string, Promise<DownloadOutcome>>();
/**
 * The Published Songs being Downloaded now, for the whole App rather than for a page: a page left
 * and opened again while one is under way shows it, and a press there joins it.
 */
export const downloadsUnderWay = new SvelteSet<string>();

/**
 * What a Download makes of the song: the song as it was published, or a composed song to edit, made
 * as the composer makes one of a recorded song when it opens it ("Edit a copy"), so that editing it
 * adds no second song.
 */
export type DownloadForm = 'as-published' | 'composed';

/**
 * Which copy the person already has a Download makes do with, instead of making another: any copy
 * of the Published Song (a first Download), one of this version or a later one (its new version),
 * or none ("Download again", asked by a person who knows they have one).
 */
export type DownloadReuse = 'any' | 'this-version' | 'none';

/**
 * Downloads `song`, or joins its Download already under way. In its turn it first looks in the
 * person's stored songs for a copy that `reuse` makes do with, which is then the answer: no second
 * copy is made and nothing is counted again, whatever a page last read.
 */
export function downloadPublishedSong(
  service: MusicAppService,
  song: LibrarySong,
  options: { readonly reuse?: DownloadReuse; readonly form?: DownloadForm } = {}
): Promise<DownloadOutcome> {
  const running = underWay.get(song.id);
  if (running !== undefined) return running;
  const turn = downloadOnce(
    service,
    song,
    options.reuse ?? 'any',
    options.form ?? 'as-published'
  ).finally(() => {
    underWay.delete(song.id);
    downloadsUnderWay.delete(song.id);
  });
  underWay.set(song.id, turn);
  downloadsUnderWay.add(song.id);
  return turn;
}

/**
 * The new song is named as the library shows it, and is counted at the service once it is among
 * the person's songs. A failure before that adds nothing and counts nothing; a count that fails
 * after it is still a Download, since the person has the song.
 */
async function downloadOnce(
  service: MusicAppService,
  song: LibrarySong,
  reuse: DownloadReuse,
  form: DownloadForm
): Promise<DownloadOutcome> {
  if (reuse !== 'none') {
    const had = (await downloadedCopies()).get(song.id);
    if (had !== undefined && (reuse === 'any' || had.version >= song.version))
      return { ok: true, songId: had.songId, lostNotes: false, already: true };
  }
  const file = await publishedSongFile(service, song);
  if (!file.ok) return file;
  // Asked before parsing: the conversion rewrites the game the song says it was made for.
  const foreign = isForeignSong(file.song);
  let parsed: unknown;
  try {
    parsed = songService.parseSong({ ...file.song, id: null, folderId: null });
  } catch (error) {
    console.error('library: the file is no song', error);
    return { ok: false, error: null };
  }
  // The library takes no rhythm-game chart (CHART_NOT_ACCEPTED), so only these two can come.
  if (!(parsed instanceof RecordedSong) && !(parsed instanceof ComposedSong))
    return { ok: false, error: null };
  const made = form === 'composed' && parsed instanceof RecordedSong ? composedOf(parsed) : parsed;
  made.name = song.title;
  const source = { id: song.id, version: song.version };
  // The file read from the copy kept came with no receipt: one is asked for, and with no answer
  // the Download remembers the song and version alone, and gets its receipt later (receiptRefresh).
  const receipt = file.receipt ?? (await receiptOf(service, source));
  made.library =
    byItsAuthor(song) && !foreign
      ? libraryOfOwnDownload(source, receipt)
      : libraryOfDownload(source, receipt);
  const songId = await songsStore.addSong(made, 'device');
  try {
    const counted = await service.library.countDownload({ id: song.id });
    if (!counted.ok) console.warn('library: the Download was not counted', counted.error.code);
  } catch (error) {
    console.warn('library: the Download was not counted', error);
  }
  return { ok: true, songId, lostNotes: foreign && convertedSongLostNotes(parsed), already: false };
}

/** The Library Receipt of one version of a Published Song, asked of the service: none with no answer. */
export async function receiptOf(
  service: MusicAppService,
  source: PublishedSongSource
): Promise<LibraryReceipt | undefined> {
  try {
    const answer = await service.public.songs.receipts({ songs: [source] });
    if (!answer.ok) return undefined;
    return answer.value.receipts
      .map((receipt: unknown) => readLibraryReceipt(receipt))
      .find(
        (read: LibraryReceipt | undefined) =>
          read?.song.id === source.id && read.song.version === source.version
      );
  } catch (error) {
    console.warn('library: the receipt was not read', error);
    return undefined;
  }
}

/** Whether the person signed in is the author of `song`. */
function byItsAuthor(song: LibrarySong): boolean {
  const state = accountStore.state;
  return state.kind === 'signed-in' && state.profile.id === song.author.id;
}

/** A recorded song as the composer makes it composed when it opens one (Composer.svelte, loadSong). */
export function composedOf(recorded: RecordedSong): ComposedSong {
  recorded.bpm = 400;
  return recorded.toComposedSong(4);
}

/** One of the person's songs Downloaded from a Published Song, and the version it came from. */
export interface DownloadedCopy {
  readonly songId: string;
  readonly version: number;
}

/**
 * The person's songs that were Downloaded, by the Published Song each came from: of its copies,
 * the one of the highest version, and of copies of one version the one listed last, as a song
 * keeps no time it was added and the songs are listed as they were added. Read from the songs
 * themselves, so that a song Downloaded on another device and synced here counts too.
 */
export async function downloadedCopies(): Promise<ReadonlyMap<string, DownloadedCopy>> {
  const infos = await songService.getSongInfos();
  const found = new Map<string, DownloadedCopy>();
  for (const { song } of infos) {
    const source = sourceOf(readSongLibrary(song.library));
    if (source === undefined) continue;
    const best = found.get(source.id);
    if (best === undefined || source.version >= best.version)
      found.set(source.id, { songId: song.id, version: source.version });
  }
  return found;
}

/**
 * The person's song for each Published Song they have one of, as the library's rows offer it in the
 * place of Download (songFor.ts, reaching any song from it): their own song published as it, else
 * one Downloaded from it. A person is not offered their own song to Download while it is here.
 */
export async function downloadedSongs(): Promise<ReadonlyMap<string, string>> {
  return songsFor(songMemoriesOf(await songService.getSongInfos()), 'any');
}
