/**
 * The Player and the Sheet Visualizer. Each name's comment says when it fires and what its detail
 * and numbers hold.
 *
 * A Player SESSION is one stretch of a loaded song (src/lib/components/pages/Player/
 * playerTelemetry.ts): from the song given to the Player until it is stopped, replaced by another,
 * its page left or the page hidden (the song still loaded as the page shows again starts the next
 * stretch). Restarts, seeks and changes of mode or speed stay in the same stretch. A stretch that
 * ran under a second is not sent.
 *
 * Mode words: play, practice, approaching. Note names words (`noteNamesWord` there): note-name,
 * keyboard-layout, your-keyboard-layout, do-re-mi, abc, no-text, playstation, switch, numbers.
 */
export const PLAYER_EVENTS = [
  /** A run of a song starts in the Player (a song opened, and every restart, seek, mode or speed change after it); detail = the mode. */
  'player.song.played',
  /** A recording made on the Player's keyboard is saved as a song; value = notes recorded. */
  'player.recording.saved',
  /** A song is deleted from the Player's song list. */
  'player.song.deleted',
  /** A song is downloaded as a sheet file from the Player's song list. */
  'player.song.downloaded',
  /** The Player's search of shared songs answers; value = how many songs it found (never the text searched). */
  'player.song.searched',
  /** A song is given to the Player by a press; detail = where from: own (a row of the Songs panel), library-tab (the Player's Song Library tab), search (the old shared-songs search), library (the person's song opened from the Song Library), library-unsaved (a Published Song played from the Song Library without keeping it). */
  'player.song.opened',
  /** A session (above) ends; detail = the mode it ran longest in, value = seconds it ran (unpaused, page shown), value2 = runs that reached their end, value3 = keys pressed during it. */
  'player.session.ended',
  /** Keys were pressed with no song loaded (free play, recording included), summed as the page hides or is left (not sent when none was); detail = the instrument last pressed (lower-cased name), value = seconds playing (the time between presses, each gap counted up to 10 s), value2 = keys pressed. */
  'player.freeplay.ended',
  /** The mode switcher moves a running song to another mode; detail = the new mode. */
  'player.mode.changed',
  /** A Section is drawn and committed, as the slider is released or a frame's popover sets or clears an end; detail = slider or sheet. */
  'player.section.set',
  /** "Go to here" in a sheet frame's popover restarts the run at that frame. */
  'player.frame.jumped',
  /** The speed is chosen in the song controls (a select, so once per choice); detail = the speed's name (x0.5, x1, x1.25...). */
  'player.speed.changed',
  /** The play/pause button is pressed; detail = paused or resumed. */
  'player.pause.toggled',
  /** The Loop button is pressed; detail = on or off. */
  'player.loop.toggled',
  /** Practice mode's eye button hides or shows the notes; detail = hidden or shown. */
  'player.practice-notes.toggled',
  /** The metronome button is pressed; detail = on or off. */
  'player.metronome.toggled',
  /** Recording notes on the Player's keyboard starts (its record button or shortcut). */
  'player.recording.started',
  /** Recording the Player's audio starts. */
  'player.audio-recording.started',
  /** An audio recording of the Player is downloaded, as it was named. */
  'player.audio-recording.saved',
  /** The Player's instrument is picked, in its settings or the picker at its top left, another than before; detail = the instrument's name lower-cased. */
  'player.instrument.changed',
  /** The Player instrument's Instrument Settings (its Variant) are changed; detail = the instrument's name lower-cased. */
  'player.variant.changed',
  /** The Player's pitch is picked in its settings, another than before; detail = the pitch lower-cased (c, db, d...). */
  'player.pitch.changed',
  /** The Player's note names are picked in its settings, others than before; detail = the note names word (above). */
  'player.note-names.changed',
  /** The visual sheet under the Player is switched in its settings; detail = on or off. */
  'player.visual-sheet.toggled',
  /** The Sheet Visualizer draws a song's sheet (again as its note names or empty-space option change). */
  'sheet.visualized',
  /** One of the Sheet Visualizer's options is changed; detail = merge-empty, row-colors, frames-per-row or listen-speed, value = the new value (1 or 0 for a switch, the number of frames for frames-per-row, the speed for listen-speed). */
  'sheet.option.changed',
  /** The Sheet Visualizer's section (the part Listen plays) is set; detail = slider (the mini player's bar, once per drag) or sheet (a frame's menu). */
  'sheet.section.set',
  /** "Go to here" is pressed in a Sheet Visualizer frame's menu. */
  'sheet.frame.jumped',
  /** The Sheet Visualizer's restart, in its mini player, is pressed. */
  'sheet.listen.restarted',
  /** The Sheet Visualizer's Loop, in its mini player, is switched; detail = on or off. */
  'sheet.loop.toggled',
  /** The Sheet Visualizer's layers are picked on its toolbar; value = how many are shown. */
  'sheet.layers.changed',
  /** The Sheet Visualizer's note names are picked, others than before; detail = the note names word (above). */
  'sheet.note-names.changed',
  /** The Sheet Visualizer's "Print as PDF" is pressed. */
  'sheet.printed',
] as const;
