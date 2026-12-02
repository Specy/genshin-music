<svelte:options css="injected" />

<script lang="ts">
  /**
   * A report, in one dialog of two steps (src/lib/music/report.svelte.ts): first the reasons, one
   * choice among them as a radio group (the arrow keys move the choice), each with its second line,
   * and Continue; then the reason chosen, an optional note of at most the Contract's
   * REPORT_NOTE_MAX with its counter, the line that says who reads it (which describes the field),
   * "Change reason" back to the reasons, Cancel and Send. Drawn in the App's dialog frame
   * (DialogFrame), which holds it modal: Tab stays in it, focus goes back as it closes, the App's
   * keys do not reach the page behind it, and Escape closes it only while it is the topmost of the
   * App's dialogs. The step it is at shows beside the buttons on both steps. Placed once in
   * MusicShell.
   */
  import { tick } from 'svelte';
  import { REPORT_NOTE_MAX } from '$lib/music/contract';
  import { reportDialog } from '$lib/music/report.svelte';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import DialogFrame from '../shell/DialogFrame.svelte';

  const open = $derived(reportDialog.open);
  // Each starts again from what the dialog opens with (the first step, no reason, and the note of a
  // report not sent); the person changes them in between.
  let step: 'reason' | 'note' = $derived.by(() => {
    void open;
    return 'reason';
  });
  let chosen: string | null = $derived.by(() => {
    void open;
    return null;
  });
  let note = $derived(open?.note ?? '');
  const reason = $derived(open?.reasons.find((one) => one.value === chosen) ?? null);
  const numbers = $derived(new Intl.NumberFormat(language()));

  const uid = $props.id();
  let field: HTMLTextAreaElement | null = $state(null);
  const reasonButtons: HTMLButtonElement[] = $state([]);
  /** The reason Tab reaches in the group: the one chosen, or the first while none is. */
  const tabStop = $derived(
    Math.max(0, open?.reasons.findIndex((one) => one.value === chosen) ?? 0)
  );

  // The note's field takes focus as its step opens.
  $effect(() => {
    if (step === 'note') field?.focus();
  });

  /** The arrow keys move the choice among the reasons, as in a radio group, round from the ends. */
  function onReasonKey(event: KeyboardEvent, index: number) {
    const reasons = open?.reasons ?? [];
    let to: number;
    if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = reasons.length - 1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight')
      to = (index + 1) % reasons.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft')
      to = (index - 1 + reasons.length) % reasons.length;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const reason = reasons.at(to);
    if (reason === undefined) return;
    chosen = reason.value;
    reasonButtons[to]?.focus();
  }

  async function changeReason() {
    step = 'reason';
    await tick();
    const at = open?.reasons.findIndex((one) => one.value === chosen) ?? -1;
    reasonButtons[at]?.focus();
  }
</script>

{#if open !== null}
  {#key open}
    <DialogFrame
      class="report-note"
      look={{ width: 'wide', actions: 'end' }}
      head={{
        title:
          step === 'reason' || reason === null
            ? open.question
            : t('library_song:report_title', { reason: reason.text }),
      }}
      close={{ onclose: () => open.close(null) }}
      modal={{ returnFocus: open.returnFocus }}
      footer={t('report:step', {
        at: numbers.format(step === 'reason' ? 1 : 2),
        of: numbers.format(2),
      })}
      back={step === 'note'
        ? { text: t('report:change_reason'), onclick: changeReason }
        : undefined}
    >
      {#if step === 'reason'}
        <div class="report-reasons" role="radiogroup" aria-label={open.question}>
          {#each open.reasons as one, index (one.value)}
            <button
              bind:this={reasonButtons[index]}
              class={['report-reason', { 'report-reason-chosen': chosen === one.value }]}
              role="radio"
              aria-checked={chosen === one.value}
              tabindex={index === tabStop ? 0 : -1}
              onclick={() => (chosen = one.value)}
              onkeydown={(event) => onReasonKey(event, index)}
            >
              <span class="report-reason-mark" aria-hidden="true"></span>
              <span class="report-reason-words">
                <span>{one.text}</span>
                {#if one.description}
                  <span class="report-reason-text">{one.description}</span>
                {/if}
              </span>
            </button>
          {/each}
        </div>
      {:else}
        <div class="report-note-step">
          <label class="report-note-label" for="{uid}-note">
            {t('library_song:note_label')}
          </label>
          <textarea
            bind:this={field}
            id="{uid}-note"
            class="report-note-text"
            aria-describedby="{uid}-who"
            maxlength={REPORT_NOTE_MAX}
            rows="4"
            placeholder={t('library_song:note_placeholder')}
            bind:value={note}></textarea>
          <div class="report-note-under">
            <span id="{uid}-who" class="report-note-who">{t('library_song:note_who')}</span>
            <span class="report-note-count">
              {t('library_song:note_count', {
                written: numbers.format(note.length),
                max: numbers.format(REPORT_NOTE_MAX),
              })}
            </span>
          </div>
        </div>
      {/if}
      {#snippet actions()}
        <AppButton class="report-note-cancel" onclick={() => open.close(null)}>
          {t('common:cancel')}
        </AppButton>
        {#if step === 'reason'}
          <AppButton cssVar="accent" disabled={chosen === null} onclick={() => (step = 'note')}>
            {t('report:continue')}
          </AppButton>
        {:else}
          <AppButton
            cssVar="accent"
            onclick={() => chosen !== null && open.close({ reason: chosen, note })}
          >
            {t('library_song:send_report')}
          </AppButton>
        {/if}
      {/snippet}
    </DialogFrame>
  {/key}
{/if}

<style>
  /* What is pressed or typed sits a layer off the dialog's background, in every theme. */
  :global(.report-note) :global(.report-note-cancel) {
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
  }

  .report-reasons {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .report-reason {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    width: 100%;
    min-height: 2.75rem;
    padding: 0.4rem 0.7rem;
    border: 2px solid transparent;
    border-radius: 0.4rem;
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1rem;
    text-align: left;
    cursor: pointer;
  }

  .report-reason-chosen {
    border-color: var(--accent);
    background-color: var(--primary-layer-20);
  }

  /* A radio's mark, so that the reason chosen is told by more than the colour of its border. */
  .report-reason-mark {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 1.1rem;
    height: 1.1rem;
    margin-top: 0.1rem;
    border: 2px solid currentColor;
    border-radius: 50%;
    opacity: 0.8;
  }

  .report-reason-chosen .report-reason-mark {
    border-color: var(--accent);
    opacity: 1;
  }

  .report-reason-chosen .report-reason-mark::after {
    content: '';
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background-color: var(--accent);
  }

  .report-reason-words {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
  }

  .report-reason-text {
    font-size: 0.8rem;
    opacity: 0.85;
  }

  .report-note-step {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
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

  @media only screen and (max-height: 500px) {
    .report-note-text {
      min-height: 3rem;
    }
  }
</style>
