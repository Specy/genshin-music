import type { HandedMode } from '$stores/PlayerSongRoute';

export interface AnalyticsEvents {
  page_view: { path: string };
  app_version: { version: string };
  song_created: { source: 'composer' | 'midi' };
  song_recorded: { page: 'player' };
  song_deleted: { page: 'player' | 'composer' };
  song_downloaded: { page: 'player' | 'composer' };
  song_played: { mode: HandedMode };
  sheet_visualized: Record<string, never>;
  song_searched: Record<string, never>;
}
