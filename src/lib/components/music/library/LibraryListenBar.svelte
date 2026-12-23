<script lang="ts">
  /**
   * The Song Library's mini player, mounted once by the library's layout
   * (routes/[library=library]/+layout.svelte) rather than by each page: it stays on screen while the
   * person goes from the library to a song's page or an author's and back, and does not sink out
   * and rise in again at every page. Each page keeps the room for it under its own content
   * (MiniPlayerRoom) and offers it its own buttons for the song (miniPlayerParts).
   */
  import MiniPlayer from '../MiniPlayer.svelte';
</script>

<MiniPlayer room={false} />
