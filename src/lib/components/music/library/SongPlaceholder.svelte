<svelte:options css="injected" />

<script lang="ts">
  /**
   * A song's page while it loads (the interface study, 3.5 and 3.14): the shapes of the hero card
   * (the title, its lines, the facts, the figures, the two buttons and the ways to open it) and of
   * the Reviews panel, laid out as the page lays them out, pale and without text, so that nothing
   * moves much when the song comes.
   */
</script>

<div class="song-placeholder" aria-hidden="true">
  <div class={['placeholder-hero', 'glass']}>
    <div class="placeholder-block placeholder-title"></div>
    <div class="placeholder-block placeholder-line" style="width:45%"></div>
    <div class="placeholder-pills">
      {#each [5, 7, 4, 8] as width, index (index)}
        <div class="placeholder-block placeholder-pill" style="width:{width}rem"></div>
      {/each}
    </div>
    <div class="placeholder-figures">
      {#each [0, 1, 2, 3] as index (index)}
        <div class="placeholder-figure">
          <div class="placeholder-block placeholder-small"></div>
          <div class="placeholder-block placeholder-line"></div>
        </div>
      {/each}
    </div>
    <div class="placeholder-buttons">
      <div class="placeholder-block placeholder-button"></div>
      <div class="placeholder-block placeholder-button"></div>
    </div>
    <div class="placeholder-tiles">
      {#each [0, 1, 2, 3] as index (index)}
        <div class="placeholder-block placeholder-tile"></div>
      {/each}
    </div>
  </div>
  <div class={['placeholder-reviews', 'glass']}>
    <div class="placeholder-block placeholder-heading"></div>
    <div class="placeholder-block placeholder-average"></div>
    <div class="placeholder-block placeholder-line"></div>
  </div>
</div>

<style>
  .song-placeholder {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-hero,
  .placeholder-reviews {
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
    min-width: 0;
    padding: 1.625rem 1.75rem 1.5rem;
    border-radius: var(--radius-panel);
  }

  .placeholder-reviews {
    gap: 1rem;
    padding: 1.25rem 1.375rem;
  }

  .placeholder-heading {
    width: 7.5rem;
    height: 1.875rem;
  }

  .placeholder-average {
    width: 9rem;
    height: 2.75rem;
  }

  /* A desktop: the Reviews beside the hero, as on the page. */
  @media only screen and (min-width: 921px) {
    .song-placeholder {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 18.75rem);
      align-items: start;
      gap: 1.25rem;
    }
  }

  .placeholder-block {
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
  }

  .placeholder-title {
    width: min(22rem, 70%);
    height: 2.875rem;
  }

  .placeholder-line {
    height: 1.0625rem;
  }

  .placeholder-small {
    width: 60%;
    height: 0.75rem;
  }

  .placeholder-pills,
  .placeholder-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .placeholder-pill {
    height: 2rem;
  }

  .placeholder-figures {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1.75rem;
  }

  .placeholder-figure {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .placeholder-button {
    flex: 1 1 12.5rem;
    height: 3.25rem;
    border-radius: 0.75rem;
  }

  .placeholder-tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(17.5rem, 100%), 1fr));
    gap: 0.625rem;
  }

  .placeholder-tile {
    height: 4rem;
    border-radius: 0.75rem;
  }

  @media only screen and (max-width: 920px) {
    .placeholder-hero,
    .placeholder-reviews {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .placeholder-heading {
      height: 1.5rem;
    }

    .placeholder-average {
      height: 2.25rem;
    }

    .placeholder-title {
      height: 1.875rem;
    }

    .placeholder-button {
      flex-basis: 8.75rem;
      height: 3rem;
    }

    .placeholder-tiles {
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 0.5rem;
    }

    .placeholder-tile {
      height: 3.125rem;
    }
  }

  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .placeholder-figures {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.625rem 0.875rem;
    }

    .placeholder-tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.7;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-placeholder {
      animation: none;
    }
  }
</style>
