<svelte:options css="injected" />

<script lang="ts">
  /**
   * What a Share Link's address shows once the link no longer works (the share-links design; the
   * music Apps' decision 0023): its sharer stopped sharing, the song left their account, or the link
   * was ended after a report. The server answers such an address 410 Gone, with this in its page
   * (src/routes/[shared=shared]/+error.svelte), and the link's own page shows it too when the link
   * ends while it is open, or is read in the browser (SharedSongPage). Its title in the place of the
   * song's, never a name of the song; a search of the Song Library for the words of the address's
   * slug when it has one, the song's title as the link last had it; and a way to the Library.
   * Counted once as it shows (library.share.opened, gone).
   */
  import { onMount } from 'svelte';
  import IconLinkSlash from '~icons/fa6-solid/link-slash';
  import IconMagnifyingGlass from '~icons/fa6-solid/magnifying-glass';
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { emit } from '$lib/telemetry';
  import { EMPTY_VIEW, libraryAddress, readSearch } from '$lib/music/library/view';
  import { LIBRARY_PATH } from '$lib/music/library/addresses';
  import { t } from '$i18n/binding.svelte';
  import AppLink from '../AppLink.svelte';
  import PageHeading from '../shell/PageHeading.svelte';
  import PageMetadata from '../shell/PageMetadata.svelte';

  let {
    slug,
  }: {
    /** The address's slug, as it was given; none for an address without one. */ slug?: string;
  } = $props();

  /** The slug's words, as the Song Library's search takes them: '' when there are none to search. */
  const words = $derived(readSearch((slug ?? '').replace(/-+/g, ' ')));
  const search = $derived(
    words === '' ? null : `${LIBRARY_PATH}?${libraryAddress({ ...EMPTY_VIEW, search: words })}`
  );

  onMount(() => {
    emit('library.share.opened', { detail: 'gone' });
  });
</script>

<PageMetadata
  image={SHARE_IMAGES.library}
  text={documentTitle(t('shared_song:gone_title'))}
  description={t('shared_song:gone_text')}
/>
<PageHeading text={t('shared_song:gone_title')} />
<div class={['shared-gone', 'glass']} role="status">
  <IconLinkSlash class="shared-gone-icon" aria-hidden="true" />
  <h2 class="shared-gone-title">{t('shared_song:gone_title')}</h2>
  <p class="shared-gone-text">{t('shared_song:gone_text')}</p>
  <div class="shared-gone-actions">
    {#if search !== null}
      <AppLink class={['shared-gone-button', 'shared-gone-search']} href={search}>
        <IconMagnifyingGlass aria-hidden="true" />
        <span>{t('shared_song:search_library', { words })}</span>
      </AppLink>
    {/if}
    <AppLink
      class={['shared-gone-button', search === null && 'shared-gone-search']}
      href={LIBRARY_PATH}
    >
      {t('shared_song:open_library')}
    </AppLink>
  </div>
</div>

<style>
  .shared-gone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
    max-width: 36rem;
    margin: 2rem auto 0;
    padding: 2rem 1.75rem;
    border-radius: var(--radius-panel);
    text-align: center;
  }

  .shared-gone :global(.shared-gone-icon) {
    width: 2.25rem;
    height: 2.25rem;
    color: var(--text-quiet);
  }

  .shared-gone-title {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.15;
  }

  .shared-gone-text {
    margin: 0;
    color: var(--text-quiet);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.45;
  }

  .shared-gone-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.625rem;
    width: 100%;
    margin-top: 0.5rem;
  }

  /* A finger's height, as the Library's buttons are: the first the accent, the other a quiet tile. */
  .shared-gone-actions :global(.shared-gone-button) {
    display: inline-flex;
    flex: 1 1 14rem;
    justify-content: center;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
    min-height: 3rem;
    padding: 0.5rem 1.25rem;
    border-radius: 0.75rem;
    background-color: var(--inner-tile);
    box-shadow: var(--bevel);
    color: var(--primary-text);
    font-weight: 700;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .shared-gone-actions :global(.shared-gone-search) {
    background-color: var(--accent);
    box-shadow: none;
    color: var(--accent-text);
  }

  .shared-gone-actions :global(.shared-gone-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .shared-gone-actions :global(.shared-gone-button:hover) {
      filter: brightness(1.08);
    }
  }
</style>
