/** The Zen Keyboard. Each name's comment says when it fires and what its detail and numbers hold. */
export const ZEN_EVENTS = [
  /** Keys were pressed on the Zen Keyboard, summed as the page hides or is left (not sent when none was); detail = the instrument last pressed (lower-cased name), value = seconds playing (the time between presses, each gap counted up to 10 s), value2 = keys pressed. */
  'zen.session.ended',
  /** The Zen Keyboard's instrument is picked, another than before; detail = the instrument's name lower-cased. */
  'zen.instrument.changed',
  /** The Zen Keyboard instrument's Instrument Settings (its Variant) are changed; detail = the instrument's name lower-cased. */
  'zen.variant.changed',
  /** The Zen Keyboard's pitch is picked, another than before; detail = the pitch lower-cased (c, db, d...). */
  'zen.pitch.changed',
  /** The Zen Keyboard's note names are picked, others than before; detail = the note names word (catalog/player.ts lists them). */
  'zen.note-names.changed',
  /** The Zen Keyboard's metronome button is pressed; detail = on or off. */
  'zen.metronome.toggled',
] as const;
