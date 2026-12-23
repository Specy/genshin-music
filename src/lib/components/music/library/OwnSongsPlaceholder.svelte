<svelte:options css="injected" />

<script lang="ts">
  /**
   * Your published songs while they load: the page's own header, as it will stand, and pale shapes
   * of the search and Filters (SongSearchBar), the line under them, the card of totals and three
   * songs' cards, laid out and sized as the page lays them out, so that nothing jumps when the
   * songs come. Shown by the route until the start ends and by OwnSongsPage until the songs are
   * read, so the two show one shape.
   */
  import { t } from '$i18n/binding.svelte';
  import PageHeader from './PageHeader.svelte';
</script>

<div class="own-figures-placeholder" aria-busy="true">
  <PageHeader
    back={{ href: '/account', label: t('account:page_title') }}
    title={t('own_songs:page_title')}
  />
  <div class="placeholder-shapes" aria-hidden="true">
    <div class="placeholder-search-row">
      <div class={['placeholder-search', 'glass-plain']}></div>
      <div class={['placeholder-filters', 'glass-plain']}></div>
    </div>
    <div class="placeholder-block placeholder-period"></div>
    <div class={['placeholder-card', 'glass-plain']}>
      <div class="placeholder-chart">
        <div class="placeholder-block placeholder-total"></div>
        <div class="placeholder-block placeholder-bars"></div>
      </div>
      <div class="placeholder-strip">
        {#each [5, 6, 5, 8] as width, index (index)}
          <div class="placeholder-block placeholder-fact" style="width:{width}rem"></div>
        {/each}
      </div>
    </div>
    <div class="placeholder-songs">
      {#each [0, 1, 2] as index (index)}
        <div class={['placeholder-card', 'placeholder-song', 'glass-plain']}>
          <div class="placeholder-block placeholder-title"></div>
          <div class="placeholder-block placeholder-line"></div>
          <div class="placeholder-block placeholder-facts"></div>
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  /* The gaps are OwnSongsPage's: 1rem between the page's parts and 0.75rem between songs. */
  .own-figures-placeholder,
  .placeholder-shapes {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .placeholder-shapes {
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-block {
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
  }

  /* The search and Filters, empty, sized and edged as SongSearchBar draws them: Filters its icon
     and word, about as wide as in English. */
  .placeholder-search-row {
    display: flex;
    gap: 0.75rem;
  }

  .placeholder-search,
  .placeholder-filters {
    box-sizing: border-box;
    height: 3.25rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 16%, transparent);
    border-radius: 0.75rem;
    box-shadow: none;
  }

  .placeholder-search {
    flex: 1 1 13.75rem;
    min-width: 0;
  }

  .placeholder-filters {
    flex: 0 0 7.75rem;
  }

  /* "Charts show the last 30 days", a pill. */
  .placeholder-period {
    width: 14.875rem;
    height: 1.5625rem;
    border-radius: 999px;
  }

  .placeholder-card {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-card);
    box-shadow: var(--bevel);
  }

  .placeholder-chart {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    height: 10.5625rem;
    padding: 0.875rem 1rem 1.75rem;
  }

  .placeholder-total {
    width: min(16rem, 70%);
    height: 1.75rem;
  }

  .placeholder-bars {
    flex: 1;
  }

  .placeholder-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 1rem;
    min-height: 2.125rem;
    padding: 0.5rem 0.625rem 0.5rem 1rem;
    border-top: 1px solid var(--bevel-dark);
  }

  .placeholder-fact {
    height: 1rem;
  }

  .placeholder-songs {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .placeholder-song {
    gap: 0.625rem;
    height: 7.4375rem;
    padding: 1rem;
  }

  .placeholder-title {
    width: min(14rem, 60%);
    height: 1.5rem;
  }

  .placeholder-line {
    width: min(9rem, 40%);
    height: 1rem;
  }

  .placeholder-facts {
    width: min(10rem, 45%);
    height: 1.25rem;
    margin-top: auto;
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.7;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-shapes {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .own-figures-placeholder,
    .placeholder-shapes {
      gap: 0.75rem;
    }

    /* Filters is its icon alone, a square. */
    .placeholder-search-row {
      gap: 0.625rem;
    }

    .placeholder-filters {
      flex-basis: 3.25rem;
    }

    /* The facts take two lines on a phone. */
    .placeholder-strip {
      min-height: 3.3125rem;
    }

    .placeholder-songs {
      gap: 0.5rem;
    }

    .placeholder-song {
      height: 7.1875rem;
    }
  }
</style>
