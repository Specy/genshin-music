/**
 * Publishing one of the person's songs in the Song Library, publishing it again and taking it down
 * (the interface study, 3.9, 3.14 and 3.16; the owner's choices 8, 12 and 13), apart from the
 * page that does it (PublishPage.svelte): its address, what the form holds and checks, what is
 * sent, where each refusal of the service is shown, the form kept through a sign-in, and what the
 * person's song remembers of it. A Published Song is a copy: the person's song is never changed by
 * publishing, but for remembering what it was published as. Loaded only while the music switch is
 * on; what works out a song's facts is apart (./publishFacts.ts), as it loads the song format.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { ReadQuery } from './view';
import { resolve } from '$app/paths';
import { APP_NAME } from '$core/legacyConfig';
import { songService } from '$core/Services/SongService';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import {
  libraryAfterPublishing,
  libraryOfCopy,
  readSongLibrary,
  type LibraryReceipt,
  type SongLibrary,
} from '$core/Songs/songLibrary';
import { songsStore } from '$stores/SongsStore.svelte';
import { accountStore } from '$stores/AccountStore.svelte';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { gotoAfterSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
import { syncHooks } from '$lib/sync/hooks';
import { encodeSongFileInWorker } from '$lib/sync/songFileWorker';
import { inCurrentFormat } from '$lib/sync/serviceSong';
import { language, t } from '$i18n/binding.svelte';
import {
  PUBLISHED_ARTIST_MAX,
  PUBLISHED_DESCRIPTION_MAX,
  PUBLISHED_TITLE_MAX,
  SONG_CATEGORIES,
  SONG_CATEGORIES_MAX,
  type MusicError,
  type OwnPublishedSong,
  type PublishedText,
  type SignInReturn,
  type SongCategory,
} from '../contract';
import { signIn } from '../account';
import { messageOf, musicText, textFaultText, type MusicMessage } from '../messages';
import type { MusicAppService } from '../service';
import { newSignInMark } from '../signInReturn';
import {
  descriptionFault,
  publishedTitleFault,
  shownLineFault,
  type TextFault,
  type TitleFault,
} from '../text';
import { cutToLength, withoutRefusedCharacters } from '../textFit';
import { pickFirst } from '../songGuard';
import { songMemoriesOf, type SongMemory } from './songFor';
import { music, whenSessionEnds } from '../switch.svelte';
import { publishedSongsChanged } from './publishedChanges.svelte';

/** The address's name for the person's own song the page publishes. */
export const PUBLISH_ADDRESS_SONG = 'song';
/** The address's name for the Published Song the person chose to publish again, when they chose one. */
export const PUBLISH_ADDRESS_AS = 'as';

/** The longest song ID an address may name: the App's own IDs are far shorter. */
const SONG_ID_MAX = 128;

/** An ID from the address: null for none, or for one longer than any the App gives. */
function idFrom(params: ReadQuery, name: string): string | null {
  const id = params.get(name);
  return id !== null && id !== '' && id.length <= SONG_ID_MAX ? id : null;
}

/** The person's song the page publishes, from its address: null for none. */
export function readPublishSong(params: ReadQuery): string | null {
  return idFrom(params, PUBLISH_ADDRESS_SONG);
}

/**
 * The Published Song the person chose to publish again, from the address: null when they chose
 * none, and the page publishes again whatever their song remembers.
 */
export function readPublishAs(params: ReadQuery): string | null {
  return idFrom(params, PUBLISH_ADDRESS_AS);
}

/**
 * Opens the page that publishes the person's song `songId`, first or again; `as`: the Published
 * Song the person chose to publish again, which the page checks their song still remembers.
 *
 * The form's own entry in the history is marked as opened by the App (`publishOpenedInApp`), so
 * that its Cancel goes back only to a page of the App's; the form opened by its address (a reload,
 * a new tab, back from signing in) has no mark. `replacing`: the form replaces its own address,
 * keeping the mark it had.
 */
export async function openPublishPage(
  songId: string,
  as: string | null = null,
  options: { readonly replacing?: { readonly openedInApp: boolean } } = {}
): Promise<void> {
  const path = resolve('/[library=library]/publish', { library: 'library' });
  const chosen = as === null ? '' : `&${PUBLISH_ADDRESS_AS}=${encodeURIComponent(as)}`;
  const address = `${path}?${PUBLISH_ADDRESS_SONG}=${encodeURIComponent(songId)}${chosen}`;
  const replacing = options.replacing;
  const state: App.PageState =
    replacing === undefined || replacing.openedInApp ? { publishOpenedInApp: true } : {};
  await gotoAfterSurfaceHistory(address, {
    replace: replacing !== undefined,
    ...(replacing !== undefined ? { reset: false } : {}),
    state,
  });
}

/** The kinds of song the Song Library takes: a chart is refused (CHART_NOT_ACCEPTED). */
export function publishable(type: string): boolean {
  return type === 'recorded' || type === 'composed';
}

/** What the page's form holds while the person types. */
export interface PublishForm {
  readonly title: string;
  readonly artist: string;
  readonly description: string;
  readonly categories: readonly SongCategory[];
  /** The Published Song it says it was edited from, making it a Remix; null for none. */
  readonly remixOf: string | null;
}

/** An @ in any form NFKC makes one (holdsHandleMark), with the spaces after it. */
const HANDLE_MARKS = /[@\u{FE6B}\u{FF20}]\s*/gu;

/**
 * The form for a first publishing of `song`: its name as the title, without the characters no title
 * may hold, an @ included, and cut by whole characters, and its credit as it remembers it.
 */
export function firstForm(song: Pick<SerializedSong, 'name'>, remixOf: string | null): PublishForm {
  return {
    title: cutToLength(
      withoutRefusedCharacters(song.name, false).replace(HANDLE_MARKS, '').trim(),
      PUBLISHED_TITLE_MAX
    ).trim(),
    artist: '',
    description: '',
    categories: [],
    remixOf,
  };
}

/** The form for publishing `published` again: its text as the library has it now. */
export function againForm(published: OwnPublishedSong): PublishForm {
  return {
    title: published.title,
    artist: published.artist ?? '',
    description: published.description ?? '',
    categories: [...published.categories],
    remixOf: published.remixOf,
  };
}

export function sameForm(a: PublishForm, b: PublishForm): boolean {
  return (
    a.title === b.title &&
    a.artist === b.artist &&
    a.description === b.description &&
    a.remixOf === b.remixOf &&
    a.categories.length === b.categories.length &&
    a.categories.every((category, at) => b.categories[at] === category)
  );
}

/** The categories with `category` added or taken away, in the Contract's order, up to the most. */
export function toggledCategory(
  categories: readonly SongCategory[],
  category: SongCategory
): readonly SongCategory[] {
  const chosen = categories.includes(category)
    ? categories.filter((one) => one !== category)
    : categories.length < SONG_CATEGORIES_MAX
      ? [...categories, category]
      : categories;
  return SONG_CATEGORIES.filter((one) => chosen.includes(one));
}

/** The form fields a problem is said under. */
const PUBLISH_FIELDS = ['title', 'artist', 'description'] as const;
export type PublishField = (typeof PUBLISH_FIELDS)[number];

/**
 * What is wrong with a field: what the App checks itself, by the Contract's rules of text (TextFault),
 * or what the service's check refused.
 */
export interface PublishProblem {
  readonly field: PublishField;
  readonly kind: TextFault | TitleFault | 'refused';
}

const LIMITS = {
  title: PUBLISHED_TITLE_MAX,
  artist: PUBLISHED_ARTIST_MAX,
  description: PUBLISHED_DESCRIPTION_MAX,
} as const satisfies Readonly<Record<PublishField, number>>;

/** The longest each field may be, once trimmed. */
export function limitOf(field: PublishField): number {
  return LIMITS[field];
}

/**
 * What the App checks before sending, in the order of the fields: each text under the Contract's own
 * rules (../text.ts), as the service reads it, so that the service refuses none of them. A title is
 * needed; an artist or a description left empty is none. What the words say is the automatic
 * check's, on the server.
 */
export function formProblems(form: PublishForm): PublishProblem[] {
  const faults = {
    title: publishedTitleFault(form.title),
    artist: form.artist.trim() === '' ? null : shownLineFault(form.artist, LIMITS.artist),
    description:
      form.description.trim() === ''
        ? null
        : descriptionFault(form.description, LIMITS.description),
  } as const satisfies Readonly<Record<PublishField, TextFault | TitleFault | null>>;
  return PUBLISH_FIELDS.flatMap((field) => {
    const kind = faults[field];
    return kind === null ? [] : [{ field, kind }];
  });
}

/** What a problem says, under its field. */
export function problemText(problem: PublishProblem): string {
  switch (problem.kind) {
    case 'empty':
      return t('publish:title_empty');
    case 'too-long':
      return t('publish:too_long', {
        max: new Intl.NumberFormat(language()).format(LIMITS[problem.field]),
      });
    case 'refused':
      return t('music:text_refused');
    default:
      return textFaultText(problem.kind);
  }
}

/** What is sent of the form: each text trimmed, one left empty left out, as the Contract takes them. */
export function textOf(form: PublishForm): PublishedText {
  const artist = form.artist.trim();
  const description = form.description.trim();
  return {
    title: form.title.trim(),
    ...(artist !== '' && { artist }),
    ...(description !== '' && { description }),
    categories: [...form.categories],
    ...(form.remixOf !== null && { remixOf: form.remixOf }),
  };
}

/**
 * The person's song as it is sent: a copy in the current format, whatever format the device keeps
 * it in (ADR-0024), carrying nothing that is theirs alone. No `library` field and no Last Editor,
 * which no Published Song's file may carry (FILE_REMEMBERS_LIBRARY): the Song Library's own files
 * name nobody it did not sign for (ADR 0027). None of the device's own ID or folder. The dates the
 * song was created and last changed stay. The person's song itself is not touched.
 */
export function publishedCopyOf(song: SerializedSong): SerializedSong {
  const copy: SerializedSong = { ...inCurrentFormat(song), id: null, folderId: null };
  delete copy.library;
  delete copy.editedBy;
  return copy;
}

/** The file of a publishing: the copy (publishedCopyOf), compressed as a Synced Song's is. */
export async function publishFileOf(song: SerializedSong): Promise<File> {
  return new File([await encodeSongFileInWorker(publishedCopyOf(song))], 'song.json.gz', {
    type: 'application/gzip',
  });
}

/**
 * Where a refusal of a publishing is shown (the interface study, 3.14 and 3.16): under the fields
 * whose text the check refused; at the credit for the song named as the original; above Publish,
 * saying what the person can do, for what is about the song or the person rather than a field,
 * and for the song the library already shows with these notes, the person's own or another's; the
 * signed-out state; the state of a Published Song that is gone; a toast for no answer, the form
 * kept; and the App's general words for a fault of the App.
 */
export type RefusalPlace =
  | { readonly at: 'fields'; readonly fields: readonly PublishField[] }
  | { readonly at: 'credit'; readonly message: MusicMessage }
  | {
      readonly at: 'song';
      readonly message: MusicMessage;
      /** What the person can do besides, when the message's words alone do not say it. */
      readonly help: 'text-only' | null;
    }
  | { readonly at: 'already'; readonly song: string; readonly own: boolean }
  | { readonly at: 'signed-out' | 'gone' | 'toast' | 'fault' };

export function refusalPlace(error: MusicError): RefusalPlace {
  switch (error.code) {
    case 'TEXT_REFUSED': {
      const fields = PUBLISH_FIELDS.filter((field) =>
        error.fields.some((refused) => refused === field)
      );
      if (fields.length > 0) return { at: 'fields', fields };
      if (error.fields.some((refused) => (refused as string) === 'file'))
        return { at: 'song', message: { key: 'text_refused' }, help: null };
      return { at: 'fault' };
    }
    case 'REMIX_NOT_FOUND':
    case 'REMIX_OF_ITSELF':
      return { at: 'credit', message: messageOf(error) ?? { key: 'no_answer' } };
    case 'SIGNED_OUT':
      return { at: 'signed-out' };
    case 'PUBLISHED_SONG_NOT_FOUND':
      return { at: 'gone' };
    case 'NO_ANSWER':
      return { at: 'toast' };
    case 'FILE_REMEMBERS_LIBRARY':
      return { at: 'fault' };
    case 'ALREADY_IN_LIBRARY':
      return { at: 'already', song: error.song, own: error.own };
    case 'GAME_CHANGED':
      return { at: 'song', message: messageOf(error) ?? { key: 'no_answer' }, help: 'text-only' };
    default: {
      const message = messageOf(error);
      return message === null ? { at: 'fault' } : { at: 'song', message, help: null };
    }
  }
}

/** Where the form typed while signed out waits, in this tab, and for how long. */
const KEPT = `${APP_NAME}_music_publish_kept`;
const KEPT_FOR_MS = 30 * 60 * 1000;

interface Kept {
  readonly songId: string;
  readonly form: PublishForm;
  /** The mark of the sign-in it was kept for (signInReturn.ts). */
  readonly mark: string;
  readonly at: number;
}

function forgetKept(): void {
  try {
    sessionStorage.removeItem(KEPT);
  } catch (error) {
    console.warn('library: the form kept was not forgotten', error);
  }
}

/** A form as it was kept, read back field by field: null for anything that is not one. */
function readForm(value: unknown): PublishForm | null {
  if (typeof value !== 'object' || value === null) return null;
  const title = 'title' in value ? value.title : undefined;
  const artist = 'artist' in value ? value.artist : undefined;
  const description = 'description' in value ? value.description : undefined;
  const categories = 'categories' in value ? value.categories : undefined;
  const remixOf = 'remixOf' in value ? value.remixOf : undefined;
  if (typeof title !== 'string' || typeof artist !== 'string' || typeof description !== 'string')
    return null;
  if (remixOf !== null && typeof remixOf !== 'string') return null;
  if (!Array.isArray(categories)) return null;
  const known = SONG_CATEGORIES.filter((category) =>
    categories.some((one: unknown) => one === category)
  );
  return { title, artist, description, categories: known.slice(0, SONG_CATEGORIES_MAX), remixOf };
}

function readKept(): Kept | null {
  let kept: unknown;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
  } catch {
    return null;
  }
  if (typeof kept !== 'object' || kept === null) return null;
  const songId = 'songId' in kept ? kept.songId : undefined;
  const mark = 'mark' in kept ? kept.mark : undefined;
  const at = 'at' in kept ? kept.at : undefined;
  const form = readForm('form' in kept ? kept.form : undefined);
  if (typeof songId !== 'string' || typeof mark !== 'string' || typeof at !== 'number') return null;
  return form === null ? null : { songId, form, mark, at };
}

/**
 * Signs in from the form, signed out (the study's "Sign in to publish"): what was typed is kept in
 * this tab for the sign-in started here and for no other. Answers whether the browser is leaving;
 * when it is not, nothing stays kept.
 */
export async function signInToPublish(
  songId: string,
  form: PublishForm,
  now: number = Date.now()
): Promise<boolean> {
  const mark = newSignInMark();
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ songId, form, mark, at: now } satisfies Kept));
  } catch (error) {
    console.warn('library: the form was not kept', error);
  }
  const leaving = await signIn(mark);
  if (!leaving) forgetKept();
  return leaving;
}

/**
 * The form kept for the song `songId`, taken as the App opens again after the sign-in it was kept
 * for: the form when that sign-in's own return (`returned`, asked by its mark) says it signed in,
 * while it is fresh; null otherwise, as the song page's kept score is (review.svelte.ts). Whatever
 * it answers, nothing stays kept: a form is put back once, and never after another sign-in, one
 * that failed or was cancelled, or none.
 */
export function takeKeptForm(
  songId: string,
  returned: (mark: string) => SignInReturn | null,
  now: number = Date.now()
): PublishForm | null {
  const kept = readKept();
  forgetKept();
  if (kept === null || kept.songId !== songId || now - kept.at > KEPT_FOR_MS) return null;
  return returned(kept.mark)?.kind === 'signed-in' ? kept.form : null;
}

/** The Account signed in now: null while nobody is. */
function signedIn(): string | null {
  return accountStore.state.kind === 'signed-in' ? accountStore.state.profile.id : null;
}

/**
 * Writes what the person's song `songId`, named `name`, remembers of the Song Library as `change`
 * makes it of what it remembers when it is written, and nothing else of it (setSongLibrary). Written
 * as sync writes a rename (syncHooks.remembering): no change of its content, so that an editor
 * holding it open saves into it as before, and it reaches the person's other devices as any change
 * of the song does. A song changed on another device is written once the person has picked one of
 * its versions (songGuard), and not at all when they do not. Answers whether it was written.
 */
async function rememberOf(
  songId: string,
  name: string,
  change: (library: SongLibrary | undefined) => SongLibrary | undefined
): Promise<boolean> {
  let written = false;
  // Twice at most: a version picked, the song is no longer marked.
  for (let tries = 0; tries < 2 && !written; tries++) {
    written = await syncHooks.remembering(songId, () => songService.setSongLibrary(songId, change));
    if (!written && !(await pickFirst(songId, name))) break;
  }
  songsStore.sync();
  void readPublishedSongs();
  return written;
}

/**
 * The person's song `songId`, named `name`, remembers that it was published, or published again,
 * as `publishedId`, with the Library Receipt the service answered, when it answered one: `withFile`
 * false when it was published again with its text alone (libraryAfterPublishing). Answers whether
 * it does.
 */
export function rememberPublished(
  songId: string,
  name: string,
  publishedId: string,
  withFile = true,
  receipt?: LibraryReceipt
): Promise<boolean> {
  return rememberOf(songId, name, (library) =>
    libraryAfterPublishing(library, publishedId, withFile, receipt)
  );
}

/**
 * Each of the person's songs that remembers it was published as `publishedId` forgets it, once it
 * is not in the library under their Account; where a Download came from stays. Each is looked at
 * again as it is written: a song published again as another meanwhile keeps that.
 */
export async function forgetPublished(publishedId: string): Promise<void> {
  for (const song of await songsPublishedAs(publishedId))
    await rememberOf(song.id, song.name, (library) =>
      library?.publishedAs?.id === publishedId ? libraryOfCopy(library) : library
    );
}

/** The person's songs that remember being published as `publishedId`. */
async function songsPublishedAs(
  publishedId: string
): Promise<{ readonly id: string; readonly name: string }[]> {
  return (await songService.getSongInfos()).flatMap(({ song: { id, name, library } }) =>
    readSongLibrary(library)?.publishedAs?.id === publishedId ? [{ id, name }] : []
  );
}

/**
 * Asks `question`, with its safe answer focused, for the session `session` only: it closes
 * unanswered (null) as soon as someone else is signed in, here or in another tab.
 */
async function askInSession(question: string, session: number): Promise<boolean | null> {
  if (music.session !== session) return null;
  const ended = new AbortController();
  const stop = whenSessionEnds(() => ended.abort());
  try {
    return await asyncConfirm(question, true, { safe: true, signal: ended.signal });
  } finally {
    stop();
  }
}

/**
 * Takes one of the person's own Published Songs down, after the study's question with its safe
 * answer focused (3.9): it leaves the library at once, with its Reviews; Downloads stay their
 * owners'. The person's song then forgets what it was published as. Everything here belongs to the
 * session it started in (music.session): the question closes when the session changes, and nothing
 * that names the song is said, nor anything remembered, once another session is on. One the service
 * does not find under this Account (taken down from another device, or published from another
 * Account) is said so, and the person's song forgets it only once they say yes. Answers 'kept' when
 * the person kept it, or nothing was asked of the service; 'gone' once it is not in the library
 * under this Account; and 'failed' when the service did not take it down.
 */
export async function takeDown(
  service: MusicAppService,
  song: { readonly id: string; readonly title: string }
): Promise<'kept' | 'gone' | 'failed'> {
  const account = signedIn();
  if (account === null) return 'kept';
  const session = music.session;
  const sameSession = () => music.session === session;
  const agreed = await askInSession(
    t('publish:take_down_question', { title: song.title }),
    session
  );
  // The answer holds only for the session it was asked in.
  if (!sameSession()) {
    logger.warn(t('toast:account_changed'), t('places:versions_account_changed'));
    return 'kept';
  }
  if (agreed !== true) return 'kept';
  let got: Awaited<ReturnType<MusicAppService['library']['takeDown']>>;
  try {
    got = await service.library.takeDown({ id: song.id });
  } catch (error) {
    console.error('library: the song was not taken down', error);
    got = { ok: false, error: { code: 'NO_ANSWER' } };
  }
  if (got.ok || got.error.code === 'PUBLISHED_SONG_NOT_FOUND') publishedSongsChanged(account);
  // An answer that comes once another session is on says nothing of the song to it.
  if (!sameSession()) {
    console.warn('library: a take-down answered once another session was on');
    return got.ok ? 'gone' : 'kept';
  }
  if (got.ok) {
    logger.success(t('toast:song_taken_down'), t('publish:taken_down', { title: song.title }));
    await forgetPublished(song.id);
    return 'gone';
  }
  if (got.error.code !== 'PUBLISHED_SONG_NOT_FOUND') {
    logger.error(
      t('toast:song_not_taken_down'),
      musicText(messageOf(got.error) ?? { key: 'no_answer' })
    );
    return 'failed';
  }
  // Not this Account's, or no longer: the person's song forgets it only once they say so.
  if ((await songsPublishedAs(song.id)).length === 0) {
    if (sameSession()) logger.warn(t('toast:song_no_longer_published'));
    return 'gone';
  }
  const forget = await askInSession(t('publish:not_found_forget', { title: song.title }), session);
  if (forget === true && sameSession()) await forgetPublished(song.id);
  return 'gone';
}

/**
 * The Published Song each of the person's songs remembers it was published as, by the song's ID:
 * what the rows of the Songs panels read to offer "Publish update".
 */
export const publishedBySong = new SvelteMap<string, string>();
/**
 * The person's songs as the question of which one stands for a Published Song reads them
 * (songFor.ts), in the order they are listed, as last read with publishedBySong: what the "⋯" of
 * their own Published Songs reads to offer "Publish update".
 */
export const songMemories = new (class {
  list = $state.raw<readonly SongMemory[]>([]);
})();

let reading: Promise<void> | null = null;
let readAgain = false;

/**
 * Reads again which of the person's songs remember being published. The rows that ask in the same
 * turn share one read; one asked while a read is under way reads once more after it.
 */
export function readPublishedSongs(): Promise<void> {
  if (reading !== null) {
    readAgain = true;
    return reading;
  }
  const read = (async () => {
    do {
      await Promise.resolve();
      readAgain = false;
      const memories = songMemoriesOf(await songService.getSongInfos());
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
      const found = new Map<string, string>();
      for (const { id, library } of memories)
        if (library?.publishedAs !== undefined) found.set(id, library.publishedAs.id);
      for (const id of [...publishedBySong.keys()]) if (!found.has(id)) publishedBySong.delete(id);
      for (const [id, published] of found)
        if (publishedBySong.get(id) !== published) publishedBySong.set(id, published);
      songMemories.list = memories;
    } while (readAgain);
  })();
  reading = read.finally(() => {
    reading = null;
  });
  return reading;
}
