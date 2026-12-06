<svelte:options css="injected" />

<script lang="ts">
  /**
   * A row of a "⋯" menu on the Song Library's pages (a song's page, an author's page, one's
   * Published Songs): it closes the menu as it is pressed, since what it does goes on elsewhere
   * (the share sheet, the report's questions, the Player). Drawn as the Songs panel's own menu rows
   * are, inside the App's menu (FloatingDropdown); a row that cannot be pressed now says why on a
   * quiet line under its words (`reason`).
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

<!-- Drawn exactly as the Songs panel's own "⋯" rows are (FloatingDropdownRow with its icon and a
     FloatingDropdownText's size), so every menu in the App reads as one: only the closing and the
     reason line are this row's own. The space before the reason keeps its words apart from the
     row's in the row's name, whatever the line's display. -->
<FloatingDropdownRow
  class="song-menu-row"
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
  /* Over the menu row's centring: the icon and words start at the row's left, as in the Songs
     panel's menu. */
  :global(.app-button.song-menu-row) {
    justify-content: flex-start;
    text-align: start;
  }

  .song-menu-icon {
    display: inline-flex;
    flex-shrink: 0;
    margin-right: 0.4rem;
  }

  /* FloatingDropdownText's size. */
  .song-menu-text {
    font-size: 0.8rem;
    white-space: nowrap;
  }

  .song-menu-reason {
    display: block;
    color: var(--text-quiet);
    font-size: 0.75rem;
    font-weight: 500;
  }

  /* A phone: a long row (one that says why it cannot be pressed) wraps, so that the menu stays
     narrow enough for the screen. */
  @media only screen and (max-width: 920px) {
    .song-menu-text {
      width: max-content;
      max-width: 11rem;
      white-space: normal;
    }
  }
</style>
