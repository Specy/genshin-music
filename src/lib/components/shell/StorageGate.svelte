<script lang="ts">
  /**
   * What the shell says when the App cannot read the songs (StorageStore), so that an empty list is
   * never taken for songs that are gone. Mounted once, in the root layout; it draws nothing while
   * the state is `ready`. Plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
   * tasks 1.8 and 2.7.
   *
   * - `newer`: a newer version of the App has changed the songs' database, and this tab can neither
   *   read nor write it. It covers the App, as a dialog that cannot be closed: anything made now
   *   could not be saved, so the one useful thing left is Update, which reaches the newer version.
   *   Escape is taken and does nothing, Back leaves the page under it as it is, and the dialog stays
   *   until the page reloads.
   * - `waiting`, `blocked`, `moving` (task 2.7): the songs are about to be updated, or are being
   *   updated, once. Each covers the App as `newer` does, as a dialog that cannot be closed and has
   *   no button: it goes on by itself, and the dialog goes when the state changes. `moving` shows
   *   how far it has got, live.
   * - `failed`: a notice at the top that stays until a try works: what needs no songs (playing,
   *   settings, help, the blog, the Song Library, the error page) keeps working, and the lists of
   *   songs show them loading. When the library's own work failed (the open, or the update of the
   *   songs; its own words for a full disk), it also offers "Download my songs": the songs as they
   *   were kept before the update, which needs nothing but those.
   * - `opening` draws nothing: the lists show their songs loading (SongMenu).
   * - Once the App is open (`ready`), the songs the update left as they were, if any, are said in
   *   a toast, once per device: the store does that (StorageStore's `tellSkipped`). And for as long
   *   as any wait to be restored, a notice at the top says so, with the way to the Backup page,
   *   where they are restored or left: sync with the person's account waits for them meanwhile
   *   (src/lib/music/start.ts). It is a notice, not a cover: the App is usable.
   *
   * All take the theme's colours; the dialogs are the App's own frame (DialogFrame). The telemetry of
   * the states is the store's: the gate sends none.
   */
  import IconArrowsRotate from '~icons/fa6-solid/arrows-rotate';
  import IconCircleUp from '~icons/fa6-solid/circle-up';
  import IconHardDrive from '~icons/fa6-solid/hard-drive';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import IconWindowRestore from '~icons/fa6-solid/window-restore';
  import { APP_NAME } from '$core/legacyConfig';
  import { updateApp as updateToNewest, type AppUpdateOutcome } from '$lib/appUpdate';
  import { storageStore, type StorageStore } from '$stores/StorageStore.svelte';
  import { downloadCopyAndSay } from '$stores/storageMessages';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import DialogFrame from './DialogFrame.svelte';

  let {
    store = storageStore,
    updateApp = updateToNewest,
  }: {
    /** The state it shows: the build's library's unless a test gives another. */
    store?: StorageStore;
    /** Brings the tab to the newest version: $lib/appUpdate's unless a test gives another. */
    updateApp?: () => Promise<AppUpdateOutcome>;
  } = $props();

  /**
   * The flag AppInit reads as the page starts to say "Updated to version …", which its own update
   * prompt sets before it reloads; the same key, built the same way.
   */
  const UPDATE_NOTICE_KEY = APP_NAME + '_repeat_update_notice';

  const uid = $props.id();
  const failedTitleId = `${uid}-failed-title`;
  const failedTextId = `${uid}-failed-text`;
  const skippedTitleId = `${uid}-skipped-title`;
  const skippedTextId = `${uid}-skipped-text`;

  let overlay: HTMLDivElement | undefined = $state();
  /** From a press of Update until it answers, and on while the page reloads. */
  let updating = $state(false);
  /** Whether the last Update could not reach the newer version. */
  let offline = $state(false);
  /** From a press of "Download my songs" until it has said what happened. */
  let downloading = false;

  const numbers = $derived(new Intl.NumberFormat(language()));
  const progress = $derived(store.progress);
  /** The songs the update skipped that wait on the Backup page, while the App is open. */
  const skipped = $derived(store.state === 'ready' ? (store.skipped ?? 0) : 0);

  /** What the notice of `failed` says: the library's own failure, for lack of space, or a list's. */
  const failedWords = $derived(
    store.noSpace
      ? { title: t('storage:no_space_title'), text: t('storage:no_space_text') }
      : store.libraryFailed
        ? { title: t('storage:update_failed_title'), text: t('storage:update_failed_text') }
        : { title: t('storage:failed_title'), text: t('storage:failed_text') }
  );

  function readNotice(): string | null {
    try {
      return localStorage.getItem(UPDATE_NOTICE_KEY);
    } catch {
      return null;
    }
  }

  function writeNotice(value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(UPDATE_NOTICE_KEY);
      else localStorage.setItem(UPDATE_NOTICE_KEY, value);
    } catch {
      // Without storage the update still happens; only the toast after it is missed.
    }
  }

  /** "Download my songs": one at a time, and says what happened. */
  async function downloadSongs(): Promise<void> {
    if (downloading) return;
    downloading = true;
    try {
      await downloadCopyAndSay(() => store.downloadSongs());
    } finally {
      downloading = false;
    }
  }

  // A press while one runs is safe: updateApp shares the run in progress, so nothing reloads twice.
  async function update(): Promise<void> {
    updating = true;
    offline = false;
    // Set before: the reload can begin before updateApp's answer reaches this page.
    const before = readNotice();
    writeNotice('true');
    let outcome: AppUpdateOutcome = 'offline';
    try {
      outcome = await updateApp();
    } finally {
      if (outcome === 'offline') {
        writeNotice(before);
        offline = true;
        updating = false;
      }
    }
  }

  /** Gives the notice's Try again the focus as it appears, unless the person is busy in something else. */
  function focusWhenFree(node: HTMLElement): void {
    const active = document.activeElement;
    if (active === null || active === document.body)
      node.querySelector<HTMLElement>('.storage-notice-retry')?.focus();
  }
</script>

{#if store.state === 'newer'}
  <DialogFrame
    surface="app.storage-newer"
    bind:overlay
    head={{ title: t('storage:newer_title'), text: t('storage:newer_text') }}
    look={{ actions: 'end' }}
    modal={{
      returnFocus: null,
      focus: () => overlay?.querySelector<HTMLElement>('.storage-gate-update'),
      // Over the screen that asks to turn the device too: under it, a phone held upright would
      // show that screen alone, and nothing of why no song can be opened.
      foremost: true,
    }}
  >
    {#snippet icon()}
      <IconCircleUp />
    {/snippet}
    {#snippet footer()}
      <!-- Always there, so that a screen reader hears the line when it appears in it. -->
      <span role="status">{offline ? t('storage:update_offline') : ''}</span>
    {/snippet}
    {#snippet actions()}
      <AppButton class="storage-gate-update" cssVar="accent" onclick={() => void update()}>
        {updating ? t('storage:updating') : t('storage:update')}
      </AppButton>
    {/snippet}
  </DialogFrame>
{:else if store.state === 'waiting'}
  <DialogFrame
    surface="app.storage-waiting"
    head={{ title: t('storage:waiting_title'), text: t('storage:waiting_text') }}
    modal={{ returnFocus: null, foremost: true }}
  >
    {#snippet icon()}
      <IconWindowRestore />
    {/snippet}
  </DialogFrame>
{:else if store.state === 'blocked'}
  <DialogFrame
    surface="app.storage-blocked"
    head={{ title: t('storage:blocked_title'), text: t('storage:blocked_text') }}
    modal={{ returnFocus: null, foremost: true }}
  >
    {#snippet icon()}
      <IconWindowRestore />
    {/snippet}
  </DialogFrame>
{:else if store.state === 'moving'}
  <DialogFrame
    surface="app.storage-moving"
    head={{ title: t('storage:moving_title'), text: t('storage:moving_text') }}
    modal={{ returnFocus: null, foremost: true }}
  >
    {#snippet icon()}
      <IconArrowsRotate />
    {/snippet}
    <!-- The bar and the count are one progress bar for a screen reader, named by the count. -->
    <div
      class="storage-progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={progress?.total ?? 0}
      aria-valuenow={progress?.position ?? 0}
      aria-valuetext={progress === null
        ? undefined
        : t('storage:moving_progress', {
            position: numbers.format(progress.position),
            total: numbers.format(progress.total),
          })}
    >
      <div class="storage-progress-track" aria-hidden="true">
        <div
          class="storage-progress-fill"
          style:width={progress === null || progress.total === 0
            ? '0%'
            : `${Math.min(100, (progress.position / progress.total) * 100)}%`}
        ></div>
      </div>
      {#if progress !== null}
        <div class="storage-progress-count" aria-hidden="true">
          {t('storage:moving_progress', {
            position: numbers.format(progress.position),
            total: numbers.format(progress.total),
          })}
        </div>
      {/if}
    </div>
  </DialogFrame>
{:else if store.state === 'failed'}
  <div
    class="storage-notice"
    role="alert"
    aria-labelledby={failedTitleId}
    aria-describedby={failedTextId}
    {@attach focusWhenFree}
  >
    <span class="storage-notice-icon" aria-hidden="true">
      {#if store.noSpace}<IconHardDrive />{:else}<IconTriangleExclamation />{/if}
    </span>
    <div id={failedTitleId} class="storage-notice-title">{failedWords.title}</div>
    <div id={failedTextId} class="storage-notice-text">{failedWords.text}</div>
    <div class="storage-notice-actions">
      {#if store.libraryFailed}
        <!-- Never disabled either: a press while one runs does nothing. -->
        <AppButton onclick={() => void downloadSongs()}>
          {t('storage:download_songs')}
        </AppButton>
      {/if}
      <!-- Never disabled, which would drop the focus: a press while a try runs does nothing. -->
      <AppButton class="storage-notice-retry" cssVar="accent" onclick={() => void store.retry()}>
        {t('storage:try_again')}
      </AppButton>
    </div>
  </div>
{:else if skipped > 0}
  <div
    class="storage-notice"
    role="status"
    aria-labelledby={skippedTitleId}
    aria-describedby={skippedTextId}
  >
    <span class="storage-notice-icon" aria-hidden="true"><IconTriangleExclamation /></span>
    <div id={skippedTitleId} class="storage-notice-title">{t('storage:skipped_notice_title')}</div>
    <div id={skippedTextId} class="storage-notice-text">
      {t('storage:skipped_notice_text', { count: skipped, number: numbers.format(skipped) })}
    </div>
    <div class="storage-notice-actions">
      <AppLink class="storage-notice-link" href="/backup">{t('storage:open_backup')}</AppLink>
    </div>
  </div>
{/if}

<style>
  /* Over the page, under the App's dialogs (from 999) and its toasts: across the top, the screen's
     width less a rem each side on a phone, centred and no wider than a dialog on a wider screen.
     Clear of a notch at the top. */
  /* While the screen that asks to turn the device is up (AppInit's `.rotate-screen`, at 1000, drawn
     only on the pages that need the device turned and only while it is upright), the notice goes
     over it: that screen hides the lists, and the notice is what says why they would be empty. */
  @media screen and (orientation: portrait) {
    :global(body:has(.rotate-screen)) .storage-notice {
      z-index: 1001;
    }
  }

  .storage-notice {
    position: fixed;
    top: max(0.8rem, env(safe-area-inset-top));
    right: 0;
    left: 0;
    z-index: 998;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.25rem 0.5rem;
    box-sizing: border-box;
    width: min(32rem, calc(100vw - 2rem));
    margin: 0 auto;
    padding: 0.75rem;
    /* floored and blurred where see-through, as the dialogs are: ThemeVars' FLOATING SURFACES */
    background-color: var(--floating-primary);
    -webkit-backdrop-filter: var(--floating-primary-blur);
    backdrop-filter: var(--floating-primary-blur);
    color: var(--primary-text);
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    word-break: break-word;
  }

  /* The titled head of the dialogs and toasts: the icon at the top left, the title on one line
     beside it, the text under the two at the whole width. */
  .storage-notice-icon {
    display: flex;
    align-items: center;
    font-size: 1.1rem;
    color: var(--icon-color);
  }

  .storage-notice-title {
    overflow: hidden;
    font-size: 1.1rem;
    font-weight: bold;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .storage-notice-text {
    grid-column: 1 / -1;
    font-size: 0.9rem;
    opacity: 0.85;
  }

  .storage-notice-actions {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }

  /* The update's progress, under the dialog's words: a bar in the accent on the secondary colour,
     and the count under it. */
  .storage-progress {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding-top: 0.25rem;
  }

  .storage-progress-track {
    height: 0.5rem;
    overflow: hidden;
    border-radius: 0.25rem;
    background-color: var(--secondary);
  }

  .storage-progress-fill {
    height: 100%;
    border-radius: inherit;
    background-color: var(--accent);
    transition: width 0.2s;
  }

  .storage-progress-count {
    font-size: 0.9rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
  }

  /* The way to the Backup page, drawn as the App's buttons are, in the accent. */
  .storage-notice-actions :global(.storage-notice-link) {
    display: inline-flex;
    align-items: center;
    padding: 0.5rem 0.9rem;
    border-radius: 0.4rem;
    background-color: var(--accent);
    color: var(--accent-text);
    text-decoration: none;
  }

  .storage-notice-actions :global(.storage-notice-link:focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }

  /* The App takes every outline away (App.css): the ring is given back, as the dialogs do. */
  .storage-notice-actions :global(button:focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }
</style>
