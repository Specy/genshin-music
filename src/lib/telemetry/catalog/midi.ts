/**
 * MIDI devices and the MIDI importer. Each name's comment says when it fires and what its detail
 * and numbers hold. One importer visit is from opening the Composer's importer until it closes (its
 * own close, or the Composer left with it open).
 */
export const MIDI_EVENTS = [
  /** A file is given to the Composer's importer (picked, dropped or handed over); detail = midi, audio or video (by the file's extension). */
  'midi.import.started',
  /** That file could not be read into the importer (no notes in it, or not a file it can read); detail = midi, audio or video. */
  'midi.import.failed',
  /** The importer closes with an imported song in its preview, which stays the working song; detail = the kind of file it came from, value = files given in this visit. */
  'midi.import.finished',
  /** The importer closes with no imported song in it; detail = the kind of the last file given, or none when no file was given, value = files given in this visit. */
  'midi.import.abandoned',
  /** A MIDI input not seen before in this visit appears (at the App's start or plugged in later); value = MIDI inputs connected now. */
  'midi.device.connected',
  /** A MIDI device was used in a surface, sent once as that surface is left; detail = composer, value = note-ons received, value2 = MIDI shortcuts used. */
  'midi.input.used',
] as const;
