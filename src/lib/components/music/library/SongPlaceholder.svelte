<svelte:options css="injected" />

<script lang="ts">
  /**
   * A song's page while it loads (the interface study, 3.5 and 3.14): the title block's shape, pale
   * and without text, so that nothing moves much when the song comes.
   */
</script>

<div class="song-placeholder" aria-hidden="true">
  <div class="placeholder-block placeholder-title"></div>
  <div class="placeholder-block placeholder-line" style="width:45%"></div>
  <div class="placeholder-pills">
    {#each [5, 7, 4, 8] as width, index (index)}
      <div class="placeholder-block placeholder-pill" style="width:{width}rem"></div>
    {/each}
  </div>
  <div class="placeholder-block placeholder-line" style="width:60%"></div>
  <div class="placeholder-pills">
    {#each [6, 5, 7, 7] as width, index (index)}
      <div class="placeholder-block placeholder-button" style="width:{width}rem"></div>
    {/each}
  </div>
</div>

<style>
  .song-placeholder {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-block {
    border-radius: 0.3rem;
    background-color: var(--primary);
    opacity: 0.6;
  }

  .placeholder-title {
    width: min(22rem, 70%);
    height: 1.9rem;
  }

  .placeholder-line {
    height: 1rem;
  }

  .placeholder-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .placeholder-pill {
    height: 1.7rem;
    border-radius: 3rem;
  }

  .placeholder-button {
    height: 2.3rem;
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
