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
  import IconMagnifyingGlass from '~icons/fa6-solid/magnifying-glass';
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { emit } from '$lib/telemetry';
  import { EMPTY_VIEW, libraryAddress, readSearch } from '$lib/music/library/view';
  import { LIBRARY_PATH } from '$lib/music/library/addresses';
  import { t } from '$i18n/binding.svelte';
  import AppLink from '../AppLink.svelte';
  import PageMetadata from '../shell/PageMetadata.svelte';
  import StatusCard from '../shell/StatusCard.svelte';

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
<StatusCard
  centered
  level={1}
  title={t('shared_song:gone_title')}
  tag="410"
  back={{ href: LIBRARY_PATH, label: t('library:title') }}
>
  <p>{t('shared_song:gone_text')}</p>

  {#snippet actions()}
    {#if search !== null}
      <AppLink class="status-action-link app-button-accent" href={search}>
        <IconMagnifyingGlass aria-hidden="true" />
        <span>{t('shared_song:search_library', { words })}</span>
      </AppLink>
    {/if}
    <AppLink
      class={['status-action-link', search === null && 'app-button-accent']}
      href={LIBRARY_PATH}
    >
      {t('shared_song:open_library')}
    </AppLink>
  {/snippet}
</StatusCard>
