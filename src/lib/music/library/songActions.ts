/**
 * What a song's page of the Song Library does with the song (the interface study, 3.5 and 3.8, the
 * owner's choice 7 and the additions A2 and A7): a Download, said as the library's page says it;
 * Play, which opens the Published Song in the Player without keeping it; Practice and Approach,
 * which need the song among the person's songs, so take it there first when it is not; "Edit a
 * copy", which opens it in the composer, or Edit, which opens the person's own song there; and
 * Share, which copies the page's address. An action that waits for a file or a Download
 * before it goes to the Player or the composer asks `still` just before it goes: a person who has
 * opened another song or left the page meanwhile stays where they are, and a Download that ended
 * stays in their songs, said by its toast. Loaded only while the music switch is on.
 */
import { goto } from '$app/navigation';
import { waitForSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
import { resolve } from '$app/paths';
import { convertedSongLostNotes, isForeignSong, songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { asyncSelect } from '$stores/AsyncPromptStore.svelte';
import { mustPickFirst, pickFirst } from '../songGuard';
import { isListeningRefusal } from './readerPass';
import { openInPlayer, playUnsavedInPlayer, type HandedMode } from '$stores/PlayerSongRoute';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import type { LibrarySong, MusicError } from '../contract';
import { messageOf, musicText } from '../messages';
import type { MusicAppService } from '../service';
import { sayWithPlace } from '../songPlaces.svelte';
import { songFor, songMemoriesOf } from './songFor';
import {
  downloadPublishedSong,
  type DownloadForm,
  type DownloadReuse,
  type FileAnswer,
} from './download';

/** What to say of a call that ended with `error`. */
export function errorText(error: MusicError): string {
  const message = messageOf(error);
  return message === null ? t('library:no_answer') : musicText(message);
}

/** Why a Download made nothing, said as a toast. */
function sayNotDownloaded(song: LibrarySong, error: MusicError | null): void {
  // The Listening Limit's refusals are said by their own question, as the read met them.
  if (isListeningRefusal(error)) return;
  logger.error(
    t('toast:song_not_downloaded'),
    error === null ? t('library:not_a_song', { song_name: song.title }) : errorText(error)
  );
}

export type DownloadWords = 'first' | 'again' | 'new-version';

const REUSE: Record<DownloadWords, DownloadReuse> = {
  first: 'any',
  again: 'none',
  'new-version': 'this-version',
};

/**
 * Takes `song` into the person's songs and says so, with where it went; answers the ID of their
 * song, or null when nothing came. `again` makes another copy of a song the person has, and says
 * that it did; `new-version` makes one unless they have a copy of that version already, which is
 * then the answer, said as there; for a first, a song the person has already is the answer. `form`
 * says what the copy made is (DownloadForm).
 */
export async function downloadAndSay(
  service: MusicAppService,
  song: LibrarySong,
  words: DownloadWords = 'first',
  form: DownloadForm = 'as-published'
): Promise<string | null> {
  try {
    const outcome = await downloadPublishedSong(service, song, { reuse: REUSE[words], form });
    if (!outcome.ok) {
      sayNotDownloaded(song, outcome.error);
      return null;
    }
    if (outcome.already && words === 'new-version')
      sayWithPlace(
        t('library_song:new_version_already', { song_name: song.title }),
        (text) => logger.success(t('toast:already_downloaded'), text),
        [outcome.songId]
      );
    if (!outcome.already) {
      emit('library.song.downloaded', { detail: words });
      const said =
        words === 'again'
          ? t('library_song:downloaded_again', { song_name: song.title })
          : words === 'new-version'
            ? t('library_song:new_version_downloaded', { song_name: song.title })
            : t('library:downloaded', { song_name: song.title });
      sayWithPlace(said, (text) => logger.success(t('logs:song_downloaded'), text), [
        outcome.songId,
      ]);
      if (outcome.lostNotes)
        logger.warn(t('toast:notes_wont_play'), t('logs:converted_song_stranded_notes'));
    }
    return outcome.songId;
  } catch (error) {
    console.error('library: the Download failed', error);
    sayNotDownloaded(song, null);
    return null;
  }
}

/** The song a Published Song's file holds, read as this game's: converted when it is the other's. */
export function songOfFile(
  song: Pick<LibrarySong, 'title'>,
  serialized: SerializedSong
): { readonly song: RecordedSong | ComposedSong; readonly lostNotes: boolean } | null {
  // Asked before parsing: the conversion rewrites the game the song says it was made for.
  const foreign = isForeignSong(serialized);
  let parsed: unknown;
  try {
    parsed = songService.parseSong({ ...serialized, id: null, folderId: null });
  } catch (error) {
    console.error('library: the file is no song', error);
    return null;
  }
  if (!(parsed instanceof RecordedSong) && !(parsed instanceof ComposedSong)) return null;
  parsed.name = song.title;
  return { song: parsed, lostNotes: foreign && convertedSongLostNotes(parsed) };
}

/**
 * Opens the Published Song in the Player without taking it into the person's songs (the owner's
 * choice 7): converted when it is the other game's, with the App's own warning when notes were
 * lost. `file` reads its file, once for the page.
 */
export async function playPublished(
  song: LibrarySong,
  file: () => Promise<FileAnswer>,
  still: () => boolean
): Promise<void> {
  let read: FileAnswer;
  try {
    read = await file();
  } catch (error) {
    console.error('library: the file did not come', error);
    read = { ok: false, error: { code: 'NO_ANSWER' } };
  }
  if (!read.ok) {
    sayNotDownloaded(song, read.error);
    return;
  }
  const opened = songOfFile(song, read.song);
  if (opened === null) {
    sayNotDownloaded(song, null);
    return;
  }
  if (!still()) return;
  if (opened.lostNotes)
    logger.warn(t('toast:notes_wont_play'), t('logs:converted_song_stranded_notes'));
  emit('library.song.opened', { detail: 'play' });
  await playUnsavedInPlayer(opened.song);
}

/**
 * Practising needs the song among the person's songs (the owner's choice 7), and Practice and
 * Approach are both practising: one press opens the person's copy (`have`) in that mode, or takes
 * the song into their songs first, says so, and opens the new copy.
 */
export async function practise(
  service: MusicAppService,
  song: LibrarySong,
  mode: Exclude<HandedMode, 'play'>,
  have: string | null,
  still: () => boolean
): Promise<void> {
  const id = have ?? (await downloadAndSay(service, song));
  if (id === null || !still()) return;
  emit('library.song.opened', { detail: mode });
  await openInPlayer(id, mode);
}

type EditChoice = 'open' | 'new' | 'cancel';

/**
 * "Edit a copy" (A7), opened in the composer, where saving changes the song opened: with no copy,
 * a Download of one; with one, which may hold the person's own changes, the person chooses to open
 * it or to make a new copy, opening the one they have first and focused, as it changes nothing.
 * A new copy is made as the composer needs it: one song, composed, that remembers the Published
 * Song it came from and counts as one Download, so that the composer asks no name for a composed
 * version and leaves no second song. With `offerNew` false, when the service gives no answer, the
 * copy they have opens as it is.
 */
export async function editCopy(
  service: MusicAppService,
  song: LibrarySong,
  have: string | null,
  still: () => boolean,
  offerNew = true
): Promise<void> {
  let id: string | null;
  if (have === null) id = await downloadAndSay(service, song, 'first', 'composed');
  else if (!offerNew) id = have;
  else {
    const choice = await asyncSelect<EditChoice>(
      t('library_song:edit_copy_question', { song_name: song.title }),
      [
        {
          value: 'open',
          text: t('library_song:edit_copy_open'),
          description: t('library_song:edit_copy_open_text'),
        },
        {
          value: 'new',
          text: t('library_song:edit_copy_new'),
          description: t('library_song:edit_copy_new_text'),
        },
        { value: 'cancel', text: t('common:cancel') },
      ],
      true,
      { focus: 'open' }
    );
    if (choice === 'open') id = have;
    else if (choice === 'new') id = await downloadAndSay(service, song, 'again', 'composed');
    else return;
  }
  if (id === null) return;
  await waitForSurfaceHistory();
  if (!still()) return;
  emit('library.song.opened', { detail: 'composer' });
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the song's ID after it
  await goto(`${resolve('/composer')}?songId=${encodeURIComponent(id)}`);
}

/**
 * Edit, on the page of the person's own Published Song (songFor.ts): opens their song `id` itself
 * in the composer, no copy made, as their song's row does: a recorded song opens composed, said so,
 * and one changed on another device waits for the person to pick a version.
 */
export async function editYourSong(id: string, still: () => boolean): Promise<void> {
  const stored = songsStore.songs.find((one) => one.id === id);
  if (stored?.type === 'recorded')
    logger.warn(
      t('toast:converted_to_composed'),
      t('logs:converting_recorded_to_composed_warning')
    );
  if (mustPickFirst(id) && !(await pickFirst(id, stored?.name ?? ''))) return;
  await waitForSurfaceHistory();
  if (!still()) return;
  emit('library.song.opened', { detail: 'composer' });
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the song's ID after it
  await goto(`${resolve('/composer')}?songId=${encodeURIComponent(id)}`);
}

/**
 * Share: copies `address`, the song's page in the App, and says so; never the device's share
 * sheet, as an author's page's Share does too.
 */
export async function shareSong(address: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(address);
    emit('library.song.shared');
    logger.success(t('library_song:link_copied'));
  } catch (error) {
    console.error('library: the link was not copied', error);
    logger.error(t('library_song:link_not_copied'));
  }
}

/**
 * The person's own song for the Published Song `id`, if it is on this device, read now (songFor.ts):
 * `own`, the song published as it; `ownOrDownload`, that, else a Download of it, which is their song
 * back for a page that knows `id` is theirs and for the App's own game.
 */
export async function ownSongsFor(
  id: string
): Promise<{ readonly own: string | null; readonly ownOrDownload: string | null }> {
  const songs = songMemoriesOf(await songService.getSongInfos());
  return { own: songFor(id, songs, 'own'), ownOrDownload: songFor(id, songs, 'own-or-download') };
}
