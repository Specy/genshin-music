<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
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
  import FloatingDropdownIcon from './utility/FloatingDropdownIcon.svelte';
  import AppSelect from './inputs/AppSelect.svelte';
  import FaEllipsisH from './icons/FaEllipsisH.svelte';
  import FolderSyncMark from './music/FolderSyncMark.svelte';
  import TickBox from './inputs/TickBox.svelte';
  import { music } from '$lib/music/switch.svelte';
  import IconSquareCheck from '~icons/fa6-regular/square-check';
  import IconPen from '~icons/fa6-solid/pen';
  import IconFilter from '~icons/fa6-solid/filter';
  import IconDownload from '~icons/fa6-solid/download';
  import IconTrash from '~icons/fa6-solid/trash';
  import { songSelection } from './songSelection.svelte';
  import { folderTick } from './songSelection';
  import { prefersReducedMotion } from '$lib/utils/reducedMotion';
  import { language } from '$i18n/binding.svelte';
  import { aboveKeyboard } from './shell/aboveKeyboard';

  // CSS (.folder/.folder-header/.folder-header-button/.folder-name) lives in
  // this file's own style block at the bottom. The sort select in the folder's
  // menu is AppSelect's row variant, styled by AppSelect itself.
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
  // Whether the folder's songs are growing in (`.folder-open-growing`): from a closed folder opened
  // by the person or a request that is not instant, until the animation ends. Never on the first
  // draw, as a Svelte intro would not be either, and never left on: the panel is display:none
  // while closed, and a CSS animation still set would play again each time it is shown.
  let growing = $state(false);
  // The room the songs are seen in as they grow, in px (`--folder-room`): from the header's foot to
  // the foot of what the folder scrolls in, or of the window. Read as the folder opens, when it is
  // on screen; null where there is none to read (not laid out), and the CSS takes the screen's.
  let openRoom = $state<number | null>(null);
  let header = $state<HTMLElement>();

  function roomUnder(): number | null {
    if (header === undefined) return null;
    let scroller: Element | null = header.parentElement;
    while (scroller !== null && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const foot = Math.min(scroller?.getBoundingClientRect().bottom ?? Infinity, window.innerHeight);
    const room = foot - header.getBoundingClientRect().bottom;
    return room > 0 ? room : null;
  }
  // Each new request opens the folder, whatever the person did with it since; none closes it.
  $effect.pre(() => {
    if (openRequest !== null) {
      instantOpen = openRequest.instant === true;
      if (!untrack(() => expanded)) {
        growing = !instantOpen;
        openRoom = growing ? untrack(roomUnder) : null;
      }
      expanded = true;
    }
  });
  let isRenaming = $state(false);
  let folderName = $derived(data.name);

  const wrapperStyle = $derived(
    `background-color:${backgroundColor};--folder-background:${backgroundColor};color:${color}`
  );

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
    growing = !expanded;
    openRoom = growing ? roomUnder() : null;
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

  function changeFilterType(filterType: FolderFilterType) {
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
  <div
    bind:this={header}
    class={['folder-header', expanded && !selecting && 'folder-header-sticky']}
  >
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
        class="folder-chevron"
        style="transform:rotate({expanded ? 90 : 0}deg)"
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
          {@attach (element) => element.focus()}
          {@attach aboveKeyboard('.folder-header')}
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
            <FloatingDropdownIcon><IconSquareCheck /></FloatingDropdownIcon>
            <FloatingDropdownText text={t('menu:select_songs')} />
          </FloatingDropdownRow>
        {/if}
        <FloatingDropdownRow onclick={toggleRename}>
          <FloatingDropdownIcon><IconPen /></FloatingDropdownIcon>
          <FloatingDropdownText text={isRenaming ? t('common:save') : t('common:rename')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow style="padding:0 0.4rem">
          <FloatingDropdownIcon><IconFilter /></FloatingDropdownIcon>
          <AppSelect
            variant="row"
            label={t('menu:folder_sort')}
            surface="songs.folder-sort"
            value={data.filterType}
            options={FOLDER_FILTER_TYPES.map((folderType) => ({
              value: folderType,
              label: t(`menu:filter_${folderType}`),
            }))}
            onChange={changeFilterType}
          />
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={downloadFolder}>
          <FloatingDropdownIcon><IconDownload /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('common:download')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={deleteFolder}>
          <FloatingDropdownIcon><IconTrash style="color:#ed4557" /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('common:delete')} />
        </FloatingDropdownRow>
      </FloatingDropdown>
    {/if}
  </div>

  <!-- {#if}, NOT an animated max-height with a measured content
       height: the menu panels are display:none while closed (App.css
       `.menu-panel`), so any height measured or cached there reads 0 and
       goes stale - past measured-height versions (effect-, timeout- and
       ResizeObserver-based) all ended up painting folder contents over the
       folders below because of exactly that. Opening is the CSS animation
       `folder-open` below, told only the room under the header, read as it
       opens; closing is `slide`, which measures its height then. Both read
       at toggle time, when the folder is necessarily visible, and clip only
       while they run - so once open there is no clipping ancestor and the
       song rows' absolutely positioned dropdowns escape the folder.
       Collapsed content leaves the DOM entirely: it can't paint over
       siblings or take keyboard focus. -->
  {#if expanded}
    <div
      class={['folder-open', growing && 'folder-open-growing']}
      style={growing && openRoom !== null ? `--folder-room:${openRoom}px` : undefined}
      onanimationend={(event) => {
        if (event.target === event.currentTarget) growing = false;
      }}
      out:slide={{ duration: instantOpen || prefersReducedMotion() ? 0 : 200 }}
    >
      <div class="column folder-open-songs">
        {@render children?.()}
      </div>
    </div>
  {/if}
</div>

<style>
  /* THE FOLDER OPENING: the songs grow in over 200ms, the first 85% of it for what can be seen
     of them and the rest for whatever is past it. A folder that fits grows at the pace every
     folder did (the old `slide`'s cubicOut); a taller one grows over what is seen at that same
     pace, not racing through its whole height in the time, and the part out of sight, which
     nobody sees grow, comes in at the end. Its height is the smaller of the rows' (the grid's
     `fr`, its songs' own height) and the room under the header (`max-height`, `--folder-room`),
     both taken the same share of the way, so the songs' height is never measured. The room is
     read as the folder opens: the screen's height in its place grew a folder opened halfway down
     the panel through all that can be seen of it in the first 30-80ms (the owner, 2026-12-09). */
  .folder-open {
    display: grid;
    grid-template-rows: 1fr;
  }

  .folder-open-songs {
    min-height: 0;
  }

  .folder-open-growing {
    animation: folder-open 200ms;
  }

  @keyframes folder-open {
    0% {
      grid-template-rows: 0fr;
      max-height: 0;
      overflow: hidden;
      animation-timing-function: cubic-bezier(0.33, 1, 0.68, 1);
    }
    85% {
      grid-template-rows: 1fr;
      max-height: var(--folder-room, 100dvh);
      overflow: hidden;
      animation-timing-function: linear;
    }
    100% {
      grid-template-rows: 1fr;
      max-height: 400dvh;
      overflow: hidden;
    }
  }

  /* The chevron turns as the folder opens and closes; a class and not the inline style, so the
     reduced-motion rule below can reach it. */
  .folder-chevron {
    transition: all 0.2s;
  }

  /* Without motion (the OS's reduce-motion setting) an opening folder's songs fade in at their
     whole height instead of growing, and the chevron turns at once. `folder-open` is defined again
     for that, and still ends, which is what takes `.folder-open-growing` off; the later definition
     wins while the query matches. The closing `slide` is skipped in the script. */
  @media (prefers-reduced-motion: reduce) {
    @keyframes folder-open {
      from {
        opacity: 0;
      }

      to {
        opacity: 1;
      }
    }

    .folder-chevron {
      transition: none;
    }
  }

  /* A well in the panel's paper (SongMenu passes ThemeVars.svelte's --menu-well). Its padding is
     the header button's and SongFolderContent's own, as it always was. */
  .folder {
    --folder-radius: 0.625rem;
    display: flex;
    flex-direction: column;
    border-radius: var(--folder-radius);
  }

  .folder-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-right: 0.5rem;
  }

  /* AN OPEN FOLDER'S HEADER IS HELD at the top of the panel's scrolling area while its songs scroll
     under it, so the folder they are in is always in sight (the owner, 2026-12-09), until the
     folder's end pushes it up and away. Not while songs are selected: the Selection's strip is held
     there then (SelectionStrip.svelte), and two bars held over the list crowded it. At the very top
     of the area, as the strip is, for the same reason: a sticky box's offset counts from inside the
     scroller's padding (`--side-menu-pad-y`), and the band it leaves no longer fades while the
     header is there (App.css, `.panel-content-wrapper:has(...)`). On the folder's own colour, which
     is opaque (ThemeVars' --menu-well), with its top corners, so that at rest it is the folder's
     own top and no row shows through it once held. */
  .folder-header-sticky {
    position: sticky;
    top: calc(var(--side-menu-pad-y, 0rem) * -1);
    z-index: 1;
    background-color: inherit;
    border-top-left-radius: inherit;
    border-top-right-radius: inherit;
  }

  /* HELD, IT KEEPS ITS ROUNDED CORNERS AND THE SONGS FADE UNDER IT (the owner, 2026-12-09). Under a
     held header's corners is the folder itself, which is its colour, or a song going by: the
     corners are filled with the panel's surface outside their curve, as the Selection's strip
     draws it (SelectionStrip.svelte), so the header reads as the folder's top and nothing shows
     around it (`::before`). Under its bottom edge the songs fade a little into the folder's
     colour, so they are seen to go behind it rather than be cut off by it (`::after`): short and
     light, as a shadow taller or stronger read as one (the owner, 2026-12-09). Both only while it is held:
     the folder's place in the scroller is a view timeline, held being its top above the
     scroller's (`exit-crossing`), and they come in over the first 0.75rem of it, as the songs
     begin to pass under. As the folder's end nears the top (its last 4rem, more than a held
     header and its fade), the folder clips what it draws (`overflow: clip`, which leaves the
     scroller the sticky one's), so the fade goes with the header when that end pushes it away,
     rather than lying over the next folder. Only then: the rest of the time a song's tooltip shows
     past the folder's edge (the user, 2026-12-10). Where a browser has no scroll-driven
     animations, neither is drawn, and the header is held as it is. */
  @supports (animation-timeline: view()) {
    .folder {
      view-timeline-name: --song-folder;
      view-timeline-axis: block;
      view-timeline-inset: 0;
    }

    .folder:has(> .folder-header-sticky) {
      animation: folder-ending linear;
      animation-timeline: --song-folder;
      animation-range: exit-crossing calc(100% - 4rem) exit-crossing 100%;
    }

    .folder-header-sticky::before,
    .folder-header-sticky::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      pointer-events: none;
      animation: folder-held linear both;
      animation-timeline: --song-folder;
      animation-range: exit-crossing 0% exit-crossing 0.75rem;
    }

    .folder-header-sticky::before {
      --folder-corner: color-mix(
        in srgb,
        rgb(var(--menu-background-rgb)) 90%,
        rgb(var(--background-rgb))
      );
      top: 0;
      height: var(--folder-radius);
      background:
        radial-gradient(
            circle at 100% 100%,
            transparent calc(var(--folder-radius) - 0.5px),
            var(--folder-corner) calc(var(--folder-radius) + 0.5px)
          )
          left top / var(--folder-radius) var(--folder-radius) no-repeat,
        radial-gradient(
            circle at 0 100%,
            transparent calc(var(--folder-radius) - 0.5px),
            var(--folder-corner) calc(var(--folder-radius) + 0.5px)
          )
          right top / var(--folder-radius) var(--folder-radius) no-repeat;
    }

    .folder-header-sticky::after {
      top: 100%;
      height: 0.375rem;
      background: linear-gradient(
        color-mix(in srgb, var(--folder-background) 70%, transparent),
        transparent
      );
    }
  }

  @keyframes folder-held {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes folder-ending {
    from,
    to {
      overflow: clip;
    }
  }

  .folder-header-button {
    display: flex;
    align-items: center;
    flex: 1;
    /* A flex item's default min-width is its content, so a long name would widen this past
       the header and push the menu button out of place; 0 lets the name ellipsize instead. */
    min-width: 0;
    cursor: pointer;
    /* a little less than the 0.75rem it had, for a closed folder to take less of the panel (user,
       2026-12-10) */
    padding: 0.6rem;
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
     header's own padding-right is 0.5rem: the content's padding and 0.1875rem. */
  .folder-header :global(.folder-tick-box) {
    margin: 0 0.5875rem 0 0.4rem;
  }

  /* SongFolderContent's padding is 0.1rem less here, and the rows' checkboxes that much nearer
     the folder's edge. */
  @media only screen and (max-width: 920px) {
    .folder-header :global(.folder-tick-box) {
      margin-right: 0.4875rem;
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
