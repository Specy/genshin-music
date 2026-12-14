<script module lang="ts">
  import type { Component } from 'svelte';
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconQuestion from '~icons/fa6-solid/question';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconMusic from '~icons/fa6-solid/music';
  import IconGear from '~icons/fa6-solid/gear';
  import IconHouse from '~icons/fa6-solid/house';
  import IconFloppyDisk from '~icons/fa6-solid/floppy-disk';
  import IconArrowLeft from '~icons/fa6-solid/arrow-left';
  import IconUser from '~icons/fa6-solid/user';
  import IconDiscord from '~icons/fa6-brands/discord';
  import IconGithub from '~icons/fa6-brands/github';
  import IconExpand from '~icons/fa6-solid/expand';
  import IconCompress from '~icons/fa6-solid/compress';
  import { inkScale, type Ink } from '../utility/inkFit';

  type Glyph = {
    icon: Component;
    /** What the glyph draws, measured (inkFit.ts). */
    ink: Ink;
    /** A correction on top of the area rule, for a glyph that reads larger than its ink box. */
    optical?: number;
  };

  /**
   * EVERY GLYPH THE RAILS DRAW, from ONE family (Font Awesome 6) and SIZED BY THEIR INK, so a rail
   * reads as one set (user, 2026-12-08). They used to be a mix of Font Awesome 5 paths and a Remix
   * icon, each drawn into the same 1em square: a glyph's size was then however much of its own
   * viewBox it happened to fill, from the close X's 16px to the music note's full 24px.
   *
   * The library is Font Awesome's open book, as the Song Library is everywhere else in the App
   * (the home page card, the player's library tab): the free set has no playlist glyph.
   */
  const GLYPHS = {
    close: { icon: IconXmark, ink: [0.625, 0.625], optical: 0.85 },
    help: { icon: IconQuestion, ink: [0.563, 0.875] },
    library: { icon: IconBookOpen, ink: [1.125, 0.86] },
    songs: { icon: IconMusic, ink: [1, 1] },
    settings: { icon: IconGear, ink: [0.943, 1] },
    home: { icon: IconHouse, ink: [1.125, 1] },
    save: { icon: IconFloppyDisk, ink: [0.875, 0.875] },
    back: { icon: IconArrowLeft, ink: [0.875, 0.75] },
    account: { icon: IconUser, ink: [0.875, 1] },
    discord: { icon: IconDiscord, ink: [1.148, 0.875] },
    github: { icon: IconGithub, ink: [0.969, 0.945] },
    fullscreen: { icon: IconExpand, ink: [0.875, 0.875] },
    leaveFullscreen: { icon: IconCompress, ink: [0.875, 0.875] },
  } as const satisfies Record<string, Glyph>;

  export type RailGlyph = keyof typeof GLYPHS;

  /**
   * THE SIZE RULE (inkFit.ts), in rem of ink: every glyph's ink has the area of a 1.25rem square,
   * and none is longer than 1.375rem on its long side. The 2.8rem button leaves either well clear of
   * its edge.
   */
  const INK_SIDE_REM = 1.25;
  const INK_LONGEST_REM = 1.375;

  /** The height to draw a glyph's whole viewBox at so that its ink follows the rule above. */
  function glyphHeightRem(glyph: Glyph): number {
    const scale = inkScale(glyph.ink, INK_LONGEST_REM / INK_SIDE_REM);
    return INK_SIDE_REM * scale * (glyph.optical ?? 1);
  }
</script>

<script lang="ts">
  let { glyph }: { glyph: RailGlyph } = $props();

  const Icon = $derived(GLYPHS[glyph].icon);
  const height = $derived(glyphHeightRem(GLYPHS[glyph]));
</script>

<!-- `width: auto` takes the viewBox's own proportions, over the em-based width the icon carries. -->
<Icon class="rail-icon" aria-hidden="true" style="height:{height.toFixed(3)}rem;width:auto" />
