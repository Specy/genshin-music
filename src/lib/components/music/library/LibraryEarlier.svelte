<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's lists as a person saw them earlier, shown under the line that says the
   * service gave no answer on the library's page (the interface study, 3.4 and 3.15, addition A9):
   * the list of the view in the address when it was kept, else the one seen last, marked with when
   * it was seen; and, when more than one is kept, a link to each, by its search and its filters.
   * The lists are read again whenever who is signed in changes, and shown only to whom they were
   * read for. The page gives the row of a song, as it wires its own rows.
   */
  import { untrack, type Snippet } from 'svelte';
  import AppLink from '../../AppLink.svelte';
  import type { LibrarySong } from '$lib/music/contract';
  import { libraryKeeper, seenWords, type KeptList } from '$lib/music/library/kept';
  import {
    filtersChosen,
    narrowed,
    readLibraryAddress,
    viewKey,
    type LibraryView,
  } from '$lib/music/library/view';
  import { language, t } from '$i18n/binding.svelte';

  let { view, row }: { view: LibraryView; row: Snippet<[LibrarySong]> } = $props();

  const key = $derived(viewKey(view));
  const owner = $derived(libraryKeeper.owner());
  let found = $state.raw<{
    readonly owner: typeof owner;
    readonly lists: readonly KeptList[];
  } | null>(null);
  /** The lists read for who is signed in now; an empty one only for its own view, as it was seen. */
  const lists = $derived(
    found === null || found.owner !== owner
      ? []
      : found.lists.filter((list) => list.songs.length > 0 || list.view === key)
  );
  const shown = $derived(
    lists.find((list) => list.view === key) ?? lists.find((list) => list.songs.length > 0) ?? null
  );

  // The lists kept, read again for each person signed in: what another saw is never shown.
  $effect(() => {
    const asked = owner;
    let alive = true;
    untrack(() => {
      void libraryKeeper.lists(asked).then((read) => {
        if (alive) found = { owner: asked, lists: read };
      });
    });
    return () => {
      alive = false;
    };
  });

  /** A kept list's view in words: its search, or all songs, then its order and its filters. */
  function wordsOf(list: KeptList): string {
    const seen = readLibraryAddress(new URLSearchParams(list.view));
    const filters = filtersChosen(seen);
    return [
      seen.search === ''
        ? t('library_reading:all_songs')
        : t('library_reading:searched', { search: seen.search }),
      seen.order === 'newest' ? t('library:sort_newest') : null,
      filters > 0
        ? t('library_reading:filters', {
            count: filters,
            number: new Intl.NumberFormat(language()).format(filters),
          })
        : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
  }
</script>

{#if shown !== null}
  <section class="library-earlier" aria-labelledby="library-earlier-title">
    <h2 id="library-earlier-title" class="library-earlier-title">{seenWords(shown.at)}</h2>
    {#if shown.view !== key}
      <p class="library-earlier-note">
        {t('library_reading:not_kept', { list: wordsOf(shown) })}
      </p>
    {/if}
    {#if lists.length > 1}
      <nav class="library-earlier-lists" aria-label={t('library_reading:lists_label')}>
        {#each lists as list (list.view)}
          <AppLink
            class={['library-earlier-list', { 'library-earlier-list-shown': list === shown }]}
            href={list.view === '' ? '/library' : `/library?${list.view}`}
            aria-current={list === shown ? 'true' : undefined}
          >
            {wordsOf(list)}
          </AppLink>
        {/each}
      </nav>
    {/if}
    {#if shown.songs.length === 0}
      <p class="library-earlier-note">
        {narrowed(view) ? t('library:no_results') : t('library:empty')}
      </p>
    {:else}
      <div class="library-earlier-rows" role="list" aria-label={wordsOf(shown)}>
        {#each shown.songs as song (song.id)}
          <div role="listitem">{@render row(song)}</div>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  .library-earlier {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }

  .library-earlier-title {
    margin: 0;
    font-size: 1.1rem;
  }

  .library-earlier-note {
    margin: 0;
    font-size: 0.9rem;
    opacity: 0.8;
  }

  /* The lists kept, on one line that scrolls sideways, so that the songs stay on the first screen. */
  .library-earlier-lists {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .library-earlier-lists :global(.library-earlier-list) {
    flex-shrink: 0;
    max-width: 16rem;
    overflow: hidden;
    padding: 0.25rem 0.75rem;
    border: solid 0.1rem var(--primary-layer-20);
    border-radius: 3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .library-earlier-lists :global(.library-earlier-list-shown) {
    border-color: var(--accent);
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .library-earlier-lists :global(.library-earlier-list:focus-visible) {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .library-earlier-lists :global(.library-earlier-list:hover) {
      filter: brightness(1.1);
    }
  }

  .library-earlier-rows {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .library-earlier-rows > div {
    display: flex;
    min-width: 0;
  }
</style>
