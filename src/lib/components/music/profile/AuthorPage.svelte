<script lang="ts">
  /**
   * An author's profile (the interface study, 3.11 and 3.14; the owner's choice 20): the picture, the
   * name with the @handle always beside it, the totals, the links, the description cut after four
   * lines, and the author's songs of every game as the library's rows, by Best or Newest, paged with
   * "Show more". One's own profile has "Edit"; before it is public, the line that says so and "Set
   * up my profile". Loaded only while the music switch is on (MusicOnly, in
   * src/routes/[library=library]/author).
   */
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { base, resolve } from '$app/paths';
  import { game } from '$game';
  import IconDownload from '~icons/fa6-solid/download';
  import IconCheck from '~icons/fa6-solid/check';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconPen from '~icons/fa6-solid/pen';
  import IconShare from '~icons/fa6-solid/share-nodes';
  import IconArrowUpRightFromSquare from '~icons/fa6-solid/arrow-up-right-from-square';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../../utility/FloatingDropdownText.svelte';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import MiniPlayer from '../MiniPlayer.svelte';
  import ProfilePicture from '../ProfilePicture.svelte';
  import LibraryPlaceholder from '../library/LibraryPlaceholder.svelte';
  import LibrarySongRow, {
    listenKeyOf,
    shownCount,
    songPageOf,
  } from '../library/LibrarySongRow.svelte';
  import LinkServiceIcon from './LinkServiceIcon.svelte';
  import ProfileDescription from './ProfileDescription.svelte';
  import AuthorPlaceholder from './AuthorPlaceholder.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { openInPlayer } from '$stores/PlayerSongRoute';
  import {
    LIBRARY_PAGE_DEFAULT,
    type AuthorPage,
    type LibraryOrder,
    type LibrarySong,
    type MusicError,
    type ProfileLink,
  } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { messageOf, musicText } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { sayWithPlace } from '$lib/music/songPlaces.svelte';
  import {
    downloadedSongs,
    downloadPublishedSong,
    downloadsUnderWay,
  } from '$lib/music/library/download';
  import { linkAddress, profilePageOf, readProfileId, serviceName } from '$lib/music/profile';
  import { language, t } from '$i18n/binding.svelte';

  type Author = AuthorPage['author'];
  type Listed =
    | {
        readonly kind: 'ready';
        readonly author: Author;
        readonly songs: readonly LibrarySong[];
        readonly next: string | null;
      }
    | { readonly kind: 'limited'; readonly error: MusicError }
    | { readonly kind: 'not-found' | 'offline' | 'failed' };
  type Shown = Listed | { readonly kind: 'loading' };

  const appGame = musicGameOf(game.id);
  const accent = $derived(ThemeProvider.getValue('accent').toString());
  const numbers = $derived({
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
  });

  /** The profile the address names; null for an address that names none the service could know. */
  const id = $derived(readProfileId(page.url.searchParams.get('id')));
  let order = $state<LibraryOrder>('best');
  /** Raised to read the first page again: "Try again", back online, a cursor no longer valid. */
  let reads = $state(0);
  let requests = 0;
  /** The number of the newest request of a first page: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void id;
    void order;
    void reads;
    void music.service;
    return ++requests;
  });
  let answer = $state.raw<{ readonly request: number; readonly listed: Listed } | null>(null);
  const shown: Shown = $derived(
    id === null
      ? { kind: 'not-found' }
      : answer !== null && answer.request === request
        ? answer.listed
        : { kind: 'loading' }
  );
  /** The author last read, which stays in place while their songs are read in another order. */
  let lastAuthor = $state.raw<{ readonly id: string; readonly author: Author } | null>(null);
  const author = $derived(
    shown.kind === 'ready'
      ? shown.author
      : shown.kind === 'loading' && lastAuthor !== null && lastAuthor.id === id
        ? lastAuthor.author
        : null
  );
  /** A "Show more" under way, or failed, for the first page it continues. */
  let more = $state.raw<{ readonly request: number; readonly failed: boolean } | null>(null);
  const moreLoading = $derived(more !== null && more.request === request && !more.failed);

  /** One's own profile, while signed in: what says whether it is public, and gives "Edit". */
  const own = $derived(accountStore.state.kind === 'signed-in' ? accountStore.ownProfile : null);
  const mine = $derived(own !== null && id !== null && own.id === id);

  /** Every song this page listed, by its listen's key: what the mini player offers for it. */
  const seen = new SvelteMap<string, LibrarySong>();
  /** The person's songs Downloaded from each Published Song, read from their songs. */
  let downloads: ReadonlyMap<string, string> = $state.raw(new Map());
  let downloadReads = 0;
  let online = $state(typeof navigator === 'undefined' || navigator.onLine);
  let list = $state<HTMLDivElement | null>(null);

  let alive = true;
  onMount(() => {
    setPageVisited('author');
    return () => {
      alive = false;
    };
  });

  // The first page of the author's songs, with the profile, asked again with each new request.
  $effect(() => {
    const asked = {
      request,
      id: untrack(() => id),
      order: untrack(() => order),
      service: untrack(() => music.service),
    };
    untrack(() => void readFirst(asked));
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => void readDownloads());
  });

  async function readFirst(asked: {
    request: number;
    id: string | null;
    order: LibraryOrder;
    service: typeof music.service;
  }) {
    if (asked.service === null || asked.id === null) return;
    let listed: Listed;
    try {
      const got = await asked.service.public.authors.get({
        id: asked.id,
        order: asked.order,
        limit: LIBRARY_PAGE_DEFAULT,
      });
      listed = got.ok
        ? {
            kind: 'ready',
            author: got.value.author,
            songs: got.value.songs,
            next: got.value.next,
          }
        : failureOf(got.error);
      if (got.ok && alive) remember(got.value.songs);
    } catch (error) {
      console.error('profile: the author was not read', error);
      listed = { kind: online ? 'failed' : 'offline' };
    }
    // Only the newest request's answer is shown, and none once the page is left.
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, listed };
    if (listed.kind === 'ready') lastAuthor = { id: asked.id, author: listed.author };
  }

  async function showMore() {
    const service = music.service;
    if (service === null || id === null || shown.kind !== 'ready' || moreLoading) return;
    if (shown.next === null) return;
    const asked = { request, listed: shown };
    const input = { id, order, cursor: shown.next, limit: LIBRARY_PAGE_DEFAULT };
    more = { request: asked.request, failed: false };
    // It belongs to the first page it continues: dropped once another is asked or the page is left.
    const still = () => alive && asked.request === request && answer?.listed === asked.listed;
    let got: Awaited<ReturnType<typeof service.public.authors.get>>;
    try {
      got = await service.public.authors.get(input);
    } catch (error) {
      console.error('profile: more songs were not read', error);
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!still()) return;
    if (!got.ok) {
      // The profile is gone since the first page: what it showed goes with it.
      if (got.error.code === 'AUTHOR_NOT_FOUND') {
        more = null;
        answer = { request: asked.request, listed: { kind: 'not-found' } };
        return;
      }
      // The order moved on under the cursor: the list is read again from its start.
      if (got.error.code === 'CURSOR_NOT_VALID') {
        more = null;
        reads += 1;
        return;
      }
      more = { request: asked.request, failed: true };
      logger.error(errorText(got.error));
      await tick();
      list?.querySelector<HTMLElement>('.author-more button')?.focus();
      return;
    }
    remember(got.value.songs);
    const known = new Set(asked.listed.songs.map((song) => song.id));
    const added = got.value.songs.filter((song) => !known.has(song.id));
    // The author as this answer gives it: what the service has taken out since is not shown.
    answer = {
      request: asked.request,
      listed: {
        kind: 'ready',
        author: got.value.author,
        songs: [...asked.listed.songs, ...added],
        next: got.value.next,
      },
    };
    lastAuthor = { id: input.id, author: got.value.author };
    more = null;
    // The button that had the focus is gone: it goes to the first song added, or to the button.
    await tick();
    const first = added.at(0);
    const row =
      first === undefined
        ? null
        : list?.querySelector(`[data-library-song="${CSS.escape(first.id)}"]`);
    (
      row?.querySelector<HTMLElement>('.library-row-title') ??
      list?.querySelector<HTMLElement>('.author-more button')
    )?.focus();
  }

  function remember(songs: readonly LibrarySong[]) {
    for (const song of songs) seen.set(listenKeyOf(song), song);
  }

  function failureOf(error: MusicError): Listed {
    if (error.code === 'AUTHOR_NOT_FOUND') return { kind: 'not-found' };
    if (error.code === 'RATE_LIMITED') return { kind: 'limited', error };
    if (error.code === 'NO_ANSWER' && !online) return { kind: 'offline' };
    return { kind: 'failed' };
  }

  function errorText(error: MusicError): string {
    const message = messageOf(error);
    return message === null ? t('library:no_answer') : musicText(message);
  }

  // The Download and Open of a row are a copy of the library page's (LibraryPage.svelte), to be
  // shared with it once the work on the song's page is merged; Open's look-up here is its own.

  /** Reads which songs the person has from the library, in the background: the newest read wins. */
  async function readDownloads(): Promise<ReadonlyMap<string, string> | null> {
    const read = ++downloadReads;
    try {
      const found = await downloadedSongs();
      if (!alive || read !== downloadReads) return null;
      downloads = found;
      return found;
    } catch (error) {
      console.error('profile: the songs Downloaded were not read', error);
      return null;
    }
  }

  async function download(song: LibrarySong) {
    const service = music.service;
    if (service === null || downloadsUnderWay.has(song.id) || downloads.has(song.id)) return;
    try {
      const outcome = await downloadPublishedSong(service, song);
      if (!outcome.ok) {
        logger.error(
          outcome.error === null
            ? t('library:not_a_song', { song_name: song.title })
            : errorText(outcome.error)
        );
        return;
      }
      if (!outcome.already) {
        sayWithPlace(
          t('library:downloaded', { song_name: song.title }),
          (text) => logger.success(text, 4000),
          [outcome.songId]
        );
        if (outcome.lostNotes) logger.warn(t('logs:converted_song_stranded_notes'), 8000);
      }
      await readDownloads();
    } catch (error) {
      console.error('profile: the Download failed', error);
      logger.error(t('library:not_a_song', { song_name: song.title }));
    }
  }

  /**
   * Opens the person's song from `song` in the Player, once their songs are looked at again: a
   * look-up of its own, which a read in the background started meanwhile does not cancel.
   */
  async function openSong(song: LibrarySong) {
    let found: ReadonlyMap<string, string>;
    try {
      found = await downloadedSongs();
    } catch (error) {
      console.error('profile: the songs Downloaded were not read', error);
      return;
    }
    const songId = found.get(song.id);
    if (alive && songId !== undefined) await openInPlayer(songId);
  }

  /** Leaves for a link's site after the App's usual question, which names the site. */
  async function leaveFor(link: ProfileLink) {
    const address = linkAddress(link);
    if (address === null) return;
    // The question shows the whole address the person is going to, not only the site's name.
    const agreed = await asyncConfirm(
      t('profile:leave_for_link', { service: serviceName(link.service), address })
    );
    if (agreed !== true) return;
    window.open(address, '_blank', 'noopener,noreferrer');
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      logger.success(t('profile:link_copied'));
    } catch (error) {
      console.error('profile: the link was not copied', error);
      logger.error(t('profile:link_not_copied'));
    }
  }

  function editProfile() {
    void goto(resolve('/[account=account]/profile', { account: 'account' }));
  }

  /** A share under way: a second press waits for it to settle. */
  let sharing = false;

  /** Shares the profile's address: the device's own way where it has one, else a copy of it. */
  async function share(shared: Author) {
    if (sharing) return;
    sharing = true;
    const address = new URL(base + profilePageOf(shared.id), window.location.origin).href;
    try {
      if (typeof navigator.share !== 'function') {
        await copy(address);
        return;
      }
      await navigator.share({ title: shared.displayName ?? `@${shared.handle}`, url: address });
    } catch (error) {
      // Closed by the person: nothing to say. Refused by the device: the address is copied instead.
      if (!(error instanceof DOMException && error.name === 'AbortError')) await copy(address);
    } finally {
      sharing = false;
    }
  }
</script>

<svelte:window
  ononline={() => {
    online = true;
    // Back online, a profile that did not come is asked again; one held back for a time is not.
    if (shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

{#snippet miniActions(listenKey: string)}
  {@const song = seen.get(listenKey)}
  {#if song !== undefined}
    {@const has = downloads.get(song.id) ?? null}
    <AppLink
      class={['author-mini-button', hasTooltip(true)]}
      href={songPageOf(song.id)}
      aria-label={t('library:open_song', { song_name: song.title })}
    >
      <IconArrowUpRightFromSquare />
      <Tooltip position="top" style="right:0;white-space:nowrap">{t('common:open')}</Tooltip>
    </AppLink>
    <button
      class={['author-mini-button', hasTooltip(true), { 'author-mini-has': has !== null }]}
      aria-label={has !== null
        ? t('library:open_in_player', { song_name: song.title })
        : downloadsUnderWay.has(song.id)
          ? t('library:downloading', { song_name: song.title })
          : t('library:download_song', { song_name: song.title })}
      aria-busy={downloadsUnderWay.has(song.id)}
      onclick={() => void (has !== null ? openSong(song) : download(song))}
    >
      {#if has !== null}
        <IconCheck />
      {:else if downloadsUnderWay.has(song.id)}
        <IconSpinner class="listen-spinner" />
      {:else}
        <IconDownload />
      {/if}
      <Tooltip position="top" style="right:0;white-space:nowrap">
        {has !== null ? t('library:in_your_songs') : t('common:download')}
      </Tooltip>
    </button>
  {/if}
{/snippet}

<div class="author-page">
  {#if author !== null}
    {@const name = author.displayName ?? `@${author.handle}`}
    <div class="author-header">
      <ProfilePicture picture={author.picture} name={author.displayName} size="4rem" />
      <div class="author-who">
        <div class="author-name-line">
          <h2 class="author-name">{name}</h2>
          {#if author.displayName !== null}
            <span class="author-handle">@{author.handle}</span>
          {/if}
        </div>
        <div class="author-totals">
          {t('profile:songs', {
            count: author.songs,
            number: numbers.whole.format(author.songs),
          })}&nbsp;·
          {t('library:downloads', {
            count: shownCount(author.downloads),
            number: numbers.short.format(author.downloads),
          })}
        </div>
        {#if author.links.length > 0}
          <div class="author-links" role="list" aria-label={t('profile:links_label')}>
            {#each author.links as link (link.service)}
              {#if linkAddress(link) !== null}
                <div role="listitem">
                  <button
                    class={['author-link', hasTooltip(true)]}
                    aria-label={t('profile:link_label', {
                      name: link.name,
                      service: serviceName(link.service),
                    })}
                    onclick={() => void leaveFor(link)}
                  >
                    <span class="author-link-icon" aria-hidden="true">
                      <LinkServiceIcon service={link.service} />
                    </span>
                    <span class="author-link-name" aria-hidden="true">{link.name}</span>
                    <Tooltip style="left:0;white-space:nowrap">{serviceName(link.service)}</Tooltip>
                  </button>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
      <div class="author-actions">
        {#if mine}
          <AppButton
            class="author-edit"
            style="min-width:unset"
            ariaLabel={t('common:edit')}
            onclick={editProfile}
          >
            {#snippet icon()}<IconPen />{/snippet}
            <span class="author-edit-word">{t('common:edit')}</span>
          </AppButton>
        {/if}
        <FloatingDropdown Icon={FaEllipsisH} tooltip={t('settings:more_options')}>
          <FloatingDropdownRow onclick={() => void share(author)}>
            <IconShare style="margin-right:0.4rem" />
            <FloatingDropdownText text={t('profile:share')} />
          </FloatingDropdownRow>
          <!-- REPORT goes here, for another's profile (the interface study, 3.10): the reporting of
               songs and profiles is built beside this page, and is wired here once the two are merged. -->
        </FloatingDropdown>
      </div>
    </div>
    {#if mine && own !== null && own.hiddenFor !== null}
      <div class="author-warning">
        {t('account:notice_profile_hidden', {
          reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
        })}
      </div>
    {/if}
    {#if author.description !== null && author.description.trim() !== ''}
      <ProfileDescription source={author.description} />
    {/if}

    <div class="author-songs-head">
      <h3 class="author-songs-title">{t('library:songs_label')}</h3>
      <MultipleOptionSlider
        label={t('library:sort_label')}
        style="min-height:2.3rem;--slider-option-padding:0 0.8rem"
        options={[
          { value: 'best', text: t('library:sort_best'), color: accent },
          { value: 'newest', text: t('library:sort_newest'), color: accent },
        ]}
        selected={order}
        onChange={(chosen) => (order = chosen)}
      />
    </div>
    <div class="author-list" aria-busy={shown.kind === 'loading'} bind:this={list}>
      {#if shown.kind === 'ready'}
        {#if shown.songs.length === 0}
          <div class="author-muted">{t('profile:no_songs')}</div>
        {:else}
          <div class="author-rows" role="list" aria-label={t('library:songs_label')}>
            {#each shown.songs as song (song.id)}
              <div role="listitem">
                <LibrarySongRow
                  {song}
                  game={appGame ?? 'genshin'}
                  downloaded={downloads.get(song.id) ?? null}
                  downloading={downloadsUnderWay.has(song.id)}
                  onDownload={(chosenSong) => void download(chosenSong)}
                  onOpen={(chosenSong) => void openSong(chosenSong)}
                />
              </div>
            {/each}
          </div>
          {#if shown.next !== null}
            <div class="author-more">
              {#if moreLoading}
                <span
                  class="author-more-loading"
                  role="status"
                  aria-label={t('library:loading_more')}
                >
                  <IconSpinner class="listen-spinner" />
                </span>
              {:else}
                <AppButton onclick={() => void showMore()}>{t('library:show_more')}</AppButton>
              {/if}
            </div>
          {/if}
        {/if}
      {:else}
        <LibraryPlaceholder rows={3} />
      {/if}
    </div>
  {:else if shown.kind === 'loading'}
    <AuthorPlaceholder />
  {:else if shown.kind === 'not-found'}
    <div class="author-state">
      {#if mine && own !== null && own.hiddenFor !== null}
        <div>
          {t('account:notice_profile_hidden', {
            reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
          })}
        </div>
      {:else if mine && own !== null && !own.public}
        <div>{t('profile:not_public')}</div>
        <div class="author-state-buttons">
          <AppButton cssVar="accent" onclick={editProfile}>{t('profile:set_up')}</AppButton>
        </div>
      {:else}
        <div>{musicText({ key: 'author_not_found' })}</div>
      {/if}
    </div>
  {:else}
    <div class="author-state">
      <div>
        {shown.kind === 'offline'
          ? t('library:offline')
          : shown.kind === 'limited'
            ? errorText(shown.error)
            : t('library:no_answer')}
      </div>
      <div class="author-state-buttons">
        <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
      </div>
    </div>
  {/if}
  <MiniPlayer actions={miniActions} />
</div>

<style>
  .author-page {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding-bottom: 1rem;
  }

  .author-header {
    display: flex;
    align-items: flex-start;
    gap: 0.9rem;
  }

  .author-who {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }

  .author-name-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.5rem;
    min-width: 0;
  }

  .author-name {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .author-handle {
    font-size: 1rem;
    opacity: 0.8;
    overflow-wrap: anywhere;
  }

  .author-totals {
    font-size: 0.95rem;
    opacity: 0.85;
  }

  .author-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.2rem;
  }

  .author-link {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    max-width: 11rem;
    height: 2rem;
    padding: 0 0.6rem;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
    cursor: pointer;
  }

  .author-link-icon {
    display: flex;
    flex-shrink: 0;
    font-size: 1rem;
  }

  .author-link-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author-actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.4rem;
  }

  .author-songs-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding-top: 0.6rem;
    border-top: solid 0.1rem var(--secondary);
  }

  .author-songs-title {
    margin: 0;
    font-size: 1.25rem;
  }

  .author-rows {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .author-rows > div {
    display: flex;
    min-width: 0;
  }

  .author-more {
    display: flex;
    justify-content: center;
    min-height: 2.6rem;
    padding-top: 0.6rem;
  }

  .author-more-loading {
    display: flex;
    align-items: center;
    font-size: 1.2rem;
  }

  .author-muted {
    opacity: 0.8;
  }

  .author-state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1rem;
    padding: 0.8rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
  }

  .author-state-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  .author-warning {
    padding: 0.5rem 0.7rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .author-link:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .author-link:hover {
      filter: brightness(1.1);
    }
  }

  /* The mini player's own buttons, given to it by this page: Open and Download. */
  :global(.author-mini-button) {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary-layer-15);
    color: var(--primary-text);
    font-size: 1rem;
    cursor: pointer;
  }

  .author-mini-has {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  @media (hover: hover) {
    :global(.author-mini-button:hover) {
      filter: brightness(1.1);
    }
  }

  /* A phone held upright: Edit keeps its icon, and the links' names give way first, so that the
     name has the room. */
  @media screen and (max-width: 480px) {
    .author-link {
      max-width: 8rem;
    }

    .author-edit-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .author-actions :global(.author-edit) {
      padding: 0.5rem 0.6rem;
    }

    .author-name {
      font-size: 1.3rem;
    }
  }
</style>
