<script lang="ts">
  import { onMount } from 'svelte';
  import isMobile from 'is-mobile';
  import { asyncPromptStore, type AnswersLook } from '$stores/AsyncPromptStore.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { t } from '$i18n/binding.svelte';
  import type { SongPlace } from '$lib/sync/memory';
  import PlaceChoice from '../music/PlaceChoice.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { giveFocusBack } from '../utility/focus';
  import DialogFrame from './DialogFrame.svelte';

  // One file renders all three dialogs (confirm + free-text prompt + option
  // select) directly against asyncPromptStore's state, rather than splitting
  // into sub-components - a Svelte file can only export the one component it
  // is, so three named components would mean three files over one store. Each
  // is drawn in the App's dialog frame (DialogFrame), which bounds its height
  // and keeps its decoration; how each looks is the question's options.
  //
  // Each question's keys are heard through its frame's `keys` (below), on the
  // window after the page's own handlers, rather than routing through
  // KeyboardProvider.register(...) like other global shortcuts; the frame
  // passes them on only while that question is the topmost of the App's
  // dialogs, so that a key answers the question drawn on top and no other.
  //
  // `ignore_click_outside` (on every dialog, set by DialogFrame) is read by
  // other components' `use:clickOutside` actions (see clickOutside.ts's
  // hasFocusable) - it's what lets a click landing inside this dialog NOT
  // count as an "outside" click for whatever else is open.

  onMount(() => {
    return () => {
      asyncPromptStore.clearAll();
    };
  });

  // Each question's frame, told when Escape closes it, for the counts of how it closed.
  let confirmFrame: ReturnType<typeof DialogFrame> | undefined = $state();
  let promptFrame: ReturnType<typeof DialogFrame> | undefined = $state();
  let selectFrame: ReturnType<typeof DialogFrame> | undefined = $state();

  const promptState = asyncPromptStore.promptState;
  const confirmState = asyncPromptStore.confirmState;
  const selectState = asyncPromptStore.selectState;

  // The answers' colours, all the theme's, by one rule for every question: the answer a question
  // emphasises in the accent, every other one plain, a layer off the dialog's background with the
  // text that reads on it. A confirm emphasises Yes, or No where it is asked with a safe answer.
  const layer = $derived(ThemeProvider.layer('primary', 0.1));
  const plain = $derived(
    `background-color:${layer.toString()};color:${ThemeProvider.getTextColorFromBackground(layer).toString()}`
  );
  const accent =
    'background-color:var(--accent);color:var(--accent-text);box-shadow:var(--bevel-accent)';

  /** The colours of a question's main (Ok, Yes) or safe (Cancel, No) answer. */
  function answerStyle(emphasis: AnswersLook['emphasis'], answer: 'main' | 'safe'): string {
    return emphasis === answer ? accent : plain;
  }
  const confirmEmphasis = $derived(confirmState.safe ? 'safe' : 'main');

  const uid = $props.id();
  const promptQuestionId = `${uid}-prompt-question`;

  // A question that asks for focus (a confirm marked `safe`, a select given `focus`) gives it
  // back when it ends to what had it before, unless the person or another dialog moved it since
  // (giveFocusBack).

  // ---- Confirm dialog ----
  let confirmIsMounted = $state(false);
  $effect(() => {
    if (confirmState.deferred) {
      confirmIsMounted = true;
      return;
    }
    // demount after animation ended
    const timeout = setTimeout(() => {
      confirmIsMounted = false;
    }, 300);
    return () => clearTimeout(timeout);
  });
  let confirmOverlay: HTMLDivElement | undefined = $state();
  let confirmNo: HTMLButtonElement | undefined = $state();
  $effect(() => {
    if (!confirmState.deferred) return;
    if (confirmState.safe) {
      const before = document.activeElement;
      return () => giveFocusBack(before, confirmOverlay);
    }
    const activeEl = document.activeElement as HTMLElement | null;
    activeEl?.blur();
  });
  $effect(() => {
    // Runs once the overlay is shown: a button in a `display:none` subtree takes no focus.
    if (confirmIsMounted && confirmState.deferred && confirmState.safe) confirmNo?.focus();
  });

  function handleConfirmKeydown(e: KeyboardEvent) {
    if (!confirmState.deferred) return;
    if (e.key === 'Escape' && confirmState.cancellable) {
      confirmFrame?.closing('escape');
      asyncPromptStore.answerConfirm(null);
    }
    // A safe question leaves Enter to the browser, which presses the button that has focus.
    if (e.key === 'Enter' && !confirmState.safe) asyncPromptStore.answerConfirm(true);
  }

  // ---- Select dialog ----
  let selectIsMounted = $state(false);
  $effect(() => {
    if (selectState.deferred) {
      selectIsMounted = true;
      return;
    }
    // demount after animation ended
    const timeout = setTimeout(() => {
      selectIsMounted = false;
    }, 300);
    return () => clearTimeout(timeout);
  });
  let selectOverlay: HTMLDivElement | undefined = $state();
  const selectButtons: HTMLButtonElement[] = $state([]);
  $effect(() => {
    if (!selectState.deferred) return;
    if (selectState.focus !== null) {
      const before = document.activeElement;
      return () => giveFocusBack(before, selectOverlay);
    }
    const activeEl = document.activeElement as HTMLElement | null;
    activeEl?.blur();
  });
  $effect(() => {
    if (!selectIsMounted || !selectState.deferred || selectState.focus === null) return;
    selectButtons[selectState.focus]?.focus();
  });

  function handleSelectKeydown(e: KeyboardEvent) {
    if (!selectState.deferred) return;
    // No Enter default here, unlike the confirm dialog: with one button per option there is no
    // "the affirmative one" to pick, and guessing would answer a question the user did not.
    if (e.key === 'Escape' && selectState.cancellable) {
      selectFrame?.closing('escape');
      asyncPromptStore.answerSelect(null);
    }
  }

  // ---- Prompt dialog ----
  let promptIsMounted = $state(false);
  let value = $state('');
  let inputEl: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (promptState.deferred) {
      promptIsMounted = true;
      return;
    }
    // demount after animation ended
    const timeout = setTimeout(() => {
      promptIsMounted = false;
    }, 200);
    return () => clearTimeout(timeout);
  });
  $effect(() => {
    void promptState.deferred;
    value = '';
  });
  $effect(() => {
    if (isMobile() || !promptState.deferred) return;
    // focus element once it's visible
    const timeout = setTimeout(() => inputEl?.focus(), 300);
    return () => clearTimeout(timeout);
  });

  function handlePromptKeydown(e: KeyboardEvent) {
    if (!promptState.deferred) return;
    // In the question of a new song's name, Enter on a button is that button's own press: on a
    // place it chooses the place and answers nothing; the name field and Ok answer the question.
    const onButton = document.activeElement instanceof HTMLButtonElement;
    if (e.key === 'Enter' && promptState.place !== null && onButton) return;
    if (e.key === 'Enter' && value) asyncPromptStore.answerPrompt(value);
    if (e.key === 'Escape' && promptState.cancellable) {
      promptFrame?.closing('escape');
      asyncPromptStore.answerPrompt(null);
    }
  }

  // Fires unconditionally (no `deferred` gate - the input can only be
  // focused while the dialog is visible anyway) so Enter/Escape still work
  // while the input itself has focus, even while handleWindowKeydown below
  // is suppressed for as long as this input is focused.
  function handlePromptInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && value) asyncPromptStore.answerPrompt(value);
    if (e.key === 'Escape' && promptState.cancellable) {
      promptFrame?.closing('escape');
      asyncPromptStore.answerPrompt(null);
    }
  }

  /**
   * A question's keys, heard only while it is the topmost (DialogFrame's `keys`), and never while
   * an <input> anywhere has focus: handlePromptInputKeydown above is what still handles
   * Enter/Escape while the prompt's own input has it.
   */
  function unlessTyping(handle: (e: KeyboardEvent) => void) {
    return (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      handle(e);
    };
  }
</script>

<!-- A press beside a question that can be closed unanswered closes it, as it always did. -->
<DialogFrame
  bind:this={confirmFrame}
  surface="app.confirm"
  bind:overlay={confirmOverlay}
  head={{ question: confirmState.question }}
  look={{ width: confirmState.look.width, actions: confirmState.look.actions }}
  footer={confirmState.look.footer}
  close={{
    onclose: () => asyncPromptStore.answerConfirm(null),
    backdrop: confirmState.cancellable,
  }}
  keys={unlessTyping(handleConfirmKeydown)}
  turn={confirmState.deferred}
  mounted={confirmIsMounted}
  shown={confirmState.deferred !== null}
>
  {#snippet actions()}
    <button
      bind:this={confirmNo}
      class="prompt-button"
      style={answerStyle(confirmEmphasis, 'safe')}
      onclick={() => asyncPromptStore.answerConfirm(false)}
    >
      {t('common:no')}
    </button>
    <button
      class="prompt-button"
      style={answerStyle(confirmEmphasis, 'main')}
      onclick={() => asyncPromptStore.answerConfirm(true)}
    >
      {t('common:yes')}
    </button>
  {/snippet}
</DialogFrame>

<DialogFrame
  bind:this={promptFrame}
  surface="app.prompt"
  head={{ question: promptState.question }}
  headId={promptQuestionId}
  look={{ width: promptState.look.width, actions: promptState.look.actions }}
  footer={promptState.look.footer}
  close={{
    onclose: () => asyncPromptStore.answerPrompt(null),
    backdrop: promptState.cancellable,
  }}
  keys={unlessTyping(handlePromptKeydown)}
  turn={promptState.deferred}
  mounted={promptIsMounted}
  shown={promptState.deferred !== null}
>
  <input
    bind:this={inputEl}
    class="prompt-input"
    aria-labelledby={promptQuestionId}
    bind:value
    onkeydown={handlePromptInputKeydown}
  />
  {#if promptState.place !== null && music.on && music.signedIn}
    <PlaceChoice
      place={promptState.place}
      onChange={(place: SongPlace) => (promptState.place = place)}
    />
  {/if}
  {#snippet actions()}
    <button
      class="prompt-button"
      style={answerStyle(promptState.look.emphasis, 'safe')}
      onclick={() => asyncPromptStore.answerPrompt(null)}
    >
      {t('common:cancel')}
    </button>
    <button
      class={['prompt-button', !value && 'disabled']}
      disabled={!value}
      style={answerStyle(promptState.look.emphasis, 'main')}
      onclick={() => asyncPromptStore.answerPrompt(value)}
    >
      {t('common:ok')}
    </button>
  {/snippet}
</DialogFrame>

<DialogFrame
  bind:this={selectFrame}
  surface="app.select"
  bind:overlay={selectOverlay}
  head={{ question: selectState.question }}
  look={{ width: selectState.look.width }}
  footer={selectState.look.footer}
  close={{
    onclose: () => asyncPromptStore.answerSelect(null),
    backdrop: selectState.cancellable,
  }}
  keys={unlessTyping(handleSelectKeydown)}
  turn={selectState.deferred}
  mounted={selectIsMounted}
  shown={selectState.deferred !== null}
>
  <div class="prompt-select-options">
    {#each selectState.options as option, index (option.value)}
      <button
        bind:this={selectButtons[index]}
        class={[
          'prompt-button',
          'prompt-select-option',
          option.tone === 'quiet' && 'prompt-select-quiet',
        ]}
        disabled={option.disabled}
        style={option.tone === 'main' ? accent : option.tone === 'quiet' ? '' : plain}
        onclick={() => asyncPromptStore.answerSelect(option.value)}
      >
        <span>{option.text}</span>
        {#if option.description}
          <span class="prompt-select-description">{option.description}</span>
        {/if}
      </button>
    {/each}
  </div>
</DialogFrame>

<style>
  /* The App's button (App.css's `--bevel` and `--control-radius`); the emphasised answer's colours
     and brighter bevel come inline from answerStyle. */
  .prompt-button {
    background-color: var(--primary);
    color: var(--primary-text);
    border: none;
    padding: 0.5rem 2rem;
    border-radius: var(--control-radius);
    box-shadow: var(--bevel);
    cursor: pointer;
  }

  /* In the theme's colours, as the report's note has them. */
  .prompt-input {
    box-sizing: border-box;
    width: 100%;
    margin-top: 0.5rem;
    /* the App's text field (App.css's tokens): the buttons' bevel */
    border-radius: var(--control-radius-small);
    box-shadow: var(--bevel);
    border: none;
    cursor: text;
    padding: 0.3rem;
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
  }

  .prompt-select-options {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.6rem;
  }

  /* Beats .prompt-button's own padding on specificity (Svelte's scoping class adds to it), which
     is what lets an option keep that button's look while laying its two lines out itself. */
  .prompt-select-option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    padding: 0.5rem 0.7rem;
    text-align: left;
    width: 100%;
  }

  /* An answer that is there but not pressed for: the dialog's own background, with an outline. */
  .prompt-select-quiet {
    background-color: transparent;
    color: inherit;
    box-shadow: inset 0 0 0 1px var(--secondary);
  }

  .prompt-select-option:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .prompt-select-description {
    font-size: 0.8rem;
    opacity: 0.8;
  }
</style>
