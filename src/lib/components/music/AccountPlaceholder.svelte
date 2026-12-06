<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's cards while who is signed in is still being read: their shape, no words. The
   * header card, then two panels side by side where there is room; also shown by the pages under the
   * account (Publish, Edit profile, the Published Songs) while they load.
   */
</script>

<div class="account-placeholder" aria-busy="true">
  <div class="placeholder-head glass">
    <div class="placeholder-block placeholder-circle"></div>
    <div class="placeholder-lines">
      <div class="placeholder-block placeholder-title"></div>
      <div class="placeholder-block placeholder-short"></div>
    </div>
  </div>
  <div class="placeholder-columns">
    {#each ['songs', 'storage'] as card (card)}
      <div class={['placeholder-panel', 'glass', `placeholder-${card}`]}>
        <div class="placeholder-block placeholder-title"></div>
        <div class="placeholder-block placeholder-row"></div>
        <div class="placeholder-block placeholder-row"></div>
      </div>
    {/each}
  </div>
</div>

<style>
  .account-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .placeholder-head {
    display: flex;
    align-items: center;
    gap: 1.375rem;
    padding: 1.625rem 1.75rem;
    border-radius: var(--radius-panel);
  }

  .placeholder-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.625rem;
  }

  .placeholder-columns {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 1.25rem;
  }

  .placeholder-panel {
    display: flex;
    flex: 999 1 32.5rem;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    padding: 1.25rem 1.375rem 1.375rem;
    border-radius: var(--radius-panel);
  }

  .placeholder-storage {
    flex: 1 1 23.125rem;
  }

  .placeholder-block {
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
    opacity: 0.6;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-circle {
    flex-shrink: 0;
    width: 5.25rem;
    height: 5.25rem;
    border-radius: 50%;
  }

  .placeholder-title {
    width: 40%;
    height: 1.75rem;
  }

  .placeholder-short {
    width: 25%;
    height: 1rem;
  }

  .placeholder-row {
    height: 4.25rem;
    border-radius: var(--radius-card);
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-block {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .account-placeholder,
    .placeholder-columns {
      gap: 0.75rem;
    }

    .placeholder-head {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .placeholder-panel {
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .placeholder-circle {
      width: 3.75rem;
      height: 3.75rem;
    }
  }
</style>
