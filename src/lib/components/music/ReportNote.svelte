<svelte:options css="injected" />

<script lang="ts">
  import IconFlag from '~icons/fa6-solid/flag';
  /**
   * A report, in one dialog of two steps (src/lib/music/report.svelte.ts): first the reasons, one
   * choice among them as a radio group (the arrow keys move the choice), each with its second line,
   * and Continue; then the reason chosen, an optional note of at most the Contract's
   * REPORT_NOTE_MAX with its counter, "Change reason" back to the reasons, Cancel and Send. Drawn in the App's dialog frame
   * (DialogFrame), which holds it modal: Tab stays in it, focus goes back as it closes, the App's
   * keys do not reach the page behind it, and Escape closes it only while it is the topmost of the
   * App's dialogs. The step it is at shows beside the buttons on both steps. Placed once in
   * MusicShell. Inside the frame it wears the Song Library's look (HANDOFF.md): each reason an inner
   * tile, ringed in gold once chosen, the note a field as on Publish with its counter above it, and
   * buttons a finger's height.
   */
  import { tick } from 'svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import { LEGAL_COPYRIGHT } from '$lib/legal';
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
      surface="library.report"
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
      {#snippet icon()}<IconFlag />{/snippet}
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
          <div class="report-note-head">
            <label class="report-note-label" for="{uid}-note">
              {t('library_song:note_label')}
            </label>
            <span class="report-note-count">
              {t('library_song:note_count', {
                written: numbers.format(note.length),
                max: numbers.format(REPORT_NOTE_MAX),
              })}
            </span>
          </div>
          <textarea
            bind:this={field}
            id="{uid}-note"
            class="report-note-text"
            maxlength={REPORT_NOTE_MAX}
            rows="4"
            placeholder={t('library_song:note_placeholder')}
            bind:value={note}></textarea>
        </div>
      {/if}
      <p class="report-legal-link">
        <AppLink href={LEGAL_COPYRIGHT} target="_blank" rel="noreferrer">
          {t('report:legal_takedown')}
        </AppLink>
      </p>
      {#snippet actions()}
        <AppButton
          class={['report-note-button', 'report-note-cancel']}
          onclick={() => open.close(null)}
        >
          {t('common:cancel')}
        </AppButton>
        {#if step === 'reason'}
          <AppButton
            class={['report-note-button', 'report-note-main']}
            cssVar="accent"
            disabled={chosen === null}
            onclick={() => (step = 'note')}
          >
            {t('report:continue')}
          </AppButton>
        {:else}
          <AppButton
            class={['report-note-button', 'report-note-main']}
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
  .report-legal-link {
    margin: 0.5rem 0 0;
  }

  .report-legal-link :global(a) {
    display: inline-block;
    padding-block: 0.4rem;
    color: var(--primary-text);
    text-decoration: underline;
  }

  /* The Song Library's buttons (HANDOFF.md, section 4): a finger's height, the main one heavier;
     the other on an inner tile, which stands off the dialog's card in every theme. */
  :global(.report-note) :global(.report-note-button) {
    min-height: 2.75rem;
    padding: 0 1.125rem;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
  }

  :global(.report-note) :global(.report-note-cancel) {
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  :global(.report-note) :global(.report-note-main) {
    font-weight: 800;
  }

  .report-reasons {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .report-reason {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    width: 100%;
    min-height: 3rem;
    padding: 0.75rem 1rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.25;
    text-align: left;
    cursor: pointer;
    transition: border-color 120ms;
  }

  @media (hover: hover) {
    .report-reason:hover {
      border-color: color-mix(in srgb, var(--icon-color) 55%, transparent);
    }
  }

  /* Chosen: ringed in gold, as a chosen chip is gold on the pages; a second ring inside the border
     makes it two pixels without moving the words. */
  .report-reason-chosen,
  .report-reason-chosen:hover {
    border-color: var(--icon-color);
    box-shadow: inset 0 0 0 1px var(--icon-color);
  }

  /* A radio's mark, so that the reason chosen is told by more than the colour of its border. */
  .report-reason-mark {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.0625rem;
    border: 2px solid var(--text-quiet);
    border-radius: 50%;
  }

  .report-reason-chosen .report-reason-mark {
    border-color: var(--icon-color);
  }

  .report-reason-chosen .report-reason-mark::after {
    content: '';
    width: 0.5625rem;
    height: 0.5625rem;
    border-radius: 50%;
    background-color: var(--icon-color);
  }

  .report-reason-words {
    display: flex;
    flex-direction: column;
    gap: 0.1875rem;
    min-width: 0;
  }

  .report-reason-text {
    color: var(--text-quiet);
    font-size: 0.84375rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .report-note-step {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  /* The label, and on its right the counter, as Publish's Description has them. */
  .report-note-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
  }

  .report-note-label {
    font-size: 1rem;
    font-weight: 700;
  }

  .report-note-count {
    flex-shrink: 0;
    color: var(--text-quiet);
    font-size: 0.90625rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .report-note-text {
    box-sizing: border-box;
    width: 100%;
    min-height: 6rem;
    padding: 0.75rem 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: 0.625rem;
    background-color: color-mix(in srgb, var(--floating-bar) 64%, transparent);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.4;
    resize: vertical;
  }

  .report-note-text::placeholder {
    color: var(--primary-text);
    font-weight: 500;
    opacity: 0.6;
  }

  /* A phone held sideways: the reasons and the field take less of the little height there is. */
  @media only screen and (max-height: 500px) {
    .report-reason {
      min-height: 2.75rem;
      padding: 0.5rem 0.875rem;
    }

    .report-note-text {
      min-height: 3.5rem;
    }
  }
</style>
