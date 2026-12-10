<svelte:options css="injected" />

<script lang="ts">
  /**
   * The page of one's own Published Songs with their figures, /account/songs (the owner's choice
   * 12; the interface study, 3.2, 3.9 and 3.14). Under the title, a line says how many days the
   * charts show, and once there are more than a few songs, the order they are listed in (newest,
   * most downloaded, best rated). Then one card of every song together: the Downloads of those days
   * as a chart, and a strip of the totals (songs, the average of every Review, Remixes, Downloads in
   * all). Then a card for each song, the newest first, twenty at a time with "Show more", drawn as
   * the Song Library's and the account page's cards and kept short: its title (with a Hidden pill
   * when it is hidden), the other game's mark, the original artist and when it was first published
   * under it, and its "⋯"; then one line of its totals since it was published (Downloads, the
   * average of its Reviews with their count, Remixes as a link to the library showing them) and its
   * Downloads of the days the charts show as a small chart. Pressing that chart opens the details
   * under it: the full chart of the days, with its table, who downloaded it (signed in or not), and
   * its Reviews with their spread and scores. A hidden song is outlined in orange, with why under
   * its title. Signed out, the address goes to the account page.
   * Nothing of it is kept on the device: with no answer the page says it is offline, or that the
   * service did not answer, with "Try again". Loaded only while the music switch is on (MusicOnly,
   * in src/routes/[account=account]/songs).
   *
   * Under the title, the Song Library's search and Filters (LibraryFilters, without its order: the
   * page has its own): the songs of the App's own game first, every game when the person asks, and
   * the filters by kind, Complexity, length, instruments, categories and "Playable", read from the
   * person's list of their Published Songs once the panel opens (ownFilter.svelte.ts). The search
   * looks in the titles and original artists as it is typed. The chart and totals are of the songs
   * that match. What is chosen lasts while the page is open.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconStar from '~icons/fa6-solid/star';
  import IconCalendar from '~icons/lucide/calendar';
  import IconChevronDown from '~icons/lucide/chevron-down';
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconMusic from '~icons/lucide/music';
  import IconRemix from '~icons/lucide/git-fork';
  import IconTriangleAlert from '~icons/lucide/triangle-alert';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconSearch from '~icons/lucide/search';
  import IconXmark from '~icons/lucide/x';
  import IconFilter from '~icons/lucide/funnel';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import { game } from '$game';
  import Card from '../../layout/Card.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import Chip from '../../inputs/Chip.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import OwnSongsPlaceholder from './OwnSongsPlaceholder.svelte';
  import DownloadsChart from './DownloadsChart.svelte';
  import PageHeader from './PageHeader.svelte';
  import OwnSongMenu from './OwnSongMenu.svelte';
  import LibraryFilters, { chosenChipsOf } from './LibraryFilters.svelte';
  import { GAME_MARKS } from './LibrarySongRow.svelte';
  import { songPageOf } from '$lib/music/library/addresses';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES } from '$lib/music/messages';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { music, startMusic } from '$lib/music/switch.svelte';
  import { FIGURES_DAYS, LIBRARY_SEARCH_MAX, OWN_PUBLISHED_LIST_MAX } from '$lib/music/contract';
  import {
    EMPTY_VIEW,
    filtersChosen,
    withoutFilters,
    type LibraryView,
  } from '$lib/music/library/view';
  import {
    needsFacts,
    OwnFacts,
    ownSearchWords,
    ownSongShown,
  } from '$lib/music/library/ownFilter.svelte';
  import { changesOf } from '$lib/music/library/publishedChanges.svelte';
  import {
    averageOf,
    barPath,
    barsOf,
    chartOf,
    combinedDays,
    daysTotalOf,
    downloadsOf,
    orderedSongs,
    OwnFigures,
    signedInAccount,
    spreadBars,
    totalsOf,
    type FiguresOrder,
  } from '$lib/music/library/figures.svelte';
  import { language, t } from '$i18n/binding.svelte';

  /** The cards drawn at first, and added by each "Show more". */
  const PAGE_SIZE = 20;
  /** From how many songs the page offers to order them: with fewer, the newest first is enough. */
  const ORDER_FROM = 6;
  /** The size of a card's small chart of its days, in CSS pixels. */
  const TREND_WIDTH = 140;
  const TREND_HEIGHT = 28;

  const id = $props.id();

  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const figures = new OwnFigures(() => online);
  const account = $derived(signedInAccount());
  const shown = $derived(figures.shown);
  /** Raised to read again: "Try again", back online. */
  let reads = $state(0);
  /** The App's own game: a song of the other one wears its mark, as in the Song Library. */
  const appGame = musicGameOf(game.id);

  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
    date: new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }),
  });
  const songs = $derived(shown.kind === 'ready' ? shown.songs : []);
  /** What is typed in the search: the songs are searched here, as it is typed. */
  let typed = $state('');
  /** The Song Library's filters, the App's own game first; its order is not the page's. */
  let view = $state<LibraryView>(EMPTY_VIEW);
  let filtersOpen = $state(false);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  let chosenLine = $state<HTMLDivElement | null>(null);
  /** What the filters read of each song that its figures do not carry. */
  const facts = new OwnFacts();
  const changes = $derived(account === null ? 0 : changesOf(account));
  const words = $derived(ownSearchWords(typed));
  /** The songs that match the search and the filters: the chart, the totals and the cards are theirs. */
  const matched = $derived(
    songs.filter((song) => ownSongShown(song, view, appGame, words, facts.byId))
  );
  const chosen = $derived(filtersChosen(view));
  const chosenChips = $derived(chosenChipsOf(view));
  /**
   * The facts a chosen filter needs, while none were read: 'loading' while they are read (the list
   * waits), 'failed' when they did not come; null when nothing waits for them.
   */
  const factsMissing = $derived(
    needsFacts(view) && facts.byId === null ? (facts.stateFor(changes) ?? 'loading') : null
  );
  /** Whether any song is of the other game: "Show songs from all games" is offered then. */
  const otherGames = $derived(
    appGame !== null && songs.some((song) => song.game !== undefined && song.game !== appGame)
  );
  const totals = $derived(shown.kind === 'ready' ? totalsOf(matched) : null);
  const allDays = $derived(combinedDays(matched));
  const allDaysTotal = $derived(daysTotalOf(allDays));
  const average = $derived(averageOf(matched));
  let order = $state<FiguresOrder>('newest');
  const orderable = $derived(songs.length >= ORDER_FROM);
  const ordered = $derived(orderedSongs(matched, orderable ? order : 'newest'));
  /** How many cards are drawn: a page at a time, as each draws a chart; a page again in another session. */
  let pages = $state({ session: music.session, limit: PAGE_SIZE });
  const limit = $derived(pages.session === music.session ? pages.limit : PAGE_SIZE);
  const listed = $derived(ordered.slice(0, limit));
  let list = $state<HTMLUListElement | null>(null);
  /** The songs whose details are open, by ID: each card opens on its own, and all start closed. */
  const opened = new SvelteSet<string>();
  const away = $derived(online ? null : t('publish:offline'));
  const libraryPath = resolve('/[library=library]', { library: 'library' });

  onMount(() => {
    setPageVisited('ownSongs');
    return () => {
      figures.stop();
      facts.stop();
    };
  });

  // The facts are read once the Filters open or a chosen filter needs them, and again after the
  // Published Songs changed while they still do: never for a visit that does not filter.
  $effect(() => {
    const wanted = filtersOpen || needsFacts(view);
    const now = changes;
    const service = music.service;
    if (!wanted || !music.ready || account === null || service === null) return;
    if (facts.stateFor(now) !== null) return;
    untrack(() => void facts.read(service, now));
  });

  /** Changes the filters from a control that the change takes away: the focus goes to Filters. */
  async function showFromGone(next: LibraryView) {
    view = next;
    await tick();
    filtersButton?.focus();
  }

  /** Takes away the chosen chip at `index`: the focus goes to the chip after it, or before it. */
  async function removeChip(index: number, next: LibraryView) {
    view = next;
    await tick();
    const chips = chosenLine?.querySelectorAll<HTMLElement>('.own-figures-chosen-chips .chip');
    (chips?.item(index) ?? chips?.item(index - 1) ?? filtersButton)?.focus();
  }

  /** What the panel's foot says of the songs that match. */
  const matching = $derived(
    t('library:matching', { number: numbers.whole.format(matched.length) })
  );

  /** Why no song is listed: none of this game, or none matching the search and the filters. */
  const noneText = $derived(
    words.length === 0 && chosen === 0 && appGame !== null
      ? t('own_songs:none_this_game', { app: APP_NAMES[appGame] })
      : words.length > 0
        ? `${t('library:no_results')} ${t('library:try_another_search')}`
        : t('library:no_results')
  );

  // Signed out, or no longer allowed, here or as the service answers, the page is the account
  // page's: it says why.
  $effect(() => {
    if (!music.ready) return;
    if (accountStore.state.kind === 'signed-in' && shown.kind !== 'signed-out') return;
    untrack(
      () => void goto(resolve('/[account=account]', { account: 'account' }), { replace: true })
    );
  });

  /** What the last reading was asked for: a change of the Published Songs alone reads quietly. */
  let asked: { readonly session: number; readonly reads: number } | null = null;

  // Read on opening (or shown from the account page card's reading of the last minute, of the same
  // Published Songs), again when asked, in each session while the page is open, and quietly whenever
  // this Account's Published Songs changed, here or in another tab.
  $effect(() => {
    const now = {
      session: music.session,
      reads,
      changes: account === null ? 0 : changesOf(account),
    };
    const service = music.service;
    if (!music.ready || account === null || service === null) return;
    untrack(() => {
      const opening = asked === null || asked.session !== now.session;
      const quiet = !opening && asked?.reads === now.reads;
      asked = now;
      void figures.read(service, quiet, { changes: now.changes, opening });
    });
  });

  /**
   * Draws the next page of cards, and takes the focus to the title of the first of them: a screen
   * reader then reads its title, not the whole card with its table of days.
   */
  async function showMore() {
    const from = limit;
    pages = { session: music.session, limit: limit + PAGE_SIZE };
    await tick();
    const added = list?.children.item(from)?.querySelector('.own-figures-title');
    if (added instanceof HTMLElement) added.focus();
  }

  /** The library's page showing only the Remixes made directly from the song `id`, of every game. */
  function remixesOf(id: string): string {
    return `/library?games=all&madeFrom=${encodeURIComponent(id)}`;
  }
</script>

<svelte:window
  ononline={() => {
    online = true;
    if (shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

{#snippet heading()}
  <PageHeader
    class="own-figures-heading"
    back={{ href: '/account', label: t('account:page_title') }}
    title={t('own_songs:page_title')}
  />
{/snippet}

{#snippet period()}
  <span class="own-figures-period">
    <IconCalendar aria-hidden="true" />
    {t('own_songs:period', {
      count: FIGURES_DAYS,
      number: numbers.whole.format(FIGURES_DAYS),
    })}
  </span>
{/snippet}

<!-- The Downloads of the days the charts show, as one counted sentence, its number drawn big
     wherever the language puts it. -->
{#snippet daysTotal(total: number)}
  {@const number = numbers.whole.format(total)}
  {@const said = t('own_songs:period_downloads', {
    count: total,
    number,
    days: numbers.whole.format(FIGURES_DAYS),
  })}
  {@const at = said.indexOf(number)}
  <div class="own-figures-total">
    {#if at < 0}
      {said}
    {:else}
      {said.slice(0, at)}<span class="own-figures-big">{number}</span>{said.slice(
        at + number.length
      )}
    {/if}
  </div>
{/snippet}

{#if music.failed}
  <div class="own-figures">
    <Card glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div class="own-figures-line">
        <div class="own-figures-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else if !music.ready || account === null || shown.kind === 'signed-out' || shown.kind === 'loading'}
  <OwnSongsPlaceholder />
{:else if shown.kind === 'offline' || shown.kind === 'failed'}
  <div class="own-figures">
    {@render heading()}
    <Card class="own-figures-alone" glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div class="own-figures-line">
        <div class="own-figures-state" role="status">
          {#if shown.kind === 'offline'}
            <IconWifi />
            {t('own_songs:offline')}
          {:else}
            {shown.text}
          {/if}
        </div>
        {#if shown.kind === 'failed'}
          <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        {/if}
      </div>
    </Card>
  </div>
{:else if shown.songs.length === 0}
  <!-- Shaped as the placeholder's top: the line under the title stays, and the card is as tall
       as the card of totals was, so nothing jumps when there are no songs. -->
  <div class="own-figures">
    {@render heading()}
    <div class="own-figures-toolbar">
      {@render period()}
    </div>
    <Card class="own-figures-alone" glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div>{t('own_songs:none', { action: t('publish:publish_to_library') })}</div>
      <div class="own-figures-buttons">
        <AppButton onclick={() => void goto(libraryPath)}>{t('own_songs:open_library')}</AppButton>
      </div>
    </Card>
  </div>
{:else}
  <div class="own-figures">
    {@render heading()}
    <!-- The Song Library's search and Filters; the filters' panel floats under them, over the cards. -->
    <div class="own-figures-top">
      <div class="own-figures-search-row">
        <div
          class={['own-figures-search', 'glass', { 'own-figures-search-on': typed !== '' }]}
          role="search"
        >
          <span class="own-figures-search-glass" aria-hidden="true">
            {#if factsMissing === 'loading'}
              <IconSpinner class="own-figures-spinner" />
            {:else}
              <IconSearch />
            {/if}
          </span>
          <input
            type="search"
            enterkeyhint="search"
            maxlength={LIBRARY_SEARCH_MAX}
            placeholder={t('library:search_placeholder_short')}
            aria-label={t('library:search_placeholder_short')}
            value={typed}
            oninput={(event) => (typed = event.currentTarget.value)}
          />
          {#if typed !== ''}
            <button
              type="button"
              class={['own-figures-search-clear', hasTooltip(true)]}
              aria-label={t('library:clear_search')}
              onclick={() => (typed = '')}
            >
              <IconXmark />
              <Tooltip style="right:0;white-space:nowrap">{t('library:clear_search')}</Tooltip>
            </button>
          {/if}
        </div>
        <button
          type="button"
          bind:this={filtersButton}
          class={[
            'own-figures-filters-button',
            'glass',
            { 'own-figures-filters-button-open': filtersOpen },
          ]}
          aria-expanded={filtersOpen}
          aria-controls="{id}-filters"
          onclick={() => (filtersOpen = !filtersOpen)}
        >
          <IconFilter aria-hidden="true" />
          <span class="own-figures-filters-word">{t('library:filters')}</span>
          {#if chosen > 0}
            <span class="own-figures-filters-count">{numbers.whole.format(chosen)}</span>
          {/if}
        </button>
      </div>
      {#if filtersOpen}
        <LibraryFilters
          id="{id}-filters"
          {view}
          game={appGame ?? 'genshin'}
          sort={false}
          onChange={(next) => (view = next)}
          onClose={() => (filtersOpen = false)}
          button={filtersButton}
          {matching}
        />
      {/if}
    </div>
    {#if !filtersOpen && chosen > 0}
      <div class="own-figures-chosen" bind:this={chosenLine}>
        <div class="own-figures-chosen-chips">
          {#each chosenChips as chip, index (chip.id)}
            <Chip
              removable
              ariaLabel={t('library:remove_filter', { filter: chip.text })}
              onclick={() => void removeChip(index, chip.next)}
            >
              {chip.text}
            </Chip>
          {/each}
        </div>
        <button
          type="button"
          class="own-figures-clear"
          onclick={() => void showFromGone(withoutFilters(view))}
        >
          {t('library:clear')}
        </button>
      </div>
    {/if}
    <div class="own-figures-toolbar">
      {@render period()}
      {#if orderable}
        <div class="own-figures-order">
          <span class="own-figures-muted">{t('library:sort_by')}</span>
          <MultipleOptionSlider
            label={t('own_songs:sort_label')}
            style="height:1.875rem;border-width:2px;background-color:color-mix(in srgb,var(--background) 70%,transparent);font-size:0.875rem;font-weight:700;--slider-option-padding:0 0.875rem"
            options={[
              { value: 'newest', text: t('library:sort_newest'), color: 'var(--accent)' },
              { value: 'downloads', text: t('own_songs:sort_downloads'), color: 'var(--accent)' },
              { value: 'rating', text: t('own_songs:sort_rating'), color: 'var(--accent)' },
            ]}
            selected={order}
            onChange={(value) => (order = value)}
          />
        </div>
      {/if}
    </div>
    {#if away !== null}
      <div class="own-figures-offline" role="status"><IconWifi /> {away}</div>
    {/if}
    {#if factsMissing === 'failed'}
      <Card class="own-figures-alone" glass gap="0.8rem" padding="1.25rem 1.375rem">
        <div class="own-figures-line">
          <div class="own-figures-state" role="status">{t('publish:facts_unknown')}</div>
          <AppButton
            onclick={() => {
              const service = music.service;
              if (service !== null) void facts.read(service, changes);
            }}
          >
            {t('library:try_again')}
          </AppButton>
        </div>
      </Card>
    {:else if factsMissing === 'loading'}
      <!-- The facts a chosen filter needs are on their way: the search's spinner says so. -->
      <div class="own-figures-waiting" aria-busy="true"></div>
    {:else if matched.length === 0}
      <Card class="own-figures-alone" glass gap="0.8rem" padding="1.25rem 1.375rem">
        <div role="status">{noneText}</div>
        <div class="own-figures-buttons">
          {#if chosen > 0}
            <AppButton onclick={() => void showFromGone(withoutFilters(view))}>
              {t('library:clear_filters')}
            </AppButton>
          {/if}
          {#if !view.allGames && otherGames}
            <AppButton onclick={() => void showFromGone({ ...view, allGames: true })}>
              {t('library:show_all_games')}
            </AppButton>
          {/if}
        </div>
      </Card>
    {:else}
      {#if totals !== null}
        <section
          class={['own-figures-card', 'own-figures-summary', 'glass-plain']}
          aria-label={t('own_songs:totals_title')}
        >
          <div class="own-figures-summary-chart">
            {#snippet allHead()}
              {@render daysTotal(allDaysTotal)}
            {/snippet}
            <DownloadsChart
              days={allDays}
              title={t('own_songs:totals_title')}
              head={allDaysTotal > 0 ? allHead : undefined}
            />
          </div>
          <div class="own-figures-strip">
            <span class="own-figures-fact">
              <IconMusic aria-hidden="true" />
              {t('own_songs:songs_count', {
                count: totals.songs,
                number: numbers.whole.format(totals.songs),
              })}
            </span>
            {#if average === null}
              <span class={['own-figures-fact', 'own-figures-muted']}>
                <IconStar aria-hidden="true" />
                {t('own_songs:no_reviews')}
              </span>
            {:else}
              <span
                class="own-figures-fact"
                role="img"
                aria-label={t('own_songs:review_label', {
                  count: totals.reviews,
                  number: numbers.whole.format(totals.reviews),
                  average: numbers.average.format(average),
                })}
              >
                <IconStar class="own-figures-star" />
                {numbers.average.format(average)}
                <span class="own-figures-muted">
                  {t('library_song:reviews_count', {
                    count: totals.reviews,
                    number: numbers.whole.format(totals.reviews),
                  })}
                </span>
              </span>
            {/if}
            <span class={['own-figures-fact', { 'own-figures-muted': totals.remixes === 0 }]}>
              <IconRemix aria-hidden="true" />
              {totals.remixes === 0
                ? t('own_songs:no_remixes')
                : t('own_songs:remixes_count', {
                    count: totals.remixes,
                    number: numbers.whole.format(totals.remixes),
                  })}
            </span>
            <span class="own-figures-fact">
              <IconDownload aria-hidden="true" />
              {t('own_songs:downloads_in_all', {
                count: totals.downloads,
                number: numbers.whole.format(totals.downloads),
              })}
            </span>
          </div>
        </section>
        <!-- The service gives at most so many songs, the newest: the totals are of those. -->
        {#if shown.songs.length >= OWN_PUBLISHED_LIST_MAX}
          <div class="own-figures-muted own-figures-newest">
            {t('own_songs:totals_newest', {
              count: OWN_PUBLISHED_LIST_MAX,
              number: numbers.whole.format(OWN_PUBLISHED_LIST_MAX),
            })}
          </div>
        {/if}
      {/if}
      <ul class="own-figures-songs" aria-label={t('own_songs:page_title')} bind:this={list}>
        {#each listed as song (song.id)}
          {@const downloads = downloadsOf(song)}
          {@const lately = daysTotalOf(song.downloadsByDay)}
          {@const reviews = song.reviews}
          {@const hidden = song.state === 'hidden'}
          {@const otherGame =
            song.game !== undefined && appGame !== null && song.game !== appGame ? song.game : null}
          {@const artist = song.artist ?? null}
          {@const open = opened.has(song.id)}
          {@const trend = barsOf(chartOf(song.downloadsByDay).days, TREND_WIDTH, TREND_HEIGHT)}
          <li
            class={[
              'own-figures-card',
              'own-figures-song',
              'glass-plain',
              { 'own-figures-song-hidden': hidden },
            ]}
            data-own-song={song.id}
          >
            <div class="own-figures-head">
              <div class="own-figures-title-block">
                <div class="own-figures-title-line">
                  <h2 class="own-figures-title" tabindex="-1">
                    {#if song.state === 'public'}
                      <AppLink class="own-figures-title-link" href={songPageOf(song)}>
                        {song.title}
                      </AppLink>
                    {:else}
                      {song.title}
                    {/if}
                  </h2>
                  {#if hidden}
                    <span class="own-figures-pill">
                      <IconTriangleAlert aria-hidden="true" />
                      {t('own_songs:state_hidden')}
                    </span>
                  {/if}
                </div>
                {#if otherGame !== null || artist !== null || song.publishedAt !== undefined}
                  <div class="own-figures-sub">
                    {#if otherGame !== null}
                      <span
                        class={['own-figures-game', hasTooltip(true)]}
                        role="note"
                        aria-label={t('library:other_game', { app: APP_NAMES[otherGame] })}
                      >
                        {GAME_MARKS[otherGame]}
                        <Tooltip style="left:0;width:max-content;max-width:14rem">
                          {t('library:other_game', { app: APP_NAMES[otherGame] })}
                        </Tooltip>
                      </span>
                    {/if}
                    {#if artist !== null}
                      <span class="own-figures-artist">{artist}</span>
                    {/if}
                    {#if song.publishedAt !== undefined}
                      <span class="own-figures-published">
                        {t('own_songs:published_on', {
                          date: numbers.date.format(song.publishedAt),
                        })}
                      </span>
                    {/if}
                  </div>
                {/if}
              </div>
              <div class="own-figures-more">
                <OwnSongMenu {song} unavailable={away} onGone={() => figures.remove(song.id)} />
              </div>
            </div>
            {#if hidden}
              <p class="own-figures-hidden">
                {#if song.hiddenFor !== null}
                  {t(`account:song_hidden_reason.${song.hiddenFor}`)}
                {/if}
                {t('own_songs:hidden_until')}
              </p>
            {/if}
            <!-- Its totals since it was published, then its Downloads of the days the charts show as
               a small chart, which opens the details. -->
            <div class="own-figures-row">
              <div class="own-figures-facts">
                <span
                  class="own-figures-fact"
                  role="img"
                  aria-label={t('library:downloads', {
                    count: downloads,
                    number: numbers.whole.format(downloads),
                  })}
                >
                  <IconDownload />
                  <span class="own-figures-value">{numbers.whole.format(downloads)}</span>
                </span>
                {#if reviews.count === 0 || reviews.overall === null}
                  <span class={['own-figures-fact', 'own-figures-muted']}>
                    <IconStar aria-hidden="true" />
                    {t('own_songs:no_reviews')}
                  </span>
                {:else}
                  <span
                    class="own-figures-fact"
                    role="img"
                    aria-label={t('own_songs:review_label', {
                      count: reviews.count,
                      number: numbers.whole.format(reviews.count),
                      average: numbers.average.format(reviews.overall),
                    })}
                  >
                    <IconStar class="own-figures-star" />
                    <span class="own-figures-value">{numbers.average.format(reviews.overall)}</span>
                    <span class="own-figures-muted">
                      {t('own_songs:reviews_short', {
                        count: reviews.count,
                        number: numbers.whole.format(reviews.count),
                      })}
                    </span>
                  </span>
                {/if}
                {#if song.remixes === 0}
                  <span
                    class={['own-figures-fact', 'own-figures-muted']}
                    role="img"
                    aria-label={t('own_songs:remixes_count', {
                      count: 0,
                      number: numbers.whole.format(0),
                    })}
                  >
                    <IconRemix />
                    <span class="own-figures-value">{numbers.whole.format(0)}</span>
                  </span>
                {:else}
                  <AppLink
                    class="own-figures-fact own-figures-remixes"
                    href={remixesOf(song.id)}
                    aria-label={t('own_songs:show_remixes_of', { title: song.title })}
                  >
                    <IconRemix aria-hidden="true" />
                    <span class="own-figures-value">{numbers.whole.format(song.remixes)}</span>
                  </AppLink>
                {/if}
              </div>
              <button
                type="button"
                class={['own-figures-trend', { 'own-figures-trend-open': open }]}
                aria-expanded={open}
                aria-controls="{id}-{song.id}"
                aria-label={t('own_songs:details_of', { title: song.title })}
                onclick={() => (open ? opened.delete(song.id) : opened.add(song.id))}
              >
                <svg
                  aria-hidden="true"
                  class="own-figures-trend-svg"
                  width={TREND_WIDTH}
                  height={TREND_HEIGHT}
                  viewBox="0 0 {TREND_WIDTH} {TREND_HEIGHT}"
                  preserveAspectRatio="none"
                >
                  {#each trend as bar, index (index)}
                    {#if bar.height > 0}
                      <path class="own-figures-trend-bar" d={barPath(bar)} />
                    {/if}
                  {/each}
                  <line
                    class="own-figures-trend-base"
                    x1="0"
                    x2={TREND_WIDTH}
                    y1={TREND_HEIGHT - 0.5}
                    y2={TREND_HEIGHT - 0.5}
                  />
                </svg>
                <IconChevronDown aria-hidden="true" class="own-figures-chevron" />
              </button>
            </div>
            {#if open}
              <div class="own-figures-details" id="{id}-{song.id}">
                <section class="own-figures-part own-figures-downloads">
                  <h3 class="own-figures-part-title">{t('own_songs:downloads')}</h3>
                  {#snippet songHead()}
                    {@render daysTotal(lately)}
                  {/snippet}
                  <DownloadsChart
                    days={song.downloadsByDay}
                    title={song.title}
                    head={lately > 0 ? songHead : undefined}
                  />
                  {#if downloads > 0}
                    <!-- Who downloaded it since it was published, each part a small pill. -->
                    <span class="own-figures-split">
                      <span class="own-figures-split-part">
                        {t('own_songs:signed_in_count', {
                          count: song.downloads.signedIn,
                          number: numbers.whole.format(song.downloads.signedIn),
                        })}
                      </span>
                      <span class="own-figures-split-part">
                        {t('own_songs:not_signed_in_count', {
                          count: song.downloads.signedOut,
                          number: numbers.whole.format(song.downloads.signedOut),
                        })}
                      </span>
                    </span>
                  {/if}
                </section>
                <section class="own-figures-part own-figures-reviews">
                  <h3 class="own-figures-part-title">{t('library_song:reviews')}</h3>
                  {#if reviews.count === 0 || reviews.overall === null}
                    <div class="own-figures-muted">{t('own_songs:no_reviews')}</div>
                  {:else}
                    <div class="own-figures-review-head">
                      <div class="own-figures-average">
                        <span
                          class="own-figures-average-number"
                          role="img"
                          aria-label={t('library_song:average_stars', {
                            average: numbers.average.format(reviews.overall),
                          })}
                        >
                          <IconStar />
                          {numbers.average.format(reviews.overall)}
                        </span>
                        <span class="own-figures-muted own-figures-count">
                          {t('library_song:reviews_count', {
                            count: reviews.count,
                            number: numbers.whole.format(reviews.count),
                          })}
                        </span>
                      </div>
                      <ul class="own-figures-spread" aria-label={t('library_song:spread_label')}>
                        {#each spreadBars(song.reviewSpread) as bar (bar.stars)}
                          <li
                            class="own-figures-spread-row"
                            aria-label={t('library_song:spread_row', {
                              stars: numbers.whole.format(bar.stars),
                              number: numbers.whole.format(bar.given),
                            })}
                          >
                            <span class="own-figures-spread-stars" aria-hidden="true">
                              {numbers.whole.format(bar.stars)}
                              <IconStar />
                            </span>
                            <span class="own-figures-bar" aria-hidden="true">
                              <span class="own-figures-bar-fill" style="width:{bar.share * 100}%"
                              ></span>
                            </span>
                            <span class="own-figures-spread-given" aria-hidden="true">
                              {numbers.whole.format(bar.given)}
                            </span>
                          </li>
                        {/each}
                      </ul>
                    </div>
                    <div class="own-figures-scores">
                      {#each [{ id: 'accuracy', name: t('library_song:accuracy'), value: reviews.accuracy }, { id: 'playability', name: t('library_song:playability'), value: reviews.playability }] as score (score.id)}
                        <div class="own-figures-score">
                          <span class="own-figures-score-name">{score.name}</span>
                          {#if score.value === null}
                            <span class="own-figures-muted">{t('own_songs:not_rated')}</span>
                          {:else}
                            <span class="own-figures-bar" aria-hidden="true">
                              <span
                                class="own-figures-bar-fill"
                                style="width:{(score.value / 5) * 100}%"
                              ></span>
                            </span>
                            <span class="own-figures-score-value">
                              {numbers.average.format(score.value)}
                            </span>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {/if}
                </section>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      <!-- Stays once all are shown, so that it can say so. -->
      {#if matched.length > PAGE_SIZE}
        <div class="own-figures-line own-figures-more-songs">
          <span class="own-figures-muted" role="status">
            {t('own_songs:shown_of', {
              count: matched.length,
              shown: numbers.whole.format(listed.length),
              number: numbers.whole.format(matched.length),
            })}
          </span>
          {#if listed.length < matched.length}
            <AppButton onclick={() => void showMore()}>{t('own_songs:show_more')}</AppButton>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .own-figures {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    font-variant-numeric: lining-nums;
  }

  /* The page's buttons drawn as the account page's: a dark tile on the glass, 44px tall. Not the
     rows of a "⋯" menu (SongMenuRow); :where keeps the rule as specific as it was. */
  .own-figures :global(.app-button:not(:where(.floating-dropdown-children *))) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.375rem 1rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
  }

  .own-figures :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .own-figures-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .own-figures-state {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }

  .own-figures-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  .own-figures-muted {
    color: var(--text-quiet);
  }

  .own-figures-offline {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 0.875rem;
    border-radius: var(--radius-card);
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  /* How many days the charts show on the left, the order on the right; the order goes under it
     where both do not fit. */
  .own-figures-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .own-figures-period {
    display: inline-flex;
    align-items: center;
    gap: 0.4375rem;
    padding: 0.25rem 0.75rem;
    border-radius: 999px;
    background-color: var(--inner-tile);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .own-figures-period :global(svg) {
    flex-shrink: 0;
    color: var(--icon-color);
  }

  .own-figures-order {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 0.625rem;
    font-size: 0.875rem;
    font-weight: 600;
  }

  /* The Song Library's search and Filters, drawn as its own (LibraryPage.svelte, which keeps its
     copy: on a phone held sideways its header's parts and these share one line). Positioned and
     over the cards, for the filters' panel that floats under them. */
  .own-figures-top {
    position: relative;
    z-index: 6;
  }

  .own-figures-search-row {
    display: flex;
    gap: 0.75rem;
    min-width: 0;
  }

  .own-figures-search,
  .own-figures-filters-button {
    box-sizing: border-box;
    height: 3.25rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 16%, transparent);
    border-radius: 0.75rem;
  }

  .own-figures-search {
    display: flex;
    flex: 1 1 13.75rem;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
    padding: 0 0.375rem 0 1rem;
  }

  .own-figures-search-on {
    border-color: var(--icon-color);
  }

  .own-figures-search:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .own-figures-search-glass {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.375rem;
    height: 1.375rem;
    color: var(--icon-color);
    font-size: 1.375rem;
  }

  .own-figures-search-glass :global(.own-figures-spinner) {
    animation: own-figures-spin 1.2s linear infinite;
  }

  @keyframes own-figures-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .own-figures-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-size: 1.125rem;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .own-figures-search input::placeholder {
    color: inherit;
    opacity: 0.8;
  }

  .own-figures-search input::-webkit-search-cancel-button {
    display: none;
  }

  .own-figures-search-clear {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: inherit;
    font-size: 1.25rem;
    cursor: pointer;
  }

  .own-figures-filters-button {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.625rem;
    padding: 0 1.125rem;
    color: inherit;
    font-size: 1.0625rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .own-figures-filters-button :global(svg) {
    flex-shrink: 0;
    font-size: 1.25rem;
  }

  .own-figures-filters-button-open {
    border-color: var(--icon-color);
  }

  .own-figures-filters-count {
    min-width: 1.375rem;
    padding: 0 0.375rem;
    border-radius: 999px;
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    font-size: 0.8125rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.375rem;
    text-align: center;
  }

  .own-figures-filters-button:focus-visible,
  .own-figures-search-clear:focus-visible,
  .own-figures-clear:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .own-figures-search-clear:hover,
    .own-figures-clear:hover {
      filter: brightness(1.1);
    }

    .own-figures-filters-button:hover {
      background-color: var(--glass-hover);
    }
  }

  /* The chosen filters while the panel is closed, on one line: it scrolls sideways rather than
     grow. Upright, height is not what runs out: they wrap rather than scroll. */
  .own-figures-chosen {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    margin-top: -0.25rem;
  }

  .own-figures-chosen-chips {
    display: flex;
    flex: 1;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.125rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .own-figures-chosen-chips :global(.chip) {
    max-width: 16rem;
  }

  .own-figures-clear {
    flex-shrink: 0;
    min-height: 2.75rem;
    padding: 0 0.625rem;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: var(--background-text);
    font-size: 0.96875rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  @media screen and (orientation: portrait) {
    .own-figures-chosen-chips {
      flex-wrap: wrap;
      overflow-x: visible;
    }
  }

  /* As tall as the card of totals, while the facts a filter needs are read. */
  .own-figures-waiting {
    min-height: 12.6875rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .own-figures-search-glass :global(.own-figures-spinner) {
      animation: none;
    }
  }

  /* A card as the Song Library's (SongCard.svelte) and the account page's: the glass with the App's
     bevel lines and its drop shadow, without the blur (twenty of them on a page), and a darker strip
     of figures at its bottom, which takes the card's bottom corners. Not clipped: the "⋯" menu
     opens out of the card, over the ones under it. */
  .own-figures-card {
    position: relative;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-card);
    box-shadow:
      var(--bevel),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
  }

  /* At least as tall as the placeholder's shapes (OwnSongsPlaceholder), so that nothing jumps when
     the songs come: the card of totals' chart and strip, and each song's card. A card that stands
     alone, saying there are no songs or why they could not be read, is as tall as the card of
     totals. */
  .own-figures-summary-chart {
    min-height: 10.5625rem;
    padding: 0.875rem 1rem 0.375rem;
  }

  .own-figures-song {
    min-height: 7.4375rem;
  }

  .own-figures :global(.own-figures-alone) {
    min-height: 12.6875rem;
  }

  .own-figures-strip {
    min-height: 2.125rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 1rem;
    padding: 0.5rem 0.625rem 0.5rem 1rem;
    border-top: 1px solid var(--bevel-dark);
    border-radius: 0 0 var(--radius-card) var(--radius-card);
    background-color: color-mix(in srgb, var(--inner-tile) 50%, transparent);
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-fact {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    white-space: nowrap;
  }

  .own-figures-fact :global(svg) {
    flex-shrink: 0;
    font-size: 0.875rem;
  }

  .own-figures-fact :global(.own-figures-star) {
    color: var(--icon-color);
  }

  .own-figures-songs {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* A hidden song's orange edge: a line laid over the card, so that it keeps its size and the
     strips' fills do not cover it. With no z-index, it stays under an open "⋯" menu above it. */
  .own-figures-song-hidden::before {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid color-mix(in srgb, var(--orange) 80%, transparent);
    border-radius: var(--radius-card);
    pointer-events: none;
  }

  /* The title and what is under it beside the "⋯", which stands as far from the card's top edge as
     from its right. */
  .own-figures-head {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: 0.625rem 0.5rem 0.25rem 1rem;
  }

  .own-figures-title-block {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
    padding-top: 0.125rem;
  }

  .own-figures-title {
    min-width: 0;
    margin: 0;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .own-figures-title:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .own-figures-title :global(.own-figures-title-link) {
    color: inherit;
    text-decoration: none;
  }

  .own-figures-title :global(.own-figures-title-link)::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-card);
  }

  .own-figures-title :global(.own-figures-title-link:focus-visible) {
    outline: none;
  }

  .own-figures-title :global(.own-figures-title-link:focus-visible)::after {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .own-figures-title :global(.own-figures-title-link:hover) {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }

  /* The other game's mark, the original artist and the first publishing, apart by the gap alone. */
  .own-figures-sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .own-figures-artist {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .own-figures-published {
    white-space: nowrap;
  }

  /* As the Song Library's rows draw it. */
  .own-figures-game {
    flex-shrink: 0;
    padding: 0.125rem 0.5625rem 0.0625rem;
    border-radius: 999px;
    background-color: var(--secondary);
    color: var(--secondary-text);
    font-size: 0.78125rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .own-figures-more {
    flex-shrink: 0;
  }

  .own-figures-more,
  .own-figures-game,
  .own-figures-facts :global(.own-figures-remixes),
  .own-figures-trend,
  .own-figures-details {
    position: relative;
    z-index: 1;
  }

  /* The "⋯" as the account page's cards have it: a tile with no edge of its own. */
  .own-figures-more :global(.own-song-more > .song-button) {
    width: 2.25rem;
    height: 2.25rem;
    border: none;
    border-radius: 0.5rem;
    font-size: 1rem;
  }

  /* Only a hidden song wears a pill, beside its title: filled in the warning colour, with its sign.
     Public is how a song is, and says nothing. */
  .own-figures-title-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.625rem;
    min-width: 0;
  }

  .own-figures-pill {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.3125rem;
    height: 1.375rem;
    padding: 0 0.5625rem;
    border-radius: 999px;
    background-color: var(--orange);
    color: var(--text-dark);
    font-size: 0.78125rem;
    font-weight: 700;
  }

  .own-figures-hidden {
    margin: 0.25rem 1rem 0.25rem;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.35;
  }

  /* The totals on the left, the small chart on the right, on one line: the chart narrows on a phone
     and the totals wrap among themselves before it would move under them. */
  .own-figures-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1.25rem;
    padding: 0.25rem 0.5rem 0.625rem 1rem;
  }

  .own-figures-facts {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    min-width: 0;
    align-items: center;
    gap: 0.375rem 1.25rem;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-value {
    font-size: 1.0625rem;
    font-weight: 700;
  }

  .own-figures-facts :global(.own-figures-remixes) {
    color: inherit;
    text-decoration: none;
  }

  .own-figures-facts :global(.own-figures-remixes .own-figures-value) {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .own-figures-facts :global(.own-figures-remixes:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  /* The small chart as a button that opens the details, with a chevron that turns as it does. */
  .own-figures-trend {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
    min-height: 2.75rem;
    margin-left: auto;
    padding: 0.25rem 0.5rem;
    border: none;
    border-radius: 0.5rem;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .own-figures-trend-svg {
    display: block;
    width: min(8.75rem, 24vw);
  }

  .own-figures-trend-bar {
    fill: var(--accent);
    opacity: 0.85;
  }

  .own-figures-trend-base {
    stroke: var(--primary-layer-20);
    stroke-width: 1;
  }

  .own-figures-trend :global(.own-figures-chevron) {
    flex-shrink: 0;
    color: var(--text-quiet);
    transition: transform 0.15s ease;
  }

  .own-figures-trend-open :global(.own-figures-chevron) {
    transform: rotate(180deg);
  }

  .own-figures-trend:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .own-figures-trend:hover {
      background-color: var(--inner-tile);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .own-figures-trend :global(.own-figures-chevron) {
      transition: none;
    }
  }

  .own-figures-details {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 1rem 1.75rem;
    padding: 0.75rem 1rem 0.875rem;
    border-top: 1px solid var(--bevel-dark);
  }

  .own-figures-part {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  /* Said by what each part shows; the names stay for screen readers, which move by them. */
  .own-figures-part-title {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .own-figures-total {
    font-size: 0.875rem;
    font-weight: 700;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-big {
    font-size: 1.5rem;
    line-height: 1.1;
  }

  /* Who downloaded it, each part a small pill on the inner tiles' colour, apart by the gap. */
  .own-figures-split {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    min-width: 0;
    font-size: 0.8125rem;
  }

  .own-figures-split-part {
    padding: 0.0625rem 0.4375rem;
    border-radius: 0.375rem;
    background-color: var(--inner-tile);
    white-space: nowrap;
  }

  .own-figures-more-songs {
    padding: 0 0.2rem;
  }

  .own-figures-more-songs :global(.app-button) {
    margin-left: auto;
  }

  .own-figures-review-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
  }

  .own-figures-average {
    display: flex;
    flex-direction: column;
  }

  .own-figures-average-number {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 1.5rem;
    font-weight: bold;
    line-height: 1.1;
    white-space: nowrap;
  }

  .own-figures-average-number :global(svg) {
    color: var(--icon-color);
    font-size: 0.75em;
  }

  .own-figures-count {
    font-size: 0.875rem;
    font-weight: 600;
  }

  .own-figures-spread {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 8rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .own-figures-spread-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1;
  }

  .own-figures-spread-stars,
  .own-figures-spread-given {
    flex-shrink: 0;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-spread-stars {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.1875rem;
    width: 1.625rem;
  }

  .own-figures-spread-stars :global(svg) {
    color: var(--icon-color);
    font-size: 0.625rem;
  }

  .own-figures-spread-given {
    width: 1.5rem;
    text-align: right;
  }

  .own-figures-bar {
    position: relative;
    flex: 1;
    height: 0.4375rem;
    border-radius: 1rem;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    overflow: hidden;
  }

  .own-figures-bar-fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 1rem;
    background-color: var(--accent);
  }

  .own-figures-scores {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  }

  .own-figures-score {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    font-size: 0.875rem;
    font-weight: 600;
  }

  .own-figures-score-name {
    width: 6.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .own-figures-score .own-figures-bar {
    max-width: 9rem;
  }

  .own-figures-score-value {
    font-variant-numeric: lining-nums tabular-nums;
  }

  @media only screen and (max-width: 920px) {
    .own-figures {
      gap: 0.75rem;
    }

    /* Filters is its icon, its word kept for screen readers, as in the Song Library. */
    .own-figures-search-row {
      gap: 0.625rem;
    }

    .own-figures-search input {
      font-size: 1rem;
    }

    .own-figures-filters-button {
      position: relative;
      justify-content: center;
      width: 3.25rem;
      padding: 0;
    }

    .own-figures-filters-button :global(svg) {
      font-size: 1.375rem;
    }

    .own-figures-filters-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .own-figures-filters-count {
      position: absolute;
      top: -0.375rem;
      right: -0.375rem;
    }

    .own-figures :global(.app-button:not(:where(.floating-dropdown-children *))) {
      padding: 0.375rem 0.875rem;
      font-size: 0.9375rem;
    }

    .own-figures-songs {
      gap: 0.5rem;
    }

    .own-figures-song {
      min-height: 7.1875rem;
    }

    .own-figures :global(.own-figures-alone) {
      min-height: 13.875rem;
    }

    .own-figures-head {
      padding: 0.5rem 0.5rem 0.25rem 0.75rem;
    }

    .own-figures-summary-chart,
    .own-figures-details {
      padding-inline: 0.75rem;
    }

    .own-figures-row {
      gap: 0.5rem;
      padding-left: 0.75rem;
    }

    .own-figures-facts {
      column-gap: 0.875rem;
    }

    .own-figures-trend {
      gap: 0.25rem;
      padding-inline: 0.25rem;
    }

    .own-figures-hidden {
      margin-inline: 0.75rem;
    }

    .own-figures-strip {
      min-height: 3.3125rem;
      column-gap: 0.75rem;
      padding: 0.375rem 0.5rem 0.375rem 0.75rem;
      font-size: 0.8125rem;
    }

    .own-figures-title {
      font-size: 1.125rem;
    }
  }

  @media (max-width: 600px) {
    .own-figures-details {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
