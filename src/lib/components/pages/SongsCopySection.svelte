<script lang="ts">
  /**
   * "Your songs from before the update", on the Backup page and on the error page (plan
   * docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 2.5 to 2.7): the
   * songs as the App kept them before it changed how it keeps them, still on the device (the v4
   * copy, legacyCopy.ts). Shown while that copy holds songs.
   *
   * - When the change was made, when it is known, and what the copy is.
   * - "Download the copy": the copy as a backup file, as it is (downloadCopy), with the toasts of
   *   "Download my songs" (storageMessages.ts).
   * - How many songs the update could not copy, when any: said, and nothing more. Nothing restores
   *   them (the record that made the update leave a song out is one that cannot be read; plan
   *   docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, cut 3).
   * - The damaged songs (their notes missing or unreadable), by name, with "Restore them": one song
   *   at a time, then how many were restored and how many could not be.
   *   A damaged song in the person's account is fetched again from there, never restored from the
   *   copy, which is older (syncHooks.fetchAgain, decision D8 of the cuts plan); when it cannot be
   *   fetched now, the page says so, the song stays as it was, damaged and listed, and the person
   *   can press again later. Only a song no account holds (or no longer holds) is restored from the
   *   copy, written as an edit made on this device (syncHooks.written), so that sync sends it as it
   *   sends any edit. A damaged song restored whole from the copy is said to be as it was before the
   *   update. The lists of songs and this section are read again afterwards.
   * - The damaged songs are read again whenever the library's integrity answers name other damaged
   *   songs than the section lists (integrity.watch): a read made on this page (a backup, say) that
   *   finds a song damaged lists it at once, with "Restore them". Not while a restore runs, which
   *   reads them again itself when it ends; the section's own read, which tells the same answer,
   *   reads nothing again.
   * - The damaged songs and "Restore them" are shown whenever there are damaged songs, also when
   *   the copy holds no song: the account may still give them back. The copy's own part (its date,
   *   "Download the copy", the songs the update could not copy) is shown while the copy holds songs.
   *
   * When the songs could not be opened at all (storage `failed`), the copy is read without them
   * (`read: 'raw'`): the damaged songs are not known and nothing can be restored, but the download
   * still works. On the Backup page it is one of its panels (`look="panel"`); on the error page, a
   * block of that page's own (`look="plain"`).
   */
  import { onMount } from 'svelte';
  import IconClockRotateLeft from '~icons/fa6-solid/clock-rotate-left';
  import IconFileArrowDown from '~icons/fa6-solid/file-arrow-down';
  import { library, libraryReady } from '$core/Services/library';
  import type { CopySummary, LegacyCopy } from '$core/Services/Database/legacyCopy';
  import type { LibraryIntegrity } from '$core/Services/Database/dexieStorage';
  import type { IntegrityReport } from '$core/Services/Database/integrity';
  import { StorageNewer } from '$core/Services/Database/songStorage';
  import { downloadCopy } from '$core/Services/legacyCopyDownload';
  import type { Restored } from '$core/Services/Database/legacyCopy';
  import { syncHooks } from '$lib/sync/hooks';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { downloadCopyAndSay } from '$stores/storageMessages';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';

  let {
    look,
    copy = library.copy,
    integrity = library.integrity,
    refresh = () => songsStore.sync(),
    ready = () => libraryReady(),
    sync = syncHooks,
  }: {
    /** `panel` on the Backup page, among its panels; `plain` on the error page. */
    look: 'panel' | 'plain';
    /** The copy: the build's library's unless a test gives another. */
    copy?: LegacyCopy;
    /** The integrity answers, heard to list a song found damaged meanwhile: the library's unless a test gives others. */
    integrity?: Pick<LibraryIntegrity, 'watch'>;
    /** Reads the lists of songs again, after a restore. */
    refresh?: () => unknown;
    /** Resolves once the songs can be read: the library's first `ready`. */
    ready?: () => Promise<void>;
    /** What a restore of a damaged song asks of sync: the App's own hooks unless a test gives others. */
    sync?: Pick<typeof syncHooks, 'fetchAgain' | 'written'>;
  } = $props();

  type Outcome = {
    readonly restored: number;
    readonly failed: number;
    /** The damaged songs restored whole from the copy, by name. */
    readonly whole: string[];
    /** The damaged songs fetched again from the person's account, by name. */
    readonly fetched: string[];
    /** The damaged songs in the person's account that could not be fetched now: none restored. */
    readonly notFetched: string[];
  };

  const uid = $props.id();
  const titleId = `${uid}-title`;

  /** The copy as last read; null before, or when it could not be read. */
  let summary = $state.raw<CopySummary | null>(null);
  let restoring = $state(false);
  let outcome = $state.raw<Outcome | null>(null);
  let alive = true;
  let downloading = false;
  /** The integrity answer last heard; null before the first. */
  let heard: IntegrityReport | null = null;
  /** Whether the section is reading the copy again for what it heard (follow). */
  let following = false;

  const numbers = $derived(new Intl.NumberFormat(language()));
  /** The copy's part: while the copy holds songs. */
  const shown = $derived(summary !== null && summary.songs > 0);
  /** How many songs the update could not copy. */
  const skipped = $derived(summary?.skipped ?? 0);
  const damaged = $derived(summary?.damaged ?? []);
  /** The damaged songs and what a restore did: whenever there are any, copy or not. */
  const restoreShown = $derived(shown || damaged.length > 0 || outcome !== null);
  const title = $derived(shown ? t('backup:copy_title') : t('backup:copy_damaged_title'));
  /** Read raw (the songs could not be opened), nothing can be restored. */
  const canRestore = $derived(summary?.read === 'dexie' && damaged.length > 0);
  const movedOn = $derived(
    summary?.movedAt == null
      ? null
      : new Intl.DateTimeFormat(language(), { dateStyle: 'long' }).format(new Date(summary.movedAt))
  );

  const unnamed = (name: string | null) => name ?? t('backup:unnamed_item');

  /** Reads the copy; what it read is shown while `keep` says so once it is read. */
  async function load(keep: () => boolean = () => true): Promise<void> {
    try {
      const read = await copy.summary();
      if (!alive || !keep()) return;
      summary = read;
    } catch (error) {
      // A newer version changed the songs: the gate says so, and the copy is not this tab's.
      if (!(error instanceof StorageNewer))
        console.error('backup: the songs from before the update were not read', error);
      if (alive && keep()) summary = null;
    }
  }

  /**
   * Whether `report` names other damaged songs than the section lists. Not known while the damaged
   * songs are not (read raw, or before the update was done): the read once the songs are ready
   * lists them then.
   */
  function differs(report: IntegrityReport): boolean {
    const listed = summary?.read === 'dexie' ? summary.damaged : null;
    if (listed === null || listed === undefined) return false;
    const ids = new Set(listed.map((song) => song.id));
    return ids.size !== report.damaged.length || report.damaged.some((id) => !ids.has(id));
  }

  /**
   * Reads the copy again while the last answer heard names other damaged songs than the section
   * lists; one read at a time, a few at most in a row. Nothing while a restore runs: it reads again
   * when it ends.
   */
  async function follow(): Promise<void> {
    if (following) return;
    following = true;
    try {
      for (let read = 0; read < 3; read++) {
        if (!alive || restoring || heard === null || !differs(heard)) return;
        // A restore begun meanwhile shows what it read when it ends, never this read.
        await load(() => !restoring);
      }
    } finally {
      following = false;
    }
  }

  onMount(() => {
    const stopHearing = integrity.watch((report) => {
      heard = report;
      void follow();
    });
    void load().then(async () => {
      // Read while the songs were still being updated (the page opened under the gate), or while
      // they could not be opened (read raw, or not read at all, until Try again works): the date
      // and the damaged songs are known once the songs can be read, and read again then, once. A
      // first read through Dexie after the update is complete.
      if (summary?.read === 'dexie' && summary.movedAt !== null) return;
      await ready();
      if (alive) await load();
    });
    return () => {
      alive = false;
      stopHearing();
    };
  });

  async function download(): Promise<void> {
    if (downloading) return;
    downloading = true;
    try {
      await downloadCopyAndSay(() => downloadCopy(copy));
    } finally {
      downloading = false;
    }
  }

  /**
   * A damaged song restored from the copy, as an edit made on this device: through sync's road for
   * a write of the song (syncHooks.written), which notes it and compares it with what sync last
   * sent, so that sync says it waits and sends it, rather than saying the song is in the account
   * as it is on this device. With sync not running, only the restore.
   */
  async function restoreFromCopy(id: string): Promise<Restored> {
    const done: { answer?: Restored } = {};
    await sync.written(
      id,
      async () => {
        done.answer = await copy.restoreDamaged(id);
      },
      'content'
    );
    if (done.answer === undefined)
      throw new Error('backup: the restore of a damaged song did not run');
    return done.answer;
  }

  /** "Restore them": every song listed, one at a time, then says how it went. */
  async function restore(): Promise<void> {
    if (restoring || summary === null || !canRestore) return;
    restoring = true;
    let restored = 0;
    let failed = 0;
    const whole: string[] = [];
    const fetched: string[] = [];
    const notFetched: string[] = [];
    try {
      for (const song of summary.damaged ?? []) {
        try {
          // A song in the account is fetched again from there: its version there is newer than the
          // copy from before the update, which must never go over it.
          const again = await sync.fetchAgain(song.id);
          if (again === 'whole') {
            restored++;
            fetched.push(unnamed(song.name));
            continue;
          }
          if (again === 'not-now') {
            notFetched.push(unnamed(song.name));
            continue;
          }
          const answer = await restoreFromCopy(song.id);
          if (!answer.restored) {
            failed++;
            continue;
          }
          restored++;
          if (answer.what === 'song') whole.push(unnamed(song.name));
        } catch (error) {
          console.error('backup: a damaged song was not restored', error);
          failed++;
        }
      }
    } finally {
      restoring = false;
    }
    if (!alive) return;
    outcome = { restored, failed, whole, fetched, notFetched };
    if (restored > 0) refresh();
    await load();
  }
</script>

{#snippet content()}
  <div class="songs-copy">
    {#if shown}
      {@render copyPart()}
    {/if}
    {#if restoreShown}
      {@render restorePart()}
    {/if}
  </div>
{/snippet}

{#snippet copyPart()}
  <p class="songs-copy-text">
    {movedOn === null ? t('backup:copy_text') : t('backup:copy_text_dated', { date: movedOn })}
  </p>
  {#if skipped > 0}
    <p class="songs-copy-text">
      {t('backup:copy_skipped', { count: skipped, number: numbers.format(skipped) })}
    </p>
  {/if}
  <div class="songs-copy-actions">
    <AppButton onclick={() => void download()}>
      <IconFileArrowDown style="width:1em;height:1em;margin-right:0.4rem" />
      {t('backup:download_copy')}
    </AppButton>
  </div>
{/snippet}

{#snippet restorePart()}
  {#if damaged.length > 0}
    <div class="songs-copy-list">
      <h3 class="songs-copy-list-title">{t('backup:copy_damaged_title')}</h3>
      <ul>
        {#each damaged as song (song.id)}
          <li>{unnamed(song.name)}</li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if canRestore}
    <div class="songs-copy-actions">
      <!-- Never disabled, which would drop the focus: a press while it runs does nothing. -->
      <AppButton cssVar="accent" onclick={() => void restore()}>
        <IconClockRotateLeft style="width:1em;height:1em;margin-right:0.4rem" />
        {restoring ? t('backup:restoring_copy') : t('backup:restore_copy')}
      </AppButton>
    </div>
  {/if}
  <!-- Always there, so that a screen reader hears what a restore did as it is said. -->
  <div class="songs-copy-outcome" role="status">
    {#if outcome !== null}
      {#if outcome.restored > 0}
        <div>
          {t('backup:copy_restored', {
            count: outcome.restored,
            number: numbers.format(outcome.restored),
          })}
        </div>
      {/if}
      {#each outcome.whole as name, i (i)}
        <div>{t('backup:copy_restored_whole', { song_name: name })}</div>
      {/each}
      {#each outcome.fetched as name, i (i)}
        <div>{t('backup:copy_fetched_again', { song_name: name })}</div>
      {/each}
      {#each outcome.notFetched as name, i (i)}
        <div>{t('backup:copy_not_fetched', { song_name: name })}</div>
      {/each}
      {#if outcome.failed > 0}
        <div>
          {t('backup:copy_not_restored', {
            count: outcome.failed,
            number: numbers.format(outcome.failed),
          })}
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if restoreShown}
  {#if look === 'panel'}
    <PanelCard {title}>
      {@render content()}
    </PanelCard>
  {:else}
    <section class="songs-copy-plain" aria-labelledby={titleId}>
      <h2 id={titleId} class="songs-copy-plain-title">{title}</h2>
      {@render content()}
    </section>
  {/if}
{/if}

<style>
  .songs-copy {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .songs-copy-text {
    margin: 0;
  }

  .songs-copy-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .songs-copy-list-title {
    margin: 0 0 0.25rem;
    font-size: 1rem;
  }

  .songs-copy-list ul {
    margin: 0;
    padding-left: 1.25rem;
  }

  .songs-copy-outcome:empty {
    display: none;
  }

  /* On the error page: a block of the page's own, as its logs are, in the page's colours. */
  .songs-copy-plain {
    margin-top: 4vh;
    padding: 1rem;
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .songs-copy-plain-title {
    margin: 0 0 0.75rem;
    font-size: 1.5rem;
  }

  /* A phone held upright: one action per line, the whole width, as the Backup page's own buttons
     are there. */
  @media screen and (orientation: portrait) and (max-width: 920px) {
    .songs-copy-actions {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
