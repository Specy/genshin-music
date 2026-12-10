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
   * - `failed`: the lists could not be read for another reason. A notice at the top that stays until
   *   a try reads them: what needs no songs (playing, settings, help, the blog) keeps working.
   *
   * Both take the theme's colours; the dialog is the App's own frame (DialogFrame).
   */
  import IconCircleUp from '~icons/fa6-solid/circle-up';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import { APP_NAME } from '$core/legacyConfig';
  import { updateApp as updateToNewest, type AppUpdateOutcome } from '$lib/appUpdate';
  import { storageStore, type StorageStore } from '$stores/StorageStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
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

  let overlay: HTMLDivElement | undefined = $state();
  /** From a press of Update until it answers, and on while the page reloads. */
  let updating = $state(false);
  /** Whether the last Update could not reach the newer version. */
  let offline = $state(false);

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

  /** Gives the notice's button the focus as it appears, unless the person is busy in something else. */
  function focusWhenFree(node: HTMLElement): void {
    const active = document.activeElement;
    if (active === null || active === document.body) node.querySelector('button')?.focus();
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
{:else if store.state === 'failed'}
  <div
    class="storage-notice"
    role="alert"
    aria-labelledby={failedTitleId}
    aria-describedby={failedTextId}
    {@attach focusWhenFree}
  >
    <span class="storage-notice-icon" aria-hidden="true"><IconTriangleExclamation /></span>
    <div id={failedTitleId} class="storage-notice-title">{t('storage:failed_title')}</div>
    <div id={failedTextId} class="storage-notice-text">{t('storage:failed_text')}</div>
    <div class="storage-notice-actions">
      <!-- Never disabled, which would drop the focus: a press while a try runs does nothing. -->
      <AppButton cssVar="accent" onclick={() => void store.retry()}>
        {t('storage:try_again')}
      </AppButton>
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
    grid-column: 1 / -1;
    justify-content: flex-end;
    margin-top: 0.25rem;
  }

  /* The App takes every outline away (App.css): the ring is given back, as the dialogs do. */
  .storage-notice-actions :global(button:focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }
</style>
