<script lang="ts">
  import Color, { type ColorInstance } from 'color';
  import { SvelteMap } from 'svelte/reactivity';
  import { composerGridPalette } from '$cmp/pages/Composer/composerGridPalette';
  import { vsrgPlayfield } from '$cmp/pages/VsrgPlayer/vsrgPlayfield';
  import { ThemeProvider as theme } from '$core/theme/ThemeProvider.svelte';
  import { currentTrackPalette } from '$core/theme/trackPalette';
  import { game } from '$game';
  import { colorToRGB } from '$core/utils/Utilities';
  import { APP_NAME } from '$core/legacyConfig';
  import { keptImage, removeThemeCopy, themeCopy, themeCopyKey } from './themeCopy';
  import { motionSafeThemeImage } from '$core/theme/themeImages';
  import { prefersReducedMotion } from '$lib/utils/reducedMotion';

  let { children } = $props();

  /** The least opacity of what floats over the page (FLOATING SURFACES below). */
  const FLOATING_MIN_ALPHA = 0.92;
  /** What a floating surface does to the page under it where its colour is still see-through:
   *  the select lists' and menus' glass blur (AppSelect, FloatingDropdown). */
  const FLOATING_BLUR = 'blur(12px) saturate(1.2)';
  /** How far a sheet frame's empty-cell dots stand off the frame, a contrast ratio (SHEET DOTS). */
  const SHEET_DOT_CONTRAST = 1.6;

  /**
   * The dots of a sheet frame filled with `fill` (SHEET DOTS): the fill, opaque, taken toward its
   * own text colour until they stand SHEET_DOT_CONTRAST off it.
   */
  function sheetDotOn(fill: ColorInstance): ColorInstance {
    const tile = fill.alpha(1);
    const ink = theme.getTextColorFromBackground(tile);
    let dot = tile;
    let share = 0;
    while (dot.contrast(tile) < SHEET_DOT_CONTRAST && share < 1) {
      share = Math.min(1, share + 0.02);
      dot = tile.mix(ink, share);
    }
    return dot;
  }

  const vars = $derived.by(() => {
    const map = new SvelteMap<string, string>();
    const clickColor = theme.get('accent').isDark()
      ? theme.get('accent').mix(theme.get('note_background')).lighten(0.1)
      : theme.get('accent').mix(theme.get('note_background')).lighten(0.2);
    const backgroundDesaturate = theme.get('note_background').desaturate(0.6);
    const borderFill = backgroundDesaturate.isDark()
      ? backgroundDesaturate.lighten(0.5).toString()
      : backgroundDesaturate.darken(0.18).toString();
    map.set('--clicked-note', clickColor.toString());
    map.set('--note-border-fill', borderFill);
    // LAYER COLOURS. Sheets are often split by hand, one hand on each layer, so a song's first
    // layer (the main hand) and all of its later layers are drawn in two colours wherever the
    // player shows its notes: the practice keyboard's notes to press, the keyboard's flash in
    // playback, and the sheet frames (player, Sheet Visualizer, a library song's page). Every
    // colour of that split is set here and nowhere else; the stylesheets only read these names.
    // The main layer is the theme's accent and every later layer its complement, in all three.
    const accent = theme.get('accent');
    const layerOther = accent.rotate(180);
    const layerOtherClicked = layerOther.isDark()
      ? layerOther.mix(theme.get('note_background')).lighten(0.1)
      : layerOther.mix(theme.get('note_background')).lighten(0.2);
    // sheet frames
    map.set('--layer-main', accent.toString());
    map.set('--layer-main-text', theme.getText('accent').toString());
    map.set('--layer-other', layerOther.toString());
    map.set('--layer-other-text', theme.getTextColorFromBackground(layerOther).toString());
    // the keyboard's flash when a song note sounds in playback
    map.set('--layer-main-clicked', clickColor.toString());
    map.set('--layer-other-clicked', layerOtherClicked.toString());
    // the practice keyboard's note to press: the same pair as the sheet frames
    map.set('--layer-main-to-click', accent.toString());
    map.set('--layer-main-to-click-border', accent.darken(0.1).toString());
    map.set('--layer-other-to-click', layerOther.toString());
    map.set('--layer-other-to-click-border', layerOther.darken(0.1).toString());
    // SHEET DOTS: the empty cells of a sheet frame, at one contrast with the frame on every theme
    // (sheetDotOn(), user, 2026-12-10): as the primary's layer, lighter or darker by a share of its
    // own lightness, they all but vanished on the dark themes (1.15 off the Player's frames under
    // the default theme) and stood not at all off a light theme's tiles. 2.5 was too loud; quiet
    // beside the notes, they are still there to count the cells by.
    //  --sheet-dot-primary: on the Player's frames (SheetFrame), filled with the primary
    //  --sheet-dot: on the frames drawn as the panel's inner tile (App.css's `--inner-tile`, the
    //    primary darkened by a fifth), the Sheet Visualizer's and a library song's sheet's
    map.set('--sheet-dot-primary', sheetDotOn(theme.get('primary')).toString());
    map.set('--sheet-dot', sheetDotOn(theme.get('primary').darken(0.2)).toString());
    // NEXT-NOTE RING: practice's ring on the key to press next. It sits inside the key, so a band
    // of the key's own colour parts it from the page around the keyboard.
    map.set('--next-ring', '#151414');
    // The portrait bottom bar (App.css's PORTRAIT SHELL) lies over the page it scrolls, so a theme's
    // see-through primary is drawn there at no less than 80% opaque. Clamped here rather than with
    // CSS relative colours, which older Safari cannot read.
    const primary = theme.get('primary');
    map.set('--menu-bar-background', primary.alpha(Math.max(primary.alpha(), 0.8)).toString());
    // The Composer preview shares the editor's grid palette. Keep it with the other theme
    // variables so the saved theme can paint the preview before the app starts.
    const grid = composerGridPalette(primary);
    const pitchStrip = theme.layer('primary', 0.12);
    map.set('--composer-preview-beat-light', grid.light.hex());
    map.set('--composer-preview-beat-dark', grid.dark.hex());
    map.set('--composer-preview-line-light', grid.line(grid.light).hex());
    map.set('--composer-preview-line-dark', grid.line(grid.dark).hex());
    map.set('--composer-preview-bar-light', grid.line(grid.light, true).hex());
    map.set('--composer-preview-bar-dark', grid.line(grid.dark, true).hex());
    map.set('--composer-preview-hatch-light', grid.inertRow(grid.light).hex());
    map.set('--composer-preview-hatch-dark', grid.inertRow(grid.dark).hex());
    map.set('--composer-preview-strip', pitchStrip.hex());
    map.set('--composer-preview-strip-inert', grid.inertRow(pitchStrip).hex());
    map.set('--composer-preview-strip-edge', grid.line(pitchStrip).hex());
    map.set('--composer-preview-opacity', String(Math.max(primary.alpha(), 0.8)));
    // TRACK PALETTE (ADR-0031): the colours Track Colours 1 to 6 stand for in this theme, worked
    // out from it ($core/theme/trackPalette), for the DOM's track marks: the keyboard under the
    // composer, the layer list's Note icons, the picker's swatches. The composer canvas takes its
    // colours from the same function, so that the two agree.
    currentTrackPalette().forEach((color, index) =>
      map.set(`--track-color-${index + 1}`, color.hex())
    );
    // The words and glyph drawn over a Track Colour's ball or line on the composer keyboard, chosen
    // as every theme colour's `-text` is: light on a dark colour, dark on a light one. The palette
    // is worked out once per theme (currentTrackPalette keeps it), so asking again costs nothing.
    currentTrackPalette().forEach((color, index) =>
      map.set(`--track-color-${index + 1}-text`, theme.getTextColorFromBackground(color).toString())
    );

    const tempoFill = primary.darken(0.1).alpha(1);
    map.set('--tempo-panel-fill', tempoFill.toString());
    map.set('--tempo-panel-text', theme.getTextColorFromBackground(tempoFill).toString());
    // The VSRG Player's play column: its canvas is cleared to this very string (vsrgPlayfield).
    const playfield = vsrgPlayfield(theme);
    map.set('--vsrg-playfield', playfield.toString());
    map.set('--vsrg-playfield-text', theme.getTextColorFromBackground(playfield).toString());
    map.set('--vsrg-judgment-text-mix', playfield.isDark() ? '22%' : '55%');
    // THE PAPER'S TONES: the side panels are drawn on the theme's menu_background (the "paper"),
    // and what sits on it takes tones derived from that one colour, so a theme sets none of them:
    //  --menu-card: the settings cards and the "Create folder" slot, a step brighter than the paper
    //  --menu-card-border / --menu-hairline: the card's edge and the lines between its rows
    //  --menu-line: a rule drawn straight on the paper (under the account row)
    //  --menu-well: the folders and the search field, a deeper tone the song rows sit in; the
    //    formula the Songs panel always used for them, moved here so CSS can read it
    //  --menu-well-line / --menu-well-edge: a divider inside a well, and the dashed slot's border
    // The card and its lines are a small step off the paper, worked out on its opaque colour and
    // then given the paper's own alpha back, so a see-through menu_background stays see-through.
    const menuValue = theme.get('menu_background');
    const menuAlpha = menuValue.alpha();
    const menu = menuValue.alpha(1);
    const white = Color('#ffffff');
    const menuIsDark = menu.isDark();
    const menuCard = (menuIsDark ? menu.mix(white, 0.025) : menu.mix(white, 0.12)).alpha(menuAlpha);
    const menuCardBorder = (menuIsDark ? menu.mix(white, 0.12) : menu.darken(0.07)).alpha(
      menuAlpha
    );
    const menuWell = theme.layer('menu_background', 0.35).lighten(0.2).alpha(1);
    map.set('--menu-card', menuCard.toString());
    map.set('--menu-card-text', theme.getTextColorFromBackground(menuCard.alpha(1)).toString());
    map.set('--menu-card-border', menuCardBorder.toString());
    map.set('--menu-hairline', menuCardBorder.mix(menuCard, 0.35).toString());
    map.set('--menu-line', (menuIsDark ? menu.mix(white, 0.26) : menu.darken(0.16)).toString());
    map.set('--menu-well', menuWell.toString());
    map.set('--menu-well-text', theme.getTextColorFromBackground(menuWell).toString());
    map.set('--menu-well-line', menuWell.darken(0.12).toString());
    map.set('--menu-well-edge', menuWell.darken(0.22).toString());
    // The glass blurs under every theme (App.css's GLASS TOKENS), so `--glass-filter`, its switch,
    // is left unset here.
    // FLOATING SURFACES: what opens or floats over the page (the select lists and menus, the
    // toasts and the status pill, the dialogs, the popovers, the tooltips) is drawn on the theme's
    // colours at no less than FLOATING_MIN_ALPHA opaque, so that a see-through theme (Sky Music's
    // primary is 72%) does not leave their words over a busy page. Where a floored colour is still
    // see-through, the surface blurs what is under it: each `--floating-*` colour has a `-blur`
    // twin, the blur or `none`, for its backdrop-filter.
    // `--floating-glass` is a floating surface drawn as the glass (the status pill): the floored
    // primary at 94%, as the select lists' and menus' glass draws it.
    const floored = (color: ColorInstance) =>
      color.alpha(Math.max(color.alpha(), FLOATING_MIN_ALPHA));
    const floating = (name: string, surface: ColorInstance) => {
      map.set(`--floating-${name}`, surface.toString());
      map.set(`--floating-${name}-blur`, surface.alpha() < 1 ? FLOATING_BLUR : 'none');
    };
    const flooredPrimary = floored(primary);
    floating('primary', flooredPrimary);
    floating('primary-layer-10', floored(theme.layer('primary', 0.1)));
    floating('secondary', floored(theme.get('secondary')));
    floating('menu-background', floored(menuValue));
    floating('glass', flooredPrimary.alpha(flooredPrimary.alpha() * 0.94));
    for (const e of theme.toArray()) {
      const layers = [10, 20];
      const layersMore = [10, 15, 20];
      map.set(`--${e.css}`, e.value);
      map.set(`--${e.css}-rgb`, colorToRGB(theme.get(e.name)).join(','));
      map.set(`--${e.css}-text`, e.text);
      layers.forEach((v) =>
        map.set(
          `--${e.css}-darken-${v}`,
          theme
            .get(e.name)
            .darken(v / 100)
            .toString()
        )
      );
      layers.forEach((v) =>
        map.set(
          `--${e.css}-lighten-${v}`,
          theme
            .get(e.name)
            .lighten(v / 100)
            .toString()
        )
      );
      layersMore.forEach((v) =>
        map.set(`--${e.css}-layer-${v}`, theme.layer(e.name, v / 100).toString())
      );
    }
    for (const t of game.composer.tempoChangers) {
      map.set(`--tempo-changer-${t.id}`, Color(t.color).toString());
    }
    return map;
  });
  const styleString = $derived([...vars].map(([k, v]) => `${k}:${v}`).join(';'));
  const rootVars = $derived([
    ['--html-background', theme.get('background').alpha(1).toString()],
    ['--background', theme.get('background').toString()],
    ['--primary', theme.get('primary').toString()],
    ['--background-text', theme.getText('background').toString()],
  ] as const);
  const rootBlock = $derived(`:root{${rootVars.map(([k, v]) => `${k}:${v}`).join(';')};}`);

  // Once the saved theme is applied, and each time a theme is: its copy for the next first paint,
  // and the first paint's copy taken away, the theme being the App's own now (./themeCopy.ts).
  $effect(() => {
    if (!theme.loaded) return;
    const image = keptImage(
      motionSafeThemeImage(theme.getOther('backgroundImageMain'), prefersReducedMotion())
    );
    const copy = themeCopy(
      rootVars,
      vars,
      theme.get('primary').toString(),
      image === null ? null : { address: image, veil: theme.get('background').fade(0.1).toString() }
    );
    try {
      localStorage.setItem(themeCopyKey(APP_NAME), JSON.stringify(copy));
    } catch (error) {
      console.error('theme: the copy for the first paint was not kept', error);
    }
    removeThemeCopy(document);
  });
</script>

<svelte:head>
  <svelte:element this={"style"}>{rootBlock}</svelte:element>
  <!-- The theme's primary from the first paint: the server renders the default theme, whose
       primary is also the manifest's theme_color and the static fallback's (RootMetadata). -->
  <meta name="theme-color" content={theme.get('primary').toString()} />
</svelte:head>

<div style={styleString} class="theme-vars-root">
  {@render children()}
</div>

<style>
  .theme-vars-root {
    display: flex;
    width: 100%;
    min-height: 100%;
  }

  /* Older first-paint copies have the theme's primary colours but lack the preview palette.
     Use those colours over the server's inline palette while the copy is present. Zero
     specificity lets newer copies win with their own !important declarations. */
  :global(:where(html:has(#theme-copy) .theme-vars-root)) {
    --composer-preview-beat-light: rgb(var(--primary-rgb)) !important;
    --composer-preview-beat-dark: rgb(var(--primary-rgb)) !important;
    --composer-preview-line-light: var(--primary-darken-10) !important;
    --composer-preview-line-dark: var(--primary-darken-10) !important;
    --composer-preview-bar-light: var(--primary-darken-20) !important;
    --composer-preview-bar-dark: var(--primary-darken-20) !important;
    --composer-preview-hatch-light: var(--primary-darken-10) !important;
    --composer-preview-hatch-dark: var(--primary-darken-10) !important;
    --composer-preview-strip: var(--primary-layer-10) !important;
    --composer-preview-strip-inert: var(--primary-darken-10) !important;
    --composer-preview-strip-edge: var(--primary-darken-20) !important;
    --composer-preview-opacity: 1 !important;
  }
</style>
