<svelte:options css="injected" />

<script lang="ts">
  /**
   * The bar of a form's actions that stays in sight at the foot of the page's column while the
   * form scrolls under it (Publish, the profile's editor): a short status on the left and the
   * page's own buttons on the right, the main action last. It is the page column's last child and
   * keeps to the column: sticky, so that it takes its own place at the end of the content and
   * covers none of it once the page is scrolled to its end. A column that fills the window's
   * height (flex: 1 in the page's own column) has it at the bottom when the content is short.
   * Low and thin, to take little of the page's height: close to the window's bottom edge (over
   * the bottom bar on a phone held upright), and its buttons drawn smaller than their targets,
   * which it sizes itself. On a phone the status gives its room to the buttons, and the main
   * action fills what is left of the bar.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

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
</script>

<div class={['action-bar', 'floating-bar', cls]} role="group" aria-label={label}>
  {#if status !== undefined}
    <div class="action-bar-status">{@render status()}</div>
  {/if}
  <div class="action-bar-actions">{@render children()}</div>
</div>

<style>
  /* --bar-lift: how far the bar stands off the window's bottom edge. --page-foot: the bottom
     padding of the page around it (.default-page in App.css, restated here): the bar's negative
     margin takes it back, so that at the end of the page and on a short one it stands as low as
     it does while the page scrolls. The pages restate --bar-lift for the room they keep clear of
     it (Publish, the profile's editor). */
  .action-bar {
    --bar-lift: 0.625rem;
    --page-foot: 2rem;
    position: sticky;
    z-index: 4;
    bottom: var(--bar-lift);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    box-sizing: border-box;
    width: 100%;
    /* At the column's foot when the content is short; the column's gap stands it off otherwise. */
    margin-top: auto;
    margin-bottom: calc(var(--bar-lift) - var(--page-foot));
    padding: 0.375rem 0.375rem 0.375rem 1rem;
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
    border-radius: 0.625rem;
  }

  .action-bar-actions > :global(*)::after {
    content: '';
    position: absolute;
    inset: calc((2.5rem - 2.75rem) / 2) 0;
  }

  @media only screen and (max-width: 920px) {
    .action-bar {
      --bar-lift: 0.25rem;
      --page-foot: 0.875rem;
      gap: 0.25rem;
      padding: 0.25rem;
      border-radius: 0.75rem;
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
      border-radius: 0.5rem;
    }

    .action-bar-actions > :global(*)::after {
      inset: calc((2.25rem - 2.75rem) / 2) 0;
    }

    .action-bar-actions > :global(:last-child) {
      flex: 1 1 auto;
      min-width: 0;
    }
  }

  /* The rail is a bar along the bottom in portrait: this one stands just above it, and the page
     keeps the rail's height and 1rem under its content (the rail's height left out of both). */
  @media screen and (orientation: portrait) {
    .action-bar {
      --page-foot: 1rem;
      bottom: calc(var(--menu-size) + var(--bar-lift));
    }
  }
</style>
