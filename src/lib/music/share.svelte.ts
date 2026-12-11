/**
 * Share, from a song's "⋯" menu (the share-links design; the music Apps' decision 0023, and
 * specy-services' decision 0047): what the press does with the song, as shareCase.ts says it, and
 * the Share dialog's state (src/lib/components/music/ShareDialog.svelte, placed once in MusicShell).
 *
 * The dialog always shows the address with a Copy button, and never copies on its own: after the
 * calls a link may need, Safari no longer lets the page write to the clipboard. It opens at once for
 * a song in the account, saying the link is on its way, while what sync holds back of the song is
 * sent (so that the link does not open an older version than the one on the screen) and the link is
 * made, or found, as `shares.create` answers the one a song has. A song only on this device is moved
 * to the account first once the person agrees, and a full account is said in the dialog with a way
 * to the account page; a person signed out is asked to sign in, by a sign-in marked for this song
 * (shareKept.ts), whose return carries on with that question. A Download as it was Downloaded needs
 * no account: its Library page's address with `?from=share`, at once.
 *
 * Stop sharing ends a song's link for good, after a question: sharing again makes a new one. Each
 * change of a link comes back to every device in the Account's changes, which sync keeps
 * (SyncState.links), so the "⋯" of a song with a link offers Stop sharing. Loaded only while the
 * music switch is on.
 */
import { songService } from '$core/Services/SongService';
import { readSongLibrary, sourceOf } from '$core/Songs/songLibrary';
import { syncStore } from '$stores/SyncStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { sayIfDamaged } from '$stores/storageMessages';
import { asyncConfirm, asyncSelect } from '$stores/AsyncPromptStore.svelte';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import { appBase } from '$lib/utils/appPathname';
import type { MusicError, SignInReturn } from './contract';
import { signIn } from './account';
import { messageOf, musicText } from './messages';
import { holdDialogs } from './noticeDialogs.svelte';
import { fullText, markText, markView, movedToAccount } from './places';
import { shareCase, shareable } from './shareCase';
import { forgetKeptShare, keepShare, takeKeptShare } from './shareKept';
import { newSignInMark } from './signInReturn';
import { guarded } from './songGuard';
import { music } from './switch.svelte';
import { shareLinkAddress, sharedSongAddress } from './library/addresses';
import { askUnedited } from './library/unedited.svelte';

/** What the Share dialog shows. */
export type ShareShown =
  /** The link is on its way: what sync holds back is sent, and the link made. */
  | { readonly kind: 'making' }
  /**
   * The address to copy; `link` when it is a Share Link, which Stop sharing ends, and not a Library
   * page's.
   */
  | { readonly kind: 'ready'; readonly address: string; readonly link: boolean }
  /** The account had no room for the song: why, with a way to the account page. */
  | { readonly kind: 'full'; readonly text: string }
  /** No link was made: why. */
  | { readonly kind: 'failed'; readonly text: string };

/** The Share dialog while it is open. */
export interface ShareRequest {
  /** The person's song shared, or null for one of their Published Songs (OwnSongMenu). */
  readonly songId: string | null;
  /** The song's name, as the person has it, or the Published Song's title. */
  readonly name: string;
  /** Where focus goes back as the dialog closes. */
  readonly returnFocus: Element | null;
  close(): void;
}

class ShareDialog {
  open: ShareRequest | null = $state.raw(null);
  shown: ShareShown = $state.raw({ kind: 'making' });
  /** Whether Stop sharing is being sent for the song the dialog shows. */
  stopping = $state(false);
}

export const shareDialog = new ShareDialog();

/** Opens the Share dialog for a song, in the place of one open, showing `shown`. */
function openDialog(
  songId: string | null,
  name: string,
  shown: ShareShown,
  returnFocus: Element | null
): ShareRequest {
  shareDialog.open?.close();
  const release = holdDialogs();
  const request: ShareRequest = {
    songId,
    name,
    returnFocus,
    close() {
      release();
      if (shareDialog.open === request) shareDialog.open = null;
    },
  };
  shareDialog.shown = shown;
  shareDialog.stopping = false;
  shareDialog.open = request;
  return request;
}

/** Shows `shown` in the dialog of `request`, while it is still the one open. */
function show(request: ShareRequest, shown: ShareShown): void {
  if (shareDialog.open === request) shareDialog.shown = shown;
}

/** An address of the App, written whole, as a link sent to someone is. */
function whole(path: string): string {
  return new URL(appBase() + path, window.location.origin).href;
}

/** What to say of a call that ended with `error`. */
function errorText(error: MusicError): string {
  const message = messageOf(error);
  return message === null ? t('library:no_answer') : musicText(message);
}

/** The songs whose Share is under way: a second press waits until the first has settled. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- asked at each press, never shown
const underWay = new Set<string>();

/**
 * Share, pressed in the "⋯" of the person's song `song`: a song changed on another device once the
 * person has picked a version, as every change of one is. Focus goes back to `returnFocus` as the
 * dialog closes: the control the menu was opened from.
 */
export function shareSong(
  song: { readonly id: string | null; readonly name: string; readonly type: string },
  returnFocus: Element | null = document.activeElement
): void {
  const { id, name, type } = song;
  if (id === null || !shareable(type)) return;
  guarded(id, name, () => void share(id, name, type, returnFocus));
}

async function share(
  id: string,
  name: string,
  type: string,
  returnFocus: Element | null
): Promise<void> {
  const service = music.service;
  if (service === null || underWay.has(id)) return;
  underWay.add(id);
  try {
    const stored = await songService.getSongById(id);
    if (stored === null) {
      logger.error(t('logs:could_not_find_song'));
      return;
    }
    const downloadedFrom = sourceOf(readSongLibrary(stored.library))?.id ?? null;
    // Asked every time, reading the version's file when its kept copy went, so that an unedited
    // Download is shared by its Library page rather than moved to the account. When even that
    // cannot be read (the song taken down, the Listening Limit, no answer), the song is shared as
    // the person's own, as an edited one is: Share never stops on the Library's file.
    const unedited =
      downloadedFrom === null ? false : await askUnedited(service, id, { read: 'fetched' });
    const { state } = syncStore;
    const found = shareCase({
      type,
      downloadedFrom,
      unedited: unedited ?? false,
      session: state.session.kind,
      inAccount: state.songs.has(id),
    });
    switch (found.kind) {
      // A chart; or a Download still not known once asked, when the song went meanwhile.
      case 'none':
      case 'ask-unedited':
        return;
      case 'library':
        openDialog(
          null,
          name,
          {
            kind: 'ready',
            // No slug from the person's own name, which nobody checked and which a Download keeps
            // however it is renamed: the Library page's redirect puts its own title in place,
            // keeping ?from=share.
            address: whole(sharedSongAddress(found.publishedId)),
            link: false,
          },
          returnFocus
        );
        emit('library.share.created', { detail: 'library' });
        return;
      case 'link':
        await shareByLink(id, name, returnFocus);
        return;
      case 'move-first':
        await moveThenShare(id, name, returnFocus);
        return;
      case 'sign-in':
        await signInToShare(id, name);
        return;
      case 'refused': {
        const { session } = syncStore.state;
        if (session.kind !== 'refused') return;
        const message = messageOf({ code: 'ACCOUNT_REFUSED', reason: session.reason });
        if (message !== null) logger.error(t('toast:cant_share'), musicText(message));
        return;
      }
    }
  } catch (error) {
    console.error('music: the song was not shared', error);
    // A damaged song (its notes gone) is said as one, not as a service that did not answer.
    if (!sayIfDamaged(error)) logger.error(t('library:no_answer'));
  } finally {
    underWay.delete(id);
  }
}

/**
 * Shares the song `id`, in the account, by its Share Link: the dialog opens at once and shows the
 * address once what sync held back of the song is sent and the link is made. An answer that comes
 * once the dialog was closed, or someone else signed in, is dropped.
 */
async function shareByLink(id: string, name: string, returnFocus: Element | null): Promise<void> {
  const service = music.service;
  const engine = syncStore.engine;
  if (service === null || engine === null) return;
  const session = music.session;
  const request = openDialog(id, name, { kind: 'making' }, returnFocus);
  // Still this dialog, for the same person. Someone else signed in (another tab) closes it, so that
  // it never stays on "making" for an account it no longer speaks for.
  const still = () => {
    if (shareDialog.open !== request) return false;
    if (music.session === session) return true;
    request.close();
    return false;
  };
  await engine.syncNow(id);
  if (!still()) return;
  // A pass resolves whether or not it sent the song: put off, refused (too large, a full account)
  // or changed on another device, the account still holds an older version, which a link would
  // serve. The link is made only for a song the account holds as it is here.
  const mark = markView(syncStore.state, id);
  if (mark !== null && mark.kind !== 'in-account') {
    show(request, {
      kind: 'failed',
      text:
        mark.kind === 'waiting' && mark.refusal !== null
          ? markText(mark, name)
          : t('share:not_in_account_yet', { song_name: name }),
    });
    return;
  }
  let answer: Awaited<ReturnType<typeof service.shares.create>>;
  try {
    answer = await service.shares.create({ songId: id });
  } catch (error) {
    console.error('music: the link was not made', error);
    answer = { ok: false, error: { code: 'NO_ANSWER' } };
  }
  if (!still()) return;
  if (!answer.ok) {
    show(request, {
      kind: 'failed',
      // Not a Synced Song yet: still on its way to the account, as with no connection.
      text:
        answer.error.code === 'SONG_NOT_FOUND'
          ? t('share:not_in_account_yet', { song_name: name })
          : errorText(answer.error),
    });
    return;
  }
  // The slug comes from the title the link's page shows, which the service checked [0047], never
  // from the song's own name: a refused name would otherwise travel in the address people post.
  // With no answer, the address has no slug, and the page puts its own in place.
  let shown: string | null = null;
  try {
    const page = await service.public.shares.get({ id: answer.value.id });
    if (page.ok) shown = page.value.title;
  } catch (error) {
    console.warn('music: the shown title of the link was not read', error);
  }
  if (!still()) return;
  show(request, {
    kind: 'ready',
    address: whole(shareLinkAddress(answer.value.id, shown)),
    link: true,
  });
  emit('library.share.created', { detail: 'link' });
  // Sync learns of the link from the Account's changes, and the "⋯" then offers Stop sharing.
  void engine.nudge().catch((error: unknown) => console.error('sync', error));
}

/**
 * Asks to move the song `id`, only on this device, to the account and share it; moves it, and
 * shares it by its link once the account took it. A full account is said in the dialog, with a way
 * to the account page, and nothing moves; anything else that stops the move is said as the place
 * row says it.
 */
async function moveThenShare(id: string, name: string, returnFocus: Element | null): Promise<void> {
  const { session } = syncStore.state;
  if (session.kind !== 'signed-in') return;
  const account = session.profile.id;
  const agreed = await asyncConfirm(t('share:move_question', { song_name: name }));
  if (agreed !== true || !music.on) return;
  const outcome = await movedToAccount(id, name, { question: { account }, sayFull: false });
  if (outcome === null) return;
  const full = fullText(outcome, id);
  if (full !== null) {
    openDialog(id, name, { kind: 'full', text: full }, returnFocus);
    return;
  }
  if (outcome.kind !== 'moved' || !outcome.songs.includes(id)) return;
  if (outcome.refused.some((song) => song.id === id)) return;
  await shareByLink(id, name, returnFocus);
}

/**
 * Asks a person signed out to sign in to share the song `id`, and signs in, marked for it: the song
 * is kept in this tab for that one sign-in, and its return carries on with Share (carryOnSharing).
 * Signing in and creating an account both start on the accounts site.
 */
async function signInToShare(id: string, name: string): Promise<void> {
  const answer = await asyncSelect<'sign-in' | 'create' | 'cancel'>(
    t('share:sign_in_question', { song_name: name }),
    [
      { value: 'sign-in', text: t('music:sign_in'), tone: 'main' },
      { value: 'create', text: t('share:create_account') },
      { value: 'cancel', text: t('common:cancel'), tone: 'quiet' },
    ],
    true,
    { focus: 'sign-in' }
  );
  if (answer !== 'sign-in' && answer !== 'create') return;
  const mark = newSignInMark();
  keepShare({ songId: id, mark, at: Date.now() });
  if (!(await signIn(mark))) forgetKeptShare();
}

/**
 * Carries Share on once the App opens again after the sign-in started from it, when that sign-in's
 * own return (`returned`, asked by its mark) says it signed in: the song kept is shared, which asks
 * whether to move it to the account. A song deleted meanwhile is said to be gone.
 */
export async function carryOnSharing(
  returned: (mark: string) => SignInReturn | null
): Promise<void> {
  const id = takeKeptShare(returned);
  if (id === null || syncStore.state.session.kind !== 'signed-in') return;
  const song = await songService.getSongById(id);
  if (song === null) {
    logger.warn(t('toast:song_gone'), t('share:song_gone'));
    return;
  }
  shareSong({ id, name: song.name, type: song.type }, null);
}

/**
 * Share, pressed in the "⋯" of one of the person's own Published Songs (OwnSongMenu): its Library
 * page's address with `?from=share`, at once, as the Library page's own Share hands it out.
 */
export function sharePublishedSong(
  song: { readonly id: string; readonly title: string },
  returnFocus: Element | null = document.activeElement
): void {
  openDialog(
    null,
    song.title,
    { kind: 'ready', address: whole(sharedSongAddress(song.id, song.title)), link: false },
    returnFocus
  );
  emit('library.share.created', { detail: 'library' });
}

/** The songs whose link is being ended now: a second press waits until the first has settled. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- asked at each press, never shown
const ending = new Set<string>();

/**
 * Stop sharing the song `id`, named `name`, once the person said so: its link stops working for
 * good, for everyone, and sharing it again makes a new one. The dialog showing its link closes.
 */
export async function stopSharing(id: string, name: string): Promise<void> {
  const service = music.service;
  if (service === null || ending.has(id)) return;
  const agreed = await asyncConfirm(t('share:stop_question', { song_name: name }), true, {
    safe: true,
  });
  if (agreed !== true) return;
  ending.add(id);
  const shown = shareDialog.open?.songId === id ? shareDialog.open : null;
  if (shown !== null) shareDialog.stopping = true;
  try {
    let answer: Awaited<ReturnType<typeof service.shares.end>>;
    try {
      answer = await service.shares.end({ songId: id });
    } catch (error) {
      console.error('music: the link was not ended', error);
      answer = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!answer.ok) {
      logger.error(t('toast:sharing_not_stopped'), errorText(answer.error));
      return;
    }
    if (answer.value.ended) emit('library.share.ended');
    logger.success(t('toast:sharing_stopped'), t('share:stopped', { song_name: name }));
    shown?.close();
    void syncStore.engine?.nudge().catch((error: unknown) => console.error('sync', error));
  } finally {
    ending.delete(id);
    if (shown !== null && shareDialog.open === shown) shareDialog.stopping = false;
  }
}
