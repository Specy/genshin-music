<svelte:options css="injected" />

<script lang="ts">
  /** The account page's cards while who is signed in is still being read: their shape, no words. */
  import Card from '../layout/Card.svelte';
</script>

<div class="account-placeholder" aria-busy="true">
  {#each ['account', 'songs'] as card (card)}
    <Card background="none" border="secondary" gap="0.8rem">
      <div class="placeholder-line placeholder-title"></div>
      <div class="placeholder-line"></div>
      <div class="placeholder-line placeholder-short"></div>
    </Card>
  {/each}
</div>

<style>
  .account-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .placeholder-line {
    height: 1rem;
    border-radius: 0.3rem;
    background-color: var(--primary);
    opacity: 0.6;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-title {
    width: 40%;
    height: 1.5rem;
  }

  .placeholder-short {
    width: 60%;
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-line {
      animation: none;
    }
  }
</style>
