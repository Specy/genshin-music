<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's lists as a person saw them earlier, shown under the line that says the
   * service gave no answer on the library's page (the interface study, 3.4 and 3.15, addition A9):
   * the list of the view in the address when it was kept, else the one seen last, marked with when
   * it was seen; and, when more than one is kept, a link to each: its search, or all songs, then
   * its order and its filters as small pills.
   * The songs stand in the page's grid of cards. The page reads the lists (EarlierLists), again
   * whenever who is signed in changes, and gives them only to whom they were read for; it gives
   * the card of a song (`row`), as it wires its own.
   */
  import type { Snippet } from 'svelte';
  import AppLink from '../../AppLink.svelte';
  import SectionHeading from './SectionHeading.svelte';
  import type { LibrarySong } from '$lib/music/contract';
  import { seenWords, type KeptList } from '$lib/music/library/kept';
  import { earlierFor } from '$lib/music/library/earlierLists.svelte';
  import {
    emptyListKey,
    filtersChosen,
    readLibraryAddress,
    viewKey,
    type LibraryView,
  } from '$lib/music/library/view';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES } from '$lib/music/messages';
  import { game } from '$game';
  import { language, t } from '$i18n/binding.svelte';

  let {
    view,
    kept,
    row,
  }: {
    view: LibraryView;
    /** The lists kept, as read for who is signed in now. */
    kept: readonly KeptList[];
    row: Snippet<[LibrarySong]>;
  } = $props();

  const key = $derived(viewKey(view));
  const offered = $derived(earlierFor(kept, key));
  const lists = $derived(offered.lists);
  const shown = $derived(offered.shown);

  /** A kept list's view: its search, or all songs; then what narrows it, its order and its filters. */
  function partsOf(list: KeptList): { readonly name: string; readonly details: string[] } {
    const seen = readLibraryAddress(new URLSearchParams(list.view));
    const filters = filtersChosen(seen);
    const details: string[] = [];
    if (seen.order === 'newest') details.push(t('library:sort_newest'));
    if (filters > 0)
      details.push(
        t('library_reading:filters', {
          count: filters,
          number: new Intl.NumberFormat(language()).format(filters),
        })
      );
    return {
      name:
        seen.search === ''
          ? t('library_reading:all_songs')
          : t('library_reading:searched', { search: seen.search }),
      details,
    };
  }

  /** The same in one line of words, as a list of them in the reader's language. */
  function wordsOf(list: KeptList): string {
    const { name, details } = partsOf(list);
    return new Intl.ListFormat(language(), { type: 'unit', style: 'short' }).format([
      name,
      ...details,
    ]);
  }
</script>

{#if shown !== null}
  <section class="library-earlier" aria-labelledby="library-earlier-title">
    <SectionHeading id="library-earlier-title" title={seenWords(shown.at)} />
    {#if shown.view !== key}
      <p class="library-earlier-note">
        {t('library_reading:not_kept', { list: wordsOf(shown) })}
      </p>
    {/if}
    {#if lists.length > 1}
      <nav class="library-earlier-lists" aria-label={t('library_reading:lists_label')}>
        {#each lists as list (list.view)}
          {@const parts = partsOf(list)}
          <AppLink
            class={[
              'library-earlier-list',
              {
                'library-earlier-list-shown': list === shown,
                'library-earlier-list-detailed': parts.details.length > 0,
              },
            ]}
            href={list.view === '' ? '/library' : `/library?${list.view}`}
            aria-current={list === shown ? 'true' : undefined}
            aria-label={wordsOf(list)}
          >
            <span class="library-earlier-name">{parts.name}</span>
            {#each parts.details as detail (detail)}
              <span class="library-earlier-detail">{detail}</span>
            {/each}
          </AppLink>
        {/each}
      </nav>
    {/if}
    {#if shown.songs.length === 0}
      <p class="library-earlier-note">
        {t(emptyListKey(view), { app: APP_NAMES[musicGameOf(game.id) ?? 'genshin'] })}
      </p>
    {:else}
      <ul class="library-earlier-rows" aria-label={wordsOf(shown)}>
        {#each shown.songs as song (song.id)}
          <li>{@render row(song)}</li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .library-earlier {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    margin-top: 0.625rem;
  }

  .library-earlier-note {
    margin: 0;
    color: var(--text-quiet);
    font-size: 0.96875rem;
    font-weight: 500;
  }

  /* The lists kept, as chips on one line that scrolls sideways, so that the songs stay on the
     first screen; the one shown filled in gold, as a chosen chip. In each, its order and its
     filters are small pills after its name, which gives way first. */
  .library-earlier-lists {
    display: flex;
    gap: 0.5rem;
    padding: 0.125rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .library-earlier-lists :global(.library-earlier-list) {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    max-width: 20rem;
    min-height: 2.75rem;
    padding: 0 0.875rem;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--primary-text) 22%, transparent);
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--inner-tile) 90%, transparent);
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .library-earlier-lists :global(.library-earlier-list-detailed) {
    padding-right: 0.5rem;
  }

  .library-earlier-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The link's own colour, a little of it, so that it reads on the gold of the one shown too. */
  .library-earlier-detail {
    flex-shrink: 0;
    padding: 0.125rem 0.5rem;
    border-radius: 999px;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    font-size: 0.8125rem;
    font-weight: 700;
    font-variant-numeric: lining-nums;
  }

  .library-earlier-lists :global(.library-earlier-list-shown) {
    border-color: var(--icon-color);
    background-color: var(--icon-color);
    color: var(--icon-color-text);
  }

  .library-earlier-lists :global(.library-earlier-list:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .library-earlier-lists :global(.library-earlier-list:hover) {
      filter: brightness(1.14);
    }
  }

  /* The page's grid of cards (.library-cards in LibraryPage). */
  .library-earlier-rows {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(18.75rem, 100%), 1fr));
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .library-earlier-rows > li {
    min-width: 0;
  }

  @media only screen and (max-width: 920px) {
    .library-earlier {
      gap: 0.5rem;
    }

    .library-earlier-rows {
      gap: 0.5rem 0.625rem;
    }
  }
</style>
