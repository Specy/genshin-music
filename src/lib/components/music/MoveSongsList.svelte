<svelte:options css="injected" />

<script lang="ts">
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  /**
   * The list for choosing songs to move to the Account (the interface study, 3.3): the person's
   * folders and songs with a checkbox each, under their folders' names as in the Songs panels, each
   * row an inner tile as the Song Library's rows are (HANDOFF.md), a counter of how many are chosen
   * out of how many there is room for in the footer's line, "Select all" and "None", and "Move" on
   * the right. It never lets more be chosen than there is room for, counting the
   * songs that move with a chosen one: with less room than songs, "Select all" becomes "Select as
   * many as fit", which keeps those chosen and adds the others in the order they are listed while
   * they fit. While open it follows the songs and the room (OpenList): a song deleted meanwhile
   * leaves it and is no longer chosen, and room that shrank shows in the counter and the rows.
   * Drawn in the App's dialog frame (DialogFrame), wide, which holds it modal: Tab stays in it,
   * focus goes back to where it was as it closes, the App's keys (the notes of the Player or the
   * Composer behind it) do not reach the page, and Escape closes it only while it is the topmost
   * of the App's dialogs; while open it holds the App's other dialogs back. Opened by chooseSongs (src/lib/music/moveSongs.svelte.ts), and placed
   * once in MusicShell, loaded only while someone is signed in.
   */
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import { Folder } from '$core/Folder';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import type { SongType } from '$core/Songs/Song.svelte';
  import { moveList } from '$lib/music/moveSongs.svelte';
  import { chooseOne, firstChosen, fits, stillChosen, unchooseOne } from '$lib/music/songChoice';
  import { allowanceFullText } from '$lib/music/places';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import SongFolder from '../SongFolder.svelte';
  import SongFolderContent from '../SongFolderContent.svelte';
  import DialogFrame from '../shell/DialogFrame.svelte';

  interface Row {
    readonly id: string;
    readonly name: string;
  }

  const open = $derived(moveList.open);
  const choice = $derived(open?.choice ?? null);
  // Starts again with none chosen each time the list opens, and only then; a press changes it.
  // What it shows follows the songs as they are now (ticked).
  let chosen: ReadonlySet<string> = $derived.by(() => {
    void open;
    return new Set();
  });
  const ticked = $derived(choice === null ? new Set<string>() : stillChosen(chosen, choice));
  const over = $derived(choice !== null && !fits(ticked, choice));

  /** The folders as the Songs panels show them, with only the songs that can move, newest first. */
  const folders = $derived.by(() => {
    if (choice === null) return [];
    const order = new Map(choice.songs.map((id, index) => [id, index]));
    const songs = songsStore.songs
      .flatMap((song) => {
        const at = song.id === null ? undefined : order.get(song.id);
        return song.id === null || at === undefined ? [] : [{ ...song, id: song.id, at }];
      })
      .sort((a, b) => a.at - b.at);
    const known = new Set(folderStore.folders.map((folder) => folder.id));
    const loose = (type: SongType): Row[] =>
      songs.filter(
        (song) => song.type === type && (song.folderId === null || !known.has(song.folderId))
      );
    return [
      { key: '_composed', folder: new Folder(t('menu:composed')), songs: loose('composed') },
      { key: '_recorded', folder: new Folder(t('menu:recorded')), songs: loose('recorded') },
      { key: '_vsrg', folder: new Folder(t('menu:vsrg')), songs: loose('vsrg') },
      ...folderStore.folders.map((folder) => ({
        key: folder.id ?? folder.name,
        folder,
        songs: songs.filter((song) => song.folderId !== null && song.folderId === folder.id),
      })),
    ].filter((group) => group.songs.length > 0);
  });

  const numbers = $derived(new Intl.NumberFormat(language()));
  const allowance = $derived(syncStore.state.allowance);
  const counter = $derived(
    choice === null || choice.room === null
      ? t('places:chosen_uncounted', { chosen: numbers.format(ticked.size) })
      : t('places:chosen_count', {
          chosen: numbers.format(ticked.size),
          room: numbers.format(choice.room),
        })
  );

  // On the dialog's own card: the folders draw no fill of their own, only their name over their
  // rows, so that the rows are the tiles, as a panel's rows are on the account page.
  const folderText = $derived(ThemeProvider.getText('primary').toString());

  function toggle(id: string) {
    if (choice === null) return;
    if (ticked.has(id)) chosen = unchooseOne(ticked, id, choice);
    else chosen = chooseOne(ticked, id, choice) ?? ticked;
  }

  /** The songs in the order the list shows them: folder by folder, as the rows are. */
  const listed = $derived(folders.flatMap((group) => group.songs.map((song) => song.id)));
  /** What "Select all" chooses: those chosen, then the others in the order listed, while they fit. */
  const all = $derived(choice === null ? ticked : firstChosen(choice, [...ticked, ...listed]));
  /** Whether the room has a place for every song listed: "Select all" then chooses them all. */
  const roomForAll = $derived(
    choice !== null && fits(firstChosen({ ...choice, room: null }, listed), choice)
  );
</script>

{#if open !== null}
  {#key open}
    <DialogFrame
      surface="sync.move-songs"
      class="move-songs"
      look={{ width: 'wide', actions: 'end' }}
      head={{
        title: t('places:choose_title'),
        text:
          open.choice.room === 0 && allowance !== null
            ? allowanceFullText(allowance)
            : t('places:choose_text'),
      }}
      close={{ onclose: () => open.close(null) }}
      modal={{ returnFocus: open.returnFocus }}
    >
      {#snippet icon()}<IconCloudArrowUp />{/snippet}
      {#snippet headEnd()}
        <div class="move-songs-all">
          <AppButton
            class={['move-songs-action', 'move-songs-select']}
            disabled={all.size === ticked.size}
            onclick={() => (chosen = all)}
          >
            {roomForAll ? t('places:select_all') : t('places:select_fitting')}
          </AppButton>
          <AppButton
            class={['move-songs-action', 'move-songs-select']}
            disabled={ticked.size === 0}
            onclick={() => (chosen = new Set())}
          >
            {t('places:select_none')}
          </AppButton>
        </div>
      {/snippet}
      {#if over}
        <div class="move-songs-over" role="alert">
          <IconTriangleExclamation class="move-songs-over-icon" aria-hidden="true" />
          {t('places:choose_over')}
        </div>
      {/if}
      <div class="move-songs-list">
        {#each folders as group (group.key)}
          <SongFolder
            backgroundColor="transparent"
            headerColor={folderText}
            color={folderText}
            data={group.folder}
            isDefault
            defaultOpen
          >
            <SongFolderContent>
              {#each group.songs as song (song.id)}
                {@const isChosen = ticked.has(song.id)}
                <label class={['song-row', 'move-songs-row']}>
                  <input
                    type="checkbox"
                    checked={isChosen}
                    disabled={!isChosen && chooseOne(ticked, song.id, open.choice) === null}
                    onchange={() => toggle(song.id)}
                  />
                  <span class="move-songs-name">{song.name}</span>
                </label>
              {/each}
            </SongFolderContent>
          </SongFolder>
        {/each}
      </div>
      {#snippet footer()}
        <span class="move-songs-counter" aria-live="polite">{counter}</span>
      {/snippet}
      {#snippet actions()}
        <AppButton
          class={['move-songs-action', 'move-songs-cancel']}
          onclick={() => open.close(null)}
        >
          {t('common:cancel')}
        </AppButton>
        <AppButton
          class={['move-songs-action', 'move-songs-move']}
          cssVar="accent"
          disabled={ticked.size === 0 || over || open.checking}
          onclick={() => void open.move(ticked)}
        >
          {t('places:move')}
        </AppButton>
      {/snippet}
    </DialogFrame>
  {/key}
{/if}

<style>
  /* The Song Library's buttons (HANDOFF.md, section 4): a finger's height, the main one heavier;
     the others on an inner tile, which stands off the dialog's card in every theme. */
  :global(.move-songs) :global(.move-songs-action) {
    min-height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
  }

  :global(.move-songs) :global(.move-songs-cancel),
  :global(.move-songs) :global(.move-songs-select) {
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  :global(.move-songs) :global(.move-songs-move) {
    font-weight: 800;
  }

  .move-songs-all {
    display: flex;
    flex-wrap: wrap;
    flex-shrink: 0;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  /* One row a song, as the rows of a panel on the account page: an inner tile, a finger's height,
     the box first. */
  .move-songs-row {
    align-items: center;
    justify-content: flex-start;
    gap: 0.75rem;
    box-sizing: border-box;
    min-height: 3rem;
    padding: 0.5rem 1rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.25;
    cursor: pointer;
  }

  .move-songs-row:has(input:checked) {
    border-color: color-mix(in srgb, var(--icon-color) 60%, transparent);
  }

  .move-songs-row input {
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
    margin: 0;
    accent-color: var(--icon-color);
    cursor: inherit;
  }

  .move-songs-row:has(input:disabled) {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .move-songs-name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* As a notice on the account page: an orange outline and the warning sign. */
  .move-songs-over {
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    margin-bottom: 0.5rem;
    padding: 0.625rem 0.875rem;
    border: 1px solid var(--orange);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.35;
  }

  .move-songs-over :global(.move-songs-over-icon) {
    flex-shrink: 0;
    margin-top: 0.15rem;
    color: var(--orange);
  }

  .move-songs-counter {
    font-weight: 700;
    font-variant-numeric: lining-nums tabular-nums;
  }

  @media only screen and (max-height: 500px) {
    .move-songs-row {
      min-height: 2.75rem;
      padding: 0.375rem 0.875rem;
    }
  }
</style>
