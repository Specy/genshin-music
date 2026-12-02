<svelte:options css="injected" />

<script lang="ts">
  /**
   * A row of a song's page's "⋯" (SongPage): it closes the menu as it is pressed, since what it
   * does goes on elsewhere (the share sheet, the report's questions, the Player).
   */
  import type { Snippet } from 'svelte';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../../utility/FloatingDropdownText.svelte';
  import { floatingDropdown } from '../../utility/floatingDropdown';

  let {
    icon,
    text,
    disabled = false,
    onclick,
  }: { icon: Snippet; text: string; disabled?: boolean; onclick: () => void } = $props();

  const menu = floatingDropdown();
</script>

<FloatingDropdownRow
  {disabled}
  onclick={() => {
    menu?.close();
    onclick();
  }}
>
  <span class="song-menu-icon" aria-hidden="true">{@render icon()}</span>
  <FloatingDropdownText {text} />
</FloatingDropdownRow>

<style>
  .song-menu-icon {
    display: inline-flex;
    flex-shrink: 0;
    margin-right: 0.5rem;
  }
</style>
