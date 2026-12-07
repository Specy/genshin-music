<script lang="ts">
  import type { Snippet } from 'svelte';
  import { slide } from 'svelte/transition';
  import cloneDeep from 'lodash.clonedeep';
  import { Folder, type FolderFilterType } from '$core/Folder';
  import { APP_NAME, FOLDER_FILTER_TYPES } from '$core/legacyConfig';
  import type { SerializedSongKind } from '$core/types';
  import { fileService } from '$core/Services/FileService';
  import { songService } from '$core/Services/SongService';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { pickAllFirst } from '$lib/music/songGuard';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import FloatingDropdown from './utility/FloatingDropdown.svelte';
  import FloatingDropdownRow from './utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from './utility/FloatingDropdownText.svelte';
  import FaEllipsisH from './icons/FaEllipsisH.svelte';
  import FolderSyncMark from './music/FolderSyncMark.svelte';
  import TickBox from './inputs/TickBox.svelte';
  import { music } from '$lib/music/switch.svelte';
  import IconSquareCheck from '~icons/fa6-regular/square-check';
  import { songSelection } from './songSelection.svelte';
  import { folderTick } from './songSelection';
  import { language } from '$i18n/binding.svelte';

  // CSS (.folder/.folder-header/.folder-header-button/.folder-name) lives in
  // this file's own style block at the bottom. `.dropdown-select` on the
  // filter dropdown below stays in global App.css - four song-row components
  // render that same class.
  //
  // (Careful with comments in this file now that it carries a style block:
  // spelling a literal style or script tag name in brackets makes
  // svelte-check's tag scanner pair it with the real closing tag below and
  // report a phantom "script left open" error.)
  //
  // FOLDER_FILTER_TYPES/APP_NAME come from `$core/legacyConfig` even though
  // this is UI code: both are plain literals identical for both games
  // (never touch `$game`), so the two-tier rule's `$game`-only requirement
  // doesn't apply to them.
  //
  // FaEllipsisH is imported as a component (not inlined like the icons
  // below) because FloatingDropdown's `Icon` prop needs a real component
  // reference.
  let {
    children,
    backgroundColor,
    color,
    headerColor,
    data,
    isDefault,
    defaultOpen = false,
    openRequest = null,
    places = false,
  }: {
    children?: Snippet;
    backgroundColor: string;
    headerColor: string;
    color: string;
    data: Folder;
    isDefault?: boolean;
    defaultOpen?: boolean;
    // A request to open the folder, as a list does to show a song's row in it: each new object
    // opens it once more, a folder the person closed since included. Null asks nothing.
    // `instant` skips the slide intro so scroll centering measures the final layout immediately.
    openRequest?: { readonly instant?: boolean } | null;
    // Whether this folder belongs to a Songs panel that shows sync state on its rows.
    places?: boolean;
  } = $props();

  // A writable $derived: `expanded` starts equal to `defaultOpen` and tracks
  // it, but toggleExpanded() below can still locally reassign it to diverge
  // (Svelte allows assigning to a $derived to override it until its
  // dependency changes again).
  let expanded = $derived(defaultOpen);
  let instantOpen = $state(false);
  // Each new request opens the folder, whatever the person did with it since; none closes it.
  $effect.pre(() => {
    if (openRequest !== null) {
      instantOpen = openRequest.instant === true;
      expanded = true;
    }
  });
  let isRenaming = $state(false);
  let folderName = $derived(data.name);

  const wrapperStyle = $derived(`background-color:${backgroundColor};color:${color}`);

  // The Selection of the Songs Panel this folder is in, or null in a list without one (the Sheet
  // Visualizer's, the list of songs to move to the account): it then draws nothing for it.
  const selection = songSelection();
  const selecting = $derived(selection?.active ?? false);
  const listedIds = $derived(data.songs.flatMap((song) => (song.id === null ? [] : [song.id])));
  const tick = $derived(
    selection !== null && selecting ? folderTick(listedIds, selection.ticked) : 'none'
  );
  const tickedHere = $derived(
    selection !== null && selecting ? listedIds.filter((id) => selection.has(id)).length : 0
  );
  const tickedHereText = $derived(new Intl.NumberFormat(language()).format(tickedHere));

  function tickFolder() {
    selection?.setMany(listedIds, tick !== 'all');
  }

  function selectSongs() {
    isRenaming = false;
    selection?.start(listedIds, 'folder');
  }

  function toggleExpanded() {
    if (isRenaming) return;
    instantOpen = false;
    expanded = !expanded;
  }

  function handleHeaderKeydown(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    toggleExpanded();
  }

  async function deleteFolder() {
    // Its songs leave it: one changed on another device only once the person picked a version.
    const songs = songsStore.songs.filter((song) => song.folderId === data.id);
    if (!(await pickAllFirst(songs))) return;
    // While sync runs, each song leaves it only as it was when the person was asked.
    await folderStore.removeFolderAsked(
      data,
      async () =>
        (await asyncConfirm(t('menu:confirm_delete_folder', { folder_name: data.name }))) === true
    );
  }

  function toggleRename() {
    if (isRenaming) {
      folderStore.renameFolder(data, folderName);
      isRenaming = false;
    } else {
      isRenaming = true;
    }
  }

  function changeFilterType(e: Event & { currentTarget: EventTarget & HTMLSelectElement }) {
    const filterType = e.currentTarget.value as FolderFilterType;
    data.set({ filterType });
    folderStore.updateFolder(data);
  }

  async function downloadFolder() {
    const songs = await songService.getManySerializedFromStorable(cloneDeep(data.songs));
    const promises = songs.map((s) => fileService.prepareSongDownload(s as SerializedSongKind));
    const relatedSongs = (await Promise.all(promises)).flat();
    const filtered = relatedSongs.filter(
      (item, pos, self) => self.findIndex((e) => e.id === item.id) === pos
    );
    const files = [...filtered, data.serialize()];
    fileService.downloadFiles(files, `${data.name}-folder.${APP_NAME.toLowerCase()}sheet`);
  }
</script>

<div class="folder" style={wrapperStyle}>
  <div class="folder-header">
    <div
      onclick={toggleExpanded}
      onkeydown={handleHeaderKeydown}
      role="button"
      tabindex="0"
      aria-expanded={expanded}
      class="folder-header-button"
      style="color:{headerColor}"
    >
      <svg
        stroke="currentColor"
        fill="currentColor"
        stroke-width="2"
        viewBox="0 0 16 16"
        style="transform:rotate({expanded ? 90 : 0}deg);transition:all 0.2s"
        height="14"
        width="14"
        xmlns="http://www.w3.org/2000/svg"
        ><path
          fill-rule="evenodd"
          d="M4.646 1.646a.5.5 0 0 1 .708 0l6 6a.5.5 0 0 1 0 .708l-6 6a.5.5 0 0 1-.708-.708L10.293 8 4.646 2.354a.5.5 0 0 1 0-.708"
        /></svg
      >
      {#if isRenaming}
        <input
          value={folderName}
          oninput={(e) => (folderName = e.currentTarget.value)}
          class="folder-name"
        />
      {:else}
        <div class="folder-name text-ellipsis">{data.name}</div>
      {/if}
      {#if !expanded && tickedHere > 0}
        <span class="folder-tick-count">
          <span aria-hidden="true">{tickedHereText}</span>
          <span class="folder-tick-count-text"
            >{t('menu:folder_selected_count', { number: tickedHereText })}</span
          >
        </span>
      {/if}
      {#if places && music.on && music.signedIn}
        <FolderSyncMark songs={data.songs} />
      {/if}
    </div>
    {#if selecting}
      <!-- Beside the header's own action, not inside it: ticking the folder's songs does not open
           or close it. Last in the header, where the folder's "⋯" is while not selecting, as a
           row's checkbox stands where its "⋯" was. Checked when all its listed songs are ticked,
           half when some are. -->
      <TickBox
        class="folder-tick-box"
        inputClass="folder-tick"
        checked={tick === 'all'}
        indeterminate={tick === 'some'}
        disabled={listedIds.length === 0}
        ariaLabel={t('menu:select_folder_songs', { folder_name: data.name })}
        onchange={tickFolder}
      />
    {/if}
    {#if !isDefault && !selecting}
      <FloatingDropdown
        surface="songs.folder-menu"
        offset={2.3}
        ignoreClickOutside={isRenaming}
        onClose={() => (isRenaming = false)}
        Icon={FaEllipsisH}
      >
        {#if selection !== null}
          <!-- Starting the Selection hides this menu with the rest of the folder's own "⋯". -->
          <FloatingDropdownRow onclick={selectSongs} disabled={listedIds.length === 0}>
            <IconSquareCheck style="margin-right:0.4rem" />
            <FloatingDropdownText text={t('menu:select_songs')} />
          </FloatingDropdownRow>
        {/if}
        <FloatingDropdownRow onclick={toggleRename}>
          <svg
            stroke="currentColor"
            fill="currentColor"
            stroke-width="0"
            viewBox="0 0 512 512"
            style="margin-right:0.4rem"
            height="14"
            width="14"
            xmlns="http://www.w3.org/2000/svg"
            ><path
              d="M290.74 93.24l128.02 128.02-277.99 277.99-114.14 12.6C11.35 513.54-1.56 500.62.14 485.34l12.7-114.22 277.9-277.88zm207.2-19.06l-60.11-60.11c-18.75-18.75-49.16-18.75-67.91 0l-56.55 56.55 128.02 128.02 56.55-56.55c18.75-18.76 18.75-49.16 0-67.91z"
            /></svg
          >
          <FloatingDropdownText text={isRenaming ? t('common:save') : t('common:rename')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow style="padding:0 0.4rem">
          <svg
            stroke="currentColor"
            fill="currentColor"
            stroke-width="0"
            viewBox="0 0 512 512"
            style="margin-right:0.4rem"
            height="1em"
            width="1em"
            xmlns="http://www.w3.org/2000/svg"
            ><path
              d="M487.976 0H24.028C2.71 0-8.047 25.866 7.058 40.971L192 225.941V432c0 7.831 3.821 15.17 10.237 19.662l80 55.98C298.02 518.69 320 507.493 320 487.98V225.941l184.947-184.97C520.021 25.896 509.338 0 487.976 0z"
            /></svg
          >
          <select
            class="dropdown-select"
            aria-label={t('menu:folder_sort')}
            value={data.filterType}
            onchange={changeFilterType}
          >
            {#each FOLDER_FILTER_TYPES as folderType (folderType)}
              <option value={folderType}>{t(`menu:filter_${folderType}`)}</option>
            {/each}
          </select>
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={downloadFolder}>
          <svg
            stroke="currentColor"
            fill="currentColor"
            stroke-width="0"
            viewBox="0 0 512 512"
            style="margin-right:0.4rem"
            height="14"
            width="14"
            xmlns="http://www.w3.org/2000/svg"
            ><path
              d="M216 0h80c13.3 0 24 10.7 24 24v168h87.7c17.8 0 26.7 21.5 14.1 34.1L269.7 378.3c-7.5 7.5-19.8 7.5-27.3 0L90.1 226.1c-12.6-12.6-3.7-34.1 14.1-34.1H192V24c0-13.3 10.7-24 24-24zm296 376v112c0 13.3-10.7 24-24 24H24c-13.3 0-24-10.7-24-24V376c0-13.3 10.7-24 24-24h146.7l49 49c20.1 20.1 52.5 20.1 72.6 0l49-49H488c13.3 0 24 10.7 24 24zm-124 88c0-11-9-20-20-20s-20 9-20 20 9 20 20 20 20-9 20-20zm64 0c0-11-9-20-20-20s-20 9-20 20 9 20 20 20 20-9 20-20z"
            /></svg
          >
          <FloatingDropdownText text={t('common:download')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={deleteFolder}>
          <svg
            stroke="currentColor"
            fill="currentColor"
            stroke-width="0"
            viewBox="0 0 448 512"
            style="color:#ed4557;margin-right:0.4rem"
            height="14"
            width="14"
            xmlns="http://www.w3.org/2000/svg"
            ><path
              d="M432 32H312l-9.4-18.7A24 24 0 0 0 281.1 0H166.8a23.72 23.72 0 0 0-21.4 13.3L136 32H16A16 16 0 0 0 0 48v32a16 16 0 0 0 16 16h416a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16zM53.2 467a48 48 0 0 0 47.9 45h245.8a48 48 0 0 0 47.9-45L416 128H32z"
            /></svg
          >
          <FloatingDropdownText text={t('common:delete')} />
        </FloatingDropdownRow>
      </FloatingDropdown>
    {/if}
  </div>

  <!-- {#if}+slide, NOT an animated max-height with a measured content
       height: the menu panels are display:none while closed (App.css
       `.menu-panel`), so any height measured or cached there reads 0 and
       goes stale - past measured-height versions (effect-, timeout- and
       ResizeObserver-based) all ended up painting folder contents over the
       folders below because of exactly that. `slide` measures at toggle
       time, when the folder is necessarily visible, and applies
       overflow:hidden only while the transition runs - so once open there
       is no clipping ancestor and the song rows' absolutely positioned
       dropdowns escape the folder without the old overflow-flipping
       keyframe hack. Collapsed content leaves the DOM entirely: it can't
       paint over siblings or take keyboard focus. -->
  {#if expanded}
    <div class="column" transition:slide={{ duration: instantOpen ? 0 : 200 }}>
      {@render children?.()}
    </div>
  {/if}
</div>

<style>
  /* A well in the panel's paper (SongMenu passes ThemeVars.svelte's --menu-well). Its padding is
     the header button's and SongFolderContent's own, as it always was. */
  .folder {
    display: flex;
    flex-direction: column;
    border-radius: 0.625rem;
  }

  .folder-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-right: 0.5rem;
  }

  .folder-header-button {
    display: flex;
    align-items: center;
    flex: 1;
    /* A flex item's default min-width is its content, so a long name would widen this past
       the header and push the menu button out of place; 0 lets the name ellipsize instead. */
    min-width: 0;
    cursor: pointer;
    padding: 0.75rem;
  }

  .folder-header-button input {
    min-width: 0;
    background-color: transparent;
    color: inherit;
    border: none;
    outline: solid 2px var(--secondary);
    font-family: var(--font-main);
    border-radius: 0.2rem;
  }

  .folder-name {
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1.2;
    padding: 0;
    max-width: 20rem;
    padding-left: 0.3rem;
  }

  /* The folder's own "⋯" (FloatingDropdown's SongActionButton): plain on the well, the header's
     height, rather than a filled square standing out of it. Its open state paints itself inline. */
  .folder-header :global(.song-button) {
    width: 1.75rem;
    height: 1.625rem;
    margin: 0;
    background-color: transparent;
    color: inherit;
  }

  /* While selecting: the folder's checkbox (TickBox, a component of its own), last in the header
     and outside its own button, over the checkboxes of its rows. */
  /* Centred over the rows' checkboxes (SelectionRow.svelte), which are centred 1.3125rem in from
     the row's end; the rows end SongFolderContent's padding in from the folder's edge, and this
     header's own padding-right is 0.5rem. */
  .folder-header :global(.folder-tick-box) {
    margin: 0 0.6875rem 0 0.4rem;
  }

  /* SongFolderContent's padding is 0.1rem less here, and the rows' checkboxes that much nearer
     the folder's edge. */
  @media only screen and (max-width: 920px) {
    .folder-header :global(.folder-tick-box) {
      margin-right: 0.5875rem;
    }
  }

  /* How many of a closed folder's songs are ticked. Its words are for screen readers alone. */
  .folder-tick-count {
    flex-shrink: 0;
    margin-left: auto;
    padding: 0.05rem 0.45rem;
    border-radius: 1rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.85rem;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .folder-tick-count-text {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
