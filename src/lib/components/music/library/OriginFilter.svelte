<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's part of the Song Library (the interface study, additions A6 and A17): it
   * reads which of the person's songs are Downloads, and which they published, as they change, and asks the service once for
   * the panel which versions it shows of those it lists (A6), for the rows' marks, signed in or not,
   * as a Download needs no sign-in; whether each Download it lists is still as it was Downloaded,
   * for the "Publish" row of its menu (unedited.svelte.ts) and for the line under its name
   * (SongCredits.svelte); and it places the panel's Filters (SongFilterMenu.svelte), which offer
   * the filter by where a song came from while the panel lists any Download, and the one by who
   * last edited a song while it lists any song that one would keep. MusicPart places
   * it only while the music switch is on, and the panel keeps no song by its filters once the switch
   * is off.
   */
  import { untrack } from 'svelte';
  import SongFilterMenu from './SongFilterMenu.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import {
    askVersions,
    creditedSongs,
    creditsOf,
    downloadsBySong,
    readOwnDownloads,
    readRememberedEditors,
    versionsShown,
    type EditedFilterChoice,
    type OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { publishedBySong, readPublishedSongs } from '$lib/music/library/publish.svelte';
  import type { MusicAppService } from '$lib/music/service';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import type { FactsFilterChoice } from '$lib/music/library/songFacts.svelte';

  let {
    place,
    origin,
    edited,
    facts,
    onPlace,
    onOrigin,
    onEdited,
    onFacts,
    shows,
  }: {
    place: PlaceFilterChoice | null;
    origin: OriginFilterChoice | null;
    edited: EditedFilterChoice | null;
    facts: FactsFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
    onOrigin: (choice: OriginFilterChoice | null) => void;
    onEdited: (choice: EditedFilterChoice | null) => void;
    onFacts: (choice: FactsFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
  } = $props();

  const any = $derived([...downloadsBySong.keys()].some((id) => shows(id)));
  // Whether a listed song was last edited by the person or by another: the filter by who last
  // edited is offered then.
  const anyEdited = $derived(
    [...creditedSongs.keys()].some((id) => {
      const kind = creditsOf(id).edited?.kind;
      return (kind === 'you' || kind === 'other') && shows(id);
    })
  );

  // Which songs are Downloads, which the person published, and what each says of who edited it,
  // for the line under each row's name (SongCredits), read again whenever the person's songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => {
      readOwnDownloads().catch((error: unknown) =>
        console.error('library: the Downloads were not read', error)
      );
      readPublishedSongs().catch((error: unknown) =>
        console.error('library: the songs published were not read', error)
      );
    });
  });

  // Who "you" are changes with a sign-in and a sign-out, and the profile read at a sign-in is
  // remembered on the device then: what the device remembers is read again (ownDownloads).
  $effect(() => {
    void accountStore.state.kind;
    untrack(() => readRememberedEditors());
  });

  /** Each listed song with a Published Song it names: the one it was Downloaded from, the one it was published as. */
  function listedPairs(): (readonly [songId: string, publishedId: string])[] {
    return [
      ...[...downloadsBySong].flatMap(([songId, source]) =>
        shows(songId) ? [[songId, source.id] as const] : []
      ),
      ...[...publishedBySong].flatMap(([songId, id]) =>
        shows(songId) ? [[songId, id] as const] : []
      ),
    ];
  }

  /**
   * The Published Songs this panel asked about: each once while it is open, unless no answer came,
   * when it is asked again as the panel's songs next change. They are those the listed songs were
   * Downloaded from, for the rows' "new version", and those they were published as: an answer about
   * either also says whether the song's Library Receipt still counts (receiptRefresh.ts).
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was asked, never shown
  const asked = new Set<string>();
  /** Those an answer came about, while this panel is open. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was answered, never shown
  const answered = new Set<string>();
  /**
   * Each listed song, with a Published Song it names, whose receipts were brought up to date with
   * the answer about that one (`song:published`): once each, while this panel is open.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was done, never shown
  const refreshed = new Set<string>();
  /** The refreshes, one after another: each reads the songs as the one before left them. */
  let refreshing: Promise<void> = Promise.resolve();
  let closed = false;
  $effect(() => () => {
    closed = true;
  });

  /**
   * Brings up to date the receipts of the listed songs that were not yet, for the Published Songs
   * answered about. Songs are read as they are listed now, not as they were when the answer was
   * asked for: the Downloads and the songs published are read apart, and a song can come to the
   * list (by sync, by an import) after the Published Song it names was answered about.
   */
  function refreshDue(service: MusicAppService) {
    if (closed || music.service !== service) return;
    const due = listedPairs().filter(
      ([songId, id]) => answered.has(id) && !refreshed.has(`${songId}:${id}`)
    );
    if (due.length === 0) return;
    for (const [songId, id] of due) refreshed.add(`${songId}:${id}`);
    const songIds = [...new Set(due.map(([songId]) => songId))];
    const about = new Set(due.map(([, id]) => id));
    refreshing = refreshing
      .then(async () => {
        const { refreshReceipts } = await import('$lib/music/library/receiptRefresh');
        await refreshReceipts(service, songIds, versionsShown, about);
      })
      .catch((error: unknown) =>
        console.error('library: the receipts were not brought up to date', error)
      );
  }

  $effect(() => {
    const ids = [...new Set(listedPairs().map(([, id]) => id))];
    const service = music.service;
    untrack(() => {
      if (service === null) return;
      const fresh = ids.filter((id) => !asked.has(id));
      for (const id of fresh) asked.add(id);
      if (fresh.length > 0)
        askVersions(service, fresh).then(
          (unanswered) => {
            for (const id of fresh)
              if (unanswered.includes(id)) asked.delete(id);
              else answered.add(id);
            refreshDue(service);
          },
          (error: unknown) => {
            console.error('library: the versions were not asked', error);
            for (const id of fresh) asked.delete(id);
          }
        );
      refreshDue(service);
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

<SongFilterMenu
  {place}
  {origin}
  {edited}
  {facts}
  {onPlace}
  {onOrigin}
  {onEdited}
  {onFacts}
  {shows}
  downloads={any}
  edits={anyEdited}
/>
