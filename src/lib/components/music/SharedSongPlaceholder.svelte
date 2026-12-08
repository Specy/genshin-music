<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Share Link's page while it loads (SharedSongPage): the shape of its card (the title, the line
   * that names who shared it, the facts and the two buttons), laid out as the page lays them out,
   * pale and without text, so that nothing moves much when the song comes.
   */
</script>

<div class={['shared-placeholder', 'glass']} aria-hidden="true">
  <div class="placeholder-block placeholder-small"></div>
  <div class="placeholder-block placeholder-title"></div>
  <div class="placeholder-block placeholder-line"></div>
  <div class="placeholder-pills">
    {#each [6, 7, 9, 5] as width, index (index)}
      <div class="placeholder-block placeholder-pill" style="width:{width}rem"></div>
    {/each}
  </div>
  <div class="placeholder-buttons">
    <div class="placeholder-block placeholder-button"></div>
    <div class="placeholder-block placeholder-button"></div>
  </div>
</div>

<style>
  .shared-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
    padding: 1.625rem 1.75rem 1.5rem;
    border-radius: var(--radius-panel);
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-block {
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
  }

  .placeholder-small {
    width: 7rem;
    height: 0.875rem;
  }

  .placeholder-title {
    width: min(22rem, 70%);
    height: 2.875rem;
  }

  .placeholder-line {
    width: 12rem;
    height: 1.0625rem;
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

  .placeholder-button {
    flex: 1 1 12.5rem;
    height: 3.25rem;
    border-radius: 0.75rem;
  }

  @media only screen and (max-width: 920px) {
    .shared-placeholder {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .placeholder-title {
      height: 1.875rem;
    }

    .placeholder-button {
      flex-basis: 8.75rem;
      height: 3rem;
    }
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.7;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .shared-placeholder {
      animation: none;
    }
  }
</style>
