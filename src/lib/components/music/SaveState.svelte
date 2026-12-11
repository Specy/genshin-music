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
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';

  let { view }: { view: PlaceMarkView } = $props();

  followPlaces();

  type Shown = PlaceMarkView['kind'] | 'not-taken';
  const shown: Shown = $derived(
    view.kind === 'waiting' && view.refusal !== null ? 'not-taken' : view.kind
  );

  type Glyph = Exclude<Shown, 'on-device'> | 'phone' | 'screen';

  /**
   * EACH GLYPH'S SIZE AND PLACE IN THE BADGE, in rem: `side` is the square whose area its ink takes
   * (inkFit.ts), `dx` and `dy` move it right and down from the badge's centre. Set by hand by the
   * user (2026-12-11) in a mockup of this button, starting from each glyph's smallest enclosing
   * circle centred in the badge 0.2rem clear of its edge: no rule gave places that looked right
   * against the cut, the only part of the badge that shows. Keep them in step with the badge's
   * size below; a change of either wants a new look at all seven.
   */
  const PLACE: Record<Glyph, { readonly side: number; readonly dx: number; readonly dy: number }> =
    {
      'in-account': { side: 0.669, dx: 0.00625, dy: -0.13525 },
      waiting: { side: 0.669, dx: -0.00625, dy: -0.13525 },
      'not-taken': { side: 0.642, dx: -0.10625, dy: -0.14425 },
      phone: { side: 0.593, dx: -0.03125, dy: 0.04375 },
      screen: { side: 0.656, dx: 0.05, dy: 0.04975 },
      sending: { side: 0.7, dx: 0, dy: 0 },
      'changed-elsewhere': { side: 0.623, dx: 0, dy: 0 },
    };

  const place = $derived(
    PLACE[shown === 'on-device' ? (globalConfigStore.state.IS_MOBILE ? 'phone' : 'screen') : shown]
  );
</script>

<span
  class={['save-state-badge', view.kind === 'changed-elsewhere' && 'save-state-changed']}
  data-save-state={shown}
>
  <span class="save-state-glyph" style:translate="{place.dx}rem {place.dy}rem">
    <PlaceGlyph {view} side="{place.side}rem" />
  </span>
</span>

<style>
  :global(.has-save-state) {
    position: relative;
  }

  /* Centred on the floppy disk's corner: the rail draws its ink 1.25rem square in the middle of
     the button (RailIcon.svelte), so the corner is 0.625rem past the button's middle. */
  .save-state-badge {
    --save-state-size: 1.2rem;
    position: absolute;
    right: calc(50% - 0.625rem - var(--save-state-size) / 2);
    bottom: calc(50% - 0.625rem - var(--save-state-size) / 2);
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--save-state-size);
    height: var(--save-state-size);
    border-radius: 50%;
    background-color: inherit;
    color: inherit;
    pointer-events: none;
  }

  .save-state-glyph {
    display: flex;
  }

  .save-state-changed {
    color: var(--orange);
  }
</style>
