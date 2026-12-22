<script lang="ts">
  /**
   * What accounts say on every page, mounted once in the root layout while the switch is on
   * (the interface study, 3.2 and 3.12): the toast that says how the return from the accounts site
   * went; the pill "You are signed out" with "Sign in", when the sign-in ended on the service's
   * side, until pressed or closed (closed, it stays closed until the next sign-in ends); the notice, once, that the Account is refused;
   * the question about the songs of an Account that another one took the place of; and each unread
   * notice of the service, once, as a dialog, after the App's own welcome and update prompts; the
   * list for choosing songs to move to the Account, which the account page opens (the study, 3.3);
   * and the choice between the two versions of a song changed on another device. The list and the
   * choice are loaded only once someone is signed in; the dialog of a report, and the Share dialog,
   * for anyone, with Share carried on after the sign-in started from it.
   */
  import { onDestroy, untrack } from 'svelte';
  import { goto, preloadData } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { appPathname } from '$lib/utils/appPathname';
  import { APP_NAME } from '$core/legacyConfig';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { shownName, noticeText } from '$lib/music/accountView';
  import { messageOf, musicText, signInReturnMessage } from '$lib/music/messages';
  import { NoticeDialogs } from '$lib/music/noticeDialogs.svelte';
  import { signIn } from '$lib/music/account';
  import { LeftSongs } from '$lib/music/leftSongs';
  import { hasKeptShare } from '$lib/music/shareKept';
  import MusicPart from './MusicPart.svelte';
  import { t } from '$i18n/binding.svelte';
  import type { RefusalReason } from '$lib/sync/service';

  /** Remembers the refusal last told, so that it is told once, not at every opening. */
  const REFUSAL_TOLD = `${APP_NAME}_music_refusal_told`;
  /**
   * Remembers that the person closed "You are signed out": the sign-in that ended stays ended from
   * one opening to the next, and the pill is not shown again for it. Forgotten at the next sign-in.
   */
  const SIGNED_OUT_CLOSED = `${APP_NAME}_music_signed_out_closed`;

  function signedOutClosed(): boolean {
    try {
      return localStorage.getItem(SIGNED_OUT_CLOSED) !== null;
    } catch {
      return false;
    }
  }

  function rememberSignedOutClosed(closed: boolean) {
    try {
      if (closed) localStorage.setItem(SIGNED_OUT_CLOSED, '1');
      else localStorage.removeItem(SIGNED_OUT_CLOSED);
    } catch {
      // Without storage the pill is closed for this opening only.
    }
  }

  const dialogs = new NoticeDialogs();
  const leftSongs = new LeftSongs();
  onDestroy(() => {
    dialogs.stop();
    leftSongs.stop();
  });

  // The error pages of the routes of these features are loaded ahead, once the switch is on, as a
  // navigation to a page under them loads them: a page not opened before that cannot be loaded
  // with no connection then says so on its own error page (MusicPageError), and not on the App's.
  // preloadData and not preloadCode, which loads no error page. The library's through its shell,
  // which has the library's layout and error page and a load that reads nothing: /library's own
  // load reads two lists of the Song Library, two calls to the music service's Worker at every
  // start of the App in every tab, for a page most never open.
  let errorPagesAsked = false;
  $effect(() => {
    if (!music.ready || errorPagesAsked) return;
    errorPagesAsked = true;
    untrack(() => {
      for (const address of [
        resolve('/[library=library]/shell', { library: 'library' }),
        resolve('/[account=account]', { account: 'account' }),
      ])
        preloadData(address).catch((error: unknown) =>
          console.warn('music: a page was not loaded ahead', error)
        );
    });
  });
  let pillShown = false;

  const account = $derived(accountStore.state);
  const ended = $derived(account.kind === 'signed-out' && account.ended);
  const refused = $derived(
    account.kind === 'refused' ? { id: account.profile.id, reason: account.reason } : null
  );
  const unread = $derived(accountStore.notices.filter((notice) => !notice.read));

  function sayReturn() {
    const ret = accountStore.takeSignInReturn();
    if (ret === null) return;
    const message = signInReturnMessage(
      ret,
      shownName(accountStore.state, accountStore.ownProfile)
    );
    if (ret.kind === 'signed-in') {
      logger.success(t('music:signed_in'), musicText(message));
      if (
        ret.first &&
        accountStore.state.kind === 'signed-in' &&
        appPathname(page.url.pathname) === '/account'
      ) {
        accountStore.redirectingToProfile = true;
        void goto(resolve('/[account=account]/profile', { account: 'account' }), {
          replace: true,
        }).finally(() => {
          accountStore.redirectingToProfile = false;
        });
      }
    } else {
      logger.error(t('account:not_signed_in'), musicText(message));
    }
  }

  function showSignedOutPill() {
    pillShown = true;
    logger.showPill(musicText({ key: 'signed_out' }), {
      actions: [
        {
          text: t('music:sign_in'),
          onClick: () => {
            pillShown = false;
            logger.hidePill();
            void signIn();
          },
        },
        {
          text: t('common:close'),
          onClick: () => {
            pillShown = false;
            rememberSignedOutClosed(true);
            logger.hidePill();
          },
        },
      ],
    });
  }

  function tellRefusal(id: string, reason: RefusalReason) {
    const told = `${id}:${reason}`;
    if (localStorage.getItem(REFUSAL_TOLD) === told) return;
    void dialogs.add(
      `refusal:${told}`,
      () => {
        const message = messageOf({ code: 'ACCOUNT_REFUSED', reason });
        return message === null ? '' : musicText(message);
      },
      () => localStorage.setItem(REFUSAL_TOLD, told),
      () => {
        const now = accountStore.state;
        return music.on && now.kind === 'refused' && now.profile.id === id && now.reason === reason;
      }
    );
  }
  $effect(() => {
    if (music.ready) untrack(sayReturn);
  });

  // A song pressed Share on while signed out, kept for the sign-in started from it: once the start
  // has read the return it came back with, Share carries on, asking to move it to the account.
  // Share is loaded only when a song is kept.
  $effect(() => {
    if (!music.ready || !untrack(hasKeptShare)) return;
    untrack(() => {
      import('$lib/music/share.svelte').then(
        ({ carryOnSharing }) => carryOnSharing(accountStore.takeMarkedReturn),
        (error: unknown) => console.error('music: Share did not load', error)
      );
    });
  });

  // What the Song Library kept of what a signed-in person saw is theirs: it goes once their session
  // ends, however it ends (signed out here, in another tab or by the service, or the Account refused),
  // and at each start what any Account but the one signed in saw (A9).
  const keptFor = $derived(
    !music.sessionRead ? undefined : account.kind === 'signed-in' ? account.profile.id : null
  );
  $effect(() => {
    const owner = keptFor;
    if (owner === undefined) return;
    untrack(() => {
      import('$lib/music/library/kept').then(
        ({ libraryKeeper }) => libraryKeeper.forgetAllBut(owner),
        (error: unknown) => console.error('music: what the library kept did not load', error)
      );
    });
  });

  $effect(() => {
    if (!music.ready) return;
    if (account.kind === 'signed-in') untrack(() => rememberSignedOutClosed(false));
    if (ended) {
      if (!untrack(signedOutClosed)) untrack(showSignedOutPill);
    } else if (pillShown) {
      pillShown = false;
      untrack(logger.hidePill);
    }
  });

  $effect(() => {
    if (!music.ready || refused === null) return;
    const { id, reason } = refused;
    untrack(() => tellRefusal(id, reason));
  });

  $effect(() => {
    if (!music.ready || accountStore.leftSongs.length === 0) return;
    untrack(() => void leftSongs.ask());
  });

  $effect(() => {
    if (!music.ready || account.kind !== 'signed-in') return;
    const owner = account.profile.id;
    for (const notice of unread)
      untrack(
        () =>
          void dialogs.add(
            `notice:${notice.id}`,
            () => noticeText(notice),
            () => accountStore.markNoticeRead(notice.id),
            // Shown only while its Account is the one signed in, and the switch is on.
            () => {
              const now = accountStore.state;
              return music.on && now.kind === 'signed-in' && now.profile.id === owner;
            }
          )
      );
  });
</script>

<MusicPart signedIn load={() => import('./MoveSongsList.svelte')} props={{}} />
<MusicPart signedIn load={() => import('./VersionChoice.svelte')} props={{}} />
<!-- A report's dialog, for anyone: a song's page and a profile's report through it. -->
<MusicPart load={() => import('./ReportNote.svelte')} props={{}} />
<!-- The Share dialog, for anyone: a song's "⋯" Share opens it. -->
<MusicPart load={() => import('./ShareDialog.svelte')} props={{}} />
<!-- The check of a reader with no sign-in, for a file read on any page: one with nothing open to check
     with otherwise reads with no pass, and meets the no-pass allowance sooner (library/readerPass.ts).
     It shows no song itself, so it asks for nothing until such a read. -->
<MusicPart load={() => import('./library/ReaderCheck.svelte')} props={{ prepare: false }} />
