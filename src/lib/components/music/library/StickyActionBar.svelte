<svelte:options css="injected" />

<script lang="ts">
  /**
   * The bar of a form's actions that stays in sight at the foot of the page's column while the
   * form scrolls under it (Publish, the profile's editor): a short status on the left and the
   * page's own buttons on the right, the main action last. It is the page column's last child and
   * keeps to the column: sticky, so that it takes its own place at the end of the content and
   * covers none of it once the page is scrolled to its end. A column that fills the window's
   * height (flex: 1 in the page's own column) has it at the bottom when the content is short.
   * Low and thin, to take little of the page's height: docked on the window's bottom edge (on the
   * bottom bar on a phone held upright, `.docked-bar` in App.css), and its buttons drawn smaller
   * than their targets, which it sizes itself. On a phone the status gives its room to the buttons, and the main
   * action fills what is left of the bar.
   *
   * The bar stays where it is while a song is listened to: the Song Library's mini player stands on
   * it, as wide as it (MiniPlayer), from where the bar tells it it is (miniPlayerParts.dock),
   * measured as the bar or the window changes size. While the player is up, the bar's top corners
   * are square under it.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { miniPlayerParts, type PlayerDock } from '../miniPlayerParts.svelte';

  let {
    label,
    status,
    children,
    class: cls = '',
  }: {
    /** The group's name for a screen reader, as the page's main action names it. */
    label: string;
    /** A short line on the left, such as the song being published. */
    status?: Snippet;
    /** The buttons, the main action last. */
    children: Snippet;
    class?: ClassValue;
  } = $props();
  let bar = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (bar === null) return;
    const element = bar;
    let told: PlayerDock | null = null;
    const measure = () => {
      const box = element.getBoundingClientRect();
      const dock = { left: box.left, width: box.width, height: element.offsetHeight };
      if (
        told !== null &&
        told.left === dock.left &&
        told.width === dock.width &&
        told.height === dock.height
      )
        return;
      told = dock;
      miniPlayerParts.dock = dock;
    };
    // The page's own size too: a scrollbar that comes or goes moves the column, the bar's width kept.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(document.documentElement);
    measure();
    return () => {
      observer.disconnect();
      if (miniPlayerParts.dock === told) miniPlayerParts.dock = null;
    };
  });
</script>

<div
  bind:this={bar}
  class={[
    'action-bar',
    'docked-bar',
    { 'action-bar-under-player': miniPlayerParts.height > 0 },
    cls,
  ]}
  role="group"
  aria-label={label}
>
  {#if status !== undefined}
    <div class="action-bar-status">{@render status()}</div>
  {/if}
  <div class="action-bar-actions">{@render children()}</div>
</div>

<style>
  /* --page-foot: the bottom padding of the page around it (.default-page in App.css, restated
     here): the bar's negative margin takes it back, so that at the end of the page and on a short
     one it stands on the window's bottom edge as it does while the page scrolls. --bar-pad: its
     padding, which its corners follow (its buttons' corner grown by it and the bar's edge). Under
     its buttons, the phone's home bar is kept clear (--bar-safe). */
  .action-bar {
    --page-foot: 2rem;
    --bar-pad: 0.375rem;
    --bar-button-radius: 0.625rem;
    --bar-safe: env(safe-area-inset-bottom, 0px);
    --docked-bar-radius: calc(
      var(--bar-button-radius) + var(--bar-pad) + var(--docked-bar-edge, 2px)
    );
    position: sticky;
    z-index: 4;
    bottom: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    box-sizing: border-box;
    width: 100%;
    /* At the column's foot when the content is short; the column's gap stands it off otherwise. A
       page with something of its own at the foot above it, such as the Song Library's footer
       (PublishPage), sets --action-bar-lead to 0 and lets that take the room. */
    margin-top: var(--action-bar-lead, auto);
    margin-bottom: calc(-1 * var(--page-foot));
    padding: var(--bar-pad) var(--bar-pad) calc(var(--bar-pad) + var(--bar-safe)) 1rem;
  }

  /* Under the mini player, which stands on it as wide as it: its top corners square, so that the
     two meet edge to edge with nothing of the page between them at the corners, its top edge the
     line between them; and no shadow up onto the player, which casts its own onto the page. */
  .action-bar-under-player {
    --docked-bar-radius: 0px;
    box-shadow: none;
  }

  .action-bar-status {
    display: flex;
    flex: 1 1 12.5rem;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    overflow: hidden;
    font-size: 1rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .action-bar-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.625rem;
    margin-left: auto;
  }

  /* The page's buttons, drawn smaller than a finger's target: the target is grown back to
     2.75rem around each by a pseudo-element. */
  .action-bar-actions > :global(*) {
    position: relative;
    min-width: 2.75rem;
    min-height: 2.5rem;
    border-radius: var(--bar-button-radius);
  }

  .action-bar-actions > :global(*)::after {
    content: '';
    position: absolute;
    inset: calc((2.5rem - 2.75rem) / 2) 0;
  }

  @media only screen and (max-width: 920px) {
    .action-bar {
      --page-foot: 0.875rem;
      --bar-pad: 0.25rem;
      --bar-button-radius: 0.5rem;
      gap: 0.25rem;
      padding-left: var(--bar-pad);
    }

    /* Still read to a screen reader: only its room goes to the buttons. */
    .action-bar-status {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    .action-bar-actions {
      flex: 1;
      flex-wrap: nowrap;
      gap: 0.25rem;
      min-width: 0;
      margin-left: 0;
    }

    .action-bar-actions > :global(*) {
      flex: 0 0 auto;
      min-height: 2.25rem;
    }

    .action-bar-actions > :global(*)::after {
      inset: calc((2.25rem - 2.75rem) / 2) 0;
    }

    .action-bar-actions > :global(:last-child) {
      flex: 1 1 auto;
      min-width: 0;
    }
  }

  /* The rail is a bar along the bottom in portrait: this one stands on it, the rail keeping the
     home bar clear, and the page keeps the rail's height and 1rem under its content (the rail's
     height left out of both). */
  @media screen and (orientation: portrait) {
    .action-bar {
      --page-foot: 1rem;
      --bar-safe: 0px;
      bottom: var(--menu-size);
    }
  }
</style>
