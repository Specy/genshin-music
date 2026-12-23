<script module lang="ts">
  import { mount, unmount, type Component } from 'svelte';
  import type { NoteNameType } from '$lib/games/types';
  import { noteLabelForDisplay } from '$lib/games/jianpu';
  import { t } from '$i18n/binding.svelte';
  import { inkScale, type Ink } from './utility/inkFit';
  import IconL1 from '~icons/material-symbols/game-button-l1';
  import IconL2 from '~icons/material-symbols/game-button-l2';
  import IconR1 from '~icons/material-symbols/game-button-r1';
  import IconR2 from '~icons/material-symbols/game-button-r2';
  import IconL from '~icons/material-symbols/game-button-l';
  import IconR from '~icons/material-symbols/game-button-r';
  import IconZL from '~icons/material-symbols/game-button-zl';
  import IconZR from '~icons/material-symbols/game-button-zr';
  import IconDpadUp from '~icons/material-symbols/gamepad-up';
  import IconDpadDown from '~icons/material-symbols/gamepad-down';
  import IconDpadLeft from '~icons/material-symbols/gamepad-left';
  import IconDpadRight from '~icons/material-symbols/gamepad-right';
  import IconStickLeft from '~icons/material-symbols/game-stick-left';
  import IconStickRight from '~icons/material-symbols/game-stick-right';
  import IconTiltLeft from '~icons/material-symbols/arrow-left';
  import IconTiltRight from '~icons/material-symbols/arrow-right';
  import IconCross from '~icons/tabler/playstation-x-filled';
  import IconCircle from '~icons/tabler/playstation-circle-filled';
  import IconSquare from '~icons/tabler/playstation-square-filled';
  import IconTriangle from '~icons/tabler/playstation-triangle-filled';
  import IconA from '~icons/tabler/circle-letter-a-filled';
  import IconB from '~icons/tabler/circle-letter-b-filled';
  import IconX from '~icons/tabler/circle-letter-x-filled';
  import IconY from '~icons/tabler/circle-letter-y-filled';

  /** A controller button drawn on a key in place of its label's text. */
  export interface ControllerGlyph {
    icon: Component;
    /** What it draws, measured (inkFit.ts), the tilt arrow included. */
    ink: Ink;
    /** A stick pushed this way: an arrow drawn on that side of it. */
    tilt?: 'left' | 'right';
    /** What a screen reader says for it. */
    name: () => string;
  }

  /** What a key shows: its label's text, or the controller button that plays it. */
  export type NoteLabelValue = string | ControllerGlyph;

  // Ink measured with getBBox, as fractions of the 24-unit viewBox (2026-12-08).
  const SHOULDER: Ink = [0.833, 0.667];
  const ROUND: Ink = [0.833, 0.833];
  // A tilted stick is the stick's square and the arrow's side by side, each square's empty sides
  // trimmed so the pair's box is its ink: the arrow's square is empty for ARROW_FAR on its outer
  // side and ARROW_NEAR on the stick's, the stick's for STICK_SIDE on each, and the two inks stand
  // TILT_GAP apart. OVERLAP is how far the two squares overlap for that.
  const ARROW_FAR = 0.375;
  const ARROW_NEAR = 0.417;
  const STICK_SIDE = 0.083;
  const TILT_GAP = 0.04;
  const OVERLAP = ARROW_NEAR + STICK_SIDE - TILT_GAP;
  const STICK_TILTED: Ink = [1 - 2 * STICK_SIDE + TILT_GAP + (1 - ARROW_FAR - ARROW_NEAR), 0.667];

  const letters = (text: string) => () => text;

  const shoulder = (icon: Component, text: string): ControllerGlyph => ({
    icon,
    ink: SHOULDER,
    name: letters(text),
  });
  const round = (icon: Component, name: () => string): ControllerGlyph => ({
    icon,
    ink: ROUND,
    name,
  });
  const stick = (icon: Component, tilt: 'left' | 'right', name: () => string): ControllerGlyph => ({
    icon,
    ink: STICK_TILTED,
    tilt,
    name,
  });

  // The D-pad and the sticks are the same on both controllers.
  const SHARED: Record<string, ControllerGlyph> = {
    '⟰': round(IconDpadUp, () => t('settings:controller_buttons.dpad_up')),
    '⟱': round(IconDpadDown, () => t('settings:controller_buttons.dpad_down')),
    '⭅': round(IconDpadLeft, () => t('settings:controller_buttons.dpad_left')),
    '⭆': round(IconDpadRight, () => t('settings:controller_buttons.dpad_right')),
    // ❰ before a stick's letter pushes it left, ❱ after it pushes it right.
    '❰L': stick(IconStickLeft, 'left', () => t('settings:controller_buttons.left_stick_left')),
    'L❱': stick(IconStickLeft, 'right', () => t('settings:controller_buttons.left_stick_right')),
    '❰R': stick(IconStickRight, 'left', () => t('settings:controller_buttons.right_stick_left')),
  };

  /**
   * EVERY CONTROLLER BUTTON A LABEL SET NAMES, by the text the Shape's Label Set gives it
   * (shapes/labels.ts). The Label Sets keep that text: a song exported as text still spells it.
   * A label not in here is drawn as its text.
   */
  const CONTROLLER_GLYPHS: Partial<Record<NoteNameType, Record<string, ControllerGlyph>>> = {
    Playstation: {
      ...SHARED,
      L1: shoulder(IconL1, 'L1'),
      L2: shoulder(IconL2, 'L2'),
      R1: shoulder(IconR1, 'R1'),
      R2: shoulder(IconR2, 'R2'),
      X: round(IconCross, () => t('settings:controller_buttons.cross')),
      '⬤': round(IconCircle, () => t('settings:controller_buttons.circle')),
      '◼': round(IconSquare, () => t('settings:controller_buttons.square')),
      '▲': round(IconTriangle, () => t('settings:controller_buttons.triangle')),
    },
    Switch: {
      ...SHARED,
      L: shoulder(IconL, 'L'),
      R: shoulder(IconR, 'R'),
      Zl: shoulder(IconZL, 'ZL'),
      Zr: shoulder(IconZR, 'ZR'),
      A: round(IconA, letters('A')),
      B: round(IconB, letters('B')),
      X: round(IconX, letters('X')),
      Y: round(IconY, letters('Y')),
    },
  };

  /** The controller button a key labelled `text` in the naming mode `type` is drawn as, if any. */
  export function controllerGlyph(text: string, type: NoteNameType): ControllerGlyph | undefined {
    return CONTROLLER_GLYPHS[type]?.[text];
  }

  /**
   * What a key labelled `text` in the naming mode `type` shows (Instrument.getNoteText's text):
   * a controller button's glyph, or the text itself, with numbered notes' octave dots as the
   * x-Vacle font's keys (jianpu.ts) - for a label drawn in that font, as the keys' are.
   */
  export function noteLabel(text: string, type: NoteNameType): NoteLabelValue {
    return controllerGlyph(text, type) ?? noteLabelForDisplay(text, type);
  }

  /** An icon component's own svg, read once by mounting it into an element nothing shows. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a module cache, never UI-observed
  const drawnIcons = new Map<Component, { viewBox: string; body: string }>();
  function drawnIcon(icon: Component): { viewBox: string; body: string } {
    let drawn = drawnIcons.get(icon);
    if (!drawn) {
      const host = document.createElement('div');
      const mounted = mount(icon, { target: host });
      const svg = host.querySelector('svg');
      drawn = { viewBox: svg?.getAttribute('viewBox') ?? '0 0 24 24', body: svg?.innerHTML ?? '' };
      void unmount(mounted);
      drawnIcons.set(icon, drawn);
    }
    return drawn;
  }

  /**
   * The glyph as one white SVG image `height` px tall whose box is exactly its ink, for a canvas to
   * rasterise and tint (the Composer's Pro View row-label strip). Drawn from the same icon
   * components as the keys, laid out as the keys lay them out.
   */
  export function controllerGlyphSvg(glyph: ControllerGlyph, height: number): string {
    const [width, tall] = glyph.ink;
    // each square's left edge, in squares from the ink's left edge
    const squares: [Component, number][] = glyph.tilt
      ? glyph.tilt === 'left'
        ? [
            [IconTiltLeft, -ARROW_FAR],
            [glyph.icon, -ARROW_FAR + 1 - OVERLAP],
          ]
        : [
            [glyph.icon, -STICK_SIDE],
            [IconTiltRight, -STICK_SIDE + 1 - OVERLAP],
          ]
      : [[glyph.icon, -(1 - width) / 2]];
    const top = -(1 - tall) / 2;
    const parts = squares.map(([icon, left]) => {
      const { viewBox, body } = drawnIcon(icon);
      return `<svg x="${left}" y="${top}" width="1" height="1" viewBox="${viewBox}">${body}</svg>`;
    });
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil((height * width) / tall)}" ` +
      `height="${height}" viewBox="0 0 ${width} ${tall}" color="#fff">${parts.join('')}</svg>`
    );
  }
</script>

<script lang="ts">
  /**
   * A key's label (noteLabel): its text, or a controller button drawn by its INK at `side`, a CSS
   * length (inkFit.ts), so a shoulder button, a face button and a D-pad read as one size. `side`
   * is in the label's own em by default, so the glyph follows each surface's label size.
   */
  let { label, side = '1.4em' }: { label: NoteLabelValue; side?: string } = $props();

  // The glyphs are 24-unit squares drawn this tall; the tilt arrow's and the stick's margins trim
  // the empty sides of their squares, so the pair's box is its ink and it centres as one.
  const height = $derived(
    typeof label === 'string' ? '' : `calc(${side} * ${inkScale(label.ink).toFixed(3)})`
  );
  const at = (fraction: number) => `calc(${height} * ${fraction})`;
</script>

{#if typeof label === 'string'}
  {label}
{:else}
  <span
    role="img"
    aria-label={label.name()}
    style="display:flex;align-items:center;justify-content:center"
  >
    {#if label.tilt === 'left'}
      <IconTiltLeft
        aria-hidden="true"
        style="flex:none;height:{height};width:auto;margin-left:{at(-ARROW_FAR)};margin-right:{at(
          -OVERLAP
        )}"
      />
    {/if}
    <label.icon
      aria-hidden="true"
      style="flex:none;height:{height};width:auto{label.tilt === 'left'
        ? `;margin-right:${at(-STICK_SIDE)}`
        : label.tilt === 'right'
          ? `;margin-left:${at(-STICK_SIDE)}`
          : ''}"
    />
    {#if label.tilt === 'right'}
      <IconTiltRight
        aria-hidden="true"
        style="flex:none;height:{height};width:auto;margin-left:{at(-OVERLAP)};margin-right:{at(
          -ARROW_FAR
        )}"
      />
    {/if}
  </span>
{/if}
