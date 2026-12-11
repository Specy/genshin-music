/**
 * What a Share Link's page does with the song it opens (the share-links design, "The page a Share
 * Link opens"; specy-services' decision 0047): reads its file at the version the page answered,
 * with no Reader Pass and nothing counted; works out its facts on this device, as a Download's page
 * shows them, with the song format package; plays it in the Player without keeping it; adds it to
 * the person's songs, always only on this device, as a file handed to another person is taken
 * (serializedExport: the receipt of the Published Song it is kept, what it was published as
 * forgotten, in no folder), with its own name, which the page itself never shows; and, as a
 * Library song's page does, opens it to Practice, to Approach and to edit a copy, which add it
 * first when the person has no copy from the link. A song added is remembered for the link on this
 * device (./shareNotes.ts), so that the page opened again offers it. Loaded only while the music
 * switch is on, by the link's page.
 */
import { convertedSongLostNotes, isForeignSong, songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { serializedExport } from '$core/Songs/songLibrary';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { waitForSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { asyncSelect } from '$stores/AsyncPromptStore.svelte';
import { openInPlayer, playUnsavedInPlayer, type HandedMode } from '$stores/PlayerSongRoute';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import { decodeSongFileInWorker } from '$lib/sync/songFileWorker';
import {
  COMPLEXITY_LEVELS,
  FITS_ONE_KEYBOARD_FROM,
  GAMES,
  PUBLISHED_KINDS,
  type Complexity,
  type Game,
  type MusicError,
  type PublishedKind,
  type ShareLinkPage,
} from './contract';
import type { MusicAppService } from './service';
import { composedOf } from './library/download';
import { sayWithPlace } from './songPlaces.svelte';
import { shareNotes, type ShareNote, type ShareNotes } from './shareNotes';

/**
 * The file of a link's song, read: the song as its sharer's App stores it, or why there is none:
 * `moved` when the song is no longer at the page's version (or the link ended meanwhile), whose
 * page is then read again; `not-a-song` for a file that is no song this App opens.
 */
export type SharedFileRead =
  | { readonly ok: true; readonly song: SerializedSong }
  | { readonly ok: false; readonly kind: 'moved' | 'not-a-song' }
  | { readonly ok: false; readonly kind: 'failed'; readonly error: MusicError };

/** Reads the file of the link's song at the version its page answered. */
export async function readSharedFile(
  service: MusicAppService,
  page: Pick<ShareLinkPage, 'id' | 'version'>
): Promise<SharedFileRead> {
  let answer: Awaited<ReturnType<typeof service.public.shares.file>>;
  try {
    answer = await service.public.shares.file({ id: page.id, version: page.version });
  } catch (error) {
    console.error('music: the shared song was not read', error);
    answer = { ok: false, error: { code: 'NO_ANSWER' } };
  }
  if (!answer.ok)
    return answer.error.code === 'SHARE_LINK_NOT_FOUND'
      ? { ok: false, kind: 'moved' }
      : { ok: false, kind: 'failed', error: answer.error };
  const bytes = new Uint8Array(await answer.value.file.arrayBuffer());
  // The song's own ID is not the reader's to know: the copy added takes a new one.
  const song = await decodeSongFileInWorker(bytes, page.id);
  return song === null ? { ok: false, kind: 'not-a-song' } : { ok: true, song };
}

/** What the page shows of the song, worked out from its file on this device. */
export interface SharedFacts {
  readonly game: Game;
  readonly kind: PublishedKind;
  /** The instruments of its tracks that hold notes, by the names the file gives, each once. */
  readonly instruments: readonly string[];
  readonly complexity: Complexity;
  /** Its Keyboard Fit, in percent. */
  readonly keyboardFit: number;
  /** The instrument that has a key for every note, for a song that fits one keyboard whole. */
  readonly fitOn: string | null;
}

/**
 * The facts of the song a link opens, worked out as the service works out a Published Song's
 * (./library/publishFacts.ts): null for a file the format refuses, and for a chart, which the App
 * does not share. The format's reading is loaded only here, as the page needs it.
 */
export async function sharedFacts(song: SerializedSong): Promise<SharedFacts | null> {
  const { complexity, keyboardFit, readSong, songFacts } = await import('@specy/song-format');
  // As JSON reads it back, as the file held it, under no ID.
  const read = readSong(JSON.parse(JSON.stringify({ ...song, id: null })));
  if (!read.ok || read.song.type === 'vsrg') return null;
  const facts = songFacts(read.song);
  const kind = PUBLISHED_KINDS.find((known) => known === facts.kind);
  const game = GAMES.find((known) => known === read.game);
  const level = COMPLEXITY_LEVELS.find((known) => known === complexity(read.song).level);
  if (kind === undefined || game === undefined || level === undefined) return null;
  const fit = keyboardFit(read.song);
  return {
    game,
    kind,
    instruments: facts.instruments,
    complexity: level,
    keyboardFit: fit.percent,
    fitOn: fit.percent >= FITS_ONE_KEYBOARD_FROM ? fit.instrument : null,
  };
}

/**
 * The song a file holds, as this game's: converted when it is the other's, with whether that left
 * notes no instrument here plays. Null for what is no song the Player opens, as a chart.
 */
function opened(
  song: SerializedSong
): { readonly song: RecordedSong | ComposedSong; readonly lostNotes: boolean } | null {
  // Asked before parsing: the conversion rewrites the game the song says it was made for.
  const foreign = isForeignSong(song);
  let parsed: unknown;
  try {
    parsed = songService.parseSong(serializedExport({ ...song, id: null, folderId: null }));
  } catch (error) {
    console.error('music: the shared file is no song', error);
    return null;
  }
  if (!(parsed instanceof RecordedSong) && !(parsed instanceof ComposedSong)) return null;
  return { song: parsed, lostNotes: foreign && convertedSongLostNotes(parsed) };
}

/**
 * Play: opens the link's song in the Player without keeping it, once the person is still on the
 * page (`still`). Answers whether it did.
 */
export async function playShared(song: SerializedSong, still: () => boolean): Promise<boolean> {
  const got = opened(song);
  if (got === null) {
    logger.error(t('toast:cant_open_link'), t('shared_song:not_a_song'));
    return false;
  }
  if (!still()) return false;
  if (got.lostNotes)
    logger.warn(t('toast:notes_wont_play'), t('logs:converted_song_stranded_notes'));
  emit('library.share.played');
  await playUnsavedInPlayer(got.song);
  return true;
}

/**
 * What a copy added from a link is: the song as it was shared, or (for Edit a copy) a composed song,
 * as the composer makes a recorded one it opens, so that saving there asks no name and leaves no
 * second song.
 */
export type SharedForm = 'as-shared' | 'composed';

/**
 * "Add to my songs" (and "Add the new version"): a copy of the link's song among the person's songs,
 * always only on this device, leaving their last choice of place as it was: they move it to their
 * account themselves if they want it there. It keeps the name its sharer gave it. The song added is
 * remembered for the link, with the version it came from. Answers the new song's ID, or null when
 * nothing was added.
 */
export async function addShared(
  link: Pick<ShareLinkPage, 'id' | 'version'>,
  song: SerializedSong,
  notes: ShareNotes = shareNotes,
  form: SharedForm = 'as-shared'
): Promise<string | null> {
  const got = opened(song);
  if (got === null) {
    logger.error(t('toast:cant_open_link'), t('shared_song:not_a_song'));
    return null;
  }
  const made =
    form === 'composed' && got.song instanceof RecordedSong ? composedOf(got.song) : got.song;
  let songId: string;
  try {
    songId = await songsStore.addSong(made, 'device');
  } catch (error) {
    console.error('music: the shared song was not added', error);
    logger.error(t('toast:song_not_added'));
    return null;
  }
  await notes.keep(link.id, { songId, version: link.version });
  emit('library.share.added');
  sayWithPlace(
    t('shared_song:added', { song_name: made.name }),
    (text) => logger.success(t('toast:song_added'), text),
    [songId]
  );
  if (got.lostNotes)
    logger.warn(t('toast:notes_wont_play'), t('logs:converted_song_stranded_notes'));
  return songId;
}

/**
 * Practice and Approach, which need the song among the person's songs, as a Library song's do: one
 * press opens the person's copy from this link (`kept`) in that mode, or adds the song first, says
 * so, and opens the new copy, once the person is still on the page (`still`). Answers the ID of a
 * song it added, or null when it added none.
 */
export async function practiseShared(
  link: Pick<ShareLinkPage, 'id' | 'version'>,
  song: SerializedSong,
  mode: Exclude<HandedMode, 'play'>,
  kept: string | null,
  still: () => boolean
): Promise<string | null> {
  const added = kept === null ? await addShared(link, song) : null;
  const id = kept ?? added;
  if (id !== null && still()) await openInPlayer(id, mode);
  return added;
}

type EditChoice = 'open' | 'new' | 'cancel';

/**
 * Edit a copy, opened in the composer, as a Library song's: with no copy from this link, the song
 * added first, composed (SharedForm); with one, which may hold the person's own changes, they choose
 * to open it or to add a new copy, the one they have first and focused, as it changes nothing.
 * `title` is the page's title. Answers the ID of a song it added, or null when it added none.
 */
export async function editShared(
  link: Pick<ShareLinkPage, 'id' | 'version'>,
  song: SerializedSong,
  title: string,
  kept: string | null,
  still: () => boolean
): Promise<string | null> {
  let added: string | null = null;
  let id: string | null;
  if (kept === null) id = added = await addShared(link, song, shareNotes, 'composed');
  else {
    const choice = await asyncSelect<EditChoice>(
      t('library_song:edit_copy_question', { song_name: title }),
      [
        {
          value: 'open',
          text: t('library_song:edit_copy_open'),
          description: t('library_song:edit_copy_open_text'),
        },
        {
          value: 'new',
          text: t('library_song:edit_copy_new'),
          description: t('shared_song:edit_copy_new_text'),
        },
        { value: 'cancel', text: t('common:cancel') },
      ],
      true,
      { focus: 'open' }
    );
    if (choice === 'open') id = kept;
    else if (choice === 'new') id = added = await addShared(link, song, shareNotes, 'composed');
    else return null;
  }
  if (id === null) return added;
  await waitForSurfaceHistory();
  if (!still()) return added;
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the song's ID after it
  await goto(`${resolve('/composer')}?songId=${encodeURIComponent(id)}`);
  return added;
}

/**
 * The note this device keeps for the link `link`, while the song it names is still among the
 * person's songs: a note whose song is gone is forgotten, and the page offers what a first visit
 * gets.
 */
export async function noteOf(
  link: string,
  notes: ShareNotes = shareNotes
): Promise<ShareNote | null> {
  const note = await notes.note(link);
  if (note === null) return null;
  let here: boolean;
  try {
    // notes unread: a damaged song (its notes gone) is here too
    here = await songService.songExists(note.songId);
  } catch (error) {
    console.warn('music: the song of a shared link was not looked for', error);
    return note;
  }
  if (here) return note;
  await notes.forget(link);
  return null;
}
