<script lang="ts">
  import type { Snippet } from 'svelte';
  import { warmTooltips, type TooltipPosition } from './tooltip';

  // CSS (.tooltip, .tooltip-<position>, .has-tooltip) lives in this file's
  // own style block at the bottom.
  //
  // (Careful with comments in this file now that it carries a style block:
  // spelling a literal style or script tag name in brackets makes
  // svelte-check's tag scanner pair it with the real closing tag below and
  // report a phantom "script left open" error.)
  let {
    children,
    position = 'bottom',
    style,
  }: { children: Snippet; position?: TooltipPosition; style?: string } = $props();

  // Nearby tooltips show at once after one has shown (./tooltip.ts); one listener for the page.
  $effect(() => {
    warmTooltips();
  });
</script>

<span class={['tooltip', `tooltip-${position}`]} {style}>
  {@render children()}
</span>

<style>
  /* `.has-tooltip` never appears in this file's markup: hasTooltip() in
     ./tooltip.ts hands it to the CONSUMER's element as a runtime string, so
     Svelte can't scope that half and it has to be :global(...). The
     `.tooltip` half is this component's own span and stays scoped - every
     file that calls hasTooltip() also imports this component, so the two
     halves always ship together. */
  :global(.has-tooltip) {
    position: relative;
  }

  /* Hidden while the element has KEYBOARD focus, not any focus: a mouse click focuses a button too,
     and a button pressed again and again (the Player's play/pause) then never showed its tooltip
     until something else was clicked. */
  @media (hover: hover) {
    :global(.has-tooltip:hover:not(:focus-visible)) {
      z-index: 2;
    }

    :global(.has-tooltip:hover:not(:focus-visible)) .tooltip {
      display: block;
      animation: fadeIn 0.2s forwards;
      animation-delay: 0.5s;
    }

    /* Warm (TOOLTIPS_WARM, ./tooltip.ts): a tooltip has just shown, so the next one the mouse comes
       to shows at once, with a shorter fade. */
    :global(html.tooltips-warm .has-tooltip:hover:not(:focus-visible)) .tooltip {
      animation-duration: 0.1s;
      animation-delay: 0s;
    }
  }

  @media (hover: none) {
    :global(.has-tooltip:active) {
      z-index: 2;
    }

    :global(.has-tooltip:active) .tooltip {
      display: block;
      animation: fadeIn 0.2s forwards;
      animation-delay: 0.5s;
    }
  }

  /* While a menu or a select's list is open (anchoredLayers.ts), only the tooltips inside the one on
     top show: any other belongs to something under it, so it would be drawn under it. That holds
     for a select in a row with a tooltip, whose list hovers the row too. The `.has-tooltip` in
     front outranks the showing rules above. */
  :global(html.anchored-layer-open .has-tooltip)
    .tooltip:not(:global([data-top-anchored-layer] *)) {
    display: none;
  }

  .tooltip {
    display: none;
    opacity: 0;
    position: absolute;
    /* floored and blurred where see-through: ThemeVars' FLOATING SURFACES */
    background-color: var(--floating-secondary);
    -webkit-backdrop-filter: var(--floating-secondary-blur);
    backdrop-filter: var(--floating-secondary-blur);
    color: var(--secondary-text);
    padding: 0.3rem 0.6rem;
    border-radius: 0.2rem;
    max-width: 10rem;
    width: fit-content;
    /* its own wrapping, whatever the element it is in says (a row held on one line, say) */
    white-space: normal;
    /* break-word and not anywhere: anywhere lets fit-content shrink a tooltip below its longest
       word and then cuts words in the middle ("Loo / p") */
    overflow-wrap: break-word;
    /* and word-break, which is inherited: a song's name says `break-word`, which counts as
       `anywhere`, and that squeezed the place mark's tooltip to a letter a line (the user,
       2026-12-10) */
    word-break: normal;
    z-index: 20;
    box-shadow:
      0 4px 6px -1px rgb(0 0 0 / 0.15),
      0 2px 4px -2px rgb(0 0 0 / 0.15);
    font-size: 0.8rem;
    pointer-events: none;
    z-index: 2;
  }

  .tooltip-bottom {
    transform: translateY(100%);
    --existing-transform: translateY(100%);
    bottom: -0.4rem;
  }

  .tooltip-top {
    transform: translateY(-100%);
    --existing-transform: translateY(-100%);
    top: -0.4rem;
  }

  /* BESIDE ITS ELEMENT, a tooltip takes its words' own width (up to the 10rem cap): absolutely
     placed, fit-content shrinks it to the element it belongs to, and beside a small icon button (a
     close "X") that squeezed the words out of the box. Above and below it keeps fit-content, which
     holds it inside its element's width: grown to its words, one on a button at the screen's edge
     ran off the page (the Player's Loop). */
  .tooltip-left,
  .tooltip-right {
    width: max-content;
  }

  /* Pinned to the element's own edge, 0.4rem out (where the arrow's tip lands), and centred on it
     vertically. Placed by `left`/`right` rather than moved from where it would sit in the flow,
     which depends on what else is in the element (a button's centred label put it partway in). */
  .tooltip-right {
    left: calc(100% + 0.4rem);
    top: 50%;
    transform: translateY(-50%);
    --existing-transform: translateY(-50%);
  }

  .tooltip-left {
    right: calc(100% + 0.4rem);
    top: 50%;
    transform: translateY(-50%);
    --existing-transform: translateY(-50%);
  }

  /* The arrow: the dropdown menu's (FloatingDropdown) shape and roundness, in the tooltip's
     colour, 14px wide and 7px tall, upright with its tip up. 1px of it is inside the tooltip, so
     that no seam shows where the two meet, and its tip lands 6px out, on the element's edge (the
     tooltip stands 0.4rem off it). Turned to point at the element on each side: rotated about its
     middle, so beside the element its box is placed 3.5px (half the difference of its sides) off
     where the turned shape shows. */
  .tooltip::before {
    content: '';
    position: absolute;
    width: 14px;
    height: 7px;
    background-color: var(--floating-secondary);
    clip-path: path('M 0 7 L 5.5 1.5 Q 7 0 8.5 1.5 L 14 7 Z');
  }

  /* Above or below, the arrow is in the middle of the tooltip, where the tooltip is centred on its
     element; one placed off-centre (flush with its element's edge, to stay on the screen) says
     where its element's middle is with `--tooltip-arrow-left`, the arrow's left edge: half its
     14px left of that middle. */
  .tooltip-bottom::before {
    top: -6px;
    left: var(--tooltip-arrow-left, calc(50% - 7px));
  }

  .tooltip-top::before {
    bottom: -6px;
    left: var(--tooltip-arrow-left, calc(50% - 7px));
    transform: scaleY(-1);
  }

  .tooltip-left::before {
    left: calc(100% - 4.5px);
    top: calc(50% - 3.5px);
    transform: rotate(90deg);
  }

  .tooltip-right::before {
    left: -9.5px;
    top: calc(50% - 3.5px);
    transform: rotate(-90deg);
  }
</style>
