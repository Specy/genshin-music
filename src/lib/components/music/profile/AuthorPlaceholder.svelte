<svelte:options css="injected" />

<script lang="ts">
  /**
   * An author's profile while it is read, in the page's own shapes without text: the header card
   * with its picture and lines, the line of totals, and a few song cards. `header={false}` draws
   * the cards alone, for the list while the songs are read in another order.
   */
  let { header = true }: { header?: boolean } = $props();
</script>

<div class="author-placeholder" aria-busy="true">
  {#if header}
    <div class="author-placeholder-header glass">
      <div class="placeholder-block placeholder-picture"></div>
      <div class="author-placeholder-lines">
        <div class="placeholder-block placeholder-name"></div>
        <div class="placeholder-block placeholder-line"></div>
        <div class="placeholder-block placeholder-line placeholder-line-short"></div>
      </div>
    </div>
    <div class="placeholder-block placeholder-totals"></div>
  {/if}
  <div class="author-placeholder-cards">
    {#each { length: 4 }, index (index)}
      <div class="placeholder-card glass-plain"></div>
    {/each}
  </div>
</div>

<style>
  .author-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .author-placeholder-header {
    display: flex;
    align-items: center;
    gap: 1.625rem;
    padding: 1.625rem 1.75rem;
    border-radius: var(--radius-panel);
  }

  .author-placeholder-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.625rem;
  }

  .placeholder-block,
  .placeholder-card {
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-block {
    border-radius: 0.375rem;
    background-color: var(--inner-tile);
  }

  .placeholder-picture {
    flex-shrink: 0;
    width: 6.5rem;
    height: 6.5rem;
    border-radius: 50%;
  }

  .placeholder-name {
    width: 40%;
    height: 2.75rem;
  }

  .placeholder-line {
    width: 60%;
    height: 1.125rem;
  }

  .placeholder-line-short {
    width: 45%;
  }

  .placeholder-totals {
    width: 14rem;
    height: 2rem;
    margin-top: 0.625rem;
    background-color: var(--primary);
  }

  /* The cards, laid out as the page's list is. */
  .author-placeholder-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(26.25rem, 100%), 1fr));
    gap: 0.75rem;
  }

  .placeholder-card {
    height: 6.25rem;
    border-radius: var(--radius-card);
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.45;
    }
  }

  @media only screen and (max-width: 920px) {
    .author-placeholder {
      gap: 0.75rem;
    }

    .author-placeholder-header {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .placeholder-picture {
      width: 4rem;
      height: 4rem;
      margin: 0.25rem;
    }

    .placeholder-name {
      height: 1.875rem;
    }

    .placeholder-totals {
      width: 11rem;
      height: 1.5rem;
      margin-top: 0.25rem;
    }

    .author-placeholder-cards {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.5rem;
    }

    .placeholder-card {
      height: 4.625rem;
      border-radius: 0.625rem;
    }
  }

  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .author-placeholder-cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem 0.625rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-block,
    .placeholder-card {
      animation: none;
    }
  }
</style>
