<svelte:options css="injected" />

<script lang="ts">
  /**
   * The room a page keeps at the end of its scrolling content while a mini player floats over its
   * foot, so that the end of the page is never under it: as tall as the player (measured, and a
   * guess until then), shown only while a song is listened to, and closing as the player sinks out.
   * The Song Library's pages mount it as their last block, their mini player being their layout's
   * (LibraryListenBar); a mini player mounted by its page draws its own (MiniPlayer's `room`).
   */
  import { listenStore } from '$stores/ListenStore.svelte';
  import { miniPlayerLeave, miniPlayerParts } from './miniPlayerParts.svelte';
</script>

{#if listenStore.current !== null}
  <div
    class="mini-player-room"
    aria-hidden="true"
    style:--mini-player-measured={miniPlayerParts.height > 0
      ? `${miniPlayerParts.height}px`
      : undefined}
    out:miniPlayerLeave={'room'}
  ></div>
{/if}

<style>
  /* As tall as the player and the space under it, less the page's own padding at its foot
     (.default-page in App.css, restated here), so that the column's gap before this is all that
     shows between the content and the player. */
  .mini-player-room {
    --mini-player-measured: 3.375rem;
    flex-shrink: 0;
    height: calc(var(--mini-player-measured) + 0.625rem - 2rem);
  }

  /* A phone: the player sits lower, in the page's narrower gutters. */
  @media only screen and (max-width: 920px) {
    .mini-player-room {
      height: calc(var(--mini-player-measured) + 0.25rem - 0.875rem);
    }
  }

  /* The rail is a bar along the bottom in portrait: the page keeps the rail's height and 1rem under
     its content. */
  @media screen and (orientation: portrait) {
    .mini-player-room {
      height: calc(var(--mini-player-measured) + 0.25rem - 1rem);
    }
  }
</style>
