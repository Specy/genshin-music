/**
 * The Composer. Each name's comment says when it fires and what its detail and numbers hold.
 *
 * Nothing here fires per note, key press, column or undo press: those are counted through the
 * Composer's visit (src/lib/components/pages/Composer/composerUsage.ts) and sent once as it ends,
 * in `composer.session.*`. The /theme page's preview of the Composer sends nothing.
 */
export const COMPOSER_EVENTS = [
  /** A new song is made in the Composer; detail = how: blank (the menu's new song) or midi (the importer opened, before a file is picked). */
  'composer.song.created',
  /** A song is deleted from the Composer's song list. */
  'composer.song.deleted',
  /** A song is downloaded as a sheet file from the Composer (also counted as composer.export.finished with detail json). */
  'composer.song.downloaded',
  /** The open song is written to the device; detail = button (the menu's Save) or before (saved on the way to leaving, a new song, another song, the importer, a download or an export, asked or by autosave). The autosave every few edits is not sent. */
  'composer.song.saved',
  /** A song is cloned from the Composer's song list. */
  'composer.song.duplicated',
  /** The layer panel adds a layer; value = how many layers the song has now. */
  'composer.layer.added',
  /** The layer panel deletes a layer; value = how many layers the song has now. */
  'composer.layer.removed',
  /** The layer panel merges the layer into its neighbour; detail = up or down, value = how many layers the song has now. */
  'composer.layer.merged',
  /** The layer panel moves a layer to another place in the list; detail = drag (a row carried in the list) or button (the settings' up/down), value = how many places it moved. */
  'composer.layer.moved',
  /** A layer's solo is switched; value = 1 when soloed, 0 when unsoloed. */
  'composer.layer.soloed',
  /** A layer's mute is switched in its settings; value = 1 when muted, 0 when unmuted. */
  'composer.layer.muted',
  /** A layer's eye is switched; value = 1 when hidden, 0 when shown again. */
  'composer.layer.hidden',
  /** The layer settings close with a layer's instrument changed since they opened (a run of auditioned picks is one change); detail = the instrument now chosen, its config name lower-cased (`vintage-lyre`). */
  'composer.instrument.changed',
  /** The song's pitch (Basepoint) is changed in the Composer's settings; detail = the pitch lower-cased (`c`, `db`). */
  'composer.pitch.changed',
  /** The song's bpm is changed in the Composer's settings and then left alone for 2 s (or the Composer is left); value = the bpm. */
  'composer.bpm.changed',
  /** The Composer's view is switched; value = 1 to the Pro View, 0 to the Compressed View. */
  'composer.proview.toggled',
  /** Selected columns are copied with the tools; detail = all (every layer) or layer (the current one), value = how many columns. */
  'composer.columns.copied',
  /** Selected columns are cut with the tools (marked to move, nothing leaves yet); detail = all (every layer) or layer (the current one), value = how many columns. */
  'composer.columns.cut',
  /** The copied columns are pasted with the tools; detail = insert or replace, value = how many columns. */
  'composer.columns.pasted',
  /** Cut columns are pasted, which moves their notes (sent instead of composer.columns.pasted); detail = insert or replace, value = how many columns. */
  'composer.columns.moved',
  /** An export begins once its format is known: an audio render starts, or a MIDI download is picked (before its warning); detail = wav, mp3 or midi. */
  'composer.export.started',
  /** An export's file is handed to the browser; detail = wav, mp3, midi or json (the sheet file). */
  'composer.export.finished',
  /** An export is stopped by the person: the audio render's Cancel, or the MIDI warning declined; detail = wav, mp3 or midi. */
  'composer.export.cancelled',
  /** An audio export fails while rendering or encoding; detail = wav or mp3. */
  'composer.export.failed',
  /** The Composer is left (unmounted, or the page closes); value = seconds it was open with the page visible, value2 = notes added by hand (keyboard, canvas, MIDI, sustain recording), value3 = undo presses. */
  'composer.session.ended',
  /** With composer.session.ended, when the song was played at least once; value = playbacks started, value2 = seconds spent playing. */
  'composer.session.played',
  /** With composer.session.ended, when the Pro View's Column Ruler was pressed at least once; value = presses on the ruler. */
  'composer.ruler.used',
] as const;
