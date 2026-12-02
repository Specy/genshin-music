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
   * turn, and placed once in MusicShell, loaded only while someone is signed in.
   */
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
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
    <div class="version-card-answers">
      {#if summary?.listenable}
        <ListenButton
          labelled
          class="version-listen"
          song={{ key, name: versionName(kind, song.name), author: null, song: async () => song }}
        />
      {/if}
      <!-- Named by which version it keeps, beginning with the words it shows, for a screen reader and
           for voice control alike. -->
      <AppButton
        class={['version-answer', 'version-keep-' + kind]}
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
        <div class="version-changed" role="alert">{t('places:versions_changed')}</div>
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
          class="version-keep-both"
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

  :global(.version-dialog) :global(.version-head-icon) {
    flex-shrink: 0;
    margin-top: 0.2rem;
    color: var(--orange);
  }

  .version-changed {
    margin-bottom: 0.5rem;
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

  /* Listen on the left and "Keep this" on the right, under the card's lines; one under the other
     where the card is too narrow for both. */
  .version-card-answers {
    display: flex;
    flex-wrap: wrap;
    align-self: stretch;
    gap: 0.4rem;
    margin-top: auto;
    padding-top: 0.2rem;
  }

  .version-card :global(.version-listen),
  .version-card :global(.version-answer) {
    background-color: var(--primary-layer-20);
    color: var(--primary-text);
  }

  .version-card :global(.version-answer) {
    margin-left: auto;
  }

  @media only screen and (max-height: 500px) {
    .version-card {
      padding: 0.4rem 0.5rem;
      gap: 0.2rem;
    }
  }
</style>
