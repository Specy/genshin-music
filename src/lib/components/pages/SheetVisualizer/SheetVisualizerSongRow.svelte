<script module lang="ts">
  // The parts of the Song Library and of sync a row places (MusicPart), each loader named once
  // here rather than in the markup, so that it is the same function for every row and a part
  // loaded once renders with the row from its first frame (MusicPart's `loaded`).
  const loadPlaceMark = () => import('$cmp/music/PlaceMark.svelte');
</script>

<script lang="ts">
  import type { SerializedSong, SongStorable } from '$core/Songs/Song.svelte';
  import { songService } from '$core/Services/SongService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import MusicPart from '$cmp/music/MusicPart.svelte';
  import { music } from '$lib/music/switch.svelte';

  // .song-row/.song-name are styled globally in App.css; no component-local <style> needed here.
  let {
    data,
    current,
    onClick,
  }: {
    data: SongStorable;
    current: SerializedSong | null;
    onClick: (song: SerializedSong) => void;
  } = $props();

  const selectedStyle = $derived(
    current?.id === data.id ? 'background-color:rgb(124, 116, 106);' : ''
  );

  async function handleClick() {
    logger.showPill(t('logs:loading_song'), { spinner: true });
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_load_song'));
    onClick(song);
    setTimeout(() => logger.hidePill(), 300);
  }

  // role/tabindex/onkeydown below make this keyboard-operable (a div has no native button
  // semantics) - an accessibility addition, not present in old.
  function handleKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    handleClick();
  }
</script>

{#if music.signedIn}
  <!-- Signed in, the row carries the mark of where the song is kept, which may be a button of its
       own: so the mark and the name that loads the song are side by side, and the row itself is
       no button. Signed out, and with the switch off, the row is as it always was. -->
  <div class="song-row" style="{selectedStyle}padding:0 0 0 0.5rem">
    <MusicPart signedIn load={loadPlaceMark} props={{ id: data.id, name: data.name }} />
    <div
      class="song-name"
      style="padding:0.5rem 0.8rem 0.5rem 0.3rem;margin-right:0"
      onclick={handleClick}
      onkeydown={handleKeydown}
      role="button"
      tabindex="0"
    >
      {data.name}
    </div>
  </div>
{:else}
  <div
    class="song-row"
    style="{selectedStyle}padding:0.5rem 0.8rem"
    onclick={handleClick}
    onkeydown={handleKeydown}
    role="button"
    tabindex="0"
  >
    <div class="song-name">{data.name}</div>
  </div>
{/if}
