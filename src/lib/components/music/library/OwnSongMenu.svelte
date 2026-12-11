<svelte:options css="injected" />

<script module lang="ts">
  import { game as appGameConfig } from '$game';
  import { songMemories } from '$lib/music/library/publish.svelte';
  import { songFor } from '$lib/music/library/songFor';
  import { musicGameOf } from '$lib/music/accountView';
  import type { Game } from '$lib/music/contract';
  import { songsStore } from '$stores/SongsStore.svelte';

  const appGame = musicGameOf(appGameConfig.id);

  /**
   * The person's song on this device for their Published Song `published` (songFor.ts): the one
   * published as it, else their Download of it, which is their song back as `published` is theirs
   * (the Publish page publishes it again as it), while `published` is for the App's own game, the
   * only one a new file can be published again for. `game`: `published`'s game, when it is known.
   */
  export function copyOf(published: string, game?: Game): string | null {
    const ownGame = game === undefined || appGame === null || game === appGame;
    return songFor(published, songMemories.list, ownGame ? 'own-or-download' : 'own');
  }

  /** The name of the person's song `own`, or `title` while it is not on this device. */
  export function copyNameOf(own: string | null, title: string): string {
    return own === null ? title : (songsStore.songs.find((one) => one.id === own)?.name ?? title);
  }
</script>

<script lang="ts">
  /**
   * The "⋯" of one of the person's own Published Songs, on the account page's card and on the page
   * of their figures (the interface study, 3.2 and 3.9): Open, its page in the Song Library, which
   * a hidden song has not; Share, its Library page's address, which a hidden song has not either;
   * Publish update, from the person's song that remembers being published as it, or else their
   * Download of it (copyOf), which needs that song on this device; and Take down, after the question. Each waits for the
   * one before it to settle; with no answer from the service, what needs one is disabled with the
   * reason. The toggle is an opaque inner tile, 44px square, as the "⋯" of a song's page and of an
   * author's page are, at the end of the row it is on; where the row wraps (a phone held upright) it
   * follows the figures, left of the middle. Loaded only while the music switch is on and someone is
   * signed in.
   */
  import { onMount, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { gotoAfterSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
  import { songRoute } from '$lib/music/library/addresses';
  import IconArrowUpRightFromSquare from '~icons/fa6-solid/arrow-up-right-from-square';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconShareNodes from '~icons/fa6-solid/share-nodes';
  import IconTrash from '~icons/fa6-solid/trash';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import SongMenuRow from './SongMenuRow.svelte';
  import type { PublishedSongState } from '$lib/music/contract';
  import { guarded } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import { openPublishPage, readPublishedSongs, takeDown } from '$lib/music/library/publish.svelte';
  import { sharePublishedSong } from '$lib/music/share.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    song,
    unavailable = null,
    onGone,
  }: {
    song: {
      readonly id: string;
      readonly title: string;
      readonly state: PublishedSongState;
      /** Its game, when the service said it. */
      readonly game?: Game;
    };
    /** Why what needs the service cannot be done now, such as no connection; null when it can. */
    unavailable?: string | null;
    /** Called once the song is not in the library under this Account any more. */
    onGone: () => void;
  } = $props();

  const copy = $derived(copyOf(song.id, song.game));
  const copyName = $derived(copyNameOf(copy, song.title));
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
</script>

<FloatingDropdown
  surface="library.own-song-menu"
  Icon={FaEllipsisH}
  class="own-song-more"
  tooltip={t('settings:more_options')}
>
  {#if song.state === 'public'}
    <SongMenuRow
      text={t('common:open')}
      onclick={() => {
        void gotoAfterSurfaceHistory(
          resolve('/[library=library]/song/[id]/[[slug]]', songRoute(song.id, song.title))
        );
      }}
    >
      {#snippet icon()}<IconArrowUpRightFromSquare />{/snippet}
    </SongMenuRow>
    <!-- Its Library page's address with ?from=share, as the Library page's own Share gives it
    (the music Apps' decision 0023): a hidden song has no page to share. -->
    <SongMenuRow text={t('share:share')} onclick={() => sharePublishedSong(song)}>
      {#snippet icon()}<IconShareNodes />{/snippet}
    </SongMenuRow>
  {/if}
  <!-- The form opens for this Published Song: it checks, after the guard, that the person's song
  still remembers it. It reads the Published Song from the service, so it needs an answer. -->
  <SongMenuRow
    disabled={copy === null || unavailable !== null}
    text={t('publish:publish_again')}
    reason={copy === null ? t('own_songs:not_on_device') : unavailable}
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
    text={t('publish:take_down')}
    reason={unavailable}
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

  /* The toggle, 44px square, on the inner tile its row is also drawn on, so a hairline sets it
     apart. Opaque whatever the theme: a theme's see-through primary makes --inner-tile see-through,
     so the tile is laid over the primary's own opaque colour. Open, the dropdown paints it in the
     accent itself, which the tile would cover. */
  :global(.own-song-more > .song-button) {
    width: 2.75rem;
    height: 2.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, var(--inner-tile));
    border-radius: 0.625rem;
    background-color: rgb(var(--primary-rgb));
    background-image: linear-gradient(var(--inner-tile), var(--inner-tile));
    color: inherit;
    font-size: 1.125rem;
  }

  :global(.own-song-more.floating-dropdown-active > .song-button) {
    background-image: none;
  }

  :global(.own-song-more > .song-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    :global(.own-song-more:not(.floating-dropdown-active) > .song-button:hover) {
      background-image: linear-gradient(
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile)),
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile))
      );
    }
  }
</style>
