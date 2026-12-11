<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { gotoAfterSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
  import IconClone from '~icons/fa6-solid/clone';
  import IconDownload from '~icons/fa6-solid/download';
  import IconEdit from '~icons/fa6-solid/pen-to-square';
  import IconFolder from '~icons/fa6-solid/folder';
  import IconPen from '~icons/fa6-solid/pen';
  import IconTrash from '~icons/fa6-solid/trash';
  import { APP_NAME } from '$core/legacyConfig';
  import { fileService } from '$core/Services/FileService';
  import { songService } from '$core/Services/SongService';
  import type { Folder } from '$core/Folder';
  import { serializeForDownload } from '$core/Songs/legacySheetExport';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { t } from '$i18n/binding.svelte';
  import { placeMarkOf } from '$lib/music/placeMarks.svelte';
  import { markText } from '$lib/music/places';
  import { withLinkWarning } from '$lib/music/shareLinks';
  import { guarded, mustPickFirst, pickFirst } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { readStoredSong, sayIfDamaged } from '$stores/storageMessages';
  import { songsStore } from '$stores/SongsStore.svelte';
  import AppLink from './AppLink.svelte';
  import FaEllipsisH from './icons/FaEllipsisH.svelte';
  import SongActionButton from './inputs/SongActionButton.svelte';
  import PlaceMark from './music/PlaceMark.svelte';
  import PlaceMenuRow from './music/PlaceMenuRow.svelte';
  import SelectMenuRow from './music/SelectMenuRow.svelte';
  import ShareMenuRow from './music/ShareMenuRow.svelte';
  import SongCredits from './music/library/SongCredits.svelte';
  import { creditsOf } from '$lib/music/library/ownDownloads.svelte';
  import { creditsLine } from '$lib/music/songCredits';
  import DownloadMenuRows from './music/library/DownloadMenuRows.svelte';
  import PublishMenuRow from './music/library/PublishMenuRow.svelte';
  import type { SurfaceName } from './shell/closesOnBack.svelte';
  import FloatingDropdown from './utility/FloatingDropdown.svelte';
  import AppSelect from './inputs/AppSelect.svelte';
  import FloatingDropdownRow from './utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from './utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from './utility/FloatingDropdownIcon.svelte';
  import Tooltip from './utility/Tooltip.svelte';
  import { hasTooltip } from './utility/tooltip';
  import { aboveKeyboard } from './shell/aboveKeyboard';

  let {
    song,
    surface,
    folders = folderStore.folders,
    currentSongId = null,
    onOpen,
    openTooltip,
    primaryAction,
    quickActions,
    details,
    edit,
    renameLocked = false,
    rename = (name, id) => songsStore.renameSong(id, name),
    download = downloadSheet,
    downloadMidi,
    exportAudio,
    duplicate,
    remove = removeSong,
  }: {
    song: SongStorable;
    surface: SurfaceName;
    folders?: Folder[];
    currentSongId?: string | null;
    onOpen: (event: MouseEvent) => void;
    openTooltip?: string;
    primaryAction?: { icon: Component; label: string; showLabel?: boolean; iconSize?: string };
    /**
     * The row's own buttons before its "...": given how a press opens the song (`open`) and how a
     * button opens it in the Composer (`editInComposer`, as the menu's "Edit song" does).
     */
    quickActions?: Snippet<[open: (event: MouseEvent) => void, editInComposer: () => void]>;
    /**
     * A line under the name, inside the title (so a press on it opens the song too): what a page
     * shows of its songs beyond their names, such as the VSRG Player's level, lanes and best grade.
     */
    details?: Snippet;
    edit?: () => void;
    renameLocked?: boolean;
    rename?: (name: string, id: string) => void;
    download?: () => void;
    downloadMidi?: () => void;
    exportAudio?: () => void;
    duplicate?: () => void;
    remove?: (name: string, id: string) => void;
  } = $props();

  const isCurrent = $derived(currentSongId !== null && song.id === currentSongId);
  const showPlace = $derived(music.on && music.signedIn);
  const placeView = $derived(showPlace ? placeMarkOf(song.id) : null);
  const hasConflict = $derived(placeView?.kind === 'changed-elsewhere');
  const placeDescription = $derived(
    placeView && !hasConflict ? markText(placeView, song.name) : ''
  );
  const descriptionId = $props.id();
  const titleTooltip = $derived(primaryAction?.label ?? openTooltip);
  const isChart = $derived(song.type === 'vsrg');
  // Whether the song has a row of pills under its name (SongCredits): a row with none is drawn as
  // it was.
  const credited = $derived(music.on && !isChart && creditsLine(creditsOf(song.id)) !== null);
  let isRenaming = $state(false);
  let draftName = $state('');

  function open(event: MouseEvent) {
    if (!isRenaming) onOpen(event);
  }

  function goToComposer(id: string) {
    void gotoAfterSurfaceHistory(`${resolve('/composer')}?songId=${encodeURIComponent(id)}`);
  }

  /**
   * Before the Composer opens the song: says that a recorded song opens composed, and, for a song
   * changed on another device, asks for a version first and opens the song once one is picked.
   * Answers whether the Composer may open it at once.
   */
  function beforeComposer(): boolean {
    const { id, name, type } = song;
    if (type === 'recorded')
      logger.warn(
        t('toast:converted_to_composed'),
        t('logs:converting_recorded_to_composed_warning')
      );
    if (id === null || !mustPickFirst(id)) return true;
    void pickFirst(id, name).then((go) => {
      if (go) goToComposer(id);
    });
    return false;
  }

  // The menu's "Edit song" is a link, which goes by itself unless a version is to be picked first.
  function openComposer(event: MouseEvent) {
    if (!beforeComposer()) event.preventDefault();
  }

  // A row's own button (quickActions) has no link, so it goes itself.
  function editInComposer() {
    const { id } = song;
    if (id !== null && beforeComposer()) goToComposer(id);
  }

  function toggleRename() {
    const { id, name } = song;
    if (id === null || renameLocked) return;
    guarded(id, name, () => {
      if (isRenaming) rename(draftName, id);
      else draftName = song.name;
      isRenaming = !isRenaming;
    });
  }

  // The select shows the song's own folder, so a move turned down leaves it showing that one.
  async function changeFolder(folderId: string) {
    const { id, name } = song;
    if (id === null) return;
    if (mustPickFirst(id) && !(await pickFirst(id, name))) return;
    const serialized = await readStoredSong(
      () => songService.getOneSerializedFromStorable(song),
      () => logger.error(t('logs:could_not_find_song'))
    );
    if (serialized === null) return;
    await songsStore.addSongToFolder(serialized, folderId === '_None' ? null : folderId);
  }

  async function downloadSheet() {
    try {
      const serialized = await readStoredSong(
        () => songService.getOneSerializedFromStorable(song),
        () => logger.error(t('logs:could_not_find_song'))
      );
      if (serialized === null) return;
      const { file, droppedNotes } =
        serialized.type === 'vsrg'
          ? { file: serialized, droppedNotes: 0 }
          : serializeForDownload(songService.parseSong(serialized));
      await fileService.downloadSong(file, `${serialized.name}.${APP_NAME.toLowerCase()}sheet`);
      if (droppedNotes > 0) {
        logger.warn(
          t('toast:notes_left_out'),
          t('logs:old_format_export_dropped_notes', { count: droppedNotes })
        );
      }
    } catch (error) {
      console.error(error);
      // A chart's background song damaged (its notes gone): said as such.
      if (!sayIfDamaged(error)) logger.error(t('logs:error_downloading_songs'));
    }
  }

  function removeSong(name: string, id: string) {
    return songsStore.removeAsked(
      id,
      name,
      async () =>
        (await asyncConfirm(
          withLinkWarning(t('confirm:delete_song', { song_name: name }), [id])
        )) === true
    );
  }

  function confirmRemoval() {
    const { id, name } = song;
    if (id !== null) guarded(id, name, () => remove(name, id));
  }
</script>

{#snippet place()}
  <span class="song-place-slot">
    <PlaceMark id={song.id} name={song.name} tooltipPosition="right" />
  </span>
{/snippet}

<div
  class={[
    'song-row',
    isCurrent && 'song-row-current',
    showPlace && 'song-row-with-place',
    primaryAction?.showLabel && 'song-row-with-labeled-action',
    credited && 'song-row-credited',
  ]}
  data-song-row={song.id ?? undefined}
>
  {#if hasConflict}
    {@render place()}
  {/if}
  {#if isRenaming}
    <div class="song-name song-row-title">
      {#if showPlace && !hasConflict}
        {@render place()}
      {/if}
      <input
        class="song-name-input song-rename"
        aria-label={t('menu:song_name')}
        bind:value={draftName}
        disabled={renameLocked}
        {@attach (element) => element.focus()}
        {@attach aboveKeyboard('.song-row')}
      />
    </div>
  {:else}
    <button
      type="button"
      class="song-name song-row-title"
      aria-label={song.name}
      aria-describedby={placeDescription ? descriptionId : undefined}
      onclick={open}
    >
      {#if showPlace && !hasConflict}
        {@render place()}
      {/if}
      {#if placeDescription}
        <span id={descriptionId} hidden>{placeDescription}</span>
      {/if}
      <span
        class={[
          'song-row-title-text',
          details && 'song-row-title-text-with-details',
          hasTooltip(titleTooltip),
        ]}
      >
        <span class="song-name-text">{song.name}</span>
        {#if details}
          <span class="song-row-details">{@render details()}</span>
        {/if}
        {#if titleTooltip}
          <Tooltip>{titleTooltip}</Tooltip>
        {/if}
      </span>
    </button>
  {/if}
  <div class="song-buttons-wrapper">
    {@render quickActions?.(open, editInComposer)}
    {#if primaryAction}
      <SongActionButton
        class={['song-row-primary', primaryAction.showLabel && 'song-row-primary-with-label']}
        onclick={open}
        disabled={isRenaming}
        ariaLabel={primaryAction.label}
        tooltip={primaryAction.label}
      >
        <primaryAction.icon
          aria-hidden="true"
          style={primaryAction.iconSize
            ? `width:${primaryAction.iconSize};height:${primaryAction.iconSize}`
            : undefined}
        />
        {#if primaryAction.showLabel}
          <span class="song-row-primary-label">{primaryAction.label}</span>
        {/if}
      </SongActionButton>
    {/if}
    <FloatingDropdown
      {surface}
      Icon={FaEllipsisH}
      ignoreClickOutside={isRenaming}
      tooltip={t('settings:more_options')}
      onClose={() => (isRenaming = false)}
    >
      <SelectMenuRow id={song.id} />
      <FloatingDropdownRow onclick={toggleRename} disabled={renameLocked || song.id === null}>
        <FloatingDropdownIcon><IconPen /></FloatingDropdownIcon>
        <FloatingDropdownText text={isRenaming ? t('common:save') : t('common:rename')} />
      </FloatingDropdownRow>
      <FloatingDropdownRow style="padding:0 0.4rem">
        <FloatingDropdownIcon><IconFolder /></FloatingDropdownIcon>
        <AppSelect
          variant="row"
          label={t('menu:song_folder')}
          surface="songs.song-folder"
          value={song.folderId ?? '_None'}
          options={[
            { value: '_None', label: t('common:none') },
            ...folders.flatMap((folder) =>
              folder.id === null ? [] : [{ value: folder.id, label: folder.name }]
            ),
          ]}
          onChange={changeFolder}
          disabled={song.id === null}
        />
      </FloatingDropdownRow>
      {#if showPlace}
        <PlaceMenuRow id={song.id} name={song.name} />
      {/if}
      {#if music.on && !isChart}
        <DownloadMenuRows id={song.id} />
        <PublishMenuRow id={song.id} name={song.name} type={song.type} />
        <ShareMenuRow id={song.id} name={song.name} type={song.type} />
      {/if}
      {#if edit}
        <FloatingDropdownRow onclick={edit}>
          <FloatingDropdownIcon><IconEdit /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('common:edit_song')} />
        </FloatingDropdownRow>
      {:else if !isChart && song.id !== null}
        <AppLink
          href={'/composer?songId=' + encodeURIComponent(song.id)}
          class="app-button app-button-flat row row-centered"
          style="padding:0.4rem;min-width:unset;text-decoration:none"
          onclick={openComposer}
        >
          <FloatingDropdownIcon><IconEdit /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('common:edit_song')} />
        </AppLink>
      {/if}
      <FloatingDropdownRow onclick={download}>
        <FloatingDropdownIcon><IconDownload /></FloatingDropdownIcon>
        <FloatingDropdownText text={t('common:download')} />
      </FloatingDropdownRow>
      {#if downloadMidi}
        <FloatingDropdownRow onclick={downloadMidi}>
          <FloatingDropdownIcon><IconDownload /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('common:download_midi')} />
        </FloatingDropdownRow>
      {/if}
      {#if exportAudio}
        <FloatingDropdownRow onclick={exportAudio}>
          <FloatingDropdownIcon><IconDownload /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('menu:export_as_audio')} />
        </FloatingDropdownRow>
      {/if}
      {#if duplicate}
        <FloatingDropdownRow onclick={duplicate}>
          <FloatingDropdownIcon><IconClone /></FloatingDropdownIcon>
          <FloatingDropdownText text={t('composer:clone_song')} />
        </FloatingDropdownRow>
      {/if}
      <FloatingDropdownRow onclick={confirmRemoval} disabled={song.id === null}>
        <FloatingDropdownIcon><IconTrash style="color:#ed4557" /></FloatingDropdownIcon>
        <FloatingDropdownText text={t('common:delete')} />
      </FloatingDropdownRow>
    </FloatingDropdown>
  </div>
  {#if music.on && !isChart && credited}
    <!-- A second row of the card, under the name and the buttons: who the song is by and who
         edited it. A press on it opens the song, as one on the name does (SongCredits). -->
    <SongCredits id={song.id} onPress={open} />
  {/if}
</div>

<style>
  .song-row-with-labeled-action {
    container: saved-song-row / inline-size;
  }

  .song-buttons-wrapper :global(.song-row-primary:disabled) {
    cursor: default;
    opacity: 0.55;
  }

  .song-row-primary-label {
    display: none;
  }

  @container saved-song-row (min-width: 20rem) {
    .song-buttons-wrapper :global(.song-row-primary-with-label) {
      width: auto;
      gap: 0.375rem;
      padding-inline: 0.5rem;
    }

    .song-row-primary-label {
      display: block;
      max-inline-size: 10rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 0.875rem;
    }

    .song-buttons-wrapper :global(.song-row-primary-with-label .tooltip) {
      visibility: hidden;
    }
  }

  /* A row taller than its buttons (a name on two lines, a line of details under it) keeps its
     place mark and its buttons at its top, each in a band as tall as the buttons; a row of one
     line is that band, so they stand in its middle as before. The name is centred in the row's
     whole height either way, and so starts at its top in a taller row. */
  .song-buttons-wrapper,
  .song-place-slot {
    align-self: flex-start;
    height: 2rem;
  }

  /* The title's own gap (below): the same room before the mark's column as after it (App.css
     `.song-place-slot`). */
  .song-row-with-place {
    padding-inline-start: 0.375rem;
  }

  .song-row-title {
    gap: 0.375rem;
    align-self: stretch;
    height: auto;
  }

  button.song-row-title {
    background: transparent;
    color: inherit;
    border: 0;
    padding: 0;
    font-family: inherit;
    text-align: start;
  }

  .song-row-title-text {
    min-width: 0;
  }

  /* A song with pills under its name (SongCredits): they are a second row of the card, as wide
     as all of it, under the name and the buttons alike, drawn as the Song Library card's strip of
     facts: a darker band under a line, out to the card's left, right and bottom edges, its bottom
     corners the card's. The band starts as far under the buttons as the card's top padding is
     above them (0.3125rem, App.css `.song-row`), and the pills sit that far inside it on its
     sides and bottom, so they start where they did, and 1px less under its line, which counts
     with it (user, 2026-12-11). The card's left padding is wider, for the name (0.625rem,
     or 0.375rem with a place mark, above), which is what the band reaches back by. */
  .song-row-credited {
    flex-wrap: wrap;
    row-gap: 0.3125rem;
    --song-credits-indent: -0.625rem;
    --song-credits-bleed: 0.3125rem;
    --song-credits-pad: calc(0.3125rem - 1px) 0.3125rem 0.3125rem;
    --song-credits-radius: var(--control-radius);
  }

  .song-row-credited.song-row-with-place {
    --song-credits-indent: -0.375rem;
  }

  /* The open song's card is drawn in the secondary colour: its band a step darker than that. */
  .song-row-credited.song-row-current {
    --song-credits-fill: color-mix(in srgb, var(--secondary-darken-20) 50%, transparent);
  }

  .song-row-title-text-with-details {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding-block: 0.375rem;
  }

  .song-row-details {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.8rem;
    font-weight: normal;
  }

  .song-rename {
    width: 100%;
    min-width: 0;
    color: inherit;
  }
</style>
