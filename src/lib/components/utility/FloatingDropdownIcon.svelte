<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

<!-- A menu row's leading icon, FloatingDropdownText's companion (user, 2026-12-08). Every icon
     stands in a slot of ONE width, centred in it at ONE height, so the words after it start at the
     same x on every row whatever the glyph: a narrow phone and a wide cloud used to push their
     labels 5px apart, and an icon took its size from the row's font, so a row that is not a button
     (the folder list, a link) drew it 20% larger. The slot is as wide as the widest glyph a menu
     uses (Font Awesome's 640-wide ones, 1.25 times their height). Decorative: the row is named by
     its words. -->
<span class="floating-dropdown-icon" aria-hidden="true">{@render children()}</span>

<style>
  .floating-dropdown-icon {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1rem;
    margin-right: 0.375rem;
  }

  /* In rem, not the em the icons carry, so the row's own font size cannot change it. */
  .floating-dropdown-icon > :global(svg) {
    width: auto;
    max-width: 100%;
    height: 1rem;
  }
</style>
