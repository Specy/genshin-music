<svelte:options css="injected" />

<script lang="ts">
  /**
   * The choice between the two versions of a song changed on another device (the interface study,
   * 3.3): the song's name, two cards side by side, "On this device" and "In your account", each
   * with when it was changed (the device's own time, and the service's: only shown, never
   * compared), its length, notes and tracks, a Listen button, one playing at a time, and "Keep
   * this"; and "Keep both", the safe answer, in the accent colour, its explanation beside it. Drawn
   * in the App's dialog frame (DialogFrame), wide, with the cards side by side on a phone held
   * sideways too, which holds it modal: Tab stays in it, focus goes back to where it was as it
   * closes, the App's keys (its shortcuts, the notes of an instrument) do not reach the page behind
   * it, and Escape and the frame's close button in its corner close it, all only while it is the
   * topmost of the App's dialogs. Opened by chooseVersion (src/lib/music/versions.svelte.ts) in its
   * turn, and placed once in MusicShell, loaded only while someone is signed in. Inside the frame it
   * wears the Song Library's look (HANDOFF.md): each version an inner tile, its icon in a round
   * badge, when it was changed in the quiet meta line, its length, notes and tracks as small pills,
   * and buttons a finger's height.
   */
  import IconClock from '~icons/lucide/clock';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import { versionChoice, type VersionSummary } from '$lib/music/versions.svelte';
  import { songTime } from '$lib/music/listen/time';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import DialogFrame from '../shell/DialogFrame.svelte';
  import ListenButton from './ListenButton.svelte';

  const open = $derived(versionChoice.open);
  const dates = $derived(
    new Intl.DateTimeFormat(language(), { dateStyle: 'medium', timeStyle: 'short' })
  );
  const numbers = $derived(new Intl.NumberFormat(language()));

  /** A version's length, notes and tracks, each a small pill of its own. */
  function details(summary: VersionSummary) {
    return {
      length: songTime(summary.lengthS, language()),
      notes: t('places:notes_count', {
        count: summary.notes,
        number: numbers.format(summary.notes),
      }),
      tracks: t('places:tracks_count', {
        count: summary.tracks,
        number: numbers.format(summary.tracks),
      }),
    };
  }

  /** A version's name for its Listen button, the mini player and a screen reader: which one it is. */
  function versionName(kind: 'device' | 'held', name: string): string {
    return t(kind === 'device' ? 'places:version_name_device' : 'places:version_name_account', {
      song_name: name,
    });
  }
</script>

{#snippet card(
  kind: 'device' | 'held',
  song: SerializedSong,
  changedAt: number | null,
  summary: VersionSummary | null,
  key: string,
  named: boolean,
  busy: boolean,
  keep: () => void
)}
  <section class="version-card" aria-labelledby="version-{kind}">
    <div id="version-{kind}" class="version-card-title">
      <span class="version-card-icon" aria-hidden="true">
        {#if kind === 'device'}
          <IconMobileScreen />
        {:else}
          <IconCloud />
        {/if}
      </span>
      {kind === 'device' ? t('places:version_device') : t('places:version_account')}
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
      {@const facts = details(summary)}
      <div class="version-card-facts">
        <span class="version-card-fact"><IconClock aria-hidden="true" />{facts.length}</span>
        <span class="version-card-fact">{facts.notes}</span>
        <span class="version-card-fact">{facts.tracks}</span>
      </div>
    {/if}
    <div class="version-card-answers">
      {#if summary?.listenable}
        <ListenButton
          labelled
          class={['version-button', 'version-listen']}
          song={{ key, name: versionName(kind, song.name), author: null, song: async () => song }}
        />
      {/if}
      <!-- Named by which version it keeps, beginning with the words it shows, for a screen reader and
           for voice control alike. -->
      <AppButton
        class={['version-button', 'version-answer', 'version-keep-' + kind]}
        ariaLabel={t(kind === 'device' ? 'places:keep_this_device' : 'places:keep_this_account')}
        disabled={busy}
        onclick={keep}
      >
        {t('places:keep_this')}
      </AppButton>
    </div>
  </section>
{/snippet}

{#if open !== null}
  {@const { versions, device, held } = open.shown}
  {@const named = versions.device.song.name !== versions.held.song.name}
  {#key open}
    <DialogFrame
      surface="sync.version-choice"
      class="version-dialog"
      look={{ width: 'wide', actions: 'end' }}
      head={{
        title: t('places:versions_title', { song_name: open.name }),
        text: t('places:versions_text'),
      }}
      footer={t('places:keep_both_text')}
      close={{ onclose: () => open.close('closed'), button: true, disabled: open.busy }}
      modal={{ returnFocus: open.returnFocus, keysStayInside: true }}
    >
      {#snippet icon()}
        <IconCodeCompare class="version-head-icon" />
      {/snippet}
      {#if open.changed}
        <div class="version-changed" role="alert">
          <IconTriangleExclamation class="version-changed-icon" aria-hidden="true" />
          {t('places:versions_changed')}
        </div>
      {/if}
      <div class="version-cards">
        {@render card(
          'device',
          versions.device.song,
          versions.device.changedAt,
          device,
          `versions:${open.id}:device:${versions.edit}`,
          named,
          open.busy,
          () => void open.pick('device')
        )}
        {@render card(
          'held',
          versions.held.song,
          versions.held.changedAt,
          held,
          `versions:${open.id}:account:${versions.held.version}`,
          named,
          open.busy,
          () => void open.pick('account')
        )}
      </div>
      {#snippet actions()}
        <AppButton
          class={['version-button', 'version-keep-both']}
          cssVar="accent"
          disabled={open.busy}
          onclick={() => void open.pick('both')}
        >
          {t('places:keep_both')}
        </AppButton>
      {/snippet}
    </DialogFrame>
  {/key}
{/if}

<style>
  :global(.version-dialog) {
    overflow-wrap: anywhere;
  }

  /* Two copies that differ: the head's icon in the warning colour, not the frame's own. */
  :global(.version-dialog) :global(.version-head-icon) {
    color: var(--orange);
  }

  /* The Song Library's buttons (HANDOFF.md, section 4): a finger's height, the main one heavier. */
  :global(.version-dialog) :global(.version-button) {
    min-height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
  }

  :global(.version-dialog) :global(.version-keep-both) {
    font-weight: 800;
  }

  /* As a notice on the account page: an orange outline and the warning sign. */
  .version-changed {
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    margin-bottom: 0.625rem;
    padding: 0.625rem 0.875rem;
    border: 1px solid var(--orange);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.35;
  }

  .version-changed :global(.version-changed-icon) {
    flex-shrink: 0;
    margin-top: 0.15rem;
    color: var(--orange);
  }

  /* Side by side at every width, a phone held sideways and upright included: the two are read
     against each other. */
  .version-cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.625rem;
  }

  .version-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
    padding: 0.875rem 1rem 1rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  .version-card-title {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    margin-bottom: 0.25rem;
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .version-card-icon {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 50%;
    background-color: var(--primary);
    color: var(--icon-color);
  }

  .version-card-name {
    font-size: 0.9375rem;
    font-style: italic;
    font-weight: 600;
  }

  .version-card-line {
    color: var(--text-quiet);
    font-size: 0.84375rem;
    font-weight: 500;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.35;
  }

  /* The length, notes and tracks: small pills in the card's colour, apart by their gap. */
  .version-card-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-top: 0.25rem;
  }

  .version-card-fact {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    min-height: 1.5rem;
    padding: 0 0.5rem;
    border-radius: 0.375rem;
    background-color: var(--primary);
    font-size: 0.8125rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
    white-space: nowrap;
  }

  .version-card-fact :global(svg) {
    flex-shrink: 0;
    color: var(--icon-color);
  }

  /* Listen on the left and "Keep this" on the right, under the card's lines; one under the other
     where the card is too narrow for both. On the inner tile, the buttons take the card's colour,
     a step lighter, as on the account page's tiles. */
  .version-card-answers {
    display: flex;
    flex-wrap: wrap;
    align-self: stretch;
    gap: 0.5rem;
    margin-top: auto;
    padding-top: 0.625rem;
  }

  .version-card :global(.version-listen),
  .version-card :global(.version-answer) {
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .version-card :global(.version-answer) {
    margin-left: auto;
  }

  @media only screen and (max-width: 920px) {
    .version-card {
      padding: 0.625rem 0.75rem 0.75rem;
    }

    .version-card-icon {
      width: 2rem;
      height: 2rem;
    }
  }

  @media only screen and (max-height: 500px) {
    .version-card {
      gap: 0.125rem;
      padding: 0.5rem 0.625rem 0.625rem;
    }

    .version-card-title {
      margin-bottom: 0.125rem;
    }

    .version-card-answers {
      padding-top: 0.375rem;
    }
  }
</style>
