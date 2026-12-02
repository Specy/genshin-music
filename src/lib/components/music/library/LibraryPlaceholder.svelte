<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's list while its first songs load: six rows of a row's shape, without text,
   * so that nothing moves when the songs come (the interface study, 3.4).
   */
  let { rows = 6 }: { rows?: number } = $props();
</script>

<div class="library-placeholder" aria-hidden="true">
  {#each Array.from({ length: rows }, (_, index) => index) as row (row)}
    <div class="library-placeholder-row">
      <div class="placeholder-block placeholder-square"></div>
      <div class="placeholder-lines">
        <div class="placeholder-block" style="width:{45 + ((row * 17) % 30)}%"></div>
        <div
          class="placeholder-block placeholder-thin"
          style="width:{30 + ((row * 23) % 25)}%"
        ></div>
      </div>
      <div class="placeholder-block placeholder-facts"></div>
      <div class="placeholder-block placeholder-square"></div>
    </div>
  {/each}
</div>

<style>
  .library-placeholder {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  /* As tall as a row: two lines beside a 2rem button, in the row's padding. */
  .library-placeholder-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.2rem;
    padding: 0.4rem;
    border-radius: 0.3rem;
    background-color: var(--primary);
    opacity: 0.6;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.35rem;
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

  .placeholder-square {
    flex-shrink: 0;
    width: 2rem;
    height: 2rem;
  }

  .placeholder-facts {
    flex-shrink: 0;
    width: 6rem;
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .library-placeholder-row {
      animation: none;
    }
  }
</style>
