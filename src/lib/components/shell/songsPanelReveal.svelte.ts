/**
 * A song to show in the rail's Songs panel of the page it is on (SimpleMenu's `songs`, the Song
 * Library's pages): "View in my songs" asks for it, and the panel opens on it, its folder open and
 * its row centred and lit (SongMenu's `revealSong`), so the person stays on the page they read.
 * Imports nothing, as every page's rail reads it.
 */
class SongsPanelReveal {
  /**
   * The song asked for: a new object each time, so that asking for the same song again shows it
   * again; null once the panel closed.
   */
  request = $state.raw<{ readonly id: string } | null>(null);
  /** How many rails with a Songs panel are on the page: one, or none. */
  panels = 0;
}

export const songsPanelReveal = new SongsPanelReveal();

/**
 * Shows the person's song `id` in this page's Songs panel; answers false when the page has none,
 * for the caller to show it elsewhere (the Player's, revealInPlayer).
 */
export function revealInSongsPanel(id: string): boolean {
  if (songsPanelReveal.panels === 0) return false;
  songsPanelReveal.request = { id };
  return true;
}
