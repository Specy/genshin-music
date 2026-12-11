<script module lang="ts">
  import type { SongStorable } from '$core/Songs/Song.svelte';

  // Named separately, not inlined into the `generics` attribute below: that
  // attribute is a plain string Svelte's tokenizer brace-balance-scans
  // before the type-checker sees it, and a literal `{...}` object type
  // inside the string breaks that scan (misreports the script tag as left
  // open). A named type reference avoids the collision.
  export type SongMenuRowProps = { data: SongStorable };

  // `SongComponent` is a component reference (`Component<T>`), not a
  // snippet: every call site passes an actual component with its own local
  // state (e.g. a SongRow that resolves data async), which a snippet can't
  // own the way a component can.
  //
  // MIND THE COMMENTS IN THIS FILE: a svelte-check bug misreports a phantom
  // "script left open" error on a generics-attributed component when the same
  // file has both a style block and a comment that spells out a literal
  // script or style tag name in brackets. This file now carries its own style
  // block (the .create-folder button at the bottom), so every comment here is
  // deliberately worded to keep those tag names out of brackets - keep it
  // that way. SongMenuSearch.svelte holds its own styles for the same reason.
</script>

<script lang="ts" generics="T extends SongMenuRowProps">
  import { onDestroy, tick, untrack, type Component, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import FuzzySearch from 'fuzzy-search';
  import { Folder } from '$core/Folder';
  import type { SongType } from '$core/Songs/Song.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import Row from './layout/Row.svelte';
  import SongFolder from './SongFolder.svelte';
  import SongFolderContent from './SongFolderContent.svelte';
  import SongMenuSearch from './SongMenuSearch.svelte';
  import PlaceStatus from './music/PlaceStatus.svelte';
  import OriginFilter from './music/library/OriginFilter.svelte';
  import { music } from '$lib/music/switch.svelte';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import type {
    EditedFilterChoice,
    OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import type { FactsFilterChoice } from '$lib/music/library/songFacts.svelte';
  import SelectionRow from './SelectionRow.svelte';
  import SelectionStrip from './SelectionStrip.svelte';
  import { SongSelection, provideSongSelection } from './songSelection.svelte';
  import { listedWithTicked, stillTicked } from './songSelection';
  import type { TickedSong } from './songSelectionActions';
  import { longPress } from './longPress';

  let {
    songs,
    SongComponent,
    componentProps,
    class: cls = '',
    style = '',
    baseType,
    exclude,
    onCreateFolder,
    actions,
    places = true,
    selectable = false,
    revealSong = null,
  }: {
    songs: SongStorable[];
    SongComponent: Component<T>;
    componentProps: Omit<T, 'data'>;
    class?: ClassValue;
    style?: string;
    baseType?: SongType;
    exclude?: SongType[];
    onCreateFolder?: () => void;
    //the page's own import control (each page imports a different song kind),
    //the panel's own buttons, rendered after the search field in the same row (Import, Compose song)
    actions?: Snippet;
    //whether this is a Songs panel, which shows where the songs are kept (its status line and
    //its filter by place) while the music switch is on; a list that only picks a song does not
    places?: boolean;
    //whether this panel has a Selection (CONTEXT.md): its rows carry a song's actions, so several
    //songs can be ticked and acted on together. Read once, as the panel is made
    selectable?: boolean;
    //a song to reveal in this panel: opens its folder, centers its row, and briefly highlights it
    revealSong?: { readonly id: string } | null;
  } = $props();

  // The panel's Selection, kept as long as the panel is, through the menu closing and its tabs
  // changing; null in a list without one, which also hides that of any panel around it.
  const selection = untrack(() => selectable) ? new SongSelection() : null;
  provideSongSelection(selection);
  const selecting = $derived(selection?.active ?? false);

  let searchValue = $state('');
  // Where each song is kept, while the music switch is on and the person signed in: the filter by
  // place, null for every song, and the song whose row the status line asked to show.
  let placeFilter: PlaceFilterChoice | null = $state.raw(null);
  // Where each song came from, while the music switch is on: the filter of the person's own songs
  // from their Downloads, null for every song. Its choice outlives its control, which goes with the
  // switch: with the switch off the panel keeps no song by it.
  let originFilter: OriginFilterChoice | null = $state.raw(null);
  // Who last edited a song, while the music switch is on, as the one by origin: the person or
  // another person (songCredits.ts), null for every song.
  let editedFilter: EditedFilterChoice | null = $state.raw(null);
  // The filter by Complexity and length, while the music switch is on, as the one by origin: null
  // for every song.
  let factsFilter: FactsFilterChoice | null = $state.raw(null);
  let menuEl: HTMLDivElement | undefined = $state();
  let revealing: { readonly id: string; readonly instant?: boolean } | null = $state.raw(
    untrack(() =>
      revealSong !== null && songReadyToReveal(revealSong.id)
        ? { id: revealSong.id, instant: true }
        : null
    )
  );
  let highlightedId: string | null = $state(null);
  let completedReveal: { readonly id: string } | null = null;
  let revealRun = 0;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;

  function isInFolder(folders: Folder[], song: SongStorable) {
    return folders.some((f) => f.id === song.folderId);
  }

  // Whether `id` is listed by this panel and its containing folder is ready (if it belongs to a
  // custom folder whose metadata is currently mid-sync, wait for that sync so we open the custom
  // folder instead of falling back to the default folder).
  function songReadyToReveal(id: string): boolean {
    const song = songs.find((s) => s.id === id && !exclude?.includes(s.type));
    if (song === undefined) return false;
    if (song.folderId !== null && !isInFolder(folderStore.folders, song) && folderStore.syncing)
      return false;
    return true;
  }

  function clearHighlight() {
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    highlightedId = null;
  }

  onDestroy(() => {
    revealRun += 1;
    clearHighlight();
  });

  async function centerRow(id: string, run: number) {
    await tick();
    if (run !== revealRun) return;
    // Clear the one-shot folder open request now that the folder has adopted it, so closing
    // the folder and later clearing a search will never pop it back open.
    if (revealing?.id === id) revealing = null;
    const row = menuEl?.querySelector<HTMLElement>(`[data-song-row="${CSS.escape(id)}"]`);
    if (row === null || row === undefined) return;
    row.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    const titleButton = row.querySelector<HTMLElement>('.song-row-title');
    titleButton?.focus({ preventScroll: true });
    clearHighlight();
    highlightedId = id;
    highlightTimer = setTimeout(() => {
      if (highlightedId === id) highlightedId = null;
      highlightTimer = null;
    }, 2000);
  }

  $effect(() => {
    const request = revealSong;
    if (request === null) {
      completedReveal = null;
      revealRun += 1;
      clearHighlight();
      return;
    }
    if (request === completedReveal) return;
    if (!songReadyToReveal(request.id)) return;
    completedReveal = request;
    const run = ++revealRun;
    untrack(() => {
      if (selection?.active) selection.close();
      searchValue = '';
      placeFilter = null;
      originFilter = null;
      editedFilter = null;
      factsFilter = null;
      if (revealing?.id !== request.id) {
        revealing = { id: request.id, instant: true };
      }
      void centerRow(request.id, run);
    });
  });

  // The songs this panel may ever list: every song but those of the kinds it excludes.
  const listable = $derived(songs.filter((s) => !exclude?.includes(s.type)));
  // The ticked songs that still exist: one removed meanwhile (by sync, by another tab) drops out.
  const tickedSongs: TickedSong[] = $derived.by(() => {
    if (selection === null || !selecting) return [];
    const byId = new Map(listable.flatMap((s) => (s.id === null ? [] : [[s.id, s] as const])));
    return stillTicked(selection.ticked, byId).map((id) => {
      const song = byId.get(id)!;
      return { id, name: song.name, type: song.type };
    });
  });

  const filteredSongs = $derived.by(() => {
    const excluded = listable.filter(
      (s) =>
        (placeFilter === null || placeFilter.keep(s.id)) &&
        (originFilter === null || !music.on || originFilter.keep(s.id)) &&
        (editedFilter === null || !music.on || editedFilter.keep(s.id)) &&
        (factsFilter === null || !music.on || factsFilter.keep(s.id))
    );
    const passing =
      searchValue === ''
        ? excluded
        : new FuzzySearch(excluded, ['name'], { caseSensitive: false, sort: true }).search(
            searchValue
          );
    // While selecting, a ticked song stays listed whatever the search and the filters say, after
    // the songs they let through.
    if (selection === null || !selecting) return passing;
    return listedWithTicked(listable, passing, selection.ticked);
  });
  const listedIds = $derived(filteredSongs.flatMap((s) => (s.id === null ? [] : [s.id])));

  // filterType has 3 possible values, but only 'alphabetical' sorts - the
  // other two are equivalent, so they collapse into the one ternary below
  // rather than a 3-way branch.
  const folders = $derived.by(() => {
    return folderStore.folders.map((folder) => {
      const clone = folder.clone();
      const filtered = filteredSongs.filter((song) => song.folderId === folder.id);
      clone.songs =
        folder.filterType === 'alphabetical'
          ? filtered.sort((a, b) => a.name.localeCompare(b.name))
          : filtered;
      return clone;
    });
  });

  const noFolderComposed = $derived(
    new Folder(
      t('menu:composed'),
      null,
      filteredSongs.filter((song) => !isInFolder(folders, song) && song.type === 'composed')
    )
  );
  const noFolderRecorded = $derived(
    new Folder(
      t('menu:recorded'),
      null,
      filteredSongs.filter((song) => !isInFolder(folders, song) && song.type === 'recorded')
    )
  );
  // QUIRK: this name is the literal, untranslated string "Vsrg" - the other
  // two folders above use t('menu:composed')/t('menu:recorded').
  const noFolderVsrg = $derived(
    new Folder(
      'Vsrg',
      null,
      filteredSongs.filter((song) => !isInFolder(folders, song) && song.type === 'vsrg')
    )
  );

  // Until the songs have been read once, an empty list is not known to be empty: the songs may be
  // being updated, or could not be read (StorageGate says which). It says it is loading, over the
  // folders, and no folder says "no songs here"; the same while the folders of the songs listed have
  // not been read once.
  const loading = $derived(
    (!songsStore.loaded && songs.length === 0) ||
      (!folderStore.loaded &&
        folderStore.folders.length === 0 &&
        songs.some((song) => song.folderId !== null))
  );

  // The folders and the search field are the panel's wells, in tones ThemeVars.svelte derives
  // from the theme's menu_background (its PAPER'S TONES).
  const wellColor = 'var(--menu-well)';
  const wellText = 'var(--menu-well-text)';

  // `{...componentProps, data: song}` structurally equals T for any real
  // instantiation (the generic bound `T extends {data: SongStorable}`
  // guarantees it), but TypeScript can't prove that reduction for an
  // unresolved generic - hence the cast, done once here and reused at
  // every SongComponent call site below.
  function rowProps(song: SongStorable): T {
    return { ...componentProps, data: song } as T;
  }

  // The request to open a folder that holds the song whose row is being shown: a new one for each
  // press, so that a folder closed again since opens again.
  function openRequestFor(folderSongs: SongStorable[]): { readonly instant?: boolean } | null {
    const target = revealing;
    return target !== null && folderSongs.some((song) => song.id === target.id) ? target : null;
  }

  // Whether this panel lists the song, whatever its search and its filter by place.
  function shows(id: string): boolean {
    return songs.some((song) => song.id === id && !exclude?.includes(song.type));
  }

  // Shows the row of a song this panel lists: its folder opened, the search and the filters
  // cleared. The status line, a part behind the switch, then moves to its mark (PlaceStatus).
  function reveal(id: string): void {
    if (!shows(id)) return;
    searchValue = '';
    placeFilter = null;
    originFilter = null;
    editedFilter = null;
    factsFilter = null;
    revealing = { id };
  }

  // Keeps as many of the panel's buttons beside the search field as fit with the field at its
  // smallest, by priority: the last button first (the panel's main action, the accent one), then
  // the others from the left; one that does not fit is passed over for the next. Each passed over
  // is marked `data-above` and moves to the line above the field (the style block below): as the
  // room only shrinks, none of them fits the field's line after the others, so flex never pulls
  // one back down.
  // The buttons are the caller's, rendered once by the snippet, so they are marked rather than
  // moved: their DOM order, and so their order within each line, stays the caller's.
  function prioritizeActions(actionsEl: HTMLElement) {
    const row = actionsEl.parentElement;
    if (row === null) return;
    const search = row.firstElementChild;

    function place() {
      if (row === null) return;
      // a FilePicker's hidden file input is a child too: it takes no room, so it has no say
      const items = [...actionsEl.children].filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el.getClientRects().length > 0
      );
      const rowStyle = getComputedStyle(row);
      const gap = parseFloat(rowStyle.columnGap) || 0;
      const searchMin =
        search instanceof HTMLElement ? parseFloat(getComputedStyle(search).flexBasis) || 0 : 0;
      // a pixel of slack for sub-pixel widths, so a button that just fits does not wrap the line
      let room = row.clientWidth - searchMin - 1;
      const byPriority = items.length === 0 ? [] : [items[items.length - 1], ...items.slice(0, -1)];
      for (const item of byPriority) {
        const needs = item.getBoundingClientRect().width + gap;
        if (needs <= room) {
          room -= needs;
          item.removeAttribute('data-above');
        } else {
          item.setAttribute('data-above', '');
        }
      }
    }

    const sizes = new ResizeObserver(place);
    function observeAll() {
      sizes.disconnect();
      sizes.observe(row!);
      for (const el of actionsEl.children) sizes.observe(el);
      place();
    }
    // a button the caller shows or hides changes the set to place
    const children = new MutationObserver(observeAll);
    children.observe(actionsEl, { childList: true });
    observeAll();
    return () => {
      sizes.disconnect();
      children.disconnect();
    };
  }
</script>

{#snippet row(song: SongStorable)}
  {#if selection !== null && selecting}
    <SelectionRow {song} {selection} />
  {:else if selection !== null}
    <!-- Lays out nothing of its own: it names the song for a long press on its row. -->
    <div
      class={['song-press', song.id !== null && song.id === highlightedId && 'song-row-revealed']}
      data-song-id={song.id}
    >
      <SongComponent {...rowProps(song)} />
    </div>
  {:else}
    <div
      class={[
        'song-row-slot',
        song.id !== null && song.id === highlightedId && 'song-row-revealed',
      ]}
    >
      <SongComponent {...rowProps(song)} />
    </div>
  {/if}
{/snippet}

<div
  bind:this={menuEl}
  class={['song-menu', cls]}
  {style}
  {@attach selection !== null &&
    longPress({
      enabled: () => !selection.active,
      onLongPress: (id) => selection.start([id], 'long-press'),
    })}
>
  {#if places && music.on}
    <PlaceStatus part="top" {shows} {reveal} />
  {/if}
  <!-- The Filters button ends the search field, and its panel opens over the list, under the
       row (the positioned element it is placed in): the panel's part of the Song Library places
       both, while the switch is on. -->
  <Row gap="0.375rem" class="song-menu-search-row">
    <SongMenuSearch
      value={searchValue}
      onInput={(v) => (searchValue = v)}
      backgroundColor={wellColor}
      textColor={wellText}
    >
      {#snippet filters()}
        {#if places && music.on}
          <OriginFilter
            place={placeFilter}
            origin={originFilter}
            edited={editedFilter}
            facts={factsFilter}
            onPlace={(choice) => (placeFilter = choice)}
            onOrigin={(choice) => (originFilter = choice)}
            onEdited={(choice) => (editedFilter = choice)}
            onFacts={(choice) => (factsFilter = choice)}
            {shows}
          />
        {/if}
      {/snippet}
    </SongMenuSearch>
    {#if actions}
      <div class="song-menu-actions" {@attach prioritizeActions}>{@render actions()}</div>
    {/if}
  </Row>
  {#if selection !== null && selecting}
    <SelectionStrip {selection} listed={listedIds} songs={tickedSongs} />
  {/if}

  {#if loading}
    <div class="song-menu-loading" role="status">{t('menu:songs_loading')}</div>
  {/if}
  {#if !exclude?.includes('composed')}
    <SongFolder
      backgroundColor={wellColor}
      headerColor={wellText}
      color={wellText}
      data={noFolderComposed}
      isDefault={true}
      defaultOpen={baseType === 'composed'}
      openRequest={openRequestFor(noFolderComposed.songs)}
      {places}
    >
      <SongFolderContent>
        {#each noFolderComposed.songs as song (song.id)}
          {@render row(song)}
        {/each}
        {#if noFolderComposed.songs.length === 0 && !loading}
          <div class="folder-hint">{t('menu:hint_no_recorded_songs')}</div>
        {/if}
      </SongFolderContent>
    </SongFolder>
  {/if}

  {#if !exclude?.includes('recorded')}
    <SongFolder
      backgroundColor={wellColor}
      headerColor={wellText}
      color={wellText}
      data={noFolderRecorded}
      isDefault={true}
      defaultOpen={baseType === 'recorded'}
      openRequest={openRequestFor(noFolderRecorded.songs)}
      {places}
    >
      <SongFolderContent>
        {#each noFolderRecorded.songs as song (song.id)}
          {@render row(song)}
        {/each}
        {#if noFolderRecorded.songs.length === 0 && !loading}
          <div class="folder-hint">{t('menu:hint_no_recorded_songs')}</div>
        {/if}
      </SongFolderContent>
    </SongFolder>
  {/if}

  {#if !exclude?.includes('vsrg')}
    <!-- QUIRK: defaultOpen checks baseType === 'recorded', the same
             condition as the Recorded folder above, not baseType === 'vsrg' -
             a copy-paste bug in the original app, reproduced rather than
             corrected. -->
    <SongFolder
      backgroundColor={wellColor}
      headerColor={wellText}
      color={wellText}
      data={noFolderVsrg}
      isDefault={true}
      defaultOpen={baseType === 'recorded'}
      openRequest={openRequestFor(noFolderVsrg.songs)}
      {places}
    >
      <SongFolderContent>
        {#each noFolderVsrg.songs as song (song.id)}
          {@render row(song)}
        {/each}
        {#if noFolderVsrg.songs.length === 0 && !loading}
          <div class="folder-hint">{t('menu:hint_no_songs_in_folder')}</div>
        {/if}
      </SongFolderContent>
    </SongFolder>
  {/if}

  {#each folders as folder (folder.id)}
    {@const composed = folder.songs.filter((song) => song.type === 'composed')}
    {@const recorded = folder.songs.filter((song) => song.type === 'recorded')}
    {@const vsrg = folder.songs.filter((song) => song.type === 'vsrg')}
    <SongFolder
      backgroundColor={wellColor}
      headerColor={wellText}
      color={wellText}
      data={folder}
      openRequest={openRequestFor(folder.songs)}
      {places}
    >
      {#if !exclude?.includes('composed') && composed.length > 0}
        <SongFolderContent title="Composed">
          {#each composed as song (song.id)}
            {@render row(song)}
          {/each}
        </SongFolderContent>
      {/if}
      {#if !exclude?.includes('recorded') && recorded.length > 0}
        <SongFolderContent title="Recorded">
          {#each recorded as song (song.id)}
            {@render row(song)}
          {/each}
        </SongFolderContent>
      {/if}
      {#if !exclude?.includes('vsrg') && vsrg.length > 0}
        <SongFolderContent title="Vsrg">
          {#each vsrg as song (song.id)}
            {@render row(song)}
          {/each}
        </SongFolderContent>
      {/if}
      <!-- QUIRK: this emptiness check ignores `exclude` - it looks at
                 raw composed/recorded/vsrg counts, not whether those types are
                 individually excluded above. A folder containing only an
                 excluded type shows neither the type's content nor this empty
                 message, leaving a blank body. Reproduced exactly. -->
      {#if composed.length === 0 && recorded.length === 0 && vsrg.length === 0 && !loading}
        <div class="folder-hint folder-hint-own">{t('menu:folder_empty')}</div>
      {/if}
    </SongFolder>
  {/each}

  <!-- Outlined in the folders' own background color and left transparent, so
       it reads as the empty slot at the end of the folder list rather than as
       another control in the search row. -->
  {#if onCreateFolder}
    <button class="create-folder" onclick={onCreateFolder}>
      <svg
        stroke="currentColor"
        fill="currentColor"
        stroke-width="0"
        viewBox="0 0 448 512"
        height="1em"
        width="1em"
        xmlns="http://www.w3.org/2000/svg"
        ><path
          d="M416 208H272V64c0-17.67-14.33-32-32-32h-32c-17.67 0-32 14.33-32 32v144H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h144v144c0 17.67 14.33 32 32 32h32c17.67 0 32-14.33 32-32V304h144c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
        /></svg
      >
      {t('menu:create_folder')}
    </button>
  {/if}

  {#if places && music.on}
    <PlaceStatus part="bottom" {shows} {reveal} />
  {/if}
</div>

<style>
  /* Over the folders until the songs have been read once. */
  .song-menu-loading {
    padding: 0.7rem;
    border-radius: 0.4rem;
    background-color: var(--menu-well);
    color: var(--menu-well-text);
    font-size: 0.9rem;
    opacity: 0.85;
  }

  /* What an empty folder says in place of its rows. */
  .folder-hint {
    padding: 0.2rem;
    font-size: 0.9rem;
  }

  /* a folder of the person's own, which has no SongFolderContent round its hint */
  .folder-hint-own {
    padding: 0 0.7rem 0.7rem;
  }

  /* The panel's blocks (the search row, each folder, the "Create folder" slot) 0.375rem apart. */
  .song-menu {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    /* fills the panel it is in, so the signed-out line (PlaceStatus' bottom part) can sit at the
       panel's bottom, over its foot, however few folders there are */
    flex-grow: 1;
  }

  /* SongMenuSearch's row, a layout component's: the Filters panel opens under it, over the list.
     The field and the panel's own buttons share one line, the field taking what the buttons leave. */
  :global(.song-menu-search-row) {
    position: relative;
    flex-wrap: wrap-reverse;
    justify-content: flex-end;
    align-items: center;
  }

  /* The panel's buttons are items of the row itself, so each one wraps on its own, and before the
     field gives up its room: prioritizeActions keeps beside the field (order 1, after it) the ones
     that fit with the field at 9rem, by priority, and marks the rest `data-above`. Those come after
     them (order 2), so they start a new line, which the reversed wrap puts ABOVE the field, at its
     right end. Too narrow even for them alone, they wrap among themselves. */
  .song-menu-actions {
    display: contents;
  }

  .song-menu-actions > :global(*) {
    order: 1;
  }

  .song-menu-actions > :global([data-above]) {
    order: 2;
  }

  /* A row of a panel with a Selection: a long press on it starts one, so holding it neither
     selects its text nor opens the browser's own menu for it. Its rename field stays selectable. */
  .song-press {
    display: contents;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .song-press :global(input) {
    -webkit-touch-callout: default;
    user-select: text;
  }

  .song-row-slot {
    display: contents;
  }

  /* Brief spotlight on a song row revealed from outside the panel (e.g. "View in my songs"). */
  .song-row-revealed > :global(.song-row) {
    animation: song-row-reveal 2s ease-out;
  }

  @keyframes song-row-reveal {
    0%,
    35% {
      box-shadow:
        0 0 0 2px var(--accent),
        var(--bevel);
    }

    100% {
      box-shadow: var(--bevel);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-row-revealed > :global(.song-row) {
      animation: none;
      box-shadow:
        0 0 0 2px var(--accent),
        var(--bevel);
    }
  }

  /* The empty slot at the end of the folder list: a dashed outline in the folders' own deeper tone
     around the settings cards' own fill (ThemeVars.svelte's PAPER'S TONES), so it reads as a
     place a folder can go rather than as one more folder or one more button. */
  .create-folder {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    width: 100%;
    margin: 0;
    padding: 0.5rem;
    border: dashed 1.5px var(--menu-well-edge);
    border-radius: 0.625rem;
    background-color: var(--menu-card);
    color: var(--menu-card-text);
    font-family: inherit;
    font-size: 1rem;
    font-weight: 700;
    cursor: pointer;
    transition:
      background-color 0.2s,
      filter 0.2s;
  }

  /* Pointer-only (see App.css's `.app-button:hover`): the button stays mounted after it creates a
     folder, so on touch a latched hover would leave it lit. */
  @media (hover: hover) {
    .create-folder:hover {
      filter: brightness(0.97);
    }
  }
</style>
