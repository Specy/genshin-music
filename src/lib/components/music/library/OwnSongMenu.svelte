<svelte:options css="injected" />

<script lang="ts">
  /**
   * The "⋯" of one of the person's own Published Songs, on the account page's card and on the page
   * of their figures (the interface study, 3.2 and 3.9): Open, its page in the Song Library, which
   * a hidden song has not; Publish again, from the person's song that remembers being published as
   * it, which needs that song on this device; and Take down, after the question. Each waits for the
   * one before it to settle; with no answer from the service, what needs one is disabled with the
   * reason. Loaded only while the music switch is on and someone is signed in.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconArrowUpRightFromSquare from '~icons/fa6-solid/arrow-up-right-from-square';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconTrash from '~icons/fa6-solid/trash';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import SongMenuRow from './SongMenuRow.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import type { PublishedSongState } from '$lib/music/contract';
  import { guarded } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import {
    openPublishPage,
    publishedBySong,
    readPublishedSongs,
    takeDown,
  } from '$lib/music/library/publish.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    song,
    unavailable = null,
    onGone,
  }: {
    song: { readonly id: string; readonly title: string; readonly state: PublishedSongState };
    /** Why what needs the service cannot be done now, such as no connection; null when it can. */
    unavailable?: string | null;
    /** Called once the song is not in the library under this Account any more. */
    onGone: () => void;
  } = $props();

  /** The person's song on this device that remembers being published as this one, if any. */
  const copy = $derived.by(() => {
    for (const [own, published] of publishedBySong) if (published === song.id) return own;
    return null;
  });
  const copyName = $derived(
    copy === null
      ? song.title
      : (songsStore.songs.find((one) => one.id === copy)?.name ?? song.title)
  );
  let pressing = $state(false);
  let alive = true;

  onMount(() => () => {
    alive = false;
  });

  // Which songs remember being published, read again whenever the person's songs change: the menus
  // that ask together share one read.
  $effect(() => {
    void songsStore.songs.map((one) => one.id).join();
    untrack(() => {
      readPublishedSongs().catch((error: unknown) =>
        console.error('library: the songs published were not read', error)
      );
    });
  });

  async function act(run: () => Promise<void>) {
    if (pressing) return;
    pressing = true;
    try {
      await run();
    } finally {
      if (alive) pressing = false;
    }
  }

  function withReason(text: string, reason: string | null): string {
    return reason === null ? text : `${text} · ${reason}`;
  }
</script>

<FloatingDropdown
  Icon={FaEllipsisH}
  class="own-song-more"
  style="background-color:var(--primary)"
  tooltip={t('settings:more_options')}
>
  {#if song.state === 'public'}
    <SongMenuRow
      text={t('common:open')}
      onclick={() => {
        const path = resolve('/[library=library]/song', { library: 'library' });
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the song's ID after it
        void goto(`${path}?id=${encodeURIComponent(song.id)}`);
      }}
    >
      {#snippet icon()}<IconArrowUpRightFromSquare />{/snippet}
    </SongMenuRow>
  {/if}
  <!-- The form opens for this Published Song: it checks, after the guard, that the person's song
  still remembers it. It reads the Published Song from the service, so it needs an answer. -->
  <SongMenuRow
    disabled={copy === null || unavailable !== null}
    text={withReason(
      t('publish:publish_again'),
      copy === null ? t('own_songs:not_on_device') : unavailable
    )}
    onclick={() => {
      const own = copy;
      if (own === null || unavailable !== null || pressing) return;
      const published = song.id;
      guarded(own, copyName, () => void act(() => openPublishPage(own, published)));
    }}
  >
    {#snippet icon()}<IconRotate />{/snippet}
  </SongMenuRow>
  <SongMenuRow
    disabled={unavailable !== null}
    text={withReason(t('publish:take_down'), unavailable)}
    onclick={() =>
      void act(async () => {
        const service = music.service;
        if (service === null) return;
        const taken = { id: song.id, title: song.title };
        if ((await takeDown(service, taken)) === 'gone' && alive) onGone();
      })}
  >
    {#snippet icon()}<IconTrash class="own-song-take-down-icon" />{/snippet}
  </SongMenuRow>
</FloatingDropdown>

<style>
  :global(.own-song-take-down-icon) {
    color: var(--red);
  }
</style>
