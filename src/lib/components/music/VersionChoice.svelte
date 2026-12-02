<svelte:options css="injected" />

<script lang="ts">
  /**
   * The choice between the two versions of a song changed on another device (the interface study,
   * 3.3): the song's name, two cards side by side, "On this device" and "In your account", each
   * with when it was changed (the device's own time, and the service's: only shown, never
   * compared), its length, notes and tracks, and a Listen button, one playing at a time; and the
   * three answers. Wider than the App's questions, with the cards side by side on a phone held
   * sideways too. A modal dialog: Tab stays in it, focus goes back to where it was as it closes, the
   * App's keys (its shortcuts, the notes of an instrument) do not reach the page behind it, and
   * Escape closes it, all only while no question of the App's is open over it. Opened by
   * chooseVersion (src/lib/music/versions.svelte.ts), and placed once in MusicShell, loaded only
   * while someone is signed in.
   */
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import { asyncPromptStore } from '$stores/AsyncPromptStore.svelte';
  import { versionChoice, type VersionSummary } from '$lib/music/versions.svelte';
  import { songTime } from '$lib/music/listen/time';
  import { language, t } from '$i18n/binding.svelte';
  import DecoratedCard from '../layout/DecoratedCard.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import IconButton from '../inputs/IconButton.svelte';
  import { on } from 'svelte/events';
  import ListenButton from './ListenButton.svelte';
  import { giveFocusBack, keepTabInside } from '../utility/focus';

  const open = $derived(versionChoice.open);
  const dates = $derived(
    new Intl.DateTimeFormat(language(), { dateStyle: 'medium', timeStyle: 'short' })
  );
  const numbers = $derived(new Intl.NumberFormat(language()));

  function details(summary: VersionSummary): string {
    return t('places:version_details', {
      length: songTime(summary.lengthS, language()),
      notes: t('places:notes_count', {
        count: summary.notes,
        number: numbers.format(summary.notes),
      }),
      tracks: t('places:tracks_count', {
        count: summary.tracks,
        number: numbers.format(summary.tracks),
      }),
    });
  }

  /** Whether one of the App's questions is open over the choice: it, not the choice, takes keys. */
  function covered(): boolean {
    return (
      asyncPromptStore.promptState.deferred !== null ||
      asyncPromptStore.confirmState.deferred !== null ||
      asyncPromptStore.selectState.deferred !== null
    );
  }

  // Bound while the choice is open; null once it is gone.
  let dialog: HTMLDivElement | null = $state(null);
  // Focus goes into the choice as it opens, and back to what had it as it closes.
  $effect(() => {
    const choice = open;
    const at = dialog;
    if (choice === null || at === null) return;
    at.focus();
    return () => giveFocusBack(choice.returnFocus, at);
  });

  // In the capture phase, before AsyncPrompt's own keys and the App's shortcuts, and only while the
  // choice is the topmost dialog: Escape closes it, and a key aimed at the page behind it goes
  // nowhere, focus coming back into the choice. Keys inside it stop at it (keysStayInside).
  function onWindowKeydown(event: KeyboardEvent) {
    if (open === null || covered()) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!open.busy) open.close('closed');
      return;
    }
    if (dialog !== null && event.target instanceof Node && dialog.contains(event.target)) return;
    event.stopPropagation();
    event.preventDefault();
    dialog?.focus();
  }

  /** Tab stays inside the choice, and no key pressed in it reaches the App's keys behind it. */
  function keysStayInside(node: HTMLElement) {
    return on(node, 'keydown', (event) => {
      keepTabInside(event, node);
      event.stopPropagation();
    });
  }

  /** A version's name for its Listen button, the mini player and a screen reader: which one it is. */
  function versionName(kind: 'device' | 'held', name: string): string {
    return t(kind === 'device' ? 'places:version_name_device' : 'places:version_name_account', {
      song_name: name,
    });
  }

  // Focus that leaves the choice for the App behind it comes back, unless a question opened over it.
  function onFocusIn(event: FocusEvent) {
    if (open === null || dialog === null || covered()) return;
    if (event.target instanceof Node && !dialog.contains(event.target)) dialog.focus();
  }
</script>

<svelte:window onkeydowncapture={onWindowKeydown} />
<svelte:document onfocusin={onFocusIn} />

{#snippet card(
  kind: 'device' | 'held',
  song: SerializedSong,
  changedAt: number | null,
  summary: VersionSummary | null,
  key: string,
  named: boolean
)}
  <section class="version-card" aria-labelledby="version-{kind}">
    <div id="version-{kind}" class="version-card-title">
      {#if kind === 'device'}
        <IconMobileScreen class="version-card-icon" />
        {t('places:version_device')}
      {:else}
        <IconCloud class="version-card-icon" />
        {t('places:version_account')}
      {/if}
    </div>
    {#if named}
      <!-- Only where the two versions are named apart. -->
      <div class="version-card-name">{song.name}</div>
    {/if}
    <div class="version-card-line">
      {#if changedAt === null}
        {t('places:version_time_unknown')}
      {:else}
        {t(kind === 'device' ? 'places:version_changed' : 'places:version_saved', {
          date: dates.format(changedAt),
        })}
      {/if}
    </div>
    {#if summary !== null}
      <div class="version-card-line">{details(summary)}</div>
    {/if}
    {#if summary?.listenable}
      <ListenButton
        labelled
        class="version-listen"
        song={{ key, name: versionName(kind, song.name), author: null, song: async () => song }}
      />
    {/if}
  </section>
{/snippet}

{#if open !== null}
  {@const { versions, device, held } = open.shown}
  {@const named = versions.device.song.name !== versions.held.song.name}
  <div class="version-overlay ignore_click_outside">
    <div
      bind:this={dialog}
      class="version-dialog-frame"
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-title"
      aria-describedby="version-text"
      tabindex="-1"
      {@attach keysStayInside}
    >
      <DecoratedCard class="version-dialog" size="1.1rem">
        <div class="version-head">
          <IconCodeCompare class="version-head-icon" />
          <div class="version-head-words">
            <div id="version-title" class="version-title">
              {t('places:versions_title', { song_name: open.name })}
            </div>
            <div id="version-text" class="version-text">{t('places:versions_text')}</div>
          </div>
          <IconButton
            size="2rem"
            ariaLabel={t('common:close')}
            tooltip={t('common:close')}
            tooltipPosition="left"
            style="background-color:transparent;color:inherit"
            disabled={open.busy}
            onclick={() => open.close('closed')}
          >
            <IconXmark />
          </IconButton>
        </div>
        {#if open.changed}
          <div class="version-changed" role="alert">{t('places:versions_changed')}</div>
        {/if}
        <div class="version-cards">
          {@render card(
            'device',
            versions.device.song,
            versions.device.changedAt,
            device,
            `versions:${open.id}:device:${versions.edit}`,
            named
          )}
          {@render card(
            'held',
            versions.held.song,
            versions.held.changedAt,
            held,
            `versions:${open.id}:account:${versions.held.version}`,
            named
          )}
        </div>
        <div class="version-answers">
          <AppButton
            class="version-answer"
            disabled={open.busy}
            onclick={() => void open.pick('both')}
          >
            {t('places:keep_both')}
          </AppButton>
          <div class="version-answers-end">
            <AppButton
              class="version-answer"
              disabled={open.busy}
              onclick={() => void open.pick('device')}
            >
              {t('places:keep_device')}
            </AppButton>
            <AppButton
              class="version-answer"
              disabled={open.busy}
              onclick={() => void open.pick('account')}
            >
              {t('places:keep_account')}
            </AppButton>
          </div>
        </div>
        <div class="version-note">{t('places:keep_both_text')}</div>
      </DecoratedCard>
    </div>
  </div>
{/if}

<style>
  /* Under the App's own questions (AsyncPrompt), which may open over it. */
  .version-overlay {
    position: fixed;
    inset: 0;
    z-index: 999;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 1rem;
    overflow-y: auto;
    background-color: rgba(var(--primary-rgb), 0.7);
    animation: version-show 0.2s linear;
  }

  @keyframes version-show {
    from {
      opacity: 0.5;
    }

    to {
      opacity: 1;
    }
  }

  .version-dialog-frame {
    width: min(36rem, 100%);
    margin: auto 0;
    outline: none;
  }

  .version-dialog-frame :global(.version-dialog) {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.7rem;
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    overflow-wrap: anywhere;
  }

  .version-head {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
  }

  .version-head :global(.version-head-icon) {
    flex-shrink: 0;
    margin-top: 0.2rem;
    color: var(--orange);
  }

  .version-head-words {
    flex: 1;
    min-width: 0;
  }

  .version-title {
    font-size: 1.1rem;
    font-weight: bold;
  }

  .version-text {
    font-size: 0.9rem;
    opacity: 0.85;
  }

  .version-changed {
    padding: 0.4rem 0.6rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary-layer-10);
    font-size: 0.9rem;
  }

  /* Side by side at every width, a phone held sideways and upright included: the two are read
     against each other. */
  .version-cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .version-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--secondary);
    border-radius: 0.4rem;
    background-color: var(--primary-layer-10);
    font-size: 0.9rem;
  }

  .version-card-title {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: bold;
    font-size: 1rem;
  }

  .version-card :global(.version-card-icon) {
    flex-shrink: 0;
    opacity: 0.8;
  }

  .version-card-line {
    opacity: 0.9;
  }

  .version-card-name {
    font-style: italic;
  }

  .version-card :global(.version-listen) {
    margin-top: auto;
    background-color: var(--primary-layer-20);
  }

  .version-answers {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .version-answers-end {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  .version-answers :global(.version-answer) {
    background-color: var(--primary-layer-20);
  }

  .version-note {
    font-size: 0.85rem;
    opacity: 0.85;
  }

  /* Held upright, the three answers one under the other, each as wide as the choice. */
  @media only screen and (max-width: 480px) {
    .version-answers,
    .version-answers-end {
      flex-direction: column;
      align-items: stretch;
    }

    .version-answers-end {
      margin-left: 0;
    }
  }

  @media only screen and (max-height: 500px) {
    .version-overlay {
      padding: 0.5rem;
    }

    .version-dialog-frame :global(.version-dialog) {
      gap: 0.4rem;
      padding: 0.5rem;
    }

    .version-card {
      padding: 0.4rem 0.5rem;
      gap: 0.2rem;
    }
  }
</style>
