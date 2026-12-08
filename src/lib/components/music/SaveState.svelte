<svelte:options css="injected" />

<script lang="ts">
  /**
   * Where the Composer's song is, on its Save button (ADR-0025): a badge in the button's corner with
   * the glyph its mark shows (PlaceGlyph.svelte). Rendered inside the button, which carries the
   * `has-save-state` class for the badge's anchor; the words are the button's title and accessible
   * name (saveStateOf). The badge takes the button's own background, so that it reads over the
   * floppy disk in every theme and while the button is lit for unsaved changes.
   */
  import PlaceGlyph from './PlaceGlyph.svelte';
  import type { PlaceMarkView } from '$lib/music/places';
  import { followPlaces } from '$lib/music/placeMarks.svelte';

  let { view }: { view: PlaceMarkView } = $props();

  followPlaces();
</script>

<span
  class={['save-state-badge', view.kind === 'changed-elsewhere' && 'save-state-changed']}
  data-save-state={view.kind === 'waiting' && view.refusal !== null ? 'not-taken' : view.kind}
>
  <PlaceGlyph {view} side="0.7rem" />
</span>

<style>
  :global(.has-save-state) {
    position: relative;
  }

  .save-state-badge {
    position: absolute;
    right: 0.15rem;
    bottom: 0.15rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    background-color: inherit;
    color: inherit;
    pointer-events: none;
  }

  .save-state-changed {
    color: var(--orange);
  }
</style>
