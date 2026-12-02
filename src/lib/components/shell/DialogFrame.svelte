<script module lang="ts">
  /**
   * The frames open now, in the order they opened. The App's questions sit over the dialogs with a
   * body of their own, so the topmost is the last question opened, or else the last dialog: only it
   * holds the focus and answers the keyboard. Read as a key is pressed or focus moves, never shown.
   */
  interface OpenFrame {
    readonly frame: object;
    readonly question: boolean;
  }
  const openFrames: OpenFrame[] = [];

  function topmostIs(frame: object): boolean {
    const top = openFrames.findLast((one) => one.question) ?? openFrames.at(-1);
    return top?.frame === frame;
  }
</script>

<script lang="ts">
  /**
   * The App's dialog frame: the card with the App's decoration at its corners, over the page, with
   * a head (the question, or a title and a line, an icon before them, a control after them and a
   * close button in the corner), a body, and a footer (a way back, a line, the answers). Its height
   * is bounded by the screen: the body scrolls while the head and the footer stay in view.
   * AsyncPrompt draws the App's questions in it; a dialog with a body of its own passes `modal` and
   * sits under those questions. Every colour is the theme's. The options are typed in ./dialogFrame.ts
   * and said at the top of AsyncPromptStore.svelte.ts.
   */
  import { untrack, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { on } from 'svelte/events';
  import IconArrowLeft from '~icons/fa6-solid/arrow-left';
  import IconXmark from '~icons/fa6-solid/xmark';
  import { t } from '$i18n/binding.svelte';
  import DecoratedCard from '../layout/DecoratedCard.svelte';
  import IconButton from '../inputs/IconButton.svelte';
  import { giveFocusBack, keepTabInside } from '../utility/focus';
  import type {
    DialogBack,
    DialogClose,
    DialogFooter,
    DialogHead,
    DialogLook,
    DialogModal,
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
    shown = true,
    mounted = true,
    overlay = $bindable(),
    class: cls,
  }: {
    head: DialogHead;
    look?: DialogLook;
    icon?: Snippet;
    /** The dialog's own controls beside its words, before the close button. */
    headEnd?: Snippet;
    children?: Snippet;
    back?: DialogBack;
    /** The line beside the answers: a counter, a hint. */
    footer?: DialogFooter;
    actions?: Snippet;
    close?: DialogClose;
    modal?: DialogModal;
    /** False while it fades out (AsyncPrompt keeps its questions mounted). */
    shown?: boolean;
    /** False once it has faded out: it is kept, hidden. */
    mounted?: boolean;
    overlay?: HTMLDivElement;
    /** On the element that is the dialog. */
    class?: ClassValue;
  } = $props();

  const uid = $props.id();
  const titleId = `${uid}-title`;
  const textId = `${uid}-text`;
  const described = $derived(head.text !== undefined);

  let frame: HTMLDivElement | undefined = $state();
  /** This frame, in the list of the frames open. */
  const me = {};

  // Open while it is shown: in the list of the frames open, before focus is given below.
  $effect(() => {
    if (!shown || !mounted) return;
    const entry: OpenFrame = { frame: me, question: untrack(() => modal === undefined) };
    openFrames.push(entry);
    return () => {
      const at = openFrames.indexOf(entry);
      if (at !== -1) openFrames.splice(at, 1);
    };
  });

  // Focus goes into a dialog of the caller's own as it opens, when it is the topmost, and back to
  // what had it as it closes.
  $effect(() => {
    const at = frame;
    const held = untrack(() => modal);
    if (at === undefined || held === undefined) return;
    if (topmostIs(me)) untrack(() => (held.focus?.() ?? at).focus());
    return () => giveFocusBack(held.returnFocus, at);
  });

  // In the capture phase, before AsyncPrompt's own keys and the App's shortcuts.
  function onWindowKeydown(event: KeyboardEvent) {
    if (modal === undefined || !topmostIs(me)) return;
    if (event.key === 'Escape') {
      if (modal.keysStayInside) event.stopPropagation();
      if (close !== undefined && !close.disabled) close.onclose();
      return;
    }
    if (!modal.keysStayInside) return;
    if (frame !== undefined && event.target instanceof Node && frame.contains(event.target)) return;
    event.stopPropagation();
    event.preventDefault();
    frame?.focus();
  }

  // Focus that leaves the topmost dialog for the page behind it comes back.
  function onFocusIn(event: FocusEvent) {
    if (modal === undefined || frame === undefined || !topmostIs(me)) return;
    if (event.target instanceof Node && !frame.contains(event.target)) frame.focus();
  }

  function onBackdrop(event: MouseEvent) {
    if (event.target !== event.currentTarget || !close?.backdrop || close.disabled) return;
    close.onclose();
  }

  /** Tab stays inside a dialog of the caller's own, and with keysStayInside every key does. */
  function heldKeys(node: HTMLElement) {
    return on(node, 'keydown', (event) => {
      keepTabInside(event, node);
      if (modal?.keysStayInside) event.stopPropagation();
    });
  }
</script>

<svelte:window onkeydowncapture={onWindowKeydown} />
<svelte:document onfocusin={onFocusIn} />

<!--
    The overlay is a click-to-cancel backdrop, not a control of its own: Escape and the answers
    inside reach the same, so it takes no role or tab stop (a stop the size of the screen ahead of
    the dialog would be a regression for a screen reader).
-->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={overlay}
  style={mounted ? '' : 'display:none'}
  onclick={onBackdrop}
  class={[
    'prompt-overlay',
    'ignore_click_outside',
    modal !== undefined && 'prompt-overlay-under',
    !shown && 'prompt-overlay-hidden',
  ]}
>
  <DecoratedCard
    class={[
      'floating-prompt',
      'ignore_click_outside',
      look.width === 'wide' && 'floating-prompt-wide',
      !shown && 'floating-prompt-hidden',
    ]}
    isRelative={false}
    size="1.1rem"
  >
    <!-- role, aria-modal and tabindex come together, only with `modal`: a dialog of the caller's own
         takes focus as it opens. The checker sees the role as possibly missing alongside the tabindex,
         which never happens at runtime. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      bind:this={frame}
      class={['prompt-frame', modal !== undefined && 'prompt-frame-own', cls]}
      role={modal === undefined ? undefined : 'dialog'}
      aria-modal={modal === undefined ? undefined : 'true'}
      aria-labelledby={modal === undefined ? undefined : titleId}
      aria-describedby={modal === undefined || !described ? undefined : textId}
      tabindex={modal === undefined ? undefined : -1}
      {@attach modal !== undefined && heldKeys}
    >
      <div class={['prompt-head', children === undefined && 'prompt-head-alone']}>
        <div class="prompt-head-main">
          {@render icon?.()}
          <div class="prompt-head-words">
            {#if head.question !== undefined}
              <div id={titleId} class="prompt-question">{head.question}</div>
            {:else}
              <div id={titleId} class="prompt-title">{head.title}</div>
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
            style="background-color:transparent;color:inherit"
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
    z-index: 1000;
    transition: all 0.2s;
    animation: overlay-show 0.2s linear;
  }

  /* A dialog of the caller's own sits under the App's questions, which may open over it. */
  .prompt-overlay-under {
    z-index: 999;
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

  /* Bounded by the screen, a rem from its top and its bottom: the body scrolls between the head
     and the footer, so that nothing is cut off on a phone held sideways. The card itself does not
     scroll, which keeps the decoration at its corners outside it. */
  :global(.floating-prompt) {
    position: absolute;
    margin-right: auto;
    margin-left: auto;
    top: 1rem;
    display: flex;
    flex-direction: column;
    left: 0;
    right: 0;
    width: 45vw;
    max-width: 22rem;
    max-height: calc(100% - 2rem);
    padding: 0.6rem;
    background-color: var(--primary);
    color: var(--primary-text);
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    z-index: 1000;
    word-break: break-word;
    transition: 0.3s all;
    opacity: 1;
    transform: translateY(0%);
    animation:
      prompt-show 0.3s,
      delayBackdrop 0.3s forwards;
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

  .prompt-frame {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    outline: none;
  }

  .prompt-frame-own {
    gap: 0.5rem;
  }

  /* The head takes the room it needs: with a body under it, the body is what scrolls. The close
     button keeps the corner; a dialog's own controls wrap under the words, on the right, where
     there is no room beside them. */
  .prompt-head {
    display: flex;
    flex-shrink: 0;
    align-items: flex-start;
    gap: 0.5rem;
  }

  /* With nothing under it, a question longer than the whole frame is what scrolls, and only then. */
  .prompt-head-alone {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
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

  /* The part that scrolls, as tall as it needs while there is room, and never less than a least
     height of its own (below the App's text field and its margin, so that a prompt keeps its look). */
  .prompt-body {
    flex: 0 1 auto;
    min-height: 2rem;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* Every button, field and choice in the frame draws its focus ring inside itself, in its own text
     colour, which is chosen to stand out from its own background: a ring outside would be cut off
     where the body scrolls, and one in the accent colour would vanish on an answer that wears it. */
  .prompt-frame :global(:is(button, input, textarea, select):focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: -4px;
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
</style>
