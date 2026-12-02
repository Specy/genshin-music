<svelte:options css="injected" />

<script lang="ts">
  /**
   * The list for choosing songs to move to the Account (the interface study, 3.3): the person's
   * folders and songs with a checkbox each, in the look of the Songs panels, a counter of how many
   * are chosen out of how many there is room for, and "Move" on the right. It never lets more be
   * chosen than there is room for, counting the songs that move with a chosen one. While open it
   * follows the songs and the room (OpenList): a song deleted meanwhile leaves it and is no longer
   * chosen, and room that shrank shows in the counter and the rows. A modal dialog: Tab stays in
   * it, focus goes back to where it was as it closes, and Escape closes it only while no question
   * of the App's is open over it. Opened by chooseSongs (src/lib/music/moveSongs.svelte.ts), and
   * placed once in MusicShell, loaded only while someone is signed in.
   */
  import { untrack } from 'svelte';
  import { Folder } from '$core/Folder';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import type { SongType } from '$core/Songs/Song.svelte';
  import { asyncPromptStore } from '$stores/AsyncPromptStore.svelte';
  import { moveList } from '$lib/music/moveSongs.svelte';
  import { chooseOne, firstChosen, fits, stillChosen, unchooseOne } from '$lib/music/songChoice';
  import { allowanceFullText } from '$lib/music/places';
  import { language, t } from '$i18n/binding.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import SongFolder from '../SongFolder.svelte';
  import SongFolderContent from '../SongFolderContent.svelte';
  import { giveFocusBack, keepTabInside } from '../utility/focus';

  interface Row {
    readonly id: string;
    readonly name: string;
  }

  const open = $derived(moveList.open);
  const choice = $derived(open?.choice ?? null);
  // Starts again from what the list was opened with each time it opens, and only then; a press
  // changes it. What it shows follows the songs as they are now (ticked).
  let chosen: ReadonlySet<string> = $derived.by(() => {
    const list = open;
    return list === null ? new Set() : untrack(() => firstChosen(list.choice, list.preselected));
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

  // On the App's question's own colours (AsyncPrompt): the folders a layer off its background.
  const folderBackground = $derived(ThemeProvider.layer('primary', 0.1));
  const folderHeader = $derived(
    ThemeProvider.getTextColorFromBackground(folderBackground).toString()
  );
  const folderText = $derived(ThemeProvider.getText('primary').toString());

  function toggle(id: string) {
    if (choice === null) return;
    if (ticked.has(id)) chosen = unchooseOne(ticked, id, choice);
    else chosen = chooseOne(ticked, id, choice) ?? ticked;
  }

  /** Whether one of the App's questions is open over the list: it, not the list, takes the keys. */
  function covered(): boolean {
    return (
      asyncPromptStore.promptState.deferred !== null ||
      asyncPromptStore.confirmState.deferred !== null ||
      asyncPromptStore.selectState.deferred !== null
    );
  }

  // Bound while the list is open; null once it is gone.
  let dialog: HTMLDivElement | null = $state(null);
  // Focus goes into the list as it opens, and back to what had it as it closes.
  $effect(() => {
    const list = open;
    const at = dialog;
    if (list === null || at === null) return;
    at.focus();
    return () => giveFocusBack(list.returnFocus, at);
  });

  // In the capture phase, before AsyncPrompt's own keys: Escape closes the list only while it is
  // the topmost dialog.
  function onWindowKeydown(event: KeyboardEvent) {
    if (open !== null && event.key === 'Escape' && !covered()) open.close(null);
  }

  // Focus that leaves the list for the App behind it comes back, unless a question opened over it.
  function onFocusIn(event: FocusEvent) {
    if (open === null || dialog === null || covered()) return;
    if (event.target instanceof Node && !dialog.contains(event.target)) dialog.focus();
  }
</script>

<svelte:window onkeydowncapture={onWindowKeydown} />
<svelte:document onfocusin={onFocusIn} />

{#if open !== null}
  <div class="move-songs-overlay ignore_click_outside">
    <div
      bind:this={dialog}
      class="move-songs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-songs-title"
      aria-describedby="move-songs-text"
      tabindex="-1"
      onkeydown={(event) => keepTabInside(event, event.currentTarget)}
    >
      <div id="move-songs-title" class="move-songs-title">{t('places:choose_title')}</div>
      <div id="move-songs-text" class="move-songs-text">
        {open.choice.room === 0 && allowance !== null
          ? allowanceFullText(allowance)
          : t('places:choose_text')}
      </div>
      <div class="move-songs-list">
        {#each folders as group (group.key)}
          <SongFolder
            backgroundColor={folderBackground.toString()}
            headerColor={folderHeader}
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
      {#if over}
        <div class="move-songs-over" role="alert">{t('places:choose_over')}</div>
      {/if}
      <div class="move-songs-footer">
        <div class="move-songs-counter" aria-live="polite">{counter}</div>
        <div class="move-songs-buttons">
          <AppButton class="move-songs-cancel" onclick={() => open.close(null)}>
            {t('common:cancel')}
          </AppButton>
          <AppButton
            cssVar="accent"
            disabled={ticked.size === 0 || over || open.checking}
            onclick={() => void open.move(ticked)}
          >
            {t('places:move')}
          </AppButton>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Under the App's own questions (AsyncPrompt), which may open over it. */
  .move-songs-overlay {
    position: fixed;
    inset: 0;
    z-index: 999;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 1rem;
    background-color: rgba(var(--primary-rgb), 0.7);
    animation: move-songs-show 0.2s linear;
  }

  @keyframes move-songs-show {
    from {
      opacity: 0.5;
    }

    to {
      opacity: 1;
    }
  }

  /* The App's questions' own colours (AsyncPrompt): its background, its border, and its buttons a
     layer off the background, in every theme. */
  .move-songs {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: min(36rem, 100%);
    max-height: 100%;
    padding: 0.7rem;
    border: 2px solid var(--secondary);
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    outline: none;
  }

  .move-songs :global(.move-songs-cancel) {
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
  }

  .move-songs-title {
    font-size: 1.2rem;
    font-weight: bold;
  }

  .move-songs-text {
    font-size: 0.9rem;
    opacity: 0.85;
  }

  .move-songs-list {
    flex: 1;
    min-height: 3rem;
    overflow-y: auto;
  }

  .move-songs-row {
    align-items: center;
    justify-content: flex-start;
    gap: 0.5rem;
    cursor: pointer;
  }

  .move-songs-row input {
    flex-shrink: 0;
    width: 1.1rem;
    height: 1.1rem;
    margin: 0 0.1rem;
    accent-color: var(--accent);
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

  .move-songs-over {
    padding: 0.4rem 0.6rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary-layer-10);
    color: var(--primary-text);
    font-size: 0.9rem;
  }

  .move-songs-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .move-songs-counter {
    font-variant-numeric: tabular-nums;
  }

  .move-songs-buttons {
    display: flex;
    gap: 0.5rem;
    margin-left: auto;
  }

  @media only screen and (max-height: 500px) {
    .move-songs-overlay {
      padding: 0.5rem;
    }

    .move-songs {
      padding: 0.5rem;
      gap: 0.35rem;
    }
  }
</style>
