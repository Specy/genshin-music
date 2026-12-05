<svelte:options css="injected" />

<script lang="ts">
  /**
   * A row of a "⋯" menu on the Song Library's pages (a song's page, an author's page, one's
   * Published Songs): it closes the menu as it is pressed, since what it does goes on elsewhere
   * (the share sheet, the report's questions, the Player). A finger's height, its icon in gold and
   * its words in the pages' type, inside the App's menu (FloatingDropdown) as it is; a row that
   * cannot be pressed now says why on a quiet line under its words (`reason`).
   */
  import type { Snippet } from 'svelte';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import { floatingDropdown } from '../../utility/floatingDropdown';

  let {
    icon,
    text,
    reason = null,
    disabled = false,
    onclick,
  }: {
    icon: Snippet;
    text: string;
    /** Why the row cannot be pressed now, such as no connection: a quiet line under its words. */
    reason?: string | null;
    disabled?: boolean;
    onclick: () => void;
  } = $props();

  const menu = floatingDropdown();
</script>

<!-- The row's padding is given inline, as FloatingDropdownRow gives its own. The space before the
     reason keeps its words apart from the row's in the row's name, whatever the line's display. -->
<FloatingDropdownRow
  class="song-menu-row"
  style="padding:0 1rem 0 0.75rem"
  {disabled}
  onclick={() => {
    menu?.close();
    onclick();
  }}
>
  <span class="song-menu-icon" aria-hidden="true">{@render icon()}</span>
  <span class="song-menu-text"
    >{text}
    {#if reason !== null}<span class="song-menu-reason">{reason}</span>{/if}</span
  >
</FloatingDropdownRow>

<style>
  /* Over the App's own .app-button and the menu row's. */
  :global(.app-button.song-menu-row) {
    justify-content: flex-start;
    gap: 0.625rem;
    min-height: 2.75rem;
    border-radius: 0.5rem;
    font-size: 0.96875rem;
    font-weight: 700;
    text-align: start;
  }

  .song-menu-icon {
    display: inline-flex;
    flex-shrink: 0;
    justify-content: center;
    width: 1.25rem;
    color: var(--icon-color);
    font-size: 1rem;
  }

  .song-menu-text {
    white-space: nowrap;
  }

  .song-menu-reason {
    display: block;
    color: var(--text-quiet);
    font-size: 0.84375rem;
    font-weight: 500;
  }

  /* A phone: a long row (one that says why it cannot be pressed) wraps, so that the menu stays
     narrow enough for the screen. */
  @media only screen and (max-width: 920px) {
    .song-menu-text {
      width: max-content;
      max-width: 11rem;
      padding: 0.375rem 0;
      white-space: normal;
    }
  }
</style>
