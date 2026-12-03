<script module lang="ts">
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';

  export type RecordedOrComposed = RecordedSong | ComposedSong;

  // The parts of the Song Library and of sync a row places (MusicPart), each loader named once
  // here rather than in the markup, so that it is the same function for every row and a part
  // loaded once renders with the row from its first frame (MusicPart's `loaded`).
  const loadPlaceMark = () => import('$cmp/music/PlaceMark.svelte');
  const loadDownloadMark = () => import('$cmp/music/library/DownloadMark.svelte');
  const loadPlaceMenuRow = () => import('$cmp/music/PlaceMenuRow.svelte');
  const loadDownloadMenuRows = () => import('$cmp/music/library/DownloadMenuRows.svelte');
  const loadPublishMenuRow = () => import('$cmp/music/library/PublishMenuRow.svelte');
</script>

<script lang="ts">
  import type { Midi } from '@tonejs/midi';
  import type { Folder } from '$core/Folder';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { songService } from '$core/Services/SongService';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { t } from '$i18n/binding.svelte';
  import SongActionButton from '$cmp/inputs/SongActionButton.svelte';
  import FloatingDropdown from '$cmp/utility/FloatingDropdown.svelte';
  import FloatingDropdownRow from '$cmp/utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '$cmp/utility/FloatingDropdownText.svelte';
  import FaEllipsisH from '$cmp/icons/FaEllipsisH.svelte';
  import MusicPart from '$cmp/music/MusicPart.svelte';
  import { music } from '$lib/music/switch.svelte';
  import IconMusic from '~icons/fa6-solid/music';
  import IconCrosshairs from '~icons/fa6-solid/crosshairs';
  import IconCircle from '~icons/fa6-regular/circle';
  import Tooltip from '$cmp/utility/Tooltip.svelte';
  import { hasTooltip } from '$cmp/utility/tooltip';
  import AppLink from '$cmp/AppLink.svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { guarded, mustPickFirst, pickFirst } from '$lib/music/songGuard';

  let {
    data,
    folders,
    currentSongId,
    functions,
  }: {
    data: SongStorable;
    folders: Folder[];
    currentSongId: string | null;
    functions: {
      removeSong: (name: string, id: string) => void;
      renameSong: (newName: string, id: string) => void;
      toggleMenu: (override?: boolean) => void;
      downloadSong: (song: RecordedOrComposed | Midi) => void;
      exportSongAudio: (song: SongStorable) => void;
    };
  } = $props();

  // functions.xxx is read inline at each call site (not destructured into local consts at setup
  // time): a top-level destructure of a $props() field only captures its initial value, so it
  // would go stale if the parent later passes new functions.
  const buttonStyle = $derived(
    `background-color:${ThemeProvider.layer('primary', 0.15).toString()}`
  );

  let isRenaming = $state(false);
  // songName is a $derived directly overridden by the rename input below (Svelte 5.25+ allows
  // this) - it still resets to data.name whenever that upstream value changes.
  let songName = $derived(data.name);
  //the null guard matters: an unsaved song's id is null, and so is a storable row's in theory
  const isCurrent = $derived(currentSongId !== null && data.id === currentSongId);

  async function playSong() {
    if (isRenaming) return;
    playerStore.play((await songService.fromStorableSong(data)) as RecordedOrComposed, 0);
    functions.toggleMenu(false);
  }

  function handleNameKeydown(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    playSong();
  }

  async function practiceSong() {
    const parsed = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    //composed songs pass 0 (the pre-v4 vestigial `notes` field was always empty on them);
    //PlayerKeyboard falls back to the converted song's real length
    playerStore.practice(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    functions.toggleMenu(false);
  }

  async function approachSong() {
    const parsed = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    playerStore.approaching(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    functions.toggleMenu(false);
  }

  // A song changed on another device is renamed, moved, edited or deleted only once the person has
  // picked a version (src/lib/music/songGuard.ts); any other, at once, as before.
  function toggleRename() {
    guarded(data.id, data.name, () => {
      const wasRenaming = isRenaming;
      if (wasRenaming) functions.renameSong(songName, data.id!);
      isRenaming = !wasRenaming;
    });
  }

  async function changeFolder(e: Event & { currentTarget: HTMLSelectElement }) {
    const select = e.currentTarget;
    const id = select.value;
    if (data.id !== null && mustPickFirst(data.id) && !(await pickFirst(data.id, data.name))) {
      select.value = data.folderId || '_None';
      return;
    }
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    songsStore.addSongToFolder(song, id !== '_None' ? id : null);
  }

  function onEditClick() {
    if (data?.type === 'recorded')
      logger.warn(t('logs:converting_recorded_to_composed_warning'), 5000);
  }

  /** "Edit song" opens the Composer on the song once the person picked, when they must first. */
  function onEditLink(event: MouseEvent) {
    const { id, name } = data;
    if (id === null || !mustPickFirst(id)) return;
    event.preventDefault();
    void pickFirst(id, name).then((go) => {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s; only the song's ID is added after it, as the link's own href does
      if (go) void goto(`${resolve('/composer')}?songId=${encodeURIComponent(id)}`);
    });
  }

  async function downloadSheet() {
    const song = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    functions.downloadSong(song);
  }

  async function downloadMidi() {
    const song = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    functions.downloadSong(song.toMidi());
  }
</script>

{#snippet faPenIcon()}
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
{/snippet}

{#snippet faFolderIcon()}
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
      d="M464 128H272l-64-64H48C21.49 64 0 85.49 0 112v288c0 26.51 21.49 48 48 48h416c26.51 0 48-21.49 48-48V176c0-26.51-21.49-48-48-48z"
    /></svg
  >
{/snippet}

{#snippet faEditIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 576 512"
    style="margin-right:0.4rem"
    height="14"
    width="14"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M402.6 83.2l90.2 90.2c3.8 3.8 3.8 10 0 13.8L274.4 405.6l-92.8 10.3c-12.4 1.4-22.9-9.1-21.5-21.5l10.3-92.8L388.8 83.2c3.8-3.8 10-3.8 13.8 0zm162-22.9l-48.8-48.8c-15.2-15.2-39.9-15.2-55.2 0l-35.4 35.4c-3.8 3.8-3.8 10 0 13.8l90.2 90.2c3.8 3.8 10 3.8 13.8 0l35.4-35.4c15.2-15.3 15.2-40 0-55.2zM384 346.2V448H64V128h229.8c3.2 0 6.2-1.3 8.5-3.5l40-40c7.6-7.6 2.2-20.5-8.5-20.5H48C21.5 64 0 85.5 0 112v352c0 26.5 21.5 48 48 48h352c26.5 0 48-21.5 48-48V306.2c0-10.7-12.9-16-20.5-8.5l-40 40c-2.2 2.3-3.5 5.3-3.5 8.5z"
    /></svg
  >
{/snippet}

{#snippet faDownloadIcon()}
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
{/snippet}

{#snippet faTrashIcon()}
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
{/snippet}

{#if data.type === 'vsrg'}
  <div class="row">
    {t('menu:invalid_song')}
  </div>
{:else}
  <div class={['song-row', isCurrent && 'song-row-current']}>
    <!-- Beside the name's own action, not inside it: the mark may be a button of its own. Signed
         in, it has a slot of its own size from the row's first paint, so that neither the mark
         loading a moment later nor a mark changing to a wider icon moves the name. -->
    {#if music.on && music.signedIn}
      <span
        style="display:inline-flex;flex-shrink:0;align-self:center;align-items:center;justify-content:center;width:1.8rem"
      >
        <MusicPart signedIn load={loadPlaceMark} props={{ id: data.id, name: data.name }} />
      </span>
    {/if}
    <div
      class={['song-name', hasTooltip(true)]}
      onclick={playSong}
      onkeydown={handleNameKeydown}
      role="button"
      tabindex="0"
    >
      {#if isRenaming}
        <input
          class={['song-name-input', isRenaming && 'song-rename']}
          disabled={!isRenaming}
          oninput={(e) => (songName = e.currentTarget.value)}
          style="width:100%;color:var(--primary-text)"
          value={songName}
          {@attach (el) => el.focus()}
        />
      {:else}
        <div style="margin-left:0.3rem">
          {songName}
        </div>
      {/if}
      <Tooltip>
        {isRenaming ? t('menu:song_name') : t('menu:play_song')}
      </Tooltip>
    </div>
    <MusicPart load={loadDownloadMark} props={{ id: data.id }} />
    <div class="song-buttons-wrapper">
      <!-- ONE BUTTON PER MODE, play included: clicking the song's name starts it in play mode and
           always has, but that is a target nothing marks as a button next to two that are - so the
           three modes are offered as three glyphs, and this one calls the very same `playSong`. -->
      <SongActionButton
        onclick={playSong}
        tooltip={t('menu:play_song')}
        ariaLabel={t('menu:play_song')}
        style={buttonStyle}
      >
        <IconMusic />
      </SongActionButton>

      <SongActionButton
        onclick={practiceSong}
        ariaLabel={t('player:practice_mode_description', { song_name: data.name })}
        tooltip={t('player:practice_mode')}
        style={buttonStyle}
      >
        <IconCrosshairs />
      </SongActionButton>

      <SongActionButton
        onclick={approachSong}
        tooltip={t('player:approach_mode')}
        ariaLabel={t('player:approach_mode_description', { song_name: data.name })}
        style={buttonStyle}
      >
        <IconCircle />
      </SongActionButton>
      <FloatingDropdown
        Icon={FaEllipsisH}
        style={buttonStyle}
        ignoreClickOutside={isRenaming}
        tooltip={t('settings:more_options')}
        onClose={() => (isRenaming = false)}
      >
        <FloatingDropdownRow onclick={toggleRename}>
          {@render faPenIcon()}
          <FloatingDropdownText text={isRenaming ? t('common:save') : t('common:rename')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow style="padding:0 0.4rem">
          {@render faFolderIcon()}
          <select
            class="dropdown-select"
            aria-label={t('menu:song_folder')}
            value={data.folderId || '_None'}
            onchange={changeFolder}
          >
            <option value="_None">
              {t('common:none')}
            </option>
            {#each folders as folder (folder.id)}
              <option value={folder.id}>{folder.name}</option>
            {/each}
          </select>
        </FloatingDropdownRow>
        <MusicPart signedIn load={loadPlaceMenuRow} props={{ id: data.id, name: data.name }} />
        <MusicPart load={loadDownloadMenuRows} props={{ id: data.id }} />
        <MusicPart
          load={loadPublishMenuRow}
          props={{ id: data.id, name: data.name, type: data.type }}
        />
        <AppLink
          href={'/composer?songId=' + encodeURIComponent(data.id ?? '')}
          style="width:100%"
          onclick={onEditLink}
        >
          <FloatingDropdownRow style="width:100%" onclick={onEditClick}>
            {@render faEditIcon()}
            <FloatingDropdownText text={t('common:edit_song')} />
          </FloatingDropdownRow>
        </AppLink>
        <FloatingDropdownRow onclick={downloadSheet}>
          {@render faDownloadIcon()}
          <FloatingDropdownText text={t('common:download')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={downloadMidi}>
          {@render faDownloadIcon()}
          <FloatingDropdownText text={t('common:download_midi')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow onclick={() => functions.exportSongAudio(data)}>
          {@render faDownloadIcon()}
          <FloatingDropdownText text={t('menu:export_as_audio')} />
        </FloatingDropdownRow>
        <FloatingDropdownRow
          onclick={() =>
            guarded(data.id, data.name, () => functions.removeSong(data.name, data.id!))}
        >
          {@render faTrashIcon()}
          <FloatingDropdownText text={t('common:delete')} />
        </FloatingDropdownRow>
      </FloatingDropdown>
    </div>
  </div>
{/if}
