<script module lang="ts">
  /**
   * The frames open now, in the order they are drawn, from the bottom: the dialogs with a body of
   * their own in the order they opened, then the App's questions in the order they opened, as the
   * questions sit over those dialogs. The topmost, the last, is the one drawn on top and the only one
   * that holds the focus and answers the keyboard, whatever the order in which the frames were
   * mounted. Each frame's place in it is its z-index.
   *
   * A foremost dialog (DialogModal.foremost) comes after them all, and stays last when a question
   * opens later: it is the topmost for as long as it is open, in what is drawn and in who holds the
   * focus alike.
   */
  interface OpenFrame {
    readonly frame: object;
    readonly question: boolean;
    readonly foremost: boolean;
  }
  let openFrames: readonly OpenFrame[] = $state.raw([]);

  function open(entry: OpenFrame): void {
    const dialogs = openFrames.filter((one) => !one.question && !one.foremost);
    const questions = openFrames.filter((one) => one.question && !one.foremost);
    const foremost = openFrames.filter((one) => one.foremost);
    if (entry.foremost) openFrames = [...dialogs, ...questions, ...foremost, entry];
    else if (entry.question) openFrames = [...dialogs, ...questions, entry, ...foremost];
    else openFrames = [...dialogs, entry, ...questions, ...foremost];
  }

  function shut(entry: OpenFrame): void {
    openFrames = openFrames.filter((one) => one !== entry);
  }

  function topmostIs(frame: object): boolean {
    return openFrames.at(-1)?.frame === frame;
  }

  /**
   * Over the screen that asks to turn the device (AppInit's `.rotate-screen`) and the bar that shows
   * a page loading, both at 1000, with room under it for more frames than are ever open at once.
   */
  const FOREMOST_LAYER = 1100;

  /**
   * The frame's z-index: the dialogs from 999 and the questions from 1000, the z-indexes each had
   * when only one was ever open, each one above every frame under it; a foremost dialog from
   * FOREMOST_LAYER.
   */
  function layerOf(frame: object, question: boolean, foremost: boolean): number {
    const at = openFrames.findIndex((one) => one.frame === frame);
    return (foremost ? FOREMOST_LAYER : question ? 1000 : 999) + Math.max(0, at);
  }
</script>

<script lang="ts">
  /**
   * The App's dialog frame: the card with the App's decoration at its corners, over the page, with
   * a head (the question; or an icon at its top left, a title in one line beside it and a text
   * under the two at the frame's whole width; a control after them and a close button in the
   * corner), a body, and a footer (a way back, a line, the answers). Its height
   * is bounded by the screen: the footer stays in view, and the head and the body share the rest,
   * each scrolling once it has less than it needs. An on-screen keyboard covers it rather than
   * shrinking it, and the overlay scrolls what it covers up above it.
   * AsyncPrompt draws the App's questions in it; a dialog with a body of its own passes `modal` and
   * sits under those questions. Either is a dialog for a screen reader and holds Tab while it is the
   * topmost. Every colour is the theme's. The options are typed in ./dialogFrame.ts and said at the
   * top of AsyncPromptStore.svelte.ts.
   */
  import { untrack, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { on } from 'svelte/events';
  import IconArrowLeft from '~icons/fa6-solid/arrow-left';
  import IconXmark from '~icons/fa6-solid/xmark';
  import { t } from '$i18n/binding.svelte';
  import DecoratedCard from '../layout/DecoratedCard.svelte';
  import IconButton from '../inputs/IconButton.svelte';
  import { coverWith } from '../utility/anchoredLayers';
  import { giveFocusBack, keepTabInside } from '../utility/focus';
  import { closesOnBack, type SurfaceName } from './closesOnBack.svelte';
  import type {
    DialogBack,
    DialogClose,
    DialogFooter,
    DialogLook,
    DialogModal,
    DialogQuestionHead,
    DialogTitleHead,
  } from './dialogFrame';

  let {
    head,
    look = {},
    icon,
    headEnd,
    children,
    back,
    footer,
    actions,
    close,
    modal,
    keys,
    turn,
    headId,
    shown = true,
    mounted = true,
    overlay = $bindable(),
    class: cls,
    surface,
  }: (
    | { head: DialogQuestionHead; icon?: never }
    | {
        head: DialogTitleHead;
        /** At the head's top left, before the title: every titled dialog has one. */
        icon: Snippet;
      }
  ) & {
    look?: DialogLook;
    /** The dialog's own controls beside its words, before the close button. */
    headEnd?: Snippet;
    children?: Snippet;
    back?: DialogBack;
    /** The line beside the answers: a counter, a hint. */
    footer?: DialogFooter;
    actions?: Snippet;
    close?: DialogClose;
    modal?: DialogModal;
    /** A question's own keys (AsyncPrompt's): heard after the page's, only while it is the topmost. */
    keys?: (event: KeyboardEvent) => void;
    /**
     * Which asking of a question it shows (AsyncPrompt's): a question asked anew in the same frame
     * while it was open opens again, on top, as one asked after the others.
     */
    turn?: unknown;
    /** The id the head's words take, for a field in the body that they name. */
    headId?: string;
    /** False while it fades out (AsyncPrompt keeps its questions mounted). */
    shown?: boolean;
    /** False once it has faded out: it is kept, hidden. */
    mounted?: boolean;
    overlay?: HTMLDivElement;
    /** On the element that is the dialog. */
    class?: ClassValue;
    /**
     * The dialog's name in the counts of what opens over the pages (closesOnBack), read once, such
     * as `music.version-choice`. Counted whenever it is shown, whether or not it can be closed.
     */
    surface: SurfaceName;
  } = $props();

  const uid = $props.id();
  const titleId = $derived(headId ?? `${uid}-title`);
  const textId = `${uid}-text`;
  const described = $derived(head.text !== undefined);

  let frame: HTMLDivElement | undefined = $state();
  /** This frame, in the list of the frames open. */
  const me = {};

  const question = untrack(() => modal === undefined);
  const isOpen = $derived(shown && mounted);
  const dialog = $derived(!question || isOpen);
  const foremost = untrack(() => modal?.foremost === true);
  const layer = $derived(layerOf(me, question, foremost));
  /** Whether keys stay inside this dialog of the caller's own: unless it says otherwise. */
  const keysHeld = $derived(modal !== undefined && modal.keysStayInside !== false);

  // Back closes a dialog of the caller's own that can be closed, as its close button does; one
  // closed while it cannot be (busy) stays, and Back is spent. A question closes with Back where it
  // can be closed unanswered (cancellable, which is what lets a press beside it close it), as that
  // press would; the questions the leave guard asks in the middle of a navigation get no entry
  // (canLeave). Escape closes it the same way (closesOnBack answers it for every frame), and is
  // taken without closing it while it cannot be: a question that must be answered, a busy dialog.
  // A frame under another (a dialog opened behind a question) leaves the key to the topmost.
  const counted = closesOnBack(
    untrack(() => surface),
    () => close !== undefined && isOpen && (modal !== undefined || close.backdrop === true),
    () => {
      if (close !== undefined && !close.disabled) close.onclose();
    },
    { shown: () => isOpen, hidden: () => !topmostIs(me) }
  );

  // Open while it is shown: in the list of the frames open, before focus is given below.
  $effect(() => {
    void turn;
    if (!isOpen) return;
    const entry: OpenFrame = { frame: me, question, foremost };
    untrack(() => open(entry));
    return () => untrack(() => shut(entry));
  });

  // A menu or a select's list open as it opens (in the browser's top layer, over every z-index) is
  // hidden until it closes, so that it is not drawn over the dialog and its backdrop; one opened
  // from inside the dialog is drawn over it (anchoredLayers.ts).
  $effect(() => {
    const at = overlay;
    if (at === undefined || !isOpen) return;
    return untrack(() => coverWith({ holds: (node) => at.contains(node), element: () => at }));
  });

  // Focus goes into a dialog of the caller's own as it is shown, when it is the topmost, and back to
  // what had it as it closes.
  $effect(() => {
    const at = frame;
    const held = untrack(() => modal);
    if (at === undefined || held === undefined || !isOpen) return;
    if (untrack(() => topmostIs(me))) untrack(() => (held.focus?.() ?? at).focus());
    return () => giveFocusBack(held.returnFocus, at);
  });

  // In the capture phase, before AsyncPrompt's own keys and the App's shortcuts: Tab stays inside
  // the topmost frame, and a dialog of the caller's own keeps keys from the page. Escape is
  // closesOnBack's, which has taken it before this hears it.
  function onWindowKeydown(event: KeyboardEvent) {
    if (!isOpen || frame === undefined || !topmostIs(me)) return;
    if (event.key === 'Escape') return;
    if (event.key === 'Tab') keepTabInside(event, frame);
    if (modal === undefined || !keysHeld) return;
    if (event.target instanceof Node && frame.contains(event.target)) return;
    event.stopPropagation();
    if (event.key === 'Tab') return;
    event.preventDefault();
    frame.focus();
  }

  function onWindowKeydownAfter(event: KeyboardEvent) {
    if (keys !== undefined && isOpen && topmostIs(me)) keys(event);
  }

  // Focus that leaves the topmost dialog for the page behind it comes back.
  function onFocusIn(event: FocusEvent) {
    if (modal === undefined || frame === undefined || !isOpen || !topmostIs(me)) return;
    if (event.target instanceof Node && !frame.contains(event.target)) frame.focus();
  }

  // A frame that opens under a foremost dialog can drop the focus as it opens (a question takes it
  // from what had it, so that Enter answers the question). The foremost dialog is still the
  // topmost, and takes it back, or the keyboard and a screen reader would be left on the page.
  function onFocusOut(event: FocusEvent) {
    if (!foremost || modal === undefined || frame === undefined || !isOpen || !topmostIs(me))
      return;
    // Going to another element: onFocusIn brings that one back.
    if (event.relatedTarget !== null) return;
    const held = modal;
    const at = frame;
    queueMicrotask(() => {
      if (!isOpen || !topmostIs(me)) return;
      const active = document.activeElement;
      if (active === null || active === document.body) (held.focus?.() ?? at).focus();
    });
  }

  /**
   * A field that has the focus stays in view as the frame grows shorter, as it does when an
   * on-screen keyboard opens over the page.
   */
  function keepFieldInView(node: HTMLElement) {
    if (typeof ResizeObserver === 'undefined') return;
    const watching = new ResizeObserver(() => {
      const field = document.activeElement;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
      if (node.contains(field)) field.scrollIntoView({ block: 'nearest' });
    });
    watching.observe(node);
    return () => watching.disconnect();
  }

  function onBackdrop(event: MouseEvent) {
    if (event.target !== event.currentTarget || !close?.backdrop || close.disabled) return;
    counted.closing('backdrop');
    close.onclose();
  }

  /** No key pressed inside a dialog whose keys stay inside reaches the page behind it. */
  function heldKeys(node: HTMLElement) {
    return on(node, 'keydown', (event) => {
      if (keysHeld) event.stopPropagation();
    });
  }
</script>

<svelte:window onkeydowncapture={onWindowKeydown} onkeydown={onWindowKeydownAfter} />
<svelte:document onfocusin={onFocusIn} onfocusout={onFocusOut} />

<!--
    The overlay is a click-to-cancel backdrop, not a control of its own: Escape and the answers
    inside reach the same, so it takes no role or tab stop (a stop the size of the screen ahead of
    the dialog would be a regression for a screen reader).
-->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={overlay}
  style={mounted ? `z-index:${layer}` : 'display:none'}
  onclick={onBackdrop}
  class={['prompt-overlay', 'ignore_click_outside', !shown && 'prompt-overlay-hidden']}
>
  <DecoratedCard
    class={[
      'floating-prompt',
      'ignore_click_outside',
      look.width === 'wide' && 'floating-prompt-wide',
      !shown && 'floating-prompt-hidden',
    ]}
    style={look.minWidth !== undefined ? `--prompt-min-width:${look.minWidth}` : ''}
    isRelative={false}
    size="1.1rem"
  >
    <!-- Every frame is a dialog for a screen reader, named by its head (a question of the App's while
         it is asked, as it stays drawn, hidden, in between); only a dialog of the caller's own takes
         focus as it opens, and so a tabindex. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      bind:this={frame}
      class={[
        'prompt-frame',
        modal !== undefined && 'prompt-frame-own',
        children !== undefined && 'prompt-frame-body',
        cls,
      ]}
      role={dialog ? 'dialog' : undefined}
      aria-modal={dialog ? 'true' : undefined}
      aria-labelledby={dialog ? titleId : undefined}
      aria-describedby={dialog && described ? textId : undefined}
      tabindex={modal === undefined ? undefined : -1}
      {@attach modal !== undefined && heldKeys}
      {@attach keepFieldInView}
    >
      <div class="prompt-head">
        <div class="prompt-head-main">
          <div class={['prompt-head-words', icon !== undefined && 'prompt-head-titled']}>
            {#if head.question !== undefined}
              <div id={titleId} class="prompt-question">{head.question}</div>
            {:else}
              {#if icon !== undefined}
                <span class="prompt-head-icon" aria-hidden="true">{@render icon()}</span>
              {/if}
              <div id={titleId} class="prompt-title" title={head.title}>{head.title}</div>
              {#if head.text !== undefined}
                <div id={textId} class="prompt-text">{head.text}</div>
              {/if}
            {/if}
          </div>
          {@render headEnd?.()}
        </div>
        {#if close?.button}
          <IconButton
            size="2rem"
            class="prompt-close"
            ariaLabel={t('common:close')}
            tooltip={t('common:close')}
            tooltipPosition="left"
            variant="transparent"
            style="color:inherit"
            disabled={close.disabled}
            onclick={close.onclose}
          >
            <IconXmark />
          </IconButton>
        {/if}
      </div>
      {#if children !== undefined}
        <div class="prompt-body">{@render children()}</div>
      {/if}
      {#if actions !== undefined || back !== undefined || footer !== undefined}
        <div class={['prompt-row', look.actions === 'end' ? 'prompt-row-end' : 'prompt-row-apart']}>
          {#if back !== undefined}
            <button class="prompt-back" disabled={back.disabled} onclick={back.onclick}>
              <IconArrowLeft />
              {back.text}
            </button>
          {/if}
          {#if typeof footer === 'string'}
            <div class="prompt-footer">{footer}</div>
          {:else if footer !== undefined}
            <div class="prompt-footer">{@render footer()}</div>
          {/if}
          {#if actions !== undefined}
            <div class="prompt-actions">{@render actions()}</div>
          {/if}
        </div>
      {/if}
    </div>
  </DecoratedCard>
</div>

<style>
  .prompt-overlay {
    width: 100%;
    height: 100%;
    background-color: rgba(var(--primary-rgb), 0.7);
    position: fixed;
    top: 0;
    left: 0;
    transition: all 0.2s;
    animation: overlay-show 0.2s linear;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  /* Room under the frame as tall as an on-screen keyboard that the App lets cover the page
     (AppInit's virtualKeyboard.overlaysContent), whose height the browser gives as
     keyboard-inset-height: the frame keeps its size, and the overlay scrolls just far enough to
     bring what the keyboard covers of it (its answers) up above the keyboard. With no keyboard up,
     or with the frame clear of it, there is nothing to scroll. */
  .prompt-overlay::after {
    content: '';
    display: block;
    height: env(keyboard-inset-height, 0px);
  }

  .prompt-overlay::-webkit-scrollbar {
    display: none;
  }

  @keyframes overlay-show {
    0% {
      opacity: 0.5;
    }

    to {
      opacity: 1;
    }
  }

  .prompt-overlay-hidden {
    opacity: 0;
  }

  /* Bounded by the screen, a rem from its top and its bottom: nothing is cut off on a phone held
     sideways. An on-screen keyboard does not shrink it, as a frame squeezed into the strip above
     a sideways phone's keyboard left its question and its field a line each; the overlay scrolls
     instead (.prompt-overlay::after), and the card stands in its flow so that the scroll ends
     where the card's bottom clears the keyboard. The card itself does not scroll, which keeps
     the decoration at its corners outside it. A dialog's own least width (look.minWidth, as
     --prompt-min-width) wins over the width and the max-width below and in the media queries, as
     a min-width does, and is clamped to the screen here as the wide frame is. */
  :global(.floating-prompt) {
    position: relative;
    margin: 1rem auto;
    display: flex;
    flex-direction: column;
    width: 45vw;
    max-width: 22rem;
    min-width: min(var(--prompt-min-width, 0px), calc(100vw - 2rem));
    max-height: calc(100% - 2rem);
    padding: 0.6rem;
    /* floored and blurred where see-through: ThemeVars' FLOATING SURFACES */
    background-color: var(--floating-primary);
    -webkit-backdrop-filter: var(--floating-primary-blur);
    backdrop-filter: var(--floating-primary-blur);
    color: var(--primary-text);
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    z-index: 1000;
    word-break: break-word;
    transition: 0.3s all;
    opacity: 1;
    transform: translateY(0%);
    /* no `forwards` on delayBackdrop: it ends on the floating blur above (Utility.scss) */
    animation:
      prompt-show 0.3s,
      delayBackdrop 0.3s;
  }

  :global(.floating-prompt-wide) {
    width: min(36rem, calc(100vw - 2rem));
    max-width: none;
  }

  @keyframes prompt-show {
    from {
      opacity: 0;
      transform: translateY(-20%);
    }

    to {
      opacity: 1;
      transform: translateY(0%);
    }
  }

  :global(.floating-prompt-hidden) {
    opacity: 0;
    transform: translateY(-20%);
    pointer-events: none;
  }

  /* Without motion (the OS's reduce-motion setting) the frame only fades, in and out: it neither
     drops in nor rises away. The hidden frame keeps the shown one's transform, so the transition,
     which then carries the opacity alone, has no move to snap through. `prompt-show` is defined
     again here; the later definition wins while the query matches. */
  @media (prefers-reduced-motion: reduce) {
    :global(.floating-prompt) {
      transition: opacity 0.3s;
    }

    :global(.floating-prompt-hidden) {
      transform: translateY(0%);
    }

    @keyframes prompt-show {
      from {
        opacity: 0;
      }

      to {
        opacity: 1;
      }
    }
  }

  /* The head, the body and the footer, one under the other. The footer always has the room it
     needs. The head and the body (each a track from nothing up to all it needs) share what is left
     as a grid shares it: equally, while each needs more, and what one does not need goes to the
     other. So a short question over a long list keeps the whole question, a long question over a
     short body keeps the whole body, and each of two long ones has half the room and scrolls in
     it: neither leaves the other nothing. */
  .prompt-frame {
    display: grid;
    grid-template-rows: minmax(0, auto);
    grid-auto-rows: auto;
    flex: 1 1 auto;
    min-height: 0;
    outline: none;
  }

  .prompt-frame-body {
    grid-template-rows: minmax(0, auto) minmax(0, auto);
  }

  .prompt-frame-own {
    gap: 0.5rem;
  }

  /* The close button keeps the corner; a dialog's own controls wrap under the words, on the right,
     where there is no room beside them. */
  .prompt-head {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* The parts that scroll show it, thin, in the theme's accent, which stands out from the card
     where the App's own scrollbar has the card's colour. */
  .prompt-head,
  .prompt-body {
    scrollbar-width: thin;
    scrollbar-color: var(--accent) transparent;
  }

  .prompt-head::-webkit-scrollbar-thumb,
  .prompt-body::-webkit-scrollbar-thumb {
    background: var(--accent);
  }

  .prompt-head-main {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: flex-end;
    gap: 0.5rem;
    min-width: 0;
  }

  .prompt-head :global(.prompt-close) {
    flex-shrink: 0;
  }

  .prompt-head-words {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .prompt-question {
    white-space: pre-wrap;
  }

  .prompt-title {
    font-size: 1.1rem;
    font-weight: bold;
  }

  .prompt-text {
    font-size: 0.9rem;
    opacity: 0.85;
  }

  /* A titled head, as the toasts have it (Logger.svelte): the icon at the top left, the title on
     one line beside it ("…" where it does not fit, the whole of it on hover), and the text under
     the two, the head's whole width. */
  .prompt-head-titled {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    column-gap: 0.5rem;
    row-gap: 0.25rem;
  }

  .prompt-head-titled .prompt-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prompt-head-titled .prompt-text {
    grid-column: 1 / -1;
  }

  /* As tall as the title's line, in the theme's icon colour unless the dialog gives its own. */
  .prompt-head-icon {
    display: flex;
    align-items: center;
    font-size: 1.1rem;
    color: var(--icon-color);
  }

  .prompt-body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* Everything in the frame that takes the focus draws its ring inside itself, in its own text
     colour, which is chosen to stand out from its own background: a ring outside would be cut off
     where the body scrolls, and one in the accent colour would vanish on an answer that wears it.
     The App takes every outline away (App.css), so each is given back here. */
  .prompt-frame
    :global(
      :is(
        a[href],
        button,
        input,
        textarea,
        select,
        summary,
        [tabindex],
        [contenteditable]
      ):focus-visible
    ) {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }

  /* A field to type in has its ring just inside its own edge. */
  .prompt-frame :global(:is(textarea, input:not([type='checkbox'], [type='radio'])):focus-visible) {
    outline-offset: -2px;
  }

  /* A box to tick is too small to hold a ring: it is drawn round it, in the row's text colour, inside
     the row that holds it. */
  .prompt-frame :global(input:is([type='checkbox'], [type='radio'])) {
    color: inherit;
  }

  .prompt-frame :global(input:is([type='checkbox'], [type='radio']):focus-visible) {
    outline-offset: 2px;
  }

  /* The footer: as the App's questions always had it, the first answer on the left and the last on
     the right; or ('end') a way back and a line on the left, every answer on the right, also when
     they wrap. */
  .prompt-row {
    display: flex;
    flex-shrink: 0;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    margin-top: 0.5rem;
  }

  .prompt-frame-own .prompt-row {
    margin-top: 0;
  }

  .prompt-actions {
    display: flex;
    flex: 1 1 auto;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .prompt-row-apart .prompt-footer {
    flex-basis: 100%;
  }

  .prompt-row-end .prompt-actions {
    flex: 0 1 auto;
    flex-wrap: wrap;
    justify-content: flex-end;
    margin-left: auto;
  }

  .prompt-footer {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 0.9rem;
    opacity: 0.9;
    font-variant-numeric: tabular-nums;
  }

  .prompt-back {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.2rem;
    padding: 0.3rem 0.6rem;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: inherit;
    font-family: inherit;
    font-size: inherit;
    cursor: pointer;
  }

  .prompt-back:disabled {
    opacity: 0.5;
    cursor: default;
  }

  @media only screen and (max-width: 920px) {
    :global(.floating-prompt) {
      width: 45vw;
      padding: 0.5rem;
    }

    :global(.floating-prompt-wide) {
      width: min(36rem, calc(100vw - 2rem));
    }
  }

  /* Both widths above were written when a phone only ever showed this app in landscape: 45vw of
     an 852px-wide screen is a comfortable 383px box. Held upright the same 45vw is 177px, narrower
     than the two buttons inside it, so `word-break: break-word` above snapped the labels mid-word.
     Placed straight after the block it overrides: same specificity, source order decides. */
  @media screen and (orientation: portrait) {
    :global(.floating-prompt) {
      width: min(90vw, 24rem);
    }

    :global(.floating-prompt-wide) {
      width: min(36rem, calc(100vw - 2rem));
    }
  }

  /* A phone held sideways has width to spare and little height, most of it under the keyboard
     while one is up: every frame there is wider, so a question takes fewer lines and the frame
     fewer rows, and the wide one keeps its own width. After the blocks above, for the same
     reason. */
  @media screen and (orientation: landscape) and (max-height: 30rem) {
    :global(.floating-prompt) {
      width: min(28rem, calc(100vw - 2rem));
      max-width: none;
    }

    :global(.floating-prompt-wide) {
      width: min(36rem, calc(100vw - 2rem));
    }
  }
</style>
