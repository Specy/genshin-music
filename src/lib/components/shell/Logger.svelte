<script lang="ts">
  import type { Component } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { SVGAttributes } from 'svelte/elements';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import IconCircleCheck from '~icons/fa6-solid/circle-check';
  import IconCircleInfo from '~icons/fa6-solid/circle-info';
  import IconCircleXmark from '~icons/fa6-solid/circle-xmark';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import { logger, type ToastAction, type ToastType } from '$stores/LoggerStore.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { t } from '$i18n/binding.svelte';
  import DecoratedCard from '../layout/DecoratedCard.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import { inkScale, type Ink } from '../utility/inkFit';
  import { tapGuard, ToastSwipe } from './toastGestures.svelte';

  // Each toast type's colour (its icon and progress line) and icon. The icons are drawn by their
  // INK (inkFit.ts), so the triangle reads as the circles' size: measured, a circle fills its
  // 512 square and the triangle is 512 wide by 448 tall.
  const COLORS: Record<ToastType, string> = {
    success: 'var(--accent)',
    info: 'var(--accent)',
    warn: 'var(--orange)',
    error: 'var(--red)',
  };
  const CIRCLE: Ink = [1, 1];
  const TRIANGLE: Ink = [1, 0.875];
  /**
   * A heading is drawn without the full stop a short message that says it all may end with, as
   * the `toast` headings are written: "Song link copied." heads its toast as "Song link copied".
   */
  const headingOf = (heading: string) => heading.replace(/[.。]$/u, '');
  const ICONS: Record<ToastType, { icon: Component<SVGAttributes<SVGSVGElement>>; ink: Ink }> = {
    success: { icon: IconCircleCheck, ink: CIRCLE },
    info: { icon: IconCircleInfo, ink: CIRCLE },
    warn: { icon: IconTriangleExclamation, ink: TRIANGLE },
    error: { icon: IconCircleXmark, ink: CIRCLE },
  };

  // A toast's buttons are the App's, coloured by the dialogs' answers' rule (AsyncPrompt.svelte):
  // the main one in the accent, every other one a layer off the card with the text that reads on it.
  const layer = $derived(ThemeProvider.layer('primary', 0.1));
  const plain = $derived(
    `background-color:${layer.toString()};color:${ThemeProvider.getTextColorFromBackground(layer).toString()}`
  );

  /**
   * A tap on a card closes it, except on its buttons, which act, and on its error code, which it
   * selects (`user-select: all`): that stops the toast's time instead, so the code can be copied.
   */
  function tap(event: MouseEvent, id: number) {
    const target = event.target as Element;
    if (target.closest('button') !== null) return;
    if (target.closest('.logger-code') !== null) logger.hold(id);
    else logger.dismiss(id);
  }

  function press(id: number, action: ToastAction) {
    // A pressed button keeps the focus, and a focused element that is removed sends no focusout:
    // let go of it first, or the stack's focus pause would outlive the card.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    logger.act(id, action);
  }

  /**
   * A mouse or a pen is off the stack only once it has stayed off a moment: cards are of different
   * widths, and going from one to the next can cross a corner of the page between them. A finger
   * is off as soon as it is lifted, which is before its tap's click: a card it closes keeps no
   * place, with no pointer left on the stack to hold still for.
   */
  const OFF_MS = 150;
  let off: ReturnType<typeof setTimeout> | undefined;

  function pointerEnter() {
    clearTimeout(off);
    logger.pause('pointer');
  }

  function pointerLeave(event: PointerEvent) {
    clearTimeout(off);
    if (event.pointerType === 'touch') logger.resume('pointer');
    else off = setTimeout(() => logger.resume('pointer'), OFF_MS);
  }

  function focusOut(event: FocusEvent) {
    const wrapper = event.currentTarget as HTMLElement;
    if (!wrapper.contains(event.relatedTarget as Node | null)) logger.resume('focus');
  }

  /**
   * The cards are not laid out one under the other: each stands at the top of the stack, moved
   * down by the cards above it that are still up. A card that leaves takes no room from then on,
   * so the ones under it glide up as it goes instead of jumping once it is gone, and no card is
   * ever resized or scaled for another to move; one that keeps its place (the store's
   * `keepsPlace`) holds it, empty, so that nothing moves under the pointer. Each slot's height,
   * the gap under it included.
   */
  const heights = new SvelteMap<number, number>();
  /** The slots that glide to a new place: each from its second frame (`measured`). */
  const placed = new SvelteSet<number>();
  const tops = $derived.by(() => {
    let top = 0;
    return logger.toasts.map((toast) => {
      const at = top;
      if (toast.visible || toast.keepsPlace) top += heights.get(toast.id) ?? 0;
      return at;
    });
  });

  /**
   * Measures a slot for `tops`, and lets it glide from its second frame on: on its first, cards
   * shown with it in the same moment are only being measured, and it would slide down from the
   * top of the stack to its place.
   */
  function measured(id: number): Attachment<HTMLElement> {
    return (slot) => {
      let frame = 0;
      const observer = new ResizeObserver(([entry]) => {
        heights.set(id, entry.borderBoxSize[0].blockSize);
        frame ||= requestAnimationFrame(() => placed.add(id));
      });
      observer.observe(slot);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        heights.delete(id);
        placed.delete(id);
      };
    };
  }

  const swipe = new ToastSwipe(logger.dismiss);
</script>

<!-- What the toasts say, for screen readers: the stack itself is no live region (a card's buttons
     would be read with its text, and an alert inside a polite region can be read twice). Each
     toast's text is put in one of these, re-created by its announcement id so a repeat is read
     again; an error interrupts, anything else waits its turn. -->
<div class="logger-announce" aria-live="polite">
  {#if !logger.announcement.assertive}
    {#key logger.announcement.id}<span>{logger.announcement.text}</span>{/key}
  {/if}
</div>
<div class="logger-announce" role="alert">
  {#if logger.announcement.assertive}
    {#key logger.announcement.id}<span>{logger.announcement.text}</span>{/key}
  {/if}
</div>

<!-- Pointer and focus on the stack pause every toast, so they wait while the person reads one or
     reaches its buttons; and while the pointer is on it, nothing moves under the pointer (`tops`). -->
<div
  class="logger-wrapper"
  role="presentation"
  onpointerenter={pointerEnter}
  onpointerleave={pointerLeave}
  onfocusin={() => logger.pause('focus')}
  onfocusout={focusOut}
>
  {#each logger.toasts as toast, index (toast.id)}
    {@const Icon = ICONS[toast.type].icon}
    <!-- A card's place, which holds still while the card in it arrives, leaves or is swiped.
         `--stack` draws an older card over a newer one where cards come out from under the one
         above them (the stack's style). -->
    <div
      class={[
        'logger-slot',
        placed.has(toast.id) && 'logger-slot-placed',
        !toast.visible && 'logger-slot-leaving',
        toast.keepsPlace && 'logger-slot-kept',
        swipe.id === toast.id && 'logger-slot-swiping',
        swipe.flung.has(toast.id) && 'logger-slot-flung',
      ]}
      style="translate:0 {tops[index]}px;--stack:{logger.toasts.length - index}"
      style:--swipe={swipe.id === toast.id ? `${swipe.dx}px` : undefined}
      style:--swipe-opacity={swipe.id === toast.id ? swipe.opacity : undefined}
      style:--fling={swipe.flung.get(toast.id)}
      {@attach measured(toast.id)}
      {@attach tapGuard}
      {@attach swipe.on(toast.id)}
    >
      <DecoratedCard class="logger-toast" style="--toast-color:{COLORS[toast.type]}">
        <!-- Tapping to close is for a pointer only: a toast leaves by itself, and the keyboard
           reaches its buttons. The card is no button (DecoratedCard's onclick would make it one),
           since it holds buttons. A leaving card can no longer be reached, by the pointer or the
           keyboard. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="logger-body" inert={!toast.visible} onclick={(event) => tap(event, toast.id)}>
          <!-- The icon at the top left, the heading on one line beside it, and the text under the
             two, the card's whole width: the App's dialogs' titled head (DialogFrame). -->
          <div class="logger-head">
            <span class="logger-icon">
              <Icon
                aria-hidden="true"
                style="height:calc(1rem * {inkScale(ICONS[toast.type].ink).toFixed(
                  3
                )});width:auto;color:{COLORS[toast.type]}"
              />
            </span>
            <span class="logger-title">{headingOf(toast.heading)}</span>
            {#if toast.count > 1}
              <span class="logger-count">×{toast.count}</span>
            {/if}
          </div>
          {#if toast.text !== undefined || toast.code !== undefined}
            <div class="logger-text">
              {toast.text ?? ''}
              {#if toast.code !== undefined}
                <span class="logger-code">{t('error:error_code', { code: toast.code })}</span>
              {/if}
            </div>
          {/if}
          {#if toast.actions.length > 0}
            <div class="logger-actions">
              {#each toast.actions as action (action)}
                <AppButton
                  cssVar={action.main ? 'accent' : undefined}
                  style={action.main ? '' : plain}
                  onclick={() => press(toast.id, action)}
                >
                  {action.text}
                </AppButton>
              {/each}
            </div>
          {/if}
        </div>
        <!-- The time left, along the inside of the bottom edge, in no line of its own. Only the
           duration and the play state are set here: Svelte scopes the keyframes' name
           (svelte-<hash>-...), which the class below gets and an inline `animation:` never does.
           A repeat re-creates it, full again. -->
        {#key toast.run}
          <div class="logger-progress" aria-hidden="true">
            <div
              class="logger-progress-bar"
              style="animation-duration:{toast.duration}ms;animation-play-state:{logger.paused ||
              toast.held
                ? 'paused'
                : 'running'}"
            ></div>
          </div>
        {/key}
      </DecoratedCard>
    </div>
  {/each}
</div>
<div
  class={[
    'flex-centered',
    'pill',
    logger.pillState.visible && 'pill-visible',
    logger.pillState.spinner && 'pill-with-spinner',
    logger.pillState.actions.length > 0 && 'pill-with-actions',
  ]}
>
  <div class="pill-message">
    {#if logger.pillState.spinner}
      <!-- Decorative only - the pill's text already says what is loading, so a screen reader
           announcing the spinner as well would just repeat it. -->
      <div class="pill-spinner" aria-hidden="true"></div>
    {/if}
    <span>{logger.pillState.text}</span>
  </div>
  {#if logger.pillState.actions.length > 0}
    <!-- The buttons on their own row under the message, at the pill's end: beside it, on a phone,
         they squeezed the message into a column a word or two wide. -->
    <div class="pill-actions">
      {#each logger.pillState.actions as action (action)}
        <button class="pill-button" type="button" onclick={action.onClick}>{action.text}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* The stack: top right, newest at the bottom; on a phone held upright, top centre at the width
     of the screen less a gutter (the portrait shell's query, App.css). Only its places catch the
     pointer, never the stack's own box, and it never scrolls: the store keeps at most three cards
     up. As wide as the widest card may be, so that each card is as wide as its own text, whichever
     others are up. */
  .logger-wrapper {
    position: fixed;
    top: 0.8rem;
    right: 0.8rem;
    z-index: 999;
    width: min(22rem, calc(100vw - 1.6rem));
    pointer-events: none;
  }

  /* A card's place in the stack, moved down by `translate` (Logger's `tops`), with the gap under
     the card inside it, measured with it. It glides only once placed (Logger's `measured`). It
     catches the pointer, gap included, so that moving from card to card never leaves the stack;
     a leaving card's place no longer does, unless it is kept, empty, while the pointer is on it. */
  .logger-slot {
    position: absolute;
    top: 0;
    right: 0;
    padding-bottom: 0.5rem;
    pointer-events: auto;
    transition: translate 0s cubic-bezier(0.25, 0.8, 0.3, 1);
  }

  .logger-slot-placed {
    transition-duration: 0.3s;
  }

  .logger-slot-leaving {
    pointer-events: none;
  }

  .logger-slot-kept {
    pointer-events: auto;
  }

  /* The card moves in its place: it comes in from beyond the screen's edge and goes back out to
     it, fading, while the cards under it glide to their places, drawn over it; its leave ends
     within the store's LEAVE_MS (300 ms), and on the glide's curve and time, so that on a phone it
     goes up with the cards under it rather than be caught up by them. A swipe moves it by
     `translate`, the arrival and the leave by `transform`, so neither stops the other. */
  .logger-slot :global(.logger-toast) {
    touch-action: pan-y;
    transition:
      opacity 0.2s ease-out,
      transform 0.3s cubic-bezier(0.25, 0.8, 0.3, 1),
      translate 0.3s cubic-bezier(0.25, 0.8, 0.3, 1);
    animation: toast-arrive 0.4s cubic-bezier(0.2, 0.9, 0.25, 1);
  }

  /* Under the pointer, at once. */
  .logger-slot.logger-slot-swiping :global(.logger-toast) {
    translate: var(--swipe) 0;
    opacity: var(--swipe-opacity);
    transition-duration: 0s;
  }

  .logger-slot.logger-slot-leaving :global(.logger-toast) {
    opacity: 0;
    transform: translateX(calc(100% + 1.2rem));
    animation: none;
    pointer-events: none;
  }

  /* Swiped away: out the way it was swiped, on a phone too. */
  .logger-slot.logger-slot-leaving.logger-slot-flung :global(.logger-toast) {
    transform: translateX(calc(var(--fling) * (100% + 1.2rem)));
  }

  @keyframes toast-arrive {
    from {
      opacity: 0;
      transform: translateX(calc(100% + 1.2rem));
    }
  }

  /* A toast is a DecoratedCard: its four stars sit on the corners of THIS border, so the border is
     what joins them. Without it (the buttons' faint bevel in its place) the stars float on corners
     with no line between them and the frame reads as broken. The App's radius, lifted off the page
     by its drop shadow. */
  .logger-wrapper :global(.logger-toast) {
    box-sizing: border-box;
    min-width: 15rem;
    max-width: min(22rem, calc(100vw - 1.6rem));
    border-radius: var(--control-radius);
    border: solid 2px var(--secondary);
    /* At no less than the floating surfaces' opacity, blurring what is under it where it is still
       see-through (ThemeVars' FLOATING SURFACES). */
    background-color: var(--floating-primary);
    -webkit-backdrop-filter: var(--floating-primary-blur);
    backdrop-filter: var(--floating-primary-blur);
    box-shadow:
      0 10px 15px -3px rgb(0 0 0 / 0.25),
      0 4px 6px -4px rgb(0 0 0 / 0.2);
    color: var(--primary-text);
    pointer-events: auto;
  }

  /* On a phone held upright, across the screen, every card as wide as the stack: a card comes down
     from under the one above it (the first from above the screen) and goes back up under it, by
     its place's height, as the cards under it do, so the older card is drawn over the newer. After
     the rules above, which these override. */
  @media screen and (max-width: 920px) and (orientation: portrait) {
    .logger-wrapper {
      left: 0.8rem;
      width: auto;
    }

    .logger-slot {
      left: 0;
      z-index: var(--stack);
    }

    .logger-slot :global(.logger-toast) {
      animation-name: toast-drop;
    }

    .logger-slot.logger-slot-leaving :global(.logger-toast) {
      transform: translateY(calc(-100% - 0.5rem));
    }

    .logger-wrapper :global(.logger-toast) {
      max-width: none;
    }
  }

  @keyframes toast-drop {
    from {
      opacity: 0;
      transform: translateY(calc(-100% - 0.5rem));
    }
  }

  /* Without motion, cards only fade in and out, and the others take their places at once; a swiped
     card still follows the pointer, and is gone, or back, as soon as it is let go. The status pill
     only fades too, and its spinner stands still: the pill's words already say what is loading.
     The pill's own rules come later in this file, so the two pill rules below outrank them by a
     second class rather than by source order. */
  @media (prefers-reduced-motion: reduce) {
    .logger-slot-placed {
      transition-duration: 0s;
    }

    .logger-slot :global(.logger-toast) {
      animation-name: toast-fade;
      transition-duration: 0.2s, 0s, 0s;
    }

    .logger-slot.logger-slot-leaving :global(.logger-toast) {
      transform: none;
    }

    .pill:not(.pill-visible) {
      transform: translateY(0) translateX(-50%);
    }

    .pill .pill-spinner {
      animation: none;
    }
  }

  @keyframes toast-fade {
    from {
      opacity: 0;
    }
  }

  /* The padding is the body's, not the card's, so a tap anywhere inside the border reaches it. The
     bottom padding holds the progress line, which adds no height of its own. Its text is not
     selected by a drag, which swipes the card (a tap closed it anyway); its error code still is. */
  .logger-body {
    padding: 0.4rem 0.6rem 0.55rem 0.5rem;
    font-size: 0.9rem;
    line-height: 1.35;
    cursor: pointer;
    user-select: none;
  }

  .logger-head {
    display: flex;
    gap: 0.45rem;
    align-items: center;
    min-height: 1.5rem;
  }

  .logger-icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.15rem;
  }

  /* One line: a heading too long for it ends in "…". */
  .logger-title {
    min-width: 0;
    overflow: hidden;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .logger-text {
    margin-top: 0.15rem;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  .logger-count {
    flex-shrink: 0;
    font-size: 0.8rem;
    opacity: 0.75;
  }

  /* The code of the error's report, on a line of its own under the text, to be quoted. */
  .logger-code {
    display: block;
    font-size: 0.8rem;
    opacity: 0.8;
    user-select: all;
    cursor: text;
  }

  /* The buttons on their own row under the text, at the card's end. */
  .logger-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.4rem;
    margin-top: 0.45rem;
  }

  /* Inside the bottom edge, across the card: 3px of the toast's colour on a faint track. Drawn on
     the border itself (2px) it was hard to see. Its ends sit under the corner stars. */
  .logger-progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 3px;
    overflow: hidden;
    border-radius: 0 0 calc(var(--control-radius) - 2px) calc(var(--control-radius) - 2px);
    background-color: color-mix(in srgb, var(--primary-text) 12%, transparent);
  }

  .logger-progress-bar {
    height: 100%;
    background-color: var(--toast-color);
    transform-origin: left;
    animation: logger-drain linear forwards;
  }

  @keyframes logger-drain {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  .logger-announce {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  /* The status pill, in the App's glass where the glass blurs, as the select lists and menus are,
     and elsewhere on the floored primary, blurred where that is still see-through (ThemeVars'
     `--floating-glass`), with the buttons' bevel and radius: a floating bar like the mini player,
     not a coloured lozenge. */
  .pill {
    position: fixed;
    border-radius: var(--control-radius);
    padding: 0.5rem 1.5rem;
    gap: 0.6rem;
    transition: all 0.3s;
    min-height: 2.4rem;
    background-color: var(--floating-glass);
    -webkit-backdrop-filter: var(--floating-glass-blur);
    backdrop-filter: var(--floating-glass-blur);
    top: 0.8rem;
    font-size: 0.8rem;
    /* Centred by its left edge and as wide as its content up to the screen less a gutter. Pinned by
       `right: 50vw` it could never be wider than half the screen, which wrapped a short message
       into a column beside its buttons. */
    left: 50%;
    width: max-content;
    max-width: calc(100vw - 2rem);
    z-index: 998; /* Below logger */
    pointer-events: none;
    box-shadow:
      var(--bevel),
      0 10px 15px -3px rgb(0 0 0 / 0.25),
      0 4px 6px -4px rgb(0 0 0 / 0.2);
    color: var(--primary-text);
    opacity: 0;
    transform: translateX(-50%) translateY(calc(-120% - 0.8rem));
  }

  .pill-with-spinner {
    padding-left: 0.8rem;
  }

  .pill-message {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    text-wrap: pretty;
  }

  .pill-with-actions {
    flex-direction: column;
    align-items: stretch;
    gap: 0.5rem;
    padding: 0.6rem 0.6rem 0.6rem 0.9rem;
  }

  .pill-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.4rem;
  }

  /* No `forwards` on delayBackdrop: it ends on `.pill`'s own floating blur (Utility.scss). */
  .pill-visible {
    opacity: 1;
    transform: translateY(0) translateX(-50%);
    animation: delayBackdrop calc(0.2s * 1.2);
  }

  /* Sized in em so the spinner tracks the pill's font-size, and drawn in currentColor so it
     inherits whatever text color the active theme resolved for the pill's background. */
  .pill-spinner {
    width: 1rem;
    height: 1rem;
    flex-shrink: 0;
    border-radius: 50%;
    border: 2px solid currentColor;
    border-top-color: transparent;
    animation: pill-spin 0.7s linear infinite;
  }

  @keyframes pill-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .pill-button {
    /* The pill itself is pointer-events:none so it never blocks clicks on the app underneath;
       re-enabling it here keeps that true for everything except the buttons. */
    pointer-events: auto;
    flex-shrink: 0;
    background-color: var(--primary);
    color: var(--primary-text);
    border: none;
    border-radius: var(--control-radius-small);
    box-shadow: var(--bevel);
    padding: 0.3rem 0.9rem;
    font-size: inherit;
    font-family: inherit;
    cursor: pointer;
    transition: background-color 0.2s;
  }

  /* Pointer-only (see App.css's `.app-button:hover`): an action does not dismiss the pill, so on
     touch a tapped button would go on looking pressed for as long as the pill is up. */
  @media (hover: hover) {
    .pill-button:hover {
      background-color: var(--primary-layer-10);
    }
  }

  /* hidePill only flips visibility, so a dismissed pill keeps its contents through the fade-out;
     its children then have to be neutralized once that fade ends, or the spinner would animate
     forever offscreen and the action buttons would stay focusable and keyboard-clickable while
     invisible. The 0s/0.3s delay matches the pill's own fade, so nothing pops out mid-transition. */
  .pill:not(.pill-visible) .pill-spinner,
  .pill:not(.pill-visible) .pill-button {
    visibility: hidden;
    animation-play-state: paused;
    transition: visibility 0s 0.3s;
  }
</style>
