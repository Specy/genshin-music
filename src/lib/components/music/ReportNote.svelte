<svelte:options css="injected" />

<script lang="ts">
  /**
   * The second step of a report (src/lib/music/report.svelte.ts): the reason chosen, an optional
   * note of at most the Contract's REPORT_NOTE_MAX, the line that says who reads it, and Cancel
   * and Send. A modal dialog: Tab stays in it, focus goes back as it closes, and Escape closes it
   * only while no question of the App's is open over it. Placed once in MusicShell.
   */
  import { asyncPromptStore } from '$stores/AsyncPromptStore.svelte';
  import { REPORT_NOTE_MAX } from '$lib/music/contract';
  import { reportNote } from '$lib/music/report.svelte';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import { giveFocusBack, keepTabInside } from '../utility/focus';

  const open = $derived(reportNote.open);
  // What the dialog opens with each time (empty, or the note of a report not sent); typing
  // changes it in between.
  let note = $derived(open?.note ?? '');
  const numbers = $derived(new Intl.NumberFormat(language()));

  let dialog: HTMLDivElement | null = $state(null);
  let field: HTMLTextAreaElement | null = $state(null);
  $effect(() => {
    const request = open;
    const at = dialog;
    if (request === null || at === null) return;
    field?.focus();
    return () => giveFocusBack(request.returnFocus, at);
  });

  function covered(): boolean {
    return (
      asyncPromptStore.promptState.deferred !== null ||
      asyncPromptStore.confirmState.deferred !== null ||
      asyncPromptStore.selectState.deferred !== null
    );
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (open !== null && event.key === 'Escape' && !covered()) open.close(null);
  }

  function onFocusIn(event: FocusEvent) {
    if (open === null || dialog === null || covered()) return;
    if (event.target instanceof Node && !dialog.contains(event.target)) dialog.focus();
  }
</script>

<svelte:window onkeydowncapture={onWindowKeydown} />
<svelte:document onfocusin={onFocusIn} />

{#if open !== null}
  <div class="report-note-overlay ignore_click_outside">
    <div
      bind:this={dialog}
      class="report-note"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-note-title"
      aria-describedby="report-note-who"
      tabindex="-1"
      onkeydown={(event) => keepTabInside(event, event.currentTarget)}
    >
      <div id="report-note-title" class="report-note-title">
        {t('library_song:report_title', { reason: open.reason })}
      </div>
      <label class="report-note-label" for="report-note-text">{t('library_song:note_label')}</label>
      <textarea
        bind:this={field}
        id="report-note-text"
        class="report-note-text"
        maxlength={REPORT_NOTE_MAX}
        rows="4"
        placeholder={t('library_song:note_placeholder')}
        bind:value={note}></textarea>
      <div class="report-note-under">
        <span id="report-note-who">{t('library_song:note_who')}</span>
        <span class="report-note-count">
          {t('library_song:note_count', {
            written: numbers.format(note.length),
            max: numbers.format(REPORT_NOTE_MAX),
          })}
        </span>
      </div>
      <div class="report-note-buttons">
        <AppButton class="report-note-cancel" onclick={() => open.close(null)}>
          {t('common:cancel')}
        </AppButton>
        <AppButton cssVar="accent" onclick={() => open.close(note.trim())}>
          {t('library_song:send_report')}
        </AppButton>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Under the App's own questions (AsyncPrompt), as the list for moving songs is. */
  .report-note-overlay {
    position: fixed;
    inset: 0;
    z-index: 999;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 1rem;
    background-color: rgba(var(--primary-rgb), 0.7);
    animation: report-note-show 0.2s linear;
  }

  @keyframes report-note-show {
    from {
      opacity: 0.5;
    }

    to {
      opacity: 1;
    }
  }

  /* The App's questions' own colours (AsyncPrompt): its background, its border, and what is pressed
     or typed in a layer off the background, in every theme. */
  .report-note {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: min(28rem, 100%);
    max-height: 100%;
    overflow-y: auto;
    padding: 0.8rem;
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    outline: none;
  }

  .report-note :global(.report-note-cancel) {
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
  }

  .report-note-title {
    font-size: 1.15rem;
    font-weight: bold;
  }

  .report-note-label {
    font-size: 0.9rem;
  }

  .report-note-text {
    min-height: 4.5rem;
    padding: 0.5rem;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 0.95rem;
    resize: vertical;
  }

  .report-note-text::placeholder {
    color: var(--primary-text);
    opacity: 0.6;
  }

  .report-note-text:focus-visible {
    outline: solid 2px var(--accent);
  }

  .report-note-under {
    display: flex;
    justify-content: space-between;
    gap: 0.8rem;
    font-size: 0.8rem;
    opacity: 0.85;
  }

  .report-note-count {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .report-note-buttons {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  @media only screen and (max-height: 500px) {
    .report-note-overlay {
      padding: 0.5rem;
    }

    .report-note {
      gap: 0.35rem;
      padding: 0.5rem;
    }

    .report-note-text {
      min-height: 3rem;
    }
  }
</style>
