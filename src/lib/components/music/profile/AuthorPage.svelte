<svelte:options css="injected" />

<script lang="ts">
  /**
   * An author's profile (the interface study, 3.11 and 3.14; the owner's choice 20): a see-through
   * header card with the banner art, holding the picture, the name with the @handle beside it, the
   * links, the description cut after four lines and the "⋯" menu (Share, which copies the address
   * of this page, and Report); then the author's totals beside
   * the order (Best or Newest), the Song Library's search and Filters (SongSearchBar, LibraryFilters
   * without its order), and their songs as the library's cards, two to a row (one on a phone held
   * upright), paged with "Show more": the App's own game's first, every game's when the Filters ask,
   * and the totals of the songs the search and filters keep. What is chosen lasts while the page is
   * open. One's own profile has "Edit"; before it
   * is public, the line that says so and "Set up my profile". The way back to the Song Library is
   * the route's. Loaded only while the music switch is on (MusicOnly, in
   * src/routes/[library=library]/author/[id]/[[slug]]).
   */
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { appBase } from '$lib/utils/appPathname';
  import { game } from '$game';
  import IconDownload from '~icons/fa6-solid/download';
  import IconCheck from '~icons/fa6-solid/check';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconPen from '~icons/fa6-solid/pen';
  import IconShare from '~icons/fa6-solid/share-nodes';
  import IconFlag from '~icons/fa6-solid/flag';
  import IconWarning from '~icons/fa6-solid/triangle-exclamation';
  import AppButton from '../../inputs/AppButton.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import { MINI_PLAYER_TOOLTIP, miniPlayerParts } from '../miniPlayerParts.svelte';
  import ProfilePicture from '../ProfilePicture.svelte';
  import SongMenuRow from '../library/SongMenuRow.svelte';
  import SongCard from '../library/SongCard.svelte';
  import LibraryFilters from '../library/LibraryFilters.svelte';
  import SongSearchBar from '../library/SongSearchBar.svelte';
  import ChosenFilters from '../library/ChosenFilters.svelte';
  import ReaderCheck from '../library/ReaderCheck.svelte';
  import { authorName, listenKeyOf, shownCount } from '../library/LibrarySongRow.svelte';
  import BannerArt from '../../theme/BannerArt.svelte';
  import LinkServiceIcon from './LinkServiceIcon.svelte';
  import ProfileDescription from './ProfileDescription.svelte';
  import AuthorPlaceholder from './AuthorPlaceholder.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import {
    LIBRARY_PAGE_DEFAULT,
    type AuthorPage,
    type LibrarySong,
    type MusicError,
    type ProfileLink,
  } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { messageOf, musicText } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { downloadsUnderWay } from '$lib/music/library/download';
  import { RowDownloads } from '$lib/music/library/rowDownloads.svelte';
  import { READS_FILE_MARK } from '$lib/music/library/readsFile';
  import { report } from '$lib/music/report.svelte';
  import { linkAddress, serviceName } from '$lib/music/profile';
  import { documentTitle, jsonLdScriptTag } from '$lib/seo';
  import { authorPicture } from '$lib/music/library/previewPicture';
  import IconWifiOff from '~icons/lucide/wifi-off';
  import StatusCard from '../../shell/StatusCard.svelte';
  import PageMetadata from '../../shell/PageMetadata.svelte';
  import { authorLd, shortDescription } from '$lib/music/library/structuredData';
  import { authorPageOf, readProfileIdParam } from '$lib/music/library/addresses';
  import {
    authorQueryOf,
    EMPTY_VIEW,
    filtersChosen,
    readSearch,
    viewKey,
    withoutFilters,
    type LibraryView,
  } from '$lib/music/library/view';
  import { language, t } from '$i18n/binding.svelte';
  import { tabChosen } from '$lib/telemetry/surfaces';
  import { emit } from '$lib/telemetry';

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

  /**
   * The profile the server rendered, with the first page of its songs in the first order (the
   * route's load): shown until a read in the browser answers, and taken as the answer to the first
   * one (readFirst), so that the browser does not read again what the page arrived with.
   */
  let { initial = null }: { initial?: AuthorPage | null } = $props();
  let initialTaken = false;
  // The accent as its CSS variable, which the first paint's copy of a custom theme (themeCopy.ts)
  // sets too: a colour worked out here would be the default theme's until the App starts.
  const accent = 'var(--accent)';
  const numbers = $derived({
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
  });

  /** How long the search waits after the last key before it reads. */
  const SEARCH_WAIT_MS = 400;

  /** The profile the address names; null for an address that names none the service could know. */
  const id = $derived(readProfileIdParam(page.params.id));
  /** The order, the search and the Song Library's filters: the App's own game first. */
  let view = $state<LibraryView>(EMPTY_VIEW);
  const order = $derived(view.order);
  /** What is typed in the search, read after a pause in typing (each read is a search). */
  let typed = $state('');
  let filtersOpen = $state(false);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  const chosen = $derived(filtersChosen(view));
  /** Whether the page asks for its first view, the one the route's load read for the server. */
  const first = $derived(viewKey(view) === viewKey(EMPTY_VIEW));
  /** Raised to read the first page again: "Try again", back online, a cursor no longer valid. */
  let reads = $state(0);
  let requests = 0;
  /** The number of the newest request of a first page: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void id;
    void viewKey(view);
    void reads;
    void music.service;
    return ++requests;
  });
  let answer = $state.raw<{ readonly request: number; readonly listed: Listed } | null>(null);
  const fromServer = $derived(
    initial !== null && initial.author.id === id && first && answer === null ? initial : null
  );
  const shown: Shown = $derived(
    id === null
      ? { kind: 'not-found' }
      : answer !== null && answer.request === request
        ? answer.listed
        : fromServer !== null
          ? {
              kind: 'ready',
              author: fromServer.author,
              songs: fromServer.songs,
              next: fromServer.next,
            }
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
  /** The rows' Download and Open, and the person's songs Downloaded from each Published Song. */
  const rows = new RowDownloads(() => alive);
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  let list = $state<HTMLDivElement | null>(null);
  /** The header's buttons, where focus goes back once a report started from its "⋯" ends. */
  let actions = $state<HTMLDivElement | null>(null);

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
      view: untrack(() => view),
      service: untrack(() => music.service),
    };
    untrack(() => void readFirst(asked));
  });

  // What is typed is searched once typing pauses, or at once with Enter (search).
  $effect(() => {
    const now = typed;
    const timer = setTimeout(() => search(now), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  });

  /** Searches `text`, as the library reads a search (readSearch), unless it is searched already. */
  function search(text: string) {
    const next = readSearch(text);
    if (next !== untrack(() => view.search)) view = { ...untrack(() => view), search: next };
  }

  /** Changes the filters from a control that the change takes away: the focus goes to Filters. */
  async function showFromGone(next: LibraryView) {
    view = next;
    await tick();
    filtersButton?.focus();
  }

  // The author shown, counted once as their profile first shows (library.author.viewed).
  let viewed: string | null = null;
  $effect(() => {
    if (shown.kind !== 'ready' || shown.author.id === viewed) return;
    viewed = shown.author.id;
    emit('library.author.viewed', { detail: untrack(() => mine) ? 'own' : 'other' });
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => void rows.read());
  });

  async function readFirst(asked: {
    request: number;
    id: string | null;
    view: LibraryView;
    service: typeof music.service;
  }) {
    if (asked.service === null || asked.id === null) return;
    if (
      !initialTaken &&
      initial !== null &&
      initial.author.id === asked.id &&
      viewKey(asked.view) === viewKey(EMPTY_VIEW)
    ) {
      initialTaken = true;
      remember(initial.songs);
      answer = {
        request: asked.request,
        listed: { kind: 'ready', author: initial.author, songs: initial.songs, next: initial.next },
      };
      lastAuthor = { id: asked.id, author: initial.author };
      return;
    }
    let listed: Listed;
    try {
      const got = await asked.service.public.authors.get(
        authorQueryOf(asked.id, asked.view, appGame)
      );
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
    const input = authorQueryOf(id, view, appGame, shown.next);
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
      logger.error(t('toast:songs_not_loaded'), errorText(got.error));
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
      row?.querySelector<HTMLElement>('.song-card-title') ??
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

  /** The picture a link to this profile shows: the author's own, drawn for them, once there is one. */
  const picture = $derived(authorPicture(author, page.url.origin));

  /**
   * The profile's description for search engines and link previews: the author's own, cut to what
   * a result shows, else their name.
   */
  const metaDescription = $derived(
    author === null
      ? t('profile:page_description', { app: game.display.name })
      : shortDescription(author.description) ||
          t('profile:author_description', { author: authorName(author), app: game.display.name })
  );

  // The library layout's mini player shows this page's buttons for the song while it is open.
  miniPlayerParts.offerActions(() => miniActions);
</script>

<PageMetadata
  image={picture}
  text={documentTitle(author === null ? t('profile:page_title') : authorName(author))}
  description={metaDescription}
  type={author === null ? 'website' : 'profile'}
>
  {#if author !== null}
    <meta property="profile:username" content={author.handle} />
    <!-- Machine-generated from the profile's data; jsonLdScriptTag escapes < > & so nothing in a name
         or description can close the tag. -->
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html jsonLdScriptTag(
      authorLd(
        author,
        metaDescription,
        author.links.map((link) => linkAddress(link)).filter((address) => address !== null),
        picture
      )
    )}
  {/if}
</PageMetadata>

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
    {@const has = rows.downloads.get(song.id) ?? null}
    <button
      class={['author-mini-button', hasTooltip(true), { 'author-mini-has': has !== null }]}
      {...READS_FILE_MARK}
      aria-label={has !== null
        ? t('library:open_in_player', { song_name: song.title })
        : downloadsUnderWay.has(song.id)
          ? t('library:downloading', { song_name: song.title })
          : t('library:download_song', { song_name: song.title })}
      aria-busy={downloadsUnderWay.has(song.id)}
      onclick={() => void (has !== null ? rows.open(song) : rows.download(song))}
    >
      {#if has !== null}
        <IconCheck />
      {:else if downloadsUnderWay.has(song.id)}
        <IconSpinner class="listen-spinner" />
      {:else}
        <IconDownload />
      {/if}
      <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}>
        {has !== null ? t('library:in_your_songs') : t('common:download')}
      </Tooltip>
    </button>
  {/if}
{/snippet}

<div class="author-page">
  {#if author !== null}
    {@const name = author.displayName ?? `@${author.handle}`}
    <div class="author-header glass">
      <BannerArt fade="side" />
      <div class="author-picture">
        <ProfilePicture picture={author.picture} name={author.displayName} size="6.5rem" />
      </div>
      <!-- On a phone this box steps aside (display: contents), so that the description can take
           the whole width under the picture. -->
      <div class="author-who">
        <div class="author-name-line">
          <h2 class="author-name">{name}</h2>
          {#if author.displayName !== null}
            <span class="author-handle">@{author.handle}</span>
          {/if}
          {#if author.links.length > 0}
            <ul class="author-links" aria-label={t('profile:links_label')}>
              {#each author.links as link (link.service)}
                {#if linkAddress(link) !== null}
                  <li>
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
                      <Tooltip style="left:0;white-space:nowrap"
                        >{serviceName(link.service)}</Tooltip
                      >
                    </button>
                  </li>
                {/if}
              {/each}
            </ul>
          {/if}
        </div>
        {#if author.description !== null && author.description.trim() !== ''}
          <div class="author-about">
            <ProfileDescription source={author.description} />
          </div>
        {/if}
      </div>
      <div class="author-actions" bind:this={actions}>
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
        <FloatingDropdown
          surface="library.author-menu"
          Icon={FaEllipsisH}
          class="author-menu"
          tooltip={t('settings:more_options')}
        >
          <!-- Share copies the address of this page of the App, never the device's share sheet. -->
          <SongMenuRow
            text={t('profile:share')}
            onclick={() =>
              void copy(new URL(appBase() + authorPageOf(author), window.location.origin).href)}
          >
            {#snippet icon()}<IconShare />{/snippet}
          </SongMenuRow>
          {#if !mine}
            <SongMenuRow
              disabled={!online}
              text={t('library_song:report')}
              reason={online ? null : t('library_song:offline')}
              onclick={() =>
                void report(
                  { about: 'profile', id: author.id, name },
                  actions?.querySelector('.author-menu button') ?? null
                )}
            >
              {#snippet icon()}<IconFlag />{/snippet}
            </SongMenuRow>
          {/if}
        </FloatingDropdown>
      </div>
    </div>
    {#if mine && own !== null && own.hiddenFor !== null}
      <div class="author-warning glass-plain">
        <IconWarning class="author-warning-icon" aria-hidden="true" />
        <span>
          {t('account:notice_profile_hidden', {
            reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
          })}
        </span>
      </div>
    {/if}

    <!-- The author's totals, of the songs the search and filters keep, and the order; under them the
         Song Library's search and Filters, whose panel floats over the songs. -->
    <div class="author-songs-head">
      <div class="author-totals">
        <h3 class="author-songs-title">
          {t('library:songs_label')}
          <span class="author-songs-count">{numbers.whole.format(author.songs)}</span>
        </h3>
        <span class="author-downloads">
          {t('library:downloads', {
            count: shownCount(author.downloads),
            number: numbers.short.format(author.downloads),
          })}
        </span>
      </div>
      <MultipleOptionSlider
        label={t('library:sort_label')}
        style="min-height:2.75rem;--slider-option-padding:var(--author-order-padding)"
        options={[
          { value: 'best', text: t('library:sort_best'), color: accent },
          { value: 'newest', text: t('library:sort_newest'), color: accent },
        ]}
        selected={order}
        onChange={(picked) => {
          view = { ...view, order: picked };
          tabChosen('author', picked);
        }}
      />
    </div>
    <div class="author-search">
      <SongSearchBar
        bind:typed
        bind:open={filtersOpen}
        bind:button={filtersButton}
        {chosen}
        busy={shown.kind === 'loading'}
        controls="author-filters"
        onEnter={() => search(typed)}
      >
        {#snippet panel()}
          <LibraryFilters
            open={filtersOpen}
            id="author-filters"
            {view}
            game={appGame ?? 'genshin'}
            sort={false}
            onChange={(next) => (view = next)}
            onClose={() => (filtersOpen = false)}
            button={filtersButton}
            matching={shown.kind === 'ready'
              ? t('library:matching', { number: numbers.whole.format(shown.author.songs) })
              : undefined}
          />
        {/snippet}
      </SongSearchBar>
      {#if !filtersOpen}
        <ChosenFilters {view} onChange={(next) => (view = next)} fallback={filtersButton} />
      {/if}
    </div>
    <div class="author-list" aria-busy={shown.kind === 'loading'} bind:this={list}>
      {#if shown.kind === 'ready'}
        {#if shown.songs.length === 0 && view.allGames && chosen === 1 && view.search === ''}
          <div class="author-muted glass-plain">{t('profile:no_songs')}</div>
        {:else if shown.songs.length === 0}
          <!-- Nothing of this game, or nothing the search and filters keep. -->
          <div class="author-none glass-plain">
            <span>
              {view.search !== ''
                ? `${t('library:no_results')} ${t('library:try_another_search')}`
                : t('library:no_results')}
            </span>
            <div class="author-none-buttons">
              {#if chosen > (view.allGames ? 1 : 0)}
                <AppButton onclick={() => void showFromGone(withoutFilters(view))}>
                  {t('library:clear_filters')}
                </AppButton>
              {/if}
              {#if !view.allGames}
                <AppButton onclick={() => void showFromGone({ ...view, allGames: true })}>
                  {t('library:show_all_games')}
                </AppButton>
              {/if}
            </div>
          </div>
        {:else}
          <ul class="author-rows" aria-label={t('library:songs_label')}>
            {#each shown.songs as song (song.id)}
              <li>
                <SongCard
                  {song}
                  withAuthor={false}
                  game={appGame ?? 'genshin'}
                  downloaded={rows.downloads.get(song.id) ?? null}
                  downloading={downloadsUnderWay.has(song.id)}
                  onDownload={(chosenSong) => void rows.download(chosenSong)}
                  onOpen={(chosenSong) => void rows.open(chosenSong)}
                  blur={shown.songs.length <= LIBRARY_PAGE_DEFAULT}
                />
              </li>
            {/each}
          </ul>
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
        <AuthorPlaceholder header={false} />
      {/if}
    </div>
  {:else if shown.kind === 'loading'}
    <AuthorPlaceholder />
  {:else if shown.kind === 'not-found'}
    {#if mine && own !== null && own.hiddenFor !== null}
      <StatusCard level={2} title={t('profile:hidden_title')}>
        <p>
          {t('account:notice_profile_hidden', {
            reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
          })}
        </p>
      </StatusCard>
    {:else if mine && own !== null && !own.public}
      <StatusCard level={2} title={t('profile:not_public_title')}>
        <p>{t('profile:not_public')}</p>
        {#snippet actions()}
          <AppButton cssVar="accent" onclick={editProfile}>{t('profile:set_up')}</AppButton>
        {/snippet}
      </StatusCard>
    {:else}
      <StatusCard level={2} title={t('profile:not_found_title')} tag="404">
        <p>{musicText({ key: 'author_not_found' })}</p>
        {#snippet actions()}
          <AppButton
            cssVar="accent"
            onclick={() => void goto(resolve('/[library=library]', { library: 'library' }))}
          >
            {t('library_song:back_to_library')}
          </AppButton>
        {/snippet}
      </StatusCard>
    {/if}
  {:else}
    <StatusCard
      level={2}
      title={shown.kind === 'offline' ? t('account:offline_title') : t('profile:load_failed_title')}
      tag={shown.kind === 'offline'
        ? t('account:offline_tag')
        : shown.kind === 'limited'
          ? '429'
          : undefined}
      tagTone={shown.kind === 'offline' ? 'neutral' : 'danger'}
    >
      {#snippet tagIcon()}
        {#if shown.kind === 'offline'}
          <IconWifiOff aria-hidden="true" />
        {/if}
      {/snippet}
      <p>
        {shown.kind === 'offline'
          ? t('profile:author_offline')
          : shown.kind === 'limited'
            ? errorText(shown.error)
            : t('library:no_answer')}
      </p>
      {#snippet actions()}
        <AppButton cssVar="accent" onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        <AppButton onclick={() => void goto(resolve('/[library=library]', { library: 'library' }))}>
          {t('library_song:back_to_library')}
        </AppButton>
      {/snippet}
    </StatusCard>
  {/if}
</div>

<!-- The check of a reader with no sign-in, and the Reader Pass asked for as the page opens. -->
<!-- The pass asked for once one of the author's songs shows, to be ready by the first listen. -->
<ReaderCheck prepare={shown.kind === 'ready' && shown.songs.length > 0} onIntent />

<style>
  .author-page {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  /* The header card: the picture, the name and links level with its top (with a description under
     them or without one), and the buttons in the top corner. The banner art is its first child, so every other one stands on
     it (position: relative). */
  /* Above what follows it, so that its "⋯" menu opens over the cards (each card, like this one,
     is a stacking context of its own, through its blur). */
  .author-header {
    position: relative;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 1.125rem 1.625rem;
    padding: 1.625rem 1.75rem;
    border-radius: var(--radius-panel);
  }

  .author-picture,
  .author-name-line,
  .author-about,
  .author-actions {
    position: relative;
  }

  /* A ring in the page's colour, then one in the border colour, as if cut out of the card. */
  .author-picture {
    display: flex;
    flex: 0 0 6.5rem;
    width: 6.5rem;
    height: 6.5rem;
    border-radius: 50%;
    box-shadow:
      0 0 0 0.25rem var(--background),
      0 0 0 0.375rem var(--secondary);
  }

  .author-who {
    display: flex;
    flex: 1 1 18.75rem;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    min-width: 0;
  }

  .author-name-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.875rem;
    min-width: 0;
  }

  .author-name {
    min-width: 0;
    margin: 0;
    font-size: 2.625rem;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .author-handle {
    color: var(--text-quiet);
    font-size: 1.0625rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .author-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.5rem;
    min-width: 0;
    margin: -0.375rem 0;
    padding: 0;
    list-style: none;
  }

  .author-links > li {
    display: flex;
    min-width: 0;
  }

  /* Drawn as a 2rem chip, pressed on a finger's height: the chip is the button's ::before. */
  .author-link {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    max-width: 14rem;
    min-height: 2.75rem;
    padding: 0 0.75rem;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
    cursor: pointer;
  }

  .author-link::before {
    content: '';
    position: absolute;
    inset: 0.375rem 0;
    z-index: -1;
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
    transition: background-color 0.12s;
  }

  .author-link-icon {
    display: flex;
    flex-shrink: 0;
    color: var(--icon-color);
    font-size: 1rem;
  }

  .author-link-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author-link:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.5rem;
  }

  @media (hover: hover) {
    .author-link:hover::before {
      background-color: var(--glass-hover);
    }
  }

  .author-about {
    --profile-description-line: 1.4875rem;
    max-width: 35rem;
    font-size: 1.0625rem;
    font-weight: 500;
  }

  .author-actions {
    display: flex;
    flex-shrink: 0;
    align-self: flex-start;
    align-items: center;
    gap: 0.5rem;
  }

  /* The "⋯" toggle (FloatingDropdown's song-button) and Edit: a finger's size, on the card's inner
     tile. The toggle is drawn as the "⋯" of a song's page and of one's own Published Songs are:
     opaque whatever the theme (a theme's see-through primary makes --inner-tile see-through, so the
     tile is laid over the primary's own opaque colour). Open, the dropdown paints the toggle in the
     accent itself, which the tile would cover. */
  .author-actions :global(.author-menu .song-button) {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, var(--inner-tile));
    border-radius: 0.625rem;
    background-color: rgb(var(--primary-rgb));
    background-image: linear-gradient(var(--inner-tile), var(--inner-tile));
    color: var(--primary-text);
    font-size: 1.125rem;
  }

  .author-actions :global(.author-menu.floating-dropdown-active .song-button) {
    background-image: none;
  }

  @media (hover: hover) {
    .author-actions :global(.author-menu:not(.floating-dropdown-active) .song-button:hover) {
      background-image: linear-gradient(
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile)),
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile))
      );
    }
  }

  .author-actions :global(.author-edit) {
    min-height: 2.75rem;
    padding-left: 0.875rem;
    border-radius: 0.625rem;
  }

  .author-actions :global(:is(.author-menu .song-button, .author-edit):focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .author-warning {
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    padding: 0.875rem 1.125rem;
    border: 0.0625rem solid var(--orange);
    border-radius: var(--radius-card);
    font-weight: 500;
    line-height: 1.4;
  }

  .author-warning :global(.author-warning-icon) {
    flex-shrink: 0;
    margin-top: 0.2em;
    color: var(--orange);
  }

  /* "Songs 7" with the downloads beside it, and the order on the right. */
  .author-songs-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-top: 0.625rem;
    --author-order-padding: 0 1rem;
  }

  .author-totals {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 1rem;
    min-width: 0;
  }

  .author-songs-title {
    margin: 0;
    font-size: 1.625rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .author-songs-count,
  .author-downloads {
    color: var(--text-quiet);
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .author-downloads {
    font-size: 0.96875rem;
  }

  /* Two cards to a row in the page's column; one where a card would be narrower than 26.25rem. */
  .author-rows {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(26.25rem, 100%), 1fr));
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .author-rows > li {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .author-more {
    display: flex;
    justify-content: center;
    min-height: 2.75rem;
    padding-top: 1rem;
  }

  .author-more-loading {
    display: flex;
    align-items: center;
    font-size: 1.2rem;
  }

  .author-muted {
    padding: 1rem 1.25rem;
    border-radius: var(--radius-card);
    color: var(--text-quiet);
    font-weight: 500;
  }

  /* The search and Filters, closer to the totals than the page's gap, with the chosen filters. */
  .author-search {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin-top: -0.25rem;
  }

  /* No song kept: why, and what widens the songs again. */
  .author-none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding: 1rem 1.25rem;
    border-radius: var(--radius-card);
    font-weight: 500;
  }

  .author-none-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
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

  /* A phone, either way up: a smaller header, its description under the picture across the whole
     card; the name above the handle and the links, level with the picture's top. */
  @media only screen and (max-width: 920px) {
    .author-page {
      gap: 0.75rem;
    }

    .author-header {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'picture names actions'
        'about about about';
      align-items: start;
      gap: 0.625rem 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .author-picture {
      grid-area: picture;
      flex-basis: auto;
      width: 4rem;
      height: 4rem;
      margin: 0.25rem;
      box-shadow:
        0 0 0 0.1875rem var(--background),
        0 0 0 0.3125rem var(--secondary);
    }

    .author-header .author-picture :global(.profile-picture) {
      width: 4rem;
      height: 4rem;
      font-size: 1.84rem;
    }

    .author-who {
      display: contents;
    }

    .author-name-line {
      grid-area: names;
      gap: 0.375rem 0.625rem;
    }

    .author-name {
      flex-basis: 100%;
      font-size: 1.75rem;
    }

    .author-handle {
      font-size: 0.9375rem;
    }

    .author-actions {
      grid-area: actions;
    }

    .author-about {
      --profile-description-line: 1.35625rem;
      grid-area: about;
      max-width: none;
      font-size: 0.96875rem;
    }

    .author-songs-head {
      flex-wrap: nowrap;
      gap: 0.625rem;
      margin-top: 0.25rem;
      --author-order-padding: 0 0.75rem;
    }

    .author-totals {
      gap: 0.125rem 0.75rem;
    }

    .author-songs-title {
      font-size: 1.25rem;
    }

    .author-downloads {
      font-size: 0.90625rem;
    }

    .author-rows {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.5rem;
    }
  }

  /* A phone on its side: two cards to a row, as the room allows. */
  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .author-rows {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem 0.625rem;
    }
  }

  /* A phone held upright: Edit keeps its icon only, so that the name has the room. */
  @media screen and (max-width: 480px) {
    .author-edit-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .author-actions :global(.author-edit) {
      padding: 0.5rem 0.875rem;
    }

    .author-link {
      max-width: 100%;
    }
  }
</style>
