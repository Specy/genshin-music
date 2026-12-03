<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's songs while they load: `rows` song cards' shapes, without text, in the
   * page's grid of cards, so that little moves when the songs come (the interface study, 3.4).
   * With `head`, the shapes of the page's header and search over them, for the route's start,
   * before the page itself is loaded. With `list`, the rows of the Player's Library tab instead
   * (LibrarySongRow): one under the other at the panel's width, on the panel's own colour.
   */
  let {
    rows = 6,
    head = false,
    list = false,
  }: { rows?: number; head?: boolean; list?: boolean } = $props();
</script>

<div class={['library-placeholder', { 'library-placeholder-list': list }]} aria-hidden="true">
  {#if head}
    <div class="library-placeholder-head">
      <div class="placeholder-block placeholder-book"></div>
      <div class="placeholder-lines">
        <div class="placeholder-block placeholder-title"></div>
        <div class="placeholder-block placeholder-thin" style="width:60%"></div>
      </div>
    </div>
    <div class="placeholder-search"></div>
  {/if}
  <div class="library-placeholder-cards">
    {#each Array.from({ length: rows }, (_, index) => index) as row (row)}
      <div class="library-placeholder-row">
        <div class="placeholder-top">
          <div class="placeholder-block placeholder-round"></div>
          <div class="placeholder-lines">
            <div class="placeholder-block" style="width:{45 + ((row * 17) % 30)}%"></div>
            <div
              class="placeholder-block placeholder-thin"
              style="width:{30 + ((row * 23) % 25)}%"
            ></div>
          </div>
          <div class="placeholder-block placeholder-square"></div>
        </div>
        <div class="placeholder-strip">
          <div class="placeholder-block placeholder-thin" style="width:70%"></div>
        </div>
      </div>
    {/each}
  </div>
</div>

<style>
  .library-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .library-placeholder-head {
    display: flex;
    align-items: center;
    gap: 1.125rem;
  }

  .placeholder-book {
    flex-shrink: 0;
    width: 4.875rem;
    height: 3.25rem;
  }

  .placeholder-title {
    width: 40%;
    height: 2.5rem;
  }

  .placeholder-search {
    height: 3.25rem;
    border-radius: 0.75rem;
    background-color: rgba(var(--primary-rgb), var(--glass-opacity));
    opacity: 0.6;
  }

  /* The page's grid of cards (.library-cards in LibraryPage). */
  .library-placeholder-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(18.75rem, 100%), 1fr));
    gap: 0.75rem;
  }

  /* As tall as a card: its top row round a 2.75rem button, then its strip. */
  .library-placeholder-row {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-card);
    background-color: rgba(var(--primary-rgb), var(--glass-opacity));
    opacity: 0.6;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-top {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 0.875rem 0.625rem 0.75rem;
  }

  .placeholder-strip {
    padding: 0.625rem 0.875rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 60%, transparent);
  }

  .placeholder-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.375rem;
  }

  .placeholder-block {
    height: 0.9rem;
    border-radius: 0.25rem;
    background-color: var(--primary-text);
    opacity: 0.18;
  }

  .placeholder-thin {
    height: 0.7rem;
  }

  .placeholder-round,
  .placeholder-square {
    flex-shrink: 0;
    width: 2.75rem;
    height: 2.75rem;
  }

  .placeholder-round {
    border-radius: 50%;
  }

  .placeholder-square {
    border-radius: 0.625rem;
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.35;
    }
  }

  /* The Player's tab: its list of rows (.library-tab-rows in PlayerLibraryTab), each row opaque
     as a LibrarySongRow is, with the row's padding. The padding is :where()'d so that the phone's
     own, below, still wins. */
  .library-placeholder-list .library-placeholder-cards {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-right: 0.375rem;
  }

  .library-placeholder-list .library-placeholder-row {
    background-color: var(--primary);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.05),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
    opacity: 0.85;
    animation-name: placeholder-pulse-solid;
  }

  :where(.library-placeholder-list) .placeholder-top {
    padding: 0.625rem 0.75rem 0.5rem 0.625rem;
  }

  :where(.library-placeholder-list) .placeholder-strip {
    padding: 0.625rem 0.75rem;
  }

  @keyframes placeholder-pulse-solid {
    50% {
      opacity: 0.6;
    }
  }

  @media only screen and (max-width: 920px) {
    .library-placeholder {
      gap: 0.75rem;
    }

    .library-placeholder-cards {
      gap: 0.5rem 0.625rem;
    }

    .placeholder-top {
      padding: 0.25rem 0.5rem 0.25rem 0.25rem;
    }

    .placeholder-strip {
      padding: 0.375rem 0.625rem;
    }

    .placeholder-book {
      width: 2.375rem;
      height: 1.75rem;
    }

    .placeholder-title {
      height: 1.75rem;
    }

    .library-placeholder-list .library-placeholder-row {
      border-radius: 0.625rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .library-placeholder-row {
      animation: none;
    }
  }
</style>
