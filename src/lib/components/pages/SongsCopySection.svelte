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
   * - The songs the update could not move, and the damaged songs (their notes gone), by name, with
   *   "Restore them": one song at a time, then how many were restored and how many could not be.
   *   A damaged song in the person's account is restored from there, as the account holds its
   *   newest version (syncHooks.fromAccount); when the account cannot be reached now, nothing is
   *   restored and the page says it needs a connection (the copy, older, must never go over it);
   *   only a song the account does not hold is restored from the copy, written as an edit made on
   *   this device (syncHooks.written), so that sync sends it as it sends any edit. A damaged song
   *   restored whole from the copy is said to be as it was before the update. A skipped song comes
   *   back under its own id (the update kept it for it), or as a song of its own when another song
   *   has it. The lists of songs and this section are read again afterwards.
   * - "Continue without them", beside "Restore them" while songs the update skipped wait: asked
   *   first, in words that say what it means (they stay in the copy, which can be downloaded; those
   *   in the person's account come back as the account has them; changes not yet sent are not
   *   kept), then the songs no longer wait (copy.leaveSkipped). Sync with the account waits for the
   *   songs the update skipped until one of the two is done (src/lib/music/start.ts); the copy then
   *   says how many were left in it.
   * - The damaged songs and "Restore them" are shown whenever there are damaged songs, also when
   *   the copy holds no song: the account may still give them back. The copy's own part (its date,
   *   "Download the copy", the skipped songs) is shown while the copy holds songs.
   * - The notes found without their song (the integrity check's count), as a file, as they are.
   *   They are in the songs' new stores, not in the copy: offered whenever there are any, even when
   *   the copy holds no song and the rest of the section is not shown.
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
  import { StorageNewer } from '$core/Services/Database/songStorage';
  import { downloadCopy, downloadOrphanNotes } from '$core/Services/legacyCopyDownload';
  import type { Restored } from '$core/Services/Database/legacyCopy';
  import { syncHooks } from '$lib/sync/hooks';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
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
    confirm = (question: string) => asyncConfirm(question, true),
  }: {
    /** `panel` on the Backup page, among its panels; `plain` on the error page. */
    look: 'panel' | 'plain';
    /** The copy: the build's library's unless a test gives another. */
    copy?: LegacyCopy;
    /** The integrity check, for the notes found without their song. */
    integrity?: Pick<LibraryIntegrity, 'last' | 'orphanNotes'>;
    /** Reads the lists of songs again, after a restore. */
    refresh?: () => unknown;
    /** Resolves once the songs can be read: the library's first `ready`. */
    ready?: () => Promise<void>;
    /** What a restore of a damaged song asks of sync: the App's own hooks unless a test gives others. */
    sync?: Pick<typeof syncHooks, 'fromAccount' | 'written'>;
    /** Asks the person a yes-or-no question: the App's own unless a test gives another. */
    confirm?: (question: string) => Promise<boolean | null>;
  } = $props();

  type Outcome = {
    readonly restored: number;
    readonly failed: number;
    /** The damaged songs restored whole from the copy, by name. */
    readonly whole: string[];
    /** The damaged songs restored from the person's account, by name. */
    readonly fromAccount: string[];
    /** The damaged songs in the person's account, which could not be reached: none restored. */
    readonly needsConnection: string[];
    /** How many songs the update skipped the person continued without: none restored. */
    readonly left: number;
  };

  const uid = $props.id();
  const titleId = `${uid}-title`;

  /** The copy as last read; null before, or when it could not be read. */
  let summary = $state.raw<CopySummary | null>(null);
  /** The notes records found without their song, by the last check. */
  let orphans = $state(0);
  let restoring = $state(false);
  /** From a press of "Continue without them" until it has said what happened. */
  let leaving = false;
  let outcome = $state.raw<Outcome | null>(null);
  let alive = true;
  let downloading = false;

  const numbers = $derived(new Intl.NumberFormat(language()));
  /** The copy's part: while the copy holds songs. */
  const shown = $derived(summary !== null && summary.songs > 0);
  const skipped = $derived(summary?.skipped ?? []);
  const damaged = $derived(summary?.damaged ?? []);
  /** The damaged songs and what a restore did: whenever there are any, copy or not. */
  const restoreShown = $derived(shown || damaged.length > 0 || outcome !== null);
  /** The section: the copy's part, the damaged songs, the notes without their song, or all. */
  const sectionShown = $derived(restoreShown || orphans > 0);
  const title = $derived(
    shown
      ? t('backup:copy_title')
      : restoreShown
        ? t('backup:copy_damaged_title')
        : t('backup:orphan_notes_title')
  );
  /** Read raw (the songs could not be opened), nothing can be restored. */
  const canRestore = $derived(summary?.read === 'dexie' && skipped.length + damaged.length > 0);
  /** The songs the update skipped, waiting: they can be left too. */
  const canLeave = $derived(summary?.read === 'dexie' && skipped.length > 0);
  const left = $derived(summary?.left ?? 0);
  const movedOn = $derived(
    summary?.movedAt == null
      ? null
      : new Intl.DateTimeFormat(language(), { dateStyle: 'long' }).format(new Date(summary.movedAt))
  );

  const unnamed = (name: string | null) => name ?? t('backup:unnamed_item');

  async function load(): Promise<void> {
    try {
      const read = await copy.summary();
      if (!alive) return;
      summary = read;
      orphans = read.read === 'dexie' ? (integrity.last?.orphanNotes ?? 0) : 0;
    } catch (error) {
      // A newer version changed the songs: the gate says so, and the copy is not this tab's.
      if (!(error instanceof StorageNewer))
        console.error('backup: the songs from before the update were not read', error);
      if (alive) summary = null;
    }
  }

  onMount(() => {
    void load().then(async () => {
      // Read while the songs were still being updated (the page opened under the gate), or while
      // they could not be opened (read raw, or not read at all, until Try again works): the date,
      // the damaged songs and the notes without their song are known once the songs can be read,
      // and read again then, once. A first read through Dexie after the update is complete.
      if (summary?.read === 'dexie' && summary.movedAt !== null) return;
      await ready();
      if (alive) await load();
    });
    return () => {
      alive = false;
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

  async function downloadNotes(): Promise<void> {
    if (downloading) return;
    downloading = true;
    try {
      const made = await downloadOrphanNotes(integrity.orphanNotes());
      if (made.file !== null) logger.success(t('toast:notes_downloaded'));
    } catch (error) {
      console.error('backup: the notes found without their song were not downloaded', error);
      logger.error(t('toast:notes_not_downloaded'));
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
    const fromAccount: string[] = [];
    const needsConnection: string[] = [];
    try {
      for (const song of summary.skipped) {
        try {
          const answer = await copy.restoreSkipped(song.key);
          if (answer.restored) restored++;
          else failed++;
        } catch (error) {
          console.error('backup: a song the update skipped was not restored', error);
          failed++;
        }
      }
      for (const song of summary.damaged ?? []) {
        try {
          // The account's version first: it is newer than the copy from before the update, which
          // must never go over it. Out of reach now, the song waits for the account.
          const fromTheAccount = await sync.fromAccount(song.id);
          if (fromTheAccount === 'healed') {
            restored++;
            fromAccount.push(unnamed(song.name));
            continue;
          }
          if (fromTheAccount === 'unreachable') {
            needsConnection.push(unnamed(song.name));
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
    outcome = { restored, failed, whole, fromAccount, needsConnection, left: 0 };
    if (restored > 0) refresh();
    await load();
  }

  /**
   * "Continue without them": asked first, then the songs the update skipped no longer wait to be
   * restored, and sync with the account can start (src/lib/music/start.ts). They stay in the copy.
   */
  async function leave(): Promise<void> {
    if (leaving || restoring || !canLeave) return;
    leaving = true;
    try {
      const count = skipped.length;
      const sure = await confirm(
        t('backup:leave_skipped_question', { count, number: numbers.format(count) })
      );
      if (sure !== true || !alive) return;
      let gone = 0;
      try {
        gone = await copy.leaveSkipped();
      } catch (error) {
        console.error('backup: the songs the update skipped were not left', error);
        logger.error(t('backup:skipped_not_left'));
        return;
      }
      if (!alive) return;
      outcome = {
        restored: 0,
        failed: 0,
        whole: [],
        fromAccount: [],
        needsConnection: [],
        left: gone,
      };
      await load();
    } finally {
      leaving = false;
    }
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
    {#if orphans > 0}
      <p class="songs-copy-text">
        {t('backup:copy_orphan_notes', { count: orphans, number: numbers.format(orphans) })}
      </p>
      <div class="songs-copy-actions">
        <AppButton onclick={() => void downloadNotes()}>
          <IconFileArrowDown style="width:1em;height:1em;margin-right:0.4rem" />
          {t('backup:download_orphan_notes')}
        </AppButton>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet copyPart()}
  <p class="songs-copy-text">
    {movedOn === null ? t('backup:copy_text') : t('backup:copy_text_dated', { date: movedOn })}
  </p>
  {#if left > 0}
    <p class="songs-copy-text">
      {t('backup:copy_left', { count: left, number: numbers.format(left) })}
    </p>
  {/if}
  <div class="songs-copy-actions">
    <AppButton onclick={() => void download()}>
      <IconFileArrowDown style="width:1em;height:1em;margin-right:0.4rem" />
      {t('backup:download_copy')}
    </AppButton>
  </div>

  {#if skipped.length > 0}
    <div class="songs-copy-list">
      <h3 class="songs-copy-list-title">{t('backup:copy_skipped_title')}</h3>
      <ul>
        {#each skipped as song, i (i)}
          <li>{unnamed(song.name)}</li>
        {/each}
      </ul>
    </div>
  {/if}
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
      {#if canLeave}
        <AppButton onclick={() => void leave()}>
          {t('backup:leave_skipped')}
        </AppButton>
      {/if}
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
      {#each outcome.fromAccount as name, i (i)}
        <div>{t('backup:copy_restored_account', { song_name: name })}</div>
      {/each}
      {#if outcome.left > 0}
        <div>
          {t('backup:skipped_left', { count: outcome.left, number: numbers.format(outcome.left) })}
        </div>
      {/if}
      {#each outcome.needsConnection as name, i (i)}
        <div>{t('backup:copy_needs_connection', { song_name: name })}</div>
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

{#if sectionShown}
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
