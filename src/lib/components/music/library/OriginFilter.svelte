<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's part of the Song Library (the interface study, additions A6 and A17): it
   * reads which of the person's songs are Downloads as they change, and asks the service once for
   * the panel which versions it shows of those it lists (A6), for the rows' marks, signed in or not,
   * as a Download needs no sign-in; whether each Download it lists is still as it was Downloaded,
   * for the "Publish" row of its menu (unedited.svelte.ts); and it places the panel's Filters (SongFilterMenu.svelte), which
   * offer the filter by where a song came from while the panel lists any Download. MusicPart places
   * it only while the music switch is on, and the panel keeps no song by its filters once the switch
   * is off.
   */
  import { untrack } from 'svelte';
  import SongFilterMenu from './SongFilterMenu.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import {
    askVersions,
    downloadsBySong,
    readOwnDownloads,
    versionsShown,
    type OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import { publishedBySong } from '$lib/music/library/publish.svelte';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import type { FactsFilterChoice } from '$lib/music/library/songFacts.svelte';

  let {
    place,
    origin,
    facts,
    onPlace,
    onOrigin,
    onFacts,
    shows,
  }: {
    place: PlaceFilterChoice | null;
    origin: OriginFilterChoice | null;
    facts: FactsFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
    onOrigin: (choice: OriginFilterChoice | null) => void;
    onFacts: (choice: FactsFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
  } = $props();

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
   * when it is asked again as the panel's songs next change. They are those the listed songs were
   * Downloaded from, for the rows' "new version", and those they were published as: an answer about
   * either also says whether the song's Library Receipt still counts (receiptRefresh.ts).
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was asked, never shown
  const asked = new Set<string>();
  $effect(() => {
    const downloads = [...downloadsBySong].filter(([songId]) => shows(songId));
    const published = [...publishedBySong].filter(([songId]) => shows(songId));
    const ids = [
      ...new Set([...downloads.map(([, source]) => source.id), ...published.map(([, id]) => id)]),
    ];
    const songIds = [...new Set([...downloads, ...published].map(([songId]) => songId))];
    const service = music.service;
    untrack(() => {
      const fresh = ids.filter((id) => !asked.has(id));
      if (service === null || fresh.length === 0) return;
      for (const id of fresh) asked.add(id);
      askVersions(service, fresh).then(
        (unanswered) => {
          for (const id of unanswered) asked.delete(id);
          const answered = new Set(fresh.filter((id) => !unanswered.includes(id)));
          if (answered.size === 0) return;
          void (async () => {
            const { refreshReceipts } = await import('$lib/music/library/receiptRefresh');
            await refreshReceipts(service, songIds, versionsShown, answered);
          })().catch((error: unknown) =>
            console.error('library: the receipts were not brought up to date', error)
          );
        },
        (error: unknown) => {
          console.error('library: the versions were not asked', error);
          for (const id of fresh) asked.delete(id);
        }
      );
    });
  });

  // Whether each Download listed is as it was Downloaded, one after another, before its "⋯" menu
  // is opened; each answer is kept until the song changes. What finds it out is loaded only once
  // the panel lists a Download.
  $effect(() => {
    const listed = songsStore.songs.flatMap((song) =>
      song.id !== null && downloadsBySong.has(song.id) && shows(song.id) ? [song.id] : []
    );
    const service = music.service;
    let stopped = false;
    untrack(() => {
      if (listed.length === 0) return;
      void (async () => {
        const { askUnedited } = await import('$lib/music/library/unedited.svelte');
        for (const id of listed) {
          if (stopped) return;
          await askUnedited(service, id);
        }
      })();
    });
    return () => {
      stopped = true;
    };
  });
</script>

<SongFilterMenu {place} {origin} {facts} {onPlace} {onOrigin} {onFacts} {shows} downloads={any} />
