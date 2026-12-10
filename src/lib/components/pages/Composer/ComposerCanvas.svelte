<script lang="ts">
  import { onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { t } from '$i18n/binding.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { colorToRGB } from '$core/utils/Utilities';
  import { createShortcutListener } from '$stores/KeybindsStore.svelte';
  import type { InstrumentData, NoteColumn } from '$core/Songs/SongClasses';
  import type { Pitch } from '$core/legacyConfig';
  import type { ComposerSettingsDataType } from '$core/BaseSettings';
  import { isFixedBreakpoint } from '$core/Songs/breakpoints';
  import { REDUCED_MOTION_QUERY } from '$lib/utils/reducedMotion';
  import type { ComposerRenderer, ComposerRightPressCallbacks } from './ComposerRenderer';
  //a pure-rules module with no pixi in it (see its header), so unlike the renderer it is imported
  //statically - `import type` here besides, which is erased outright
  import type { ScreenRect } from './composerInput';
  import {
    PRO_SCROLLBAR_WIDTH,
    composerCanvasCssSize,
    composerNotesRegionY,
  } from './composerCanvasGeometry';
  import { proStripWidth, type ProScroll } from './proViewGeometry';
  import TimelineButton from './TimelineButton.svelte';
  import ProViewScrollbar from './ProViewScrollbar.svelte';

  // The class names below (canvas-wrapper, canvas-relative, canvas-buttons, timeline-controls,
  // timeline-button) are styled from App.css, not a local <style> block - renaming or restructuring
  // these divs breaks that styling silently.
  //
  // ComposerRenderer (and therefore pixi.js) is never statically imported here - only `import
  // type` (erased at compile time) for typing `renderer`, plus the real
  // `await import('./ComposerRenderer')` inside onMount, which never runs during prerender.
  // Making this a static import would pull pixi.js into the prerendered/SSR build.
  // composerCanvasGeometry, by contrast, IS a static import and must stay pixi-free for that reason:
  // its whole job is to give this template the canvas' size before the renderer exists.
  interface ComposerCanvasProps {
    columns: NoteColumn[];
    // ComposedSong's graph version. Its own prop for the same reason `instruments` is: the renderer
    // DIFFS it, and `columns` cannot serve on its own - the mutators that edit the array in place
    // leave its identity alone, so an identity comparison does not see those edits. (The renderer
    // compares both; the identity in needsUnconditionalRepaint, the version in update().)) Reading it here is also what
    // subscribes this component to the graph.
    structureVersion: number;
    isPlaying: boolean;
    /** performance.now()-domain start of the selected sounding playback column. */
    playbackColumnStartMs: number;
    /** Bumped for play/manual re-anchors; stable across ordinary transport advances. */
    playbackAnchorGeneration: number;
    // The roster is its own prop, not reached through a `song` prop - see ComposerRendererState's
    // note. The $effect below has to READ it for an instrument edit to repaint the canvas.
    instruments: InstrumentData[];
    // The SONG's Basepoint. Its own prop for the same reason the roster is: what grid row a
    // note draws on depends on it (ADR-0007), so the $effect below has to READ it for a
    // Basepoint change to repaint the canvas.
    songPitch: Pitch;
    selected: number;
    currentLayer: number;
    inPreview?: boolean;
    /**
     * /theme's preview card, as measured height in px - the frame the Pro View fills there, where
     * the composer route's frame is the window (composerCanvasGeometry's `frameHeight`). 0 until
     * the page has measured it, and 0 off the preview entirely.
     */
    previewHeight?: number;
    /** ...and its width, which the preview's canvas fills in both views (`frameWidth`). */
    previewWidth?: number;
    settings: ComposerSettingsDataType;
    breakpoints: number[];
    selectedColumns: number[];
    /**
     * CONTEXT.md: Cut. Where the pending cut's columns are now (Composer.svelte's
     * `cutColumnIndexes`), drawn as the cut band. Empty, as one constant array, while none pends.
     */
    cutColumns: number[];
    /**
     * CONTEXT.md: View Lock. Ephemeral UI state owned by Composer.svelte (every mount starts locked),
     * read HERE in the $effect object like every other reactive value - the renderer both READS it
     * (an unlocked drag pans the camera) and DIFFS it (re-locking eases back to the Editable Zone).
     */
    viewLocked: boolean;
    /**
     * CONTEXT.md: Pro View. Whether the keyboard sheet is up, which the renderer needs for the ONE
     * rule that depends on it: a settled tap on the canvas puts the sheet down instead of editing a
     * cell (composerInput.stageReleaseIntent). Read HERE in the $effect object like every other
     * reactive value - a drag is unaffected, so the canvas goes on scrolling with the sheet up.
     */
    keyboardRaised: boolean;
    /**
     * Whether an overlay over the composer is currently taking outside clicks as dismissals - the
     * side menu or the layer settings popup (see Composer.svelte's `overlayDismissesClicks`, which
     * is those two components' own clickOutside predicates ORed together). WHICH one is open is
     * deliberately not said here: both dismiss on a document `click`, so both answer this the same
     * way, and a third overlay is a change to that derivation alone.
     * A plain reactive prop and not a getter: it is read in this component's own pointerdown
     * handler below, never inside the renderer - the pixi side knows nothing about the overlays.
     */
    overlayDismissesClicks: boolean;
    /** MIDI import keeps navigation/zoom live while refusing canvas writes. */
    songLocked: boolean;
    selectColumn: (index: number, ignoreAudio?: boolean, forceAnchor?: boolean) => void;
    toggleBreakpoint: () => void;
    /** A settled Pro View tap, as the cell it landed on - what it EDITS is Composer.svelte's. */
    onProCellTap: (column: number, number: number) => void;
    /** A Pro View cell held past the keyboard's long-press threshold; returns whether anything took it. */
    onProCellLongPress: (
      column: number,
      number: number,
      rect: { x: number; y: number; width: number; height: number }
    ) => boolean;
    /** The taken hold's continuing horizontal travel, absolute from the press origin - the span drag. */
    onProCellLongPressDrag: (deltaX: number) => void;
    /** CONTEXT.md: Duration Hold. The finger that opened the popover came up - the popover stays, its hold does not. */
    onProCellLongPressEnd: () => void;
    /**
     * THE CANVAS' OWN MEASUREMENTS, handed up once the renderer exists and withdrawn (null) when it
     * goes: two questions Composer.svelte cannot answer from props, both about a canvas that is
     * behind a dynamic pixi import.
     *
     * A pair of live getters rather than reported values, because both are read at ONE instant (a
     * duration popover opening) and would otherwise need a copy in this component and a second in
     * the parent, kept current for a read that happens seconds later at most:
     *  - `columnWidth` is what a Duration Hold measures its drag in (CONTEXT.md: Duration Hold), the
     *    same visible column width on either surface;
     *  - `proCellRect` is where a cell IS on screen, which is the anchor a popover opened from a
     *    PHYSICAL note key falls back to when the on-screen keyboard is off-screen. Null in the
     *    Compressed View, which draws no such cell.
     */
    onCanvasMeasures: (
      measures: {
        columnWidth: () => number;
        proCellRect: (column: number, number: number) => ScreenRect | null;
      } | null
    ) => void;
    /** A settled Pro View tap made while the keyboard sheet is up: lower it, and edit nothing. */
    onKeyboardDismiss: () => void;
    /**
     * CONTEXT.md: View Lock. A pinch or a ctrl+wheel zoomed the Pro View's rows while the frame was
     * locked - the user has taken it, so the padlock opens. One-way: nothing here ever asks for the
     * lock to close, and closing it is what resets the zoom to the layer's fit.
     */
    onViewUnlock: () => void;
    /** A tap on the add-page button the canvas draws past the last column: append a page. */
    onAddPage: () => void;
    /** CONTEXT.md: Carried Note, End Drag - what a right press on the notes sounds and writes. */
    rightPress: ComposerRightPressCallbacks;
    /**
     * CONTEXT.md: Duration Hold. The codes of note keys currently held, which this canvas' own
     * shortcut listener below treats as transparent for the same reason Composer.svelte's does: a
     * held note key must not block the breakpoint shortcuts mid-hold. The same live getter the
     * parent passes to its own listener - one definition of "held" for every composer listener.
     */
    heldNoteKeyCodes: () => ReadonlySet<string>;
  }

  let {
    columns,
    structureVersion,
    isPlaying,
    playbackColumnStartMs,
    playbackAnchorGeneration,
    instruments,
    songPitch,
    selected,
    currentLayer,
    inPreview,
    previewHeight = 0,
    previewWidth = 0,
    settings,
    breakpoints,
    selectedColumns,
    cutColumns,
    viewLocked,
    keyboardRaised,
    overlayDismissesClicks,
    songLocked,
    selectColumn,
    toggleBreakpoint,
    onProCellTap,
    onProCellLongPress,
    onProCellLongPressDrag,
    onProCellLongPressEnd,
    onCanvasMeasures,
    onKeyboardDismiss,
    onViewUnlock,
    onAddPage,
    rightPress,
    heldNoteKeyCodes,
  }: ComposerCanvasProps = $props();

  let canvasContainerEl: HTMLDivElement | undefined;
  let renderer: ComposerRenderer | null = $state(null);

  /**
   * WHETHER THE GESTURE NOW ON THE CANVAS BEGAN AS A DISMISSAL of an open overlay - the side menu
   * or the layer settings popup - latched by the capture-phase pointerdown on the wrapper below.
   *
   * THE ORDERING IS THE WHOLE MECHANISM. Each overlay closes itself from a document `click`
   * listener (their clickOutside), and a click is delivered after the pointerdown that starts it -
   * so the press of the dismissing tap still sees the overlay open and is latched, while the press
   * of every tap after it sees one that has already closed. Latched at the PRESS rather than read
   * again when the edit fires, because the edits below fire later in the same gesture (a settled
   * tap at the release, a Duration Hold 400ms in) and what they must answer is what the gesture was
   * aimed at.
   *
   * Not `$state`: only the two callbacks handed to the renderer read it, and none of them is a
   * reactive context.
   */
  let pressDismissedOverlay = false;

  // Everything here comes from the renderer's onGeometryChange callback, not $derived: they're
  // pixi/DOM-measurement values this template cannot compute on its own. The three timeline
  // buttons are absolutely positioned over the mini-timeline the ONE canvas now draws at its
  // bottom, so where that strip starts (height + timelinePadding) and how tall it is are part of
  // the same report - previously `timelineHeight` was a second copy of the renderer's
  // `isMobile() ? 25 : 30` here, which could disagree with it silently.
  let width = $state(0);
  let height = $state(0);
  let timelineHeight = $state(0);
  // WHERE THE STRIP IS, which is the Pro View's one layout difference here: the canvas draws the
  // mini-timeline at its TOP there and the notes region below it, so the DOM row of buttons lands
  // at top:0 instead of under the notes region. Reported rather than derived from `height` for the
  // reason the whole report exists - one statement of the split, on the side that drew it.
  let timelineTop = $state(0);
  // The ruler's reported bounds. Mobile side chevrons start at this top and add its height to the
  // notes region, so their visible gradient and DOM hit target cover both surfaces. They remain
  // notes-only on desktop; App.css chooses between the two bounds in the same media queries that
  // reveal the buttons.
  let rulerTop = $state(0);
  let rulerHeight = $state(0);
  // ...and ONE ROW'S HEIGHT in the Pro View, which is the other number this template cannot derive:
  // it is a property of the current layer there (the row height fits that layer's Editable Zone,
  // capped at the game's note size), so it moves with an instrument swap and not only with the
  // canvas. 0 in the Compressed View, where nothing reads it.
  let rowHeight = $state(0);
  let hasCache = $state(false);
  // THE PRO VIEW'S VERTICAL CAMERA, from the renderer's onProScroll - its own channel rather than
  // part of the geometry report above because it moves on every frame of a camera ease or a pan,
  // and the geometry does not. Raw: it is replaced whole on every report and never mutated, so a
  // deep proxy would be per-frame work buying nothing. Null until the first Pro View paint.
  let proScroll: ProScroll | null = $state.raw(null);

  // THE ADD/REMOVE BUTTON'S TWO QUESTIONS. `isFixedBreakpoint` is the song's first/last column,
  // which always carries a breakpoint nobody can remove (see its module): the button reads as a
  // breakpoint there - a plus offering to add a second marker on top of one already drawn would be
  // a lie - and it is DISABLED, so the model-side refusal in ComposedSong.toggleBreakpoint is
  // something the user can see instead of a press that appears to do nothing.
  const isFixedBreakpointSelected = $derived(isFixedBreakpoint(selected, columns.length));
  const isBreakpointSelected = $derived(
    isFixedBreakpointSelected || breakpoints.includes(selected)
  );
  // Mirrors ComposerRenderer's own theme formulas - see that file's header for why this is
  // duplicated rather than shared. The wrapper's own fill until the canvas draws is the theme's
  // primary as a CSS variable instead (below), so that the first paint's copy of a custom theme
  // (themeCopy.ts) colours it before the App starts; these buttons appear only after that.
  const sideButtonsRgb = $derived(colorToRGB(ThemeProvider.get('primary').darken(0.08)).join(','));
  // THE CANVAS' SIZE AS CSS, so `.canvas-wrapper` is already the right size while the dynamic pixi
  // import and Application.init() are still running - see composerCanvasCssSize for the whole
  // rationale and for what it does and does not reproduce. Null in preview, and a null style
  // directive REMOVES the property, so App.css's `var(..., 0px)` fallback takes over there.
  // BOTH WIDTHS GO ON THE ELEMENT and App.css's own media query binds one of them to
  // `--composer-canvas-width` - see composerCanvasCssSize. Choosing here instead (from a
  // `matchMedia` read) put the desktop breakpoint somewhere no browser could evaluate before
  // hydration, and the composer opened 79px narrow for the ~800ms until it ran.
  // CONTEXT.md: Pro View. The persisted setting as the user has it, /theme's composer preview
  // INCLUDED (2026-09-18): the preview used to AND this with `!inPreview`, because a canvas sized
  // to the WINDOW would overrun the little box it lives in - so the preview showed the Compressed
  // View to a pro user and the preview menu's own Normal/Pro slider moved the setting without
  // moving the preview. The box is handed over as `previewHeight` instead, and the view fills it.
  const proView = $derived(Boolean(settings.proView.value));
  const cssSize = $derived(composerCanvasCssSize({ inPreview: Boolean(inPreview), proView }));
  // ...and where the notes region starts inside the canvas box, which is what the two side chevrons
  // below are held to. The same function ComposerRenderer places the region with, given the same
  // two inputs, rather than a second `proView ? ... : 0` written in the template.
  const notesTop = $derived(composerNotesRegionY(proView, timelineHeight));
  // ...and how far the LEFT side chevron is held clear of the row-label strip, which it would
  // otherwise stand on top of: the strip is drawn at the notes region's left inside edge, and this
  // button is a DOM element floating over the canvas, so nothing else keeps the two apart. Same
  // discipline as `notesTop` above - the strip's own width function, given the row height the
  // RENDERER reported, rather than a second formula here. The right chevron needs none of this
  // (the strip is at the left edge only) - it has a scrollbar to clear instead, just below.
  const stripInset = $derived(proView && rowHeight > 0 ? proStripWidth(rowHeight) : 0);
  // ...and the RIGHT chevron's counterpart, which moves only its ICON: the Pro View's vertical
  // scrollbar stands over the button's right edge, so the glyph is shifted clear of it while the
  // gradient runs on under the scrollbar to the canvas' edge (a gap there read as a seam). The
  // footprint stays `right: 0`, which is what the Ruler Scrub's right creep band is measured from.
  // Whether or not the axis overflows right now - an icon that jumped with every zoom would be worse.
  const scrollbarInset = $derived(proView ? PRO_SCROLLBAR_WIDTH : 0);
  // The OS's reduce-motion setting turns the composer's smooth scroll off whatever the composer's
  // own setting says: the canvas then steps from column to column instead of gliding and easing,
  // and the selected column's overlay marks the place instead of the playhead, as with the setting
  // off. Applied to the value handed to the renderer, which keys everything the setting decides on
  // that one flag (ComposerRendererState's `smoothScroll`). A MediaQuery, so a change of the OS
  // setting reaches the renderer through the update effect below like any other read there.
  const reducedMotion = new MediaQuery(REDUCED_MOTION_QUERY);

  onMount(() => {
    let cancelled = false;
    let disposeShortcuts: (() => void) | null = null;
    void (async () => {
      const { ComposerRenderer: ComposerRendererClass } = await import('./ComposerRenderer');
      if (cancelled || !canvasContainerEl) return;
      const instance = new ComposerRendererClass(
        canvasContainerEl,
        {
          columns,
          structureVersion,
          isPlaying,
          playbackColumnStartMs,
          playbackAnchorGeneration,
          // The renderer still carries an `isRecordingAudio` state - it hides the notes stage and
          // rests the loop while one runs - but the composer's live audio recorder that drove it
          // was retired in favour of the offline export, which renders a song without touching
          // this canvas at all. Constant here rather than deleted from the renderer, so retiring
          // the recorder did not also rewrite its whole idle/repaint decision table.
          isRecordingAudio: false,
          instruments,
          songPitch,
          selected,
          currentLayer,
          inPreview,
          previewHeight,
          previewWidth,
          beatMarks: Number(settings.beatMarks.value),
          songLocked,
          columnsPerCanvas: Number(settings.columnsPerCanvas.value),
          proView,
          noteNameType: settings.noteNameType.value,
          breakpoints,
          selectedColumns,
          cutColumns,
          viewLocked,
          keyboardRaised,
          bpm: Number(settings.bpm.value),
          smoothScroll: Boolean(settings.smoothScroll.value) && !reducedMotion.current,
        },
        {
          selectColumn,
          toggleBreakpoint,
          //THE TWO CELL GESTURES THAT EDIT THE SONG, and the only things the latch above gates: a
          //tap made to put an overlay away must not also write a note under itself. Everything
          //else this canvas does with the same press is left alone - the drag still scrolls, the
          //release still picks a column in the Compressed View, the timeline still seeks - because
          //a dismissing tap that lands on one of those is harmless-but-functional.
          //The long press answers FALSE, which is what tells the renderer nothing took the hold.
          onProCellTap: (column, number) => {
            if (pressDismissedOverlay || songLocked) return;
            onProCellTap(column, number);
          },
          onProCellLongPress: (column, number, rect) =>
            pressDismissedOverlay || songLocked ? false : onProCellLongPress(column, number, rect),
          onProCellLongPressDrag: (deltaX) => {
            if (songLocked) return;
            onProCellLongPressDrag(deltaX);
          },
          onProCellLongPressEnd,
          onKeyboardDismiss,
          onViewUnlock,
          //an EDIT like the two cell gestures above, so the same latch gates it: a tap made to put
          //an overlay away must not also add a page
          onAddPage: () => {
            if (pressDismissedOverlay || songLocked) return;
            onAddPage();
          },
          //THE RIGHT PRESS'S WRITES are gated on the lock alone, and NOT on the latch above: an
          //overlay is put away by a `click`, which a right button never fires - so a right press
          //cannot be the press that dismissed one, and treating it as one would make it a press
          //that does nothing while the overlay stays open
          rightPress: {
            sound: (trackIndex, number) => rightPress.sound(trackIndex, number),
            toggle: (toggle) => {
              if (!songLocked) rightPress.toggle(toggle);
            },
            drop: (drop) => {
              if (!songLocked) rightPress.drop(drop);
            },
            //...except an End Drag pulled with the LEFT button (the handle answers both): that is a
            //left press like any other, and the latch applies to it as it does to a tap
            endDrag: (edit) => {
              if (songLocked || (edit.button === 0 && pressDismissedOverlay)) return;
              rightPress.endDrag(edit);
            },
          },
          onGeometryChange: (geometry) => {
            width = geometry.width;
            height = geometry.height;
            timelineHeight = geometry.timelineHeight;
            timelineTop = geometry.timelineTop;
            rulerTop = geometry.rulerTop;
            rulerHeight = geometry.rulerHeight;
            rowHeight = geometry.rowHeight;
            hasCache = geometry.hasCache;
          },
          onProScroll: (scroll) => (proScroll = scroll),
        }
      );
      await instance.init();
      if (cancelled) {
        instance.destroy();
        return;
      }
      renderer = instance;
      //...and the two measurements only this instance can answer (see onCanvasMeasures). Handed over
      //AFTER init(), which is what gives the canvas its size, and withdrawn in the teardown below -
      //a getter closed over a destroyed renderer would answer from a canvas that is gone.
      onCanvasMeasures({
        columnWidth: () => instance.visibleColumnWidth(),
        proCellRect: (column, number) => instance.proCellScreenRectAt(column, number),
      });
      disposeShortcuts = createShortcutListener(
        'composer',
        'composer_canvas',
        ({ shortcut }) => {
          const { name } = shortcut;
          if (name === 'next_breakpoint') renderer?.handleBreakpoints(1);
          if (name === 'previous_breakpoint') renderer?.handleBreakpoints(-1);
        },
        //held note keys step aside here exactly as they do for the parent's listener (CONTEXT.md:
        //Duration Hold) - without this, the breakpoint shortcuts were the one composer surface a
        //hold still blocked
        { transparentCodes: heldNoteKeyCodes }
      );
    })();
    return () => {
      cancelled = true;
      disposeShortcuts?.();
      onCanvasMeasures(null);
      renderer?.destroy();
      renderer = null;
    };
  });

  // THE PROPS CHANNEL. Reactive values are read for the renderer HERE, in the object below, rather
  // than deeper inside it - that read is what subscribes this effect to them, and the paragraph
  // after next is what goes wrong when one is read deeper instead. Theme is the renderer's other
  // channel: it subscribes to ThemeProvider directly (see its file header), and that subscription,
  // not this effect, is what repaints the canvas on a theme edit.
  //
  // Values also cross between this component and the renderer outside this effect - the same object
  // shape is handed to the constructor once in onMount, and selectColumn/toggleBreakpoint/
  // onGeometryChange/handleBreakpoints carry values in both directions. Those are calls rather than
  // reactive reads, so keeping them current is not this effect's job.
  //
  // update() is free to skip work - it diffs its input and takes a fast path, or none at all, when
  // little or nothing moved - and Svelte re-collects an effect's dependencies on every run, so a
  // value first read inside renderer.update() would be dropped from this effect's dependency set by
  // the first run that skipped it. `settings.beatMarks.value` was exactly that: it reached the draw
  // path only through `state.settings`, whose identity never changes on a settings edit, so a
  // skipping update() would have frozen the bar shading at the previous grouping with nothing to
  // notice it. It is a scalar on the state object now; the same rule applies to anything added
  // later. (ThemeProvider's `accent` was the same shape of problem on the theme channel, and moved
  // out of the draw path for the same reason - see ComposerRendererTheme.tailAccent.)
  //
  // `renderer?.update({...})` short-circuits the ARGUMENT while renderer is still null (before the
  // dynamic pixi import resolves), so on those runs the object is not built at all and this effect
  // registers `renderer` alone. It self-heals - assigning renderer re-runs this, and that run does
  // read every field - but it is why the diffing lives inside update() rather than as an early
  // return here. VsrgComposerCanvas.svelte hit the same edge and captures its song reads BEFORE
  // the call.
  $effect(() => {
    renderer?.update({
      columns,
      structureVersion,
      isPlaying,
      playbackColumnStartMs,
      playbackAnchorGeneration,
      // see the construction call above for why this is a constant
      isRecordingAudio: false,
      instruments,
      songPitch,
      selected,
      currentLayer,
      inPreview,
      // The preview card's height, read HERE per this effect's dependency rule. update() does
      // nothing with it - a moved frame is a resize, which the effect below asks the renderer for.
      previewHeight,
      previewWidth,
      beatMarks: Number(settings.beatMarks.value),
      // Read here per the rule above: it decides whether the add-page button is drawn at all.
      songLocked,
      columnsPerCanvas: Number(settings.columnsPerCanvas.value),
      // Read here like every other scalar, per the rule above, even though the renderer only takes
      // it at construction: a flip arrives as a fresh instance through the parent's `{#key}`, the
      // same way columnsPerCanvas does.
      proView,
      // The wording the keyboard prints on its keys, which the Pro View's row-label strip prints on
      // the rows that ARE keys. Read HERE and not inside the renderer for the reason the whole
      // comment above gives: update() is free to skip work, so a value first read inside it would
      // be dropped from this effect's dependency set by the first run that skipped.
      noteNameType: settings.noteNameType.value,
      breakpoints,
      selectedColumns,
      cutColumns,
      // The View Lock, read HERE for the reason the whole comment above gives: update() is free to
      // skip work, so a value first read inside it would be dropped from this effect's dependency
      // set by the first run that skipped - and this one changes only when the user presses a button
      // that changes nothing else on the state object.
      viewLocked,
      // ...and the keyboard sheet's position, read here for the same reason and diffed by nothing:
      // it decides what a settled TAP means (dismiss instead of edit) and no pixel this renderer
      // draws depends on it.
      keyboardRaised,
      bpm: Number(settings.bpm.value),
      smoothScroll: Boolean(settings.smoothScroll.value) && !reducedMotion.current,
    });
  });

  // A MOVED PREVIEW CARD IS A RESIZE, and it is the only one that reaches this canvas through no
  // window event of its own: /theme lays the composer out in a card, the Pro View's canvas is sized
  // against that card (composerCanvasGeometry's `frameHeight`), and the card is measured by a
  // ResizeObserver on the page rather than by anything this renderer listens to.
  //
  // WHAT IT COVERS, both of them orderings rather than events:
  //  - the FIRST measurement arriving after the renderer does. In practice it does not - the card
  //    is mounted and measured with the theme page, while this canvas waits on a dynamic pixi
  //    import before it is constructed at all - but nothing enforces that order, and a renderer
  //    built while `previewHeight` was still 0 would size the Pro View's canvas to the WINDOW and
  //    overrun the card until something else resized it;
  //  - a window resize that changes the card. Both sides hear it, and the renderer's own listener
  //    may well run its pass before the observer has published the card's new height - so this is
  //    the pass that reads the settled one. Its 50ms debounce collapses the two into one.
  //
  // It asks for a re-size without passing anything because the effect above has already written the
  // new height onto the state object that computeCanvasSize reads.
  //
  // The card's WIDTH is read too (2026-12-05): the preview's canvas fills it in both views, so a
  // narrower or wider card is as much a resize as a shorter one.
  $effect(() => {
    const frame = previewHeight;
    const frameWidth = previewWidth;
    if (!renderer || !inPreview || frame <= 0 || frameWidth <= 0) return;
    renderer.recalculateCacheAndSizes();
  });
</script>

{#snippet chevronLeftIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M34.52 239.03L228.87 44.69c9.37-9.37 24.57-9.37 33.94 0l22.67 22.67c9.36 9.36 9.37 24.52.04 33.9L131.49 256l154.02 154.75c9.34 9.38 9.32 24.54-.04 33.9l-22.67 22.67c-9.37 9.37-24.57 9.37-33.94 0L34.52 272.97c-9.37-9.37-9.37-24.57 0-33.94z"
    /></svg
  >
{/snippet}

{#snippet chevronRightIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M285.476 272.971L91.132 467.314c-9.373 9.373-24.569 9.373-33.941 0l-22.667-22.667c-9.357-9.357-9.375-24.522-.04-33.901L188.505 256 34.484 101.255c-9.335-9.379-9.317-24.544.04-33.901l22.667-22.667c9.373-9.373 24.569-9.373 33.941 0L285.475 239.03c9.373 9.372 9.373 24.568.001 33.941z"
    /></svg
  >
{/snippet}

{#snippet faStepBackwardIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M64 468V44c0-6.6 5.4-12 12-12h48c6.6 0 12 5.4 12 12v176.4l195.5-181C352.1 22.3 384 36.6 384 64v384c0 27.4-31.9 41.7-52.5 24.6L136 292.7V468c0 6.6-5.4 12-12 12H76c-6.6 0-12-5.4-12-12z"
    /></svg
  >
{/snippet}

{#snippet faStepForwardIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M384 44v424c0 6.6-5.4 12-12 12h-48c-6.6 0-12-5.4-12-12V291.6l-195.5 181C95.9 489.7 64 475.4 64 448V64c0-27.4 31.9-41.7 52.5-24.6L312 219.3V44c0-6.6 5.4-12 12-12h48c6.6 0 12 5.4 12 12z"
    /></svg
  >
{/snippet}

{#snippet faMinusCircleIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M256 8C119 8 8 119 8 256s111 248 248 248 248-111 248-248S393 8 256 8zM124 296c-6.6 0-12-5.4-12-12v-56c0-6.6 5.4-12 12-12h264c6.6 0 12 5.4 12 12v56c0 6.6-5.4 12-12 12H124z"
    /></svg
  >
{/snippet}

{#snippet faPlusCircleIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M256 8C119 8 8 119 8 256s111 248 248 248 248-111 248-248S393 8 256 8zm144 276c0 6.6-5.4 12-12 12h-92v92c0 6.6-5.4 12-12 12h-56c-6.6 0-12-5.4-12-12v-92h-92c-6.6 0-12-5.4-12-12v-56c0-6.6 5.4-12 12-12h92v-92c0-6.6 5.4-12 12-12h56c6.6 0 12 5.4 12 12v92h92c6.6 0 12 5.4 12 12v56z"
    /></svg
  >
{/snippet}

<div
  class={['canvas-wrapper', inPreview && 'canvas-wrapper-in-preview']}
  aria-readonly={songLocked}
  style="width:{width}px;background-color:{hasCache ? 'unset' : 'var(--primary)'}"
  style:--composer-canvas-width-mobile={cssSize?.mobileWidth}
  style:--composer-canvas-width-desktop={cssSize?.desktopWidth}
  style:--composer-canvas-height={cssSize?.height}
>
  <!-- THE LATCH'S PRESS EDGE (see `pressDismissedOverlay`). On the CONTAINER the pixi canvas is
       appended into, in the CAPTURE phase, so it is written before the canvas' own listeners see
       the same pointerdown - and long before the document `click` that closes the menu. -->
  <div
    class="canvas-relative"
    bind:this={canvasContainerEl}
    onpointerdowncapture={() => (pressDismissedOverlay = overlayDismissesClicks || songLocked)}
    style:--canvas-buttons-notes-top={`${notesTop}px`}
    style:--canvas-buttons-notes-height={`${height}px`}
    style:--canvas-buttons-ruler-top={`${rulerTop}px`}
    style:--canvas-buttons-ruler-height={`${rulerHeight}px`}
  >
    <!--
      `height`/`notesTop` are the NOTES region and remain the desktop chevrons' bounds. On mobile,
      App.css switches the same custom properties to `rulerTop` and `height + rulerHeight`, so the
      visible gradient and hit target also cover the ruler without reaching into the mini-timeline.
      All four values come from the renderer report above; the template reproduces no band formula.

      Gated on the first geometry report for the same reason the timeline controls below are: that
      report only exists once the dynamic pixi import and Application.init() have resolved, and a
      0px-tall button leaves its 2rem chevron overflowing above the top of the canvas for the whole
      of that window.
    -->
    {#if !settings.useKeyboardSideButtons.value && height > 0}
      <button
        onpointerdown={() => selectColumn(selected - 1)}
        class={['canvas-buttons', !isPlaying && 'canvas-buttons-visible']}
        style="left:{stripInset}px;padding-right:0.5rem;justify-content:flex-start;background:linear-gradient(90deg, rgba({sideButtonsRgb},0.80) 30%, rgba({sideButtonsRgb},0.30) 80%, rgba({sideButtonsRgb},0) 100%)"
      >
        {@render chevronLeftIcon()}
      </button>
      <button
        onpointerdown={() => selectColumn(selected + 1)}
        class={['canvas-buttons', !isPlaying && 'canvas-buttons-visible']}
        style="right:0;padding-left:0.5rem;justify-content:flex-end;background:linear-gradient(270deg, rgba({sideButtonsRgb},0.80) 30%, rgba({sideButtonsRgb},0.30) 80%, rgba({sideButtonsRgb},0) 100%)"
      >
        <!-- a TRANSFORM and not padding: padding would widen the button past its 2.8rem footprint
             (the 2rem glyph box no longer fits), and that footprint is the creep band's -->
        <span style="display:flex" style:transform="translateX(-{scrollbarInset}px)">
          {@render chevronRightIcon()}
        </span>
      </button>
    {/if}
    {#if proView && proScroll}
      <!-- the track spans the Column Ruler as well as the notes region: the rows run on behind the
           translucent ruler, and the mobile chevrons it stands over cover the same two bands -->
      <ProViewScrollbar
        scroll={proScroll}
        top={rulerTop}
        trackHeight={rulerHeight + proScroll.viewportHeight}
        {isPlaying}
        onScrollTo={(cameraY, smooth) => renderer?.scrollProCameraTo(cameraY, smooth)}
        onWheel={(e) => renderer?.wheelProScrollbar(e)}
      />
    {/if}
  </div>
  <!--
    The three timeline controls, floated over the mini-timeline the canvas above now draws for
    itself.

    A FLEX ROW OF THREE, each 2.2rem wide with 0.2rem HORIZONTAL margins and no shrink, the last
    pushed right by an auto margin. That leaves them standing on [0, 80px] and [W-41.6px, W] at every
    viewport width, and the canvas draws its strip between those two bounds rather than underneath
    them - see composerCanvasGeometry's TIMELINE_INSET_LEFT/RIGHT, which is the same arithmetic on
    the pixi side, and test/composerCanvasCss.test.ts, which keeps the two statements together.

    THOSE ARE FOOTPRINTS AND NOT MARGIN BOXES, and the difference is only in how it is derived: an
    auto margin absorbs the row's whole free space, so the third button's margin box is [80, W] and
    its BORDER box is [W-38.4, W-3.2]. The 41.6px it is held clear by is 0.2rem of clearance before
    it, the 2.2rem button, and its own trailing 0.2rem margin.

    Pinned to the CANVAS box - `top` at the strip's own reported y (below the notes region in the
    Compressed View, 0 in the Pro View, where the canvas draws the strip at its TOP),
    `width` from the reported canvas width - and not to the wrapper. On a tall viewport `.canvas-wrapper`'s
    min-height gives `.canvas-relative` a sliver of slack under the canvas, so anchoring vertically
    to the wrapper would put the row below the strip. Horizontally it is a DELIBERATE divergence:
    below a ~643px viewport `.canvas-wrapper`'s `min-width: 78vw` makes the wrapper wider than the
    canvas - by 16px at a 400px viewport, more below that - and the old band ran the wrapper's full
    width, so the add/remove-breakpoint button used to hang ~13px past the canvas' right edge over
    band that no longer exists: only the canvas draws the strip now. Held to the canvas, that button
    sits that same ~16px further left than it did at those widths. That same `78vw` floor is why
    App.css maxes the placeholder against it rather than replacing it. From ~643px up, and in
    preview at any width, the wrapper and the canvas are the same box.

    OUTSIDE `.canvas-relative`, which is `overflow: hidden` and would clip the tooltips these
    buttons render BELOW themselves.

    Not rendered until that first geometry report exists: `top`, `width` and `height` come from a
    measurement that only happens once `await import('./ComposerRenderer')` and `Application.init()`
    have resolved, and a `top: 0; width: 0` row stacks three 16px icons over the TOP-LEFT CORNER of
    the composer, over the first note rows, for the whole of that window. (They stay inside it: with
    a zero width the free space is negative, so the third button's `margin-left: auto` resolves to 0
    and the three pack from x=0 and overflow to the right.)
  -->
  {#if width > 0}
    <div
      class="timeline-controls"
      style="top:{timelineTop}px;width:{width}px;height:{timelineHeight}px"
    >
      <TimelineButton
        onclick={() => renderer?.handleBreakpoints(-1)}
        tooltip={t('composer:previous_breakpoint')}
        ariaLabel={t('composer:previous_breakpoint')}
      >
        {@render faStepBackwardIcon()}
      </TimelineButton>
      <TimelineButton
        onclick={() => renderer?.handleBreakpoints(1)}
        tooltip={t('composer:next_breakpoint')}
        style="margin-left:0"
        ariaLabel={t('composer:next_breakpoint')}
      >
        {@render faStepForwardIcon()}
      </TimelineButton>

      <!-- the auto margin that puts this one against the row's right edge, which is what makes the
           gap between it and the two above exactly the strip's span - see the comment above -->
      <TimelineButton
        onclick={toggleBreakpoint}
        disabled={songLocked || isFixedBreakpointSelected}
        style="margin-left:auto"
        tooltip={isFixedBreakpointSelected
          ? t('composer:permanent_breakpoint')
          : isBreakpointSelected
            ? t('composer:remove_breakpoint')
            : t('composer:add_breakpoint')}
        ariaLabel={isFixedBreakpointSelected
          ? t('composer:permanent_breakpoint')
          : isBreakpointSelected
            ? t('composer:remove_breakpoint')
            : t('composer:add_breakpoint')}
      >
        {@render (isBreakpointSelected ? faMinusCircleIcon : faPlusCircleIcon)()}
      </TimelineButton>
    </div>
  {/if}
</div>
