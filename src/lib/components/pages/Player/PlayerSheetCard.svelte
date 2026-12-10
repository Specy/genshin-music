<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { Chunk } from '$core/Songs/RecordedSong';
  import { playerControlsStore } from '$stores/PlayerControlsStore.svelte';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import IconButton from '$cmp/inputs/IconButton.svelte';
  import PlayerPagesRenderer from './PlayerPagesRenderer.svelte';
  import PlayerFramePopover from './PlayerFramePopover.svelte';
  import { t } from '$i18n/binding.svelte';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';
  import { prefersReducedMotion } from '$lib/utils/reducedMotion';

  // THE SHEET CARD (ADR-0010): the frames plus the chrome that makes them an input. Inline it holds
  // the current page at the position and width the bare grid used to have; expanded it keeps that
  // width and every other frame measurement and only grows downwards, so the user can match by eye
  // where they were before opening it.
  let {
    columns,
    onSeek,
    onSectionChange,
  }: {
    columns: number;
    /** Restart the run at an absolute note index; the Section is left alone. */
    onSeek: (noteIndex: number) => void;
    /** Apply a changed Section; the parent may restart an active run immediately. */
    onSectionChange: () => void;
  } = $props();

  type VirtualMetrics = {
    rowHeight: number;
    rowGap: number;
    marginTop: number;
    marginBottom: number;
  };

  type VirtualRange = { startRow: number; endRow: number };

  type OpenPopover = {
    element: HTMLElement;
    chunk: Chunk;
    index: number;
    /** What the frame list looked like when it opened - see `popover` below. */
    pages: Chunk[][];
    pageIndex: number;
    fullscreen: boolean;
  };

  let cardElement: HTMLDivElement | undefined = $state();
  let surfaceElement: HTMLDivElement | undefined = $state();
  let scrollElement: HTMLDivElement | undefined = $state();
  let collapsedHeight = $state(0);
  let revealCenterShift = $state(0);
  /**
   * Where the reveal translate STARTS. Usually 0 - the initial scrollTop alone puts the current
   * page's rows exactly where the inline card had them - but near the song's tail that scrollTop
   * would exceed the scroll range, so the clamped remainder is carried by the transform instead:
   * the rows still open in place, wherever the page is.
   */
  let revealFromShift = $state(0);
  let revealFinalScrollTop = 0;
  /**
   * The reveal/hide are Web Animations with CONCRETE PIXEL keyframes, never CSS keyframes
   * reading var(): Chrome runs clip-path/transform animations on its compositor thread, and at
   * the animation's edges the compositor resolved `var(--sheet-collapsed-height, 8rem)` to the
   * 8rem FALLBACK for a few frames - the card visibly clipped ~30px short at the start of every
   * reveal and the end of every hide (Chrome-only; Edge/Firefox showed nothing). Values are
   * computed here at start time, so there is nothing left for the compositor to mis-resolve.
   * jsdom has no Element.animate; there the 250ms fallback timers drive the phase machine alone.
   */
  let revealAnimations: Animation[] = [];
  /** The hide's clip first (it drives the phase machine), then the row slides that ride with it. */
  let hideAnimations: Animation[] = [];
  let hasCenteredThisOpen = $state(false);
  let collapseAfterReveal = false;
  let resizeRevision = 0;
  const ANIMATION_DURATION_MS = 150;
  const ANIMATION_FALLBACK_MS = 250;
  let animationFallback: ReturnType<typeof setTimeout> | undefined;
  const VIRTUAL_OVERSCAN_ROWS = 2;
  // Browser layout replaces these before fullscreen opens. They are also deliberate zero-layout
  // fallbacks for tests and for the unlikely first frame whose intrinsic content has not resolved.
  let virtualMetrics = $state<VirtualMetrics>({
    rowHeight: 64,
    rowGap: 3.2,
    marginTop: 6.4,
    marginBottom: 6.4,
  });
  let virtualRange = $state<VirtualRange>({ startRow: 0, endRow: 1 });
  /**
   * The fullscreen view is a three-state machine, because BOTH directions animate: `closing`
   * keeps the full-song scroll surface in place while the hide animation masks it, and only its
   * animationend hands the card back to the inline layout.
   */
  let fullscreenPhase: 'closed' | 'open' | 'closing' = $state('closed');
  //raw: it holds the store's raw pages array and compares it by identity; a proxy would never match
  let popover = $state.raw<OpenPopover | null>(null);

  function clearAnimationFallback() {
    if (animationFallback === undefined) return;
    clearTimeout(animationFallback);
    animationFallback = undefined;
  }

  function cancelRevealAnimations() {
    for (const animation of revealAnimations) animation.cancel();
    revealAnimations = [];
  }

  function cancelHideAnimations() {
    for (const animation of hideAnimations) animation.cancel();
    hideAnimations = [];
  }

  /** Clip the surface to the collapsed height and grow it open; slide the mounted rows along. */
  function animateReveal() {
    cancelRevealAnimations();
    if (!surfaceElement || typeof surfaceElement.animate !== 'function') return;
    const surfaceHeight = surfaceElement.getBoundingClientRect().height;
    const inset = Math.max(0, surfaceHeight - collapsedHeight);
    //`fill: both` so the from-state holds from creation (this runs before the phase flip's first
    //paint) and the end-state holds until finishReveal swaps it for the equivalent scroll offset.
    //Without motion (the OS's reduce-motion setting) it plays in no time: the card is open at once,
    //and the phase machine still runs through `finished`, as it does after a played reveal.
    const options = {
      duration: prefersReducedMotion() ? 0 : ANIMATION_DURATION_MS,
      easing: 'ease-out',
      fill: 'both' as const,
    };
    const surfaceAnimation = surfaceElement.animate(
      [
        { clipPath: `inset(0 0 ${inset}px 0 round 0.5rem)` },
        { clipPath: 'inset(0 0 0 0 round 0.5rem)' },
      ],
      options
    );
    revealAnimations = [surfaceAnimation];
    //the page-bounds overlay is positioned in the same scroll-content coordinates as the rows, so
    //it has to make the same journey - left behind, its lines would sit a whole centring shift off
    //the page they bracket for the length of the reveal
    const slidingElements = scrollElement
      ? scrollElement.querySelectorAll('.player-chunks-window, .player-sheet-page-bounds')
      : [];
    for (const element of slidingElements) {
      revealAnimations.push(
        element.animate(
          [
            { transform: `translateY(${revealFromShift}px)` },
            { transform: `translateY(${revealCenterShift}px)` },
          ],
          options
        )
      );
    }
    surfaceAnimation.finished.then(
      //a cancelled animation (fallback fired first, or a re-anchor replaced this one) must not
      //drive the phase machine a second time
      () => {
        if (revealAnimations.includes(surfaceAnimation)) finishReveal();
      },
      () => {}
    );
  }

  type HideLanding = { fromShift: number; toShift: number; endHeight: number };

  /**
   * WHERE THE HIDE LANDS: on the current PAGE, its first row marginTop below the card's top,
   * exactly where the inline card that replaces the expanded one draws it. A clip alone ended on
   * whatever sat at the top of the scroll box - the song's first page on a song too short to
   * scroll, rows half a screen above the playing frame on a centred long one - and the inline
   * swap then snapped to the right page. This is the reveal run backwards: the reveal slides the
   * rows from the page-anchored offset to the centred one, the hide slides them back.
   *
   * Mounts every row the slide passes over, and returns null when there is no page to land on.
   */
  function prepareHide(): HideLanding | null {
    const el = scrollElement;
    const pageLength = playerControlsStore.currentPage.length;
    if (!el || pageLength === 0 || totalRows === 0) return null;
    const { rowHeight, rowGap, marginTop, marginBottom } = virtualMetrics;
    const pitch = rowHeight + rowGap;
    const firstRow = Math.floor(pageIndexOffset / safeColumns);
    const pageRows = Math.floor((pageIndexOffset + pageLength - 1) / safeColumns) - firstRow + 1;
    //from the CURRENT page, not the height measured at open: the run may have flipped onto a
    //shorter last page since, or a resize changed the frame height
    const endHeight = marginTop + pageRows * rowHeight + (pageRows - 1) * rowGap + marginBottom;
    // At scrollTop = firstRow * pitch the page's first row sits where the inline card has it (the
    // offset the reveal opens from); the rows' translate makes up the difference from here.
    const pageTop = firstRow * pitch;
    const viewportHeight = el.clientHeight;
    let scrollTop = el.scrollTop;
    let fromShift = 0;
    // Scrolled away from the page by more than a screen, the slide would sweep rows that are not
    // mounted (and a whole song of them, in 150ms). Jump onto the page instead; only the clip moves.
    if (Math.abs(scrollTop - pageTop) > viewportHeight) {
      el.scrollTop = clampScrollTop(pageTop, viewportHeight);
      //read back: the browser snaps the write to its scroll granularity (319 for 318.6)
      scrollTop = el.scrollTop;
      //near the song's tail the scroll range stops short of the page; the translate carries the rest
      fromShift = scrollTop - pageTop;
    }
    const rangeTop = Math.min(scrollTop, pageTop);
    const rangeBottom = Math.max(scrollTop + viewportHeight, pageTop + endHeight);
    setVirtualRange(rangeTop, rangeBottom - rangeTop);
    return { fromShift, toShift: scrollTop - pageTop, endHeight };
  }

  /**
   * The reverse of the reveal: the clip closes onto the current page while the rows slide that
   * page into the inline card's place. Both hold their end state until finishCollapse swaps the
   * inline layout in, which then shows the same page on the same pixels.
   */
  function animateHide() {
    cancelHideAnimations();
    if (!surfaceElement || typeof surfaceElement.animate !== 'function') return;
    const surfaceHeight = surfaceElement.getBoundingClientRect().height;
    const landing = prepareHide();
    const inset = Math.max(0, surfaceHeight - (landing?.endHeight ?? collapsedHeight));
    //the reveal's reduced-motion rule, for the same reason
    const options = {
      duration: prefersReducedMotion() ? 0 : ANIMATION_DURATION_MS,
      easing: 'ease-in',
      fill: 'both' as const,
    };
    const animation = surfaceElement.animate(
      [
        { clipPath: 'inset(0 0 0 0 round 0.5rem)' },
        { clipPath: `inset(0 0 ${inset}px 0 round 0.5rem)` },
      ],
      options
    );
    hideAnimations = [animation];
    if (landing && scrollElement) {
      //the same pair the reveal slides, for the same reason: the page-bounds overlay lives in the
      //rows' scroll coordinates and would otherwise be left a whole slide off its page
      const slidingElements = scrollElement.querySelectorAll(
        '.player-chunks-window, .player-sheet-page-bounds'
      );
      for (const element of slidingElements) {
        hideAnimations.push(
          element.animate(
            [
              { transform: `translateY(${landing.fromShift}px)` },
              { transform: `translateY(${landing.toShift}px)` },
            ],
            options
          )
        );
      }
    }
    animation.finished.then(
      () => {
        if (hideAnimations.includes(animation)) finishCollapse();
      },
      () => {}
    );
  }

  function scheduleAnimationFallback(animation: 'reveal' | 'hide') {
    clearAnimationFallback();
    animationFallback = setTimeout(() => {
      animationFallback = undefined;
      if (animation === 'reveal') finishReveal();
      else finishCollapse();
    }, ANIMATION_FALLBACK_MS);
  }

  onDestroy(clearAnimationFallback);

  const pages = $derived(playerControlsStore.pagesState.pages);
  //$derived.by, not $derived: the plain form checks inline, where TS has flow-narrowed the just
  //initialized `let` to 'closed' and rejects the comparison as overlap-free
  const isFullscreen = $derived.by(() => fullscreenPhase === 'open');

  // Back and Escape close the expanded sheet the person opened.
  const surface = closesOnBack(
    'player.sheet-fullscreen',
    () => isFullscreen,
    () => collapseFullscreen()
  );
  //while closing, the card still shows the full-song virtual surface - the shrink clips over the
  //content the user was scrolling, sliding the current page into place, instead of snapping to
  //one page mid-flight
  const showsAllFrames = $derived(fullscreenPhase !== 'closed');
  // The card STAYS MOUNTED through a fullscreen run transition: every restart empties the pages
  // for a moment (stopSong clears, the mode repopulates), and unmounting on that made "Go to here"
  // from inside the expanded view close and reopen it, replaying the grow animation. A real stop
  // is told apart from the transient by the event type - and the phase reset below ends the
  // fullscreen itself on that path.
  const cardVisible = $derived(
    pages.length > 0 || (fullscreenPhase !== 'closed' && playerStore.eventType !== 'stop')
  );

  // The fullscreen is DROPPED on a real STOP, not merely ignored while the sheet is missing. This
  // component is gated on the setting, not on the run, so it outlives every stop: a phase left
  // standing would hand the next SELECTED song a card that is already expanded, with a stale
  // collapsed height to animate from. Snapped straight to closed - there is nothing left on screen
  // worth animating a collapse over.
  let centeredPages: Chunk[][] | null = null;
  $effect(() => {
    if (playerStore.eventType === 'stop') {
      clearAnimationFallback();
      cancelRevealAnimations();
      cancelHideAnimations();
      fullscreenPhase = 'closed';
      hasCenteredThisOpen = false;
      collapseAfterReveal = false;
      revealFromShift = 0;
      revealCenterShift = 0;
      revealFinalScrollTop = 0;
      resizeRevision++;
      centeredPages = null;
      heldScrollTop = null;
      virtualRange = { startRow: 0, endRow: 1 };
      popover = null;
    }
  });

  /**
   * WHERE THE EXPANDED VIEW WAS WHEN A SECTION EDIT COMMITTED, in scroll offset. A Section edit
   * from a frame restarts the run at the Section's START, and re-centring on that run's current
   * frame would scroll the user away from the frame they just marked - "Section ends here" on the
   * song's tail jumped the view back to the beginning. The edit holds the view exactly where it
   * was instead: the sheet is the whole song and the chunking is identical across the restart, so
   * the same offset shows the same rows. Consumed once, by the next page set (see below).
   */
  let heldScrollTop: number | null = null;

  /** Hold the expanded view in place across the restart a Section edit is about to trigger. */
  function holdViewInPlace() {
    heldScrollTop = fullscreenPhase === 'open' && scrollElement ? scrollElement.scrollTop : null;
  }

  // A NEW page set arriving while fullscreen stands (a loop repeat, a speed change, a seek) keeps
  // the view open and re-centres it on that run's current frame: the run transition emptied and
  // refilled the scroll content, so "leave the scroll alone" - the rule while a run plays - has
  // no position to preserve here. Identity-tracked so an unrelated rerun cannot re-centre a view
  // the user has already scrolled. A held offset (a Section edit made from a frame) overrides
  // that: there the user's position IS worth preserving, and it is what they were looking at.
  $effect(() => {
    if (fullscreenPhase !== 'open' || pages.length === 0 || centeredPages === pages) return;
    const pageSet = pages;
    centeredPages = pageSet;
    //consumed whatever happens next: a held offset belongs to the restart it was captured for.
    //Ignored mid-reveal - the reveal owns the scroll until its hand-off, and no popover can be
    //clicked during it anyway.
    const heldTop = hasCenteredThisOpen ? heldScrollTop : null;
    heldScrollTop = null;
    const finalViewportHeight = scrollElement?.clientHeight || expandedViewportEstimate();
    let revealScrollTop = 0;
    if (heldTop === null) {
      revealScrollTop = prepareVirtualWindowForCurrentFrame(finalViewportHeight);
    } else {
      //mount the rows the held offset shows before the tick, so the restore below never lands on
      //a band that was seeded around the run's frame instead
      setVirtualRange(heldTop, Math.max(virtualMetrics.rowHeight, finalViewportHeight));
    }
    tick().then(() => {
      if (fullscreenPhase !== 'open' || pages !== pageSet || centeredPages !== pageSet) return;
      if (heldTop !== null) {
        //the emptied-and-refilled content collapsed the scroll range for a frame, so the box's own
        //scrollTop is gone by now - write the captured one back, clamped to the fresh geometry
        if (scrollElement) {
          scrollElement.scrollTop = clampScrollTop(heldTop, scrollElement.clientHeight);
        }
      } else if (hasCenteredThisOpen) {
        centerOnCurrentFrame();
      } else {
        if (scrollElement) scrollElement.scrollTop = revealScrollTop;
        //the running reveal's keyframes captured the PREVIOUS page set's shifts; re-anchor it on
        //the fresh values or the animationend hand-off would jump by their difference
        animateReveal();
      }
      updateScrollThumb();
    });
  });
  const allChunks = $derived(pages.flat());
  const safeColumns = $derived(Math.max(1, columns));
  const totalRows = $derived(Math.ceil(allChunks.length / safeColumns));
  const mountedStartRow = $derived(Math.min(totalRows, virtualRange.startRow));
  const mountedEndRow = $derived(
    Math.max(mountedStartRow, Math.min(totalRows, virtualRange.endRow))
  );
  const virtualStartIndex = $derived(Math.min(allChunks.length, mountedStartRow * safeColumns));
  const virtualEndIndex = $derived(Math.min(allChunks.length, mountedEndRow * safeColumns));
  const virtualChunks = $derived(allChunks.slice(virtualStartIndex, virtualEndIndex));
  const virtualLayout = $derived.by(() => {
    if (!showsAllFrames) return undefined;
    const pitch = virtualMetrics.rowHeight + virtualMetrics.rowGap;
    return {
      paddingTop: mountedStartRow * pitch,
      paddingBottom: Math.max(0, totalRows - mountedEndRow) * pitch,
    };
  });
  const pageIndexOffset = $derived.by(() => {
    let offset = 0;
    for (let i = 0; i < playerControlsStore.currentPageIndex; i++) offset += pages[i].length;
    return offset;
  });
  const visibleChunks = $derived(showsAllFrames ? virtualChunks : playerControlsStore.currentPage);
  const indexOffset = $derived(showsAllFrames ? virtualStartIndex : pageIndexOffset);

  /**
   * WHERE THE COLLAPSED CARD'S WINDOW IS, drawn into the expanded one as two full-width rules.
   * Expanded, the sheet is the whole song and there is nothing on screen to say which slice of it
   * the user will be left looking at when they close the card again - so the slice says so itself.
   * It is the CURRENT PAGE, exactly what `visibleChunks` falls back to when `showsAllFrames` goes
   * false, and it moves with the run: a page flip re-draws the pair around the new page.
   *
   * Offsets are in the scroll content's own coordinates (the same space `centeredScrollTop` and
   * the virtual spacers are computed in), and page size is a whole number of rows
   * (`visualSheetSize` = columns x rows), so both rules land in a grid gutter rather than across
   * a frame. Half a row-gap out from the page's own edges keeps them clear of the Section
   * brackets, which overhang their frames by 0.25rem.
   */
  const collapsedPageBounds = $derived.by(() => {
    if (!showsAllFrames) return null;
    const pageLength = playerControlsStore.currentPage.length;
    if (pageLength === 0 || totalRows === 0) return null;
    const pitch = virtualMetrics.rowHeight + virtualMetrics.rowGap;
    const firstRow = Math.floor(pageIndexOffset / safeColumns);
    const lastRow = Math.floor((pageIndexOffset + pageLength - 1) / safeColumns);
    return {
      top: virtualMetrics.marginTop + firstRow * pitch - virtualMetrics.rowGap / 2,
      bottom:
        virtualMetrics.marginTop +
        lastRow * pitch +
        virtualMetrics.rowHeight +
        virtualMetrics.rowGap / 2,
    };
  });

  /**
   * The two frames the Section's markers go on: the first and the last frame its note range
   * touches. Deriving both bounds from the same intersection test is what keeps the brackets and
   * the dimming from disagreeing - the markers always enclose exactly the undimmed run, however
   * many absolute indices the mode's playability filter left with no frame of their own.
   */
  const sectionFrames = $derived(playerControlsStore.sectionFrames);

  /**
   * An open popover is anchored to a frame ELEMENT, and the frames are keyed by position: a page
   * flip under the inline card leaves that anchor showing a different chunk, and a new run or a
   * fullscreen toggle replaces the element outright. Rather than closing it from an effect, the
   * open state carries what it was opened against and simply stops matching. Fullscreen addresses
   * frames in whole-song space, so a page flip there moves nothing and is not a reason to close;
   * scrolling the anchor outside the mounted row window explicitly clears it below.
   */
  const activePopover = $derived.by(() => {
    if (!popover || popover.pages !== pages || popover.fullscreen !== isFullscreen) return null;
    if (!isFullscreen && popover.pageIndex !== playerControlsStore.currentPageIndex) return null;
    if (isFullscreen && (popover.index < virtualStartIndex || popover.index >= virtualEndIndex))
      return null;
    return popover;
  });

  function toggleFramePopover(element: HTMLElement, chunk: Chunk, index: number) {
    popover =
      activePopover?.index === index
        ? null
        : {
            element,
            chunk,
            index,
            pages,
            pageIndex: playerControlsStore.currentPageIndex,
            fullscreen: isFullscreen,
          };
  }

  function withPopoverChunk(action: (chunk: Chunk) => void) {
    const chunk = activePopover?.chunk;
    popover = null;
    if (chunk) action(chunk);
  }

  /**
   * A Section edit made from a frame: apply it, then commit it - and leave the expanded view on
   * the frame that was clicked, not on the restarted run's first frame. Capturing BEFORE the
   * commit, because the restart it triggers is what replaces the page set the hold is read against.
   */
  function commitSectionEdit(apply: (chunk: Chunk) => void) {
    withPopoverChunk((chunk) => {
      apply(chunk);
      holdViewInPlace();
      onSectionChange();
    });
  }

  function setSectionStart() {
    commitSectionEdit((chunk) => playerControlsStore.setSectionStart(chunk.firstNoteIndex));
  }

  function setSectionEnd() {
    //the frame is INCLUDED: `end` is exclusive, so it lands one past the frame's last note
    commitSectionEdit((chunk) => playerControlsStore.setSectionEnd(chunk.lastNoteIndex + 1));
  }

  function removeSectionStart() {
    commitSectionEdit(() => playerControlsStore.setSectionStart(0));
  }

  function removeSectionEnd() {
    commitSectionEdit(() => playerControlsStore.setSectionEnd(playerControlsStore.size));
  }

  function goToFrame() {
    withPopoverChunk((chunk) => onSeek(chunk.firstNoteIndex));
  }

  function cssPixels(value: string, fallback: number, element: HTMLElement) {
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed)) return fallback;
    if (value.endsWith('rem')) {
      const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      return parsed * (Number.isFinite(rootSize) ? rootSize : 16);
    }
    if (value.endsWith('em')) {
      const fontSize = Number.parseFloat(getComputedStyle(element).fontSize);
      return parsed * (Number.isFinite(fontSize) ? fontSize : 16);
    }
    return parsed;
  }

  /**
   * Every frame has the same responsive aspect and every grid row therefore has one pitch. Read it
   * from the already-mounted inline page BEFORE opening; fullscreen can then represent the other
   * hundreds of rows with padding instead of creating their DOM.
   */
  function measureVirtualMetrics() {
    const grid = scrollElement?.querySelector<HTMLElement>('.player-chunks-page');
    const frame = grid?.querySelector<HTMLElement>('.player-sheet-frame');
    if (!grid || !frame) return;
    const styles = getComputedStyle(grid);
    const rectHeight = frame.getBoundingClientRect().height;
    const measuredHeight = rectHeight > 0 ? rectHeight : frame.offsetHeight;
    virtualMetrics = {
      rowHeight: measuredHeight > 0 ? measuredHeight : virtualMetrics.rowHeight,
      rowGap: cssPixels(styles.rowGap, virtualMetrics.rowGap, grid),
      marginTop: cssPixels(styles.marginTop, virtualMetrics.marginTop, grid),
      marginBottom: cssPixels(styles.marginBottom, virtualMetrics.marginBottom, grid),
    };
  }

  function virtualContentHeight() {
    if (totalRows === 0) return 0;
    return (
      virtualMetrics.marginTop +
      virtualMetrics.marginBottom +
      totalRows * virtualMetrics.rowHeight +
      (totalRows - 1) * virtualMetrics.rowGap
    );
  }

  function clampScrollTop(scrollTop: number, viewportHeight: number) {
    return Math.max(0, Math.min(scrollTop, virtualContentHeight() - viewportHeight));
  }

  function centeredScrollTop(index: number, viewportHeight: number) {
    const row = Math.floor(index / safeColumns);
    const pitch = virtualMetrics.rowHeight + virtualMetrics.rowGap;
    const rowCenter = virtualMetrics.marginTop + row * pitch + virtualMetrics.rowHeight / 2;
    return clampScrollTop(rowCenter - viewportHeight / 2, viewportHeight);
  }

  function rangeAtScrollTop(scrollTop: number, viewportHeight: number): VirtualRange {
    if (totalRows === 0) return { startRow: 0, endRow: 0 };
    const pitch = Math.max(1, virtualMetrics.rowHeight + virtualMetrics.rowGap);
    const visibleHeight = Math.max(virtualMetrics.rowHeight, viewportHeight);
    const firstVisibleRow = Math.min(
      totalRows - 1,
      Math.floor(Math.max(0, scrollTop - virtualMetrics.marginTop) / pitch)
    );
    const lastVisibleRow = Math.min(
      totalRows - 1,
      Math.floor(Math.max(0, scrollTop + visibleHeight - virtualMetrics.marginTop) / pitch)
    );
    return {
      startRow: Math.max(0, firstVisibleRow - VIRTUAL_OVERSCAN_ROWS),
      endRow: Math.min(totalRows, lastVisibleRow + 1 + VIRTUAL_OVERSCAN_ROWS),
    };
  }

  function setVirtualRange(scrollTop: number, viewportHeight: number) {
    const next = rangeAtScrollTop(scrollTop, viewportHeight);
    if (next.startRow === virtualRange.startRow && next.endRow === virtualRange.endRow) return;
    const startIndex = next.startRow * safeColumns;
    const endIndex = Math.min(allChunks.length, next.endRow * safeColumns);
    // IntersectionObserver normally dismisses this too, but a jump can unmount the anchor before
    // its callback. Never leave a popover holding a detached, later-revivable element.
    if (popover?.fullscreen && (popover.index < startIndex || popover.index >= endIndex))
      popover = null;
    virtualRange = next;
  }

  function expandedViewportEstimate() {
    const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const cardInset = (Number.isFinite(rootSize) ? rootSize : 16) * 1.6;
    return Math.max(virtualMetrics.rowHeight, window.innerHeight - cardInset);
  }

  /**
   * THE REVEAL OPENS IN PLACE (anchorToPage): the initial scroll offset is the one that puts the
   * current PAGE's rows at exactly the viewport positions the inline card just showed them at, so
   * the first animation frame is pixel-identical to what was on screen - centring the current
   * frame in the collapsed window instead made every frame jump by up to a row-pitch the instant
   * the animation began. The translate then glides everything to the final centred position.
   * After the reveal (a page set replaced mid-fullscreen), there is no inline picture to match,
   * so the window is centred outright and the translate degenerates to zero.
   */
  function prepareVirtualWindowForCurrentFrame(
    finalViewportHeight = expandedViewportEstimate(),
    anchorToPage = !hasCenteredThisOpen
  ) {
    const index = playerControlsStore.currentGlobalChunkIndex;
    if (index < 0) {
      revealFromShift = 0;
      revealCenterShift = 0;
      revealFinalScrollTop = 0;
      return 0;
    }
    const finalHeight = Math.max(virtualMetrics.rowHeight, finalViewportHeight);
    const finalScrollTop = centeredScrollTop(index, finalHeight);
    // The page's first row sits marginTop below the card's top inline; at scrollTop = row * pitch
    // it sits there again, so every row of the page keeps its exact position.
    const pitch = virtualMetrics.rowHeight + virtualMetrics.rowGap;
    const desired = anchorToPage
      ? Math.floor(pageIndexOffset / safeColumns) * pitch
      : finalScrollTop;
    // scrollTop cannot exceed the scroll range; the shortfall rides the translate's start instead
    // (revealFromShift), so a tail page still opens in place.
    const clamped = clampScrollTop(desired, finalHeight);
    revealFinalScrollTop = finalScrollTop;
    revealFromShift = clamped - desired;
    revealCenterShift = clamped - finalScrollTop;
    // The surface has its final layout size from the first animation frame and is progressively
    // revealed. Seed enough rows for that whole size so the clip never uncovers an empty spacer,
    // and pre-mount what the final centred position needs too: animationend can then change only
    // scrollTop and remove surplus rows; it never has to create another band during hand-off.
    const rangeHeight = Math.max(expandedViewportEstimate(), finalHeight);
    const rangeTop = Math.min(desired, finalScrollTop);
    const rangeBottom = Math.max(desired + rangeHeight, finalScrollTop + rangeHeight);
    setVirtualRange(rangeTop, rangeBottom - rangeTop);
    return clamped;
  }

  function centerOnCurrentFrame(
    viewportHeight = scrollElement?.clientHeight || expandedViewportEstimate(),
    rangeViewportHeight = scrollElement?.clientHeight || viewportHeight
  ) {
    const index = playerControlsStore.currentGlobalChunkIndex;
    if (index < 0 || !scrollElement) return;
    const height = Math.max(virtualMetrics.rowHeight, viewportHeight);
    const scrollTop = centeredScrollTop(index, height);
    setVirtualRange(scrollTop, Math.max(height, rangeViewportHeight));
    scrollElement.scrollTop = scrollTop;
  }

  /**
   * The overlay scroll THUMB: an indicator of how far into the song the expanded view sits, not a
   * control (pointer-events: none, not draggable). The native scrollbar stays hidden because a
   * classic one takes its width out of the content box - the expanded frames rendered narrower
   * than the same frames inline, a layout shift the expansion exists to avoid. Updated from the
   * box's own scroll events (programmatic scrollTop writes fire those too) plus the explicit
   * calls at the moments the box RESIZES without scrolling: open, animation end, window resize.
   */
  let scrollThumb = $state({ top: 0, height: 0, visible: false });

  function updateScrollThumb() {
    const el = scrollElement;
    if (!el || fullscreenPhase !== 'open') {
      scrollThumb = { top: 0, height: 0, visible: false };
      return;
    }
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= clientHeight) {
      scrollThumb = { top: 0, height: 0, visible: false };
      return;
    }
    const height = Math.max(24, (clientHeight / scrollHeight) * clientHeight);
    //the travel is shortened by what the minimum height added, or the thumb overshoots the box
    const travel = clientHeight - height;
    const progress = scrollTop / (scrollHeight - clientHeight);
    scrollThumb = { top: el.offsetTop + progress * travel, height, visible: true };
  }

  function handleSheetScroll() {
    // The first programmatic scroll fires a native event. Until reveal ends, keep the deliberately
    // larger union band that already covers both initial and final centring positions; shrinking
    // it here would make animationend remount the missing upper rows at the hand-off. The hide
    // owns its band the same way (prepareHide's own scrollTop write lands here too).
    if (fullscreenPhase === 'open' && scrollElement && hasCenteredThisOpen) {
      setVirtualRange(scrollElement.scrollTop, scrollElement.clientHeight);
    }
    updateScrollThumb();
  }

  async function handleWindowResize() {
    const el = scrollElement;
    if (fullscreenPhase !== 'open' || !el) {
      updateScrollThumb();
      return;
    }
    const revision = ++resizeRevision;
    // Preserve the logical row under the viewport centre while responsive width changes alter the
    // frame aspect's pixel height. Keeping raw scrollTop would drift to a different chunk.
    const oldPitch = Math.max(1, virtualMetrics.rowHeight + virtualMetrics.rowGap);
    const anchorRow = (el.scrollTop + el.clientHeight / 2 - virtualMetrics.marginTop) / oldPitch;
    await tick();
    if (revision !== resizeRevision || fullscreenPhase !== 'open' || !scrollElement) return;
    measureVirtualMetrics();
    const newPitch = virtualMetrics.rowHeight + virtualMetrics.rowGap;
    const nextScrollTop = clampScrollTop(
      virtualMetrics.marginTop + anchorRow * newPitch - scrollElement.clientHeight / 2,
      scrollElement.clientHeight
    );
    setVirtualRange(nextScrollTop, scrollElement.clientHeight);
    // Spacer padding is reactive. Let it establish the new scrollHeight before assigning a larger
    // scrollTop, or the browser can clamp that write against the previous, shorter geometry.
    await tick();
    if (revision !== resizeRevision || fullscreenPhase !== 'open' || !scrollElement) return;
    scrollElement.scrollTop = nextScrollTop;
    updateScrollThumb();
  }

  async function openFullscreen() {
    //guarded on closed: mid-collapse the card's height is whatever the animation reached, and
    //measuring THAT as the collapsed height would seed the next open with a moving target
    if (fullscreenPhase !== 'closed') return;
    //measured BEFORE the phase flips: it is where the growth animation starts from, and where the
    //collapse animation returns to
    // clientHeight is integer-rounded. The responsive frame grid commonly gives the closed surface
    // a fractional height, and losing that fraction makes both clip endpoints visibly undershoot.
    const paintedHeight = surfaceElement?.getBoundingClientRect().height ?? 0;
    collapsedHeight =
      Number.isFinite(paintedHeight) && paintedHeight > 0
        ? paintedHeight
        : (cardElement?.clientHeight ?? 0);
    measureVirtualMetrics();
    //before the prepare call: anchorToPage defaults on this flag, and a previous open completed
    //with it true - the reveal must anchor to the page again, not re-centre
    hasCenteredThisOpen = false;
    prepareVirtualWindowForCurrentFrame(expandedViewportEstimate());
    collapseAfterReveal = false;
    //an edit whose restart landed after the view was collapsed left its offset behind; a fresh
    //open must never restore it over the page this reveal is anchoring to
    heldScrollTop = null;
    centeredPages = pages;
    popover = null;
    fullscreenPhase = 'open';
    resizeRevision++;
    scheduleAnimationFallback('reveal');
    await tick();
    if (fullscreenPhase !== 'open') return;
    // `100vh` and `innerHeight` are not guaranteed to match on mobile. Now that final geometry is
    // measurable, enlarge the seeded band if needed and flush it before the first paint.
    const finalViewportHeight = scrollElement?.clientHeight || expandedViewportEstimate();
    const initialScrollTop = prepareVirtualWindowForCurrentFrame(finalViewportHeight);
    await tick();
    if (fullscreenPhase !== 'open') return;
    if (scrollElement) scrollElement.scrollTop = initialScrollTop;
    //still inside the click's task: the animation's from-state (fill both) is committed with the
    //same paint that first shows the expanded layout, so an unclipped card is never painted
    animateReveal();
    updateScrollThumb();
  }

  function collapseFullscreen() {
    if (fullscreenPhase !== 'open') return;
    popover = null;
    // Replacing the in-progress reveal keyframe with a hide keyframe would jump to the latter's
    // fully-open `from` frame. Queue the reversal for the reveal's end instead (at most 150ms).
    if (!hasCenteredThisOpen) {
      collapseAfterReveal = true;
      return;
    }
    startClosing();
  }

  function startClosing() {
    if (fullscreenPhase !== 'open') return;
    fullscreenPhase = 'closing';
    resizeRevision++;
    scheduleAnimationFallback('hide');
    animateHide();
    //the indicator leaves with the interactive view, not 150ms after it
    updateScrollThumb();
  }

  function finishCollapse() {
    if (fullscreenPhase !== 'closing') return;
    clearAnimationFallback();
    //cancelled in the same task as the phase flip: the held end clip and slide and the inline
    //layout that replaces them land in one paint
    cancelHideAnimations();
    fullscreenPhase = 'closed';
    revealFromShift = 0;
    revealCenterShift = 0;
    revealFinalScrollTop = 0;
    resizeRevision++;
    virtualRange = { startRow: 0, endRow: 1 };
    tick().then(() => {
      if (fullscreenPhase === 'closed' && scrollElement) scrollElement.scrollTop = 0;
    });
  }

  function finishReveal() {
    if (!isFullscreen || hasCenteredThisOpen) return;
    clearAnimationFallback();
    if (scrollElement) {
      const viewportHeight = scrollElement.clientHeight || expandedViewportEstimate();
      // The mounted-row wrapper has just finished moving by `initial - final`. Moving scrollTop by
      // that same delta while the transform drops away makes the hand-off pixel-continuous.
      setVirtualRange(revealFinalScrollTop, viewportHeight);
      scrollElement.scrollTop = revealFinalScrollTop;
    }
    // Cancelling the reveal drops its held transform in the same task, after the equivalent
    // scroll offset above has taken its place - the hand-off stays pixel-continuous.
    cancelRevealAnimations();
    hasCenteredThisOpen = true;
    if (collapseAfterReveal) {
      collapseAfterReveal = false;
      startClosing();
      return;
    }
    updateScrollThumb();
  }

  function handleWindowPointerDown(e: PointerEvent) {
    if (fullscreenPhase !== 'open') return;
    const target = e.target as Element | null;
    if (!target || cardElement?.contains(target)) return;
    //the frame popover is a SIBLING of the card (the containing-block trap) - a press on one of
    //its items belongs to this surface, and "Go to here" must not also collapse the view
    if (target.closest?.('.frame-popover')) return;
    //...and so does a press on the transport that is MEANT to be used while reading the expanded
    //sheet (user, 2026-12-08): play/pause and the Section slider. Each carries `keeps-sheet-open`.
    if (target.closest?.('.keeps-sheet-open')) return;
    surface.closing('backdrop');
    collapseFullscreen();
  }
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onresize={handleWindowResize} />

{#snippet expandIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z"
    /></svg
  >
{/snippet}

{#snippet collapseIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c-17.7 0-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z"
    /></svg
  >
{/snippet}

{#if cardVisible}
  <div
    bind:this={cardElement}
    class={[
      'player-sheet-card',
      isFullscreen && 'player-sheet-card-expanded',
      isFullscreen && !hasCenteredThisOpen && 'player-sheet-card-revealing',
      fullscreenPhase === 'closing' && 'player-sheet-card-closing',
    ]}
    style={`--sheet-animation-duration:${ANIMATION_DURATION_MS}ms;${
      showsAllFrames
        ? `--sheet-collapsed-height:${collapsedHeight}px;--sheet-reveal-from:${revealFromShift}px;--sheet-center-shift:${revealCenterShift}px`
        : ''
    }`}
  >
    <!-- The reveal/hide clips are Web Animations created in the script (see animateReveal); the
         style vars above are the same values, kept for tests and debugging. -->
    <div class="player-sheet-surface" bind:this={surfaceElement}>
      <div class="player-sheet-scroll" bind:this={scrollElement} onscroll={handleSheetScroll}>
        {#if collapsedPageBounds}
          <!-- Deliberately INSIDE the scroll box, unlike the thumb below: these two mark a place in
               the song, so they belong to the scroll layer and must ride away with the content. -->
          <div class="player-sheet-page-bounds" aria-hidden="true">
            <div class="player-sheet-page-bound" style="top:{collapsedPageBounds.top}px"></div>
            <div class="player-sheet-page-bound" style="top:{collapsedPageBounds.bottom}px"></div>
          </div>
        {/if}
        <PlayerPagesRenderer
          chunks={visibleChunks}
          {columns}
          {indexOffset}
          {virtualLayout}
          sectionFirstIndex={sectionFrames.first}
          sectionLastIndex={sectionFrames.last}
          openFrameIndex={activePopover?.index ?? -1}
          onFrameSelect={toggleFramePopover}
        />
      </div>
      {#if scrollThumb.visible}
        <!-- A sibling of the scroll box, not a child: an absolutely-positioned descendant of a
             scrolling box lives in its scroll layer and would ride away with the content. -->
        <div
          class="player-sheet-scroll-thumb"
          style="top:{scrollThumb.top}px;height:{scrollThumb.height}px"
        ></div>
      {/if}
    </div>
    <!-- Outside the card's own box on purpose: anywhere inside it would sit on top of a frame. -->
    <div class="player-sheet-expand">
      <IconButton
        size="1.7rem"
        onclick={isFullscreen ? collapseFullscreen : openFullscreen}
        tooltip={isFullscreen ? t('player:collapse_sheet') : t('player:expand_sheet')}
        tooltipPosition="left"
        ariaLabel={isFullscreen ? t('player:collapse_sheet') : t('player:expand_sheet')}
      >
        {#if isFullscreen}
          {@render collapseIcon()}
        {:else}
          {@render expandIcon()}
        {/if}
      </IconButton>
    </div>
  </div>
{/if}

{#if activePopover}
  <PlayerFramePopover
    anchor={activePopover.element}
    isSectionStart={activePopover.index === sectionFrames.first}
    isSectionEnd={activePopover.index === sectionFrames.last}
    canRemoveSectionStart={playerControlsStore.position > 0}
    canRemoveSectionEnd={playerControlsStore.end < playerControlsStore.size}
    onSectionStart={setSectionStart}
    onSectionEnd={setSectionEnd}
    onRemoveSectionStart={removeSectionStart}
    onRemoveSectionEnd={removeSectionEnd}
    onGoTo={goToFrame}
    onClose={() => (popover = null)}
  />
{/if}

<style>
  /* Same containing block (body, i.e. the viewport - every ancestor is static) and the same static
     horizontal position as the bare grid this replaced, so the card lands where the frames used to
     and `.app { justify-content: center }` keeps centring it. */
  .player-sheet-card {
    position: absolute;
    top: 0.4rem;
    width: 65vw;
    max-width: 45rem;
    margin-left: auto;
    margin-right: auto;
    /* Expanded, this shell already has its final height while only part of its surface is painted.
       Let clicks in the still-clipped transparent area reach what is visibly underneath. */
    pointer-events: none;
  }

  .player-sheet-surface {
    position: relative;
    display: flow-root;
    border-radius: 0.7rem;
    background-color: color-mix(in srgb, var(--background-layer-15) 50%, transparent);
    transition: background-color var(--sheet-animation-duration);
    pointer-events: auto;
  }

  /* The card's inset lives on the GRID as margin, never on the card as padding: expanded, the
     scroll box clips at its own padding edge, and the Section brackets overhang their frames - as
     padding that overhang sat outside the scrollable content and was cut off. Both views are
     unchanged otherwise: the card establishes a block formatting context (absolute), so the
     margin is contained by its height exactly as the padding was. */
  .player-sheet-scroll :global(.player-chunks-page) {
    margin: 0.4rem;
  }

  @media only screen and (max-width: 920px) {
    .player-sheet-card {
      width: 55vw;
    }
  }

  .player-sheet-scroll {
    /* Keep the virtual grid in a stable, local scroll-layer containing block. */
    position: relative;
  }

  /* Final geometry is installed immediately: width, inset, column count and frame size are all
     untouched, which lets the user find the frame they were looking at. The visual surface is
     revealed below without changing layout on every animation frame. Above the keyboard (10), the
     hold ring (11) and the menu column (11); below Home (100), the logger and prompts. */
  .player-sheet-card-expanded,
  .player-sheet-card-closing {
    height: calc(100vh - 1.6rem);
    z-index: 40;
  }

  /* The blur is the glass's, so off the default theme there is none (App.css's GLASS TOKENS).
     delayBackdrop (Utility.scss) runs without `forwards` and so ends on it. */
  .player-sheet-card-expanded .player-sheet-surface {
    background-color: color-mix(in srgb, var(--background-layer-15) 80%, transparent);
    -webkit-backdrop-filter: var(--glass-filter, blur(4px));
    backdrop-filter: var(--glass-filter, blur(4px));
    animation: delayBackdrop calc(var(--sheet-animation-duration) * 1.2);
  }

  .player-sheet-card-expanded .player-sheet-surface,
  .player-sheet-card-closing .player-sheet-surface {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  /* NO reveal/hide keyframes here, deliberately: the clip and row-slide animations are Web
     Animations with concrete pixel values (animateReveal/animateHide in the script). As CSS
     keyframes they read var(--sheet-collapsed-height), and Chrome's compositor resolved that
     var's 8rem fallback at the animation's edges - the card clipped visibly short for a few
     frames at every reveal start and hide end. Do not move them back into CSS keyframes. */

  /* The NATIVE scrollbar stays hidden: a classic one takes its width out of the content box, so
     the expanded frames rendered narrower than the same frames inline - a layout shift on every
     open. The overlay thumb below is the scroll indicator instead. */
  .player-sheet-card-expanded .player-sheet-scroll,
  .player-sheet-card-closing .player-sheet-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: none;
  }

  /* The hide slides the rows by an amount fixed at its start from the scroll offset; a wheel or a
     touch fling in those 150ms would move the rows out from under it. Hidden, not visible: still a
     scroll container, so the offset the slide was computed from is kept. */
  .player-sheet-card-closing .player-sheet-scroll {
    overflow-y: hidden;
  }

  .player-sheet-card-expanded .player-sheet-scroll::-webkit-scrollbar,
  .player-sheet-card-closing .player-sheet-scroll::-webkit-scrollbar {
    display: none;
  }

  /* The collapsed card's window, marked out in the expanded one. Zero-height wrapper so the two
     rules are positioned in the scroll content's coordinates without adding to its height, and
     dashed rather than solid so they stay clearly distinct from the Section's solid brackets. */
  .player-sheet-page-bounds {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 0;
    pointer-events: none;
    z-index: 2;
  }

  .player-sheet-page-bound {
    position: absolute;
    left: 0;
    right: 0;
    /* centred ON the offset rather than hanging below it, so the pair encloses the page evenly */
    transform: translateY(-50%);
    /* 0.15rem, not 0.12: Chrome floors a border width to whole pixels, and 0.12rem lands on 1px */
    border-top: 0.15rem dashed var(--accent);
    opacity: 0.7;
  }

  /* Indicator only, never a control: it overlays the frames' right edge without taking layout
     space, and pointer-events stay off so it cannot swallow a frame's own click. */
  .player-sheet-scroll-thumb {
    position: absolute;
    right: 0.05rem;
    width: 0.3rem;
    border-radius: 1rem;
    background-color: var(--accent);
    opacity: 0.8;
    pointer-events: none;
    z-index: 1;
  }

  .player-sheet-expand {
    position: absolute;
    top: 0.4rem;
    right: -1.9rem;
    pointer-events: auto;
  }
</style>
