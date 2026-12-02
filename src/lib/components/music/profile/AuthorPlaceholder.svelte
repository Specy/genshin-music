<svelte:options css="injected" />

<script lang="ts">
  /** An author's profile while it is read: the header's shape and a few rows, without text. */
  import LibraryPlaceholder from '../library/LibraryPlaceholder.svelte';
</script>

<div class="author-placeholder" aria-busy="true">
  <div class="author-placeholder-header">
    <div class="placeholder-block placeholder-picture"></div>
    <div class="author-placeholder-lines">
      <div class="placeholder-block placeholder-name"></div>
      <div class="placeholder-block placeholder-line"></div>
      <div class="placeholder-block placeholder-links"></div>
    </div>
  </div>
  <LibraryPlaceholder rows={3} />
</div>

<style>
  .author-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .author-placeholder-header {
    display: flex;
    align-items: flex-start;
    gap: 0.9rem;
  }

  .author-placeholder-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.5rem;
  }

  .placeholder-block {
    border-radius: 0.3rem;
    background-color: var(--primary);
    opacity: 0.6;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-picture {
    flex-shrink: 0;
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
  }

  .placeholder-name {
    width: 45%;
    height: 1.6rem;
  }

  .placeholder-line {
    width: 30%;
    height: 1rem;
  }

  .placeholder-links {
    width: 55%;
    height: 2rem;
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
</style>
