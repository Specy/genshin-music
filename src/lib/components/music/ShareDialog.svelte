<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Share dialog (src/lib/music/share.svelte.ts): the address a song is shared by, in a field
   * that selects itself as it is focused, with a Copy button beside it; it never copies on its own,
   * as Safari no longer lets the page write to the clipboard once the link has needed a call. While
   * the link is on its way it says so; a full account is said with a way to the account page; a
   * link that could not be made, why. A song shared by its Share Link also offers Stop sharing.
   * Drawn in the App's dialog frame (DialogFrame), which holds it modal: Tab stays in it, focus goes
   * back as it closes, the App's keys do not reach the page behind it, and Escape, its Close button
   * and a press beside it close it; it has no close button in its corner, as Close is under it. Placed once in MusicShell. Inside the frame it wears the Song
   * Library's look (HANDOFF.md): the field an inner tile, and buttons a finger's height.
   */
  import IconShareNodes from '~icons/fa6-solid/share-nodes';
  import IconCopy from '~icons/fa6-solid/copy';
  import IconCheck from '~icons/fa6-solid/check';
  import IconLinkSlash from '~icons/fa6-solid/link-slash';
  import { logger } from '$stores/LoggerStore.svelte';
  import { shareDialog, stopSharing } from '$lib/music/share.svelte';
  import { t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import DialogFrame from '../shell/DialogFrame.svelte';
  import { gotoAfterSurfaceHistory } from '../shell/closesOnBack.svelte';
  import { resolve } from '$app/paths';

  const open = $derived(shareDialog.open);
  const shown = $derived(shareDialog.shown);
  const uid = $props.id();

  let field: HTMLInputElement | null = $state(null);
  /** The address last copied, so that its button says so until another is shown. */
  let copied: string | null = $state(null);

  const lead = $derived.by(() => {
    switch (shown.kind) {
      case 'making':
        return t('share:making');
      case 'ready':
        return shown.link ? t('share:link_text') : t('share:library_text');
      case 'full':
      case 'failed':
        return undefined;
    }
  });

  function goToAccount(event: MouseEvent, close: () => void) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    close();
    void gotoAfterSurfaceHistory(resolve('/[account=account]', { account: 'account' }));
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      copied = address;
      logger.success(t('library_song:link_copied'));
    } catch (error) {
      console.error('music: the link was not copied', error);
      // Selected, so that the person copies it themselves.
      field?.focus();
      field?.select();
      logger.error(t('library_song:link_not_copied'));
    }
  }
</script>

{#if open !== null}
  {#key open}
    <DialogFrame
      surface="library.share"
      class="share-dialog"
      look={{ actions: 'end' }}
      head={lead === undefined
        ? { title: t('share:title', { song_name: open.name }) }
        : { title: t('share:title', { song_name: open.name }), text: lead }}
      close={{ onclose: () => open.close(), backdrop: true }}
      modal={{ returnFocus: open.returnFocus, focus: () => field }}
    >
      {#snippet icon()}
        <IconShareNodes class="share-head-icon" />
      {/snippet}
      {#if shown.kind === 'making'}
        <div class="share-address share-address-making" aria-busy="true">
          <span class="share-making-bar"></span>
        </div>
      {:else if shown.kind === 'ready'}
        {@const address = shown.address}
        <div class="share-address">
          <label class="share-address-label" for="{uid}-address">{t('share:address_label')}</label>
          <div class="share-address-row">
            <input
              bind:this={field}
              id="{uid}-address"
              class="share-address-field"
              readonly
              value={address}
              onfocus={(event) => event.currentTarget.select()}
            />
            <span class="share-copy-slot">
              <AppButton
                class={['share-button', 'share-copy']}
                cssVar="accent"
                onclick={() => void copy(address)}
              >
                {#if copied === address}
                  <IconCheck aria-hidden="true" />
                  {t('share:copied')}
                {:else}
                  <IconCopy aria-hidden="true" />
                  {t('share:copy')}
                {/if}
              </AppButton>
            </span>
          </div>
        </div>
      {:else if shown.kind === 'full'}
        <p class="share-said" role="alert">{shown.text}</p>
        <AppLink
          class="share-account-link"
          href="/account"
          onclick={(event) => goToAccount(event, open.close)}
        >
          {t('share:open_account')}
        </AppLink>
      {:else}
        <p class="share-said" role="alert">{shown.text}</p>
      {/if}
      {#snippet actions()}
        {#if shown.kind === 'ready' && shown.link && open.songId !== null}
          {@const songId = open.songId}
          <AppButton
            class={['share-button', 'share-stop']}
            disabled={shareDialog.stopping}
            onclick={() => void stopSharing(songId, open.name)}
          >
            <IconLinkSlash aria-hidden="true" />
            {t('share:stop_sharing')}
          </AppButton>
        {/if}
        <AppButton class={['share-button', 'share-close']} onclick={() => open.close()}>
          {t('common:close')}
        </AppButton>
      {/snippet}
    </DialogFrame>
  {/key}
{/if}

<style>
  :global(.share-dialog) :global(.share-head-icon) {
    flex-shrink: 0;
    margin-top: 0.2rem;
    color: var(--icon-color);
  }

  /* The Song Library's buttons (HANDOFF.md, section 4): a finger's height; the plain ones on an
     inner tile, which stands off the dialog's card in every theme. */
  :global(.share-dialog) :global(.share-button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0 1.125rem;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
    white-space: nowrap;
  }

  :global(.share-dialog) :global(.share-close),
  :global(.share-dialog) :global(.share-stop) {
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  :global(.share-dialog) :global(.share-copy) {
    font-weight: 800;
  }

  .share-address {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .share-address-label {
    font-size: 1rem;
    font-weight: 700;
  }

  /* The field and Copy always on one line: the field takes what Copy leaves, and its address ends
     in an ellipsis (the whole of it is selected as it is focused). */
  .share-address-row {
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
  }

  .share-address-field {
    flex: 1 1 0;
    box-sizing: border-box;
    min-width: 0;
    min-height: 2.75rem;
    padding: 0 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1rem;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .share-copy-slot {
    display: flex;
    flex: 0 0 auto;
  }

  /* The field's place while the link is on its way: its height, with a bar that moves along it. */
  .share-address-making {
    position: relative;
    overflow: hidden;
    height: 2.75rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
  }

  .share-making-bar {
    position: absolute;
    inset: 0 auto 0 0;
    width: 40%;
    background: linear-gradient(
      90deg,
      transparent,
      color-mix(in srgb, var(--primary-text) 12%, transparent),
      transparent
    );
    animation: share-making 1.2s ease-in-out infinite;
  }

  @keyframes share-making {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .share-making-bar {
      animation: none;
    }
  }

  .share-said {
    margin: 0;
    font-size: 1rem;
    line-height: 1.4;
    white-space: pre-line;
  }

  :global(.share-dialog) :global(.share-account-link) {
    display: inline-block;
    margin-top: 0.5rem;
    padding-block: 0.4rem;
    color: var(--primary-text);
    font-weight: 700;
    text-decoration: underline;
  }
</style>
