/** The Player and the Sheet Visualizer. Each name's comment says when it fires and what its detail and numbers hold. */
export const PLAYER_EVENTS = [
  /** A song starts in the Player; detail = the mode (play, practice, approaching). */
  'player.song.played',
  /** A recording made on the Player's keyboard is saved as a song. */
  'player.recording.saved',
  /** A song is deleted from the Player's song list. */
  'player.song.deleted',
  /** A song is downloaded as a sheet file from the Player's song list. */
  'player.song.downloaded',
  /** The Player's search of shared songs answers; value = how many songs it found (never the text searched). */
  'player.song.searched',
  /** The Sheet Visualizer draws a song's sheet. */
  'sheet.visualized',
] as const;
