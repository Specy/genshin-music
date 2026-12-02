<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's filter by where a song came from (the interface study, the addition A17):
   * all songs, those the person made, or their Downloads, shown while the panel lists any Download.
   * It is the panel's own part of the Song Library: it reads which songs are Downloads as they
   * change, and asks the service once for the panel which versions it shows of those it lists (A6),
   * for the rows' marks, signed in or not, as a Download needs no sign-in. Signed in, its choice is
   * one of the panel's chips (SongFilters.svelte) and it shows nothing of its own. MusicPart places
   * it only while the music switch is on, and the panel keeps no song by its choice once the switch
   * is off.
   */
  import { untrack } from 'svelte';
  import IconLayerGroup from '~icons/fa6-solid/layer-group';
  import IconPenNib from '~icons/fa6-solid/pen-nib';
  import IconDownload from '~icons/fa6-solid/download';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import {
    askVersions,
    downloadsBySong,
    originFilter,
    readOwnDownloads,
    type OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    selected,
    onChange,
    shows,
  }: {
    selected: OriginFilterChoice | null;
    onChange: (choice: OriginFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
  } = $props();

  const color = $derived(ThemeProvider.getValue('accent').toString());
  const any = $derived([...downloadsBySong.keys()].some((id) => shows(id)));

  // Which songs are Downloads, read again whenever the person's songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => {
      readOwnDownloads().catch((error: unknown) =>
        console.error('library: the Downloads were not read', error)
      );
    });
  });

  /**
   * The Published Songs this panel asked about: each once while it is open, unless no answer came,
   * when it is asked again as the panel's songs next change.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was asked, never shown
  const asked = new Set<string>();
  $effect(() => {
    const ids = [
      ...new Set(
        [...downloadsBySong].filter(([songId]) => shows(songId)).map(([, source]) => source.id)
      ),
    ];
    const service = music.service;
    untrack(() => {
      const fresh = ids.filter((id) => !asked.has(id));
      if (service === null || fresh.length === 0) return;
      for (const id of fresh) asked.add(id);
      askVersions(service, fresh).then(
        (unanswered) => {
          for (const id of unanswered) asked.delete(id);
        },
        (error: unknown) => {
          console.error('library: the versions were not asked', error);
          for (const id of fresh) asked.delete(id);
        }
      );
    });
  });
</script>

{#snippet all()}<IconLayerGroup />{/snippet}
{#snippet mine()}<IconPenNib />{/snippet}
{#snippet downloads()}<IconDownload />{/snippet}

{#if !music.signedIn && (any || selected !== null)}
  <div class="origin-filter">
    <MultipleOptionSlider
      label={t('library_song:origin_label')}
      options={[
        { value: 'all', text: t('library_song:origin_all'), color, icon: all },
        { value: 'mine', text: t('library_song:origin_mine'), color, icon: mine },
        { value: 'downloads', text: t('library_song:origin_downloads'), color, icon: downloads },
      ]}
      selected={selected?.value ?? 'all'}
      onChange={(value) => onChange(value === 'all' ? null : originFilter(value))}
    />
  </div>
{/if}

<style>
  .origin-filter {
    display: flex;
    flex-shrink: 0;
    align-self: stretch;
    min-height: 2.2rem;
  }

  /* The Songs panel's search row, while this is in it: it wraps where it no longer fits, its last
     control, the page's import, staying on the right. With no filter it lays out as it always did,
     as this is loaded only with the filter. */
  :global(.row:has(> .origin-filter)) {
    flex-wrap: wrap;
  }

  :global(.row:has(> .origin-filter) > :last-child) {
    margin-left: auto;
  }
</style>
