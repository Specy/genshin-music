// What one game allows a song file to name and how its Shapes and instruments map Note Numbers to
// buttons. The data itself is generated from the app's own game configuration
// (scripts/generateGames.ts writes games.generated.ts), never written by hand here, and a test
// beside the app's tests fails when the two drift apart (ADR-0020).

export type ShapeRule = {
  /** Number of buttons per row on a grid Shape; omitted for non-grid Shapes. */
  readonly columns?: number;
  /** Total button capacity of the Shape. */
  readonly capacity: number;
};

export type InstrumentRule = {
  /** The Shape id this instrument's buttons live on (e.g. 'genshin-3x7', 'sky-2x4'). */
  readonly shape: string;
  /** Whether held Duration keeps a note sounding (and occupying a finger) on this instrument. */
  readonly sustain: boolean;
  /** Ordered Nominal Id for each Button (array index = Button). */
  readonly nominals: readonly number[];
  /** Ordered Note Number at Basepoint C for each Button (Sounding Pitch or carried Nominal Id). */
  readonly soundings: readonly number[];
  /**
   * The Assigned Buttons (percussion, SFX, chord strums: no single Sounding Pitch), by Button,
   * ascending. Empty for an instrument whose every Button is pitched.
   */
  readonly assigned: readonly number[];
};

export type GameRules = {
  /** What the game's files carry in `data.appName`. Legacy casing, never derived from the id. */
  readonly storageId: string;
  /** Each tempo changer's speed multiplier, indexed by the id a composed column stores. */
  readonly tempoChangers: readonly number[];
  /** The instrument a new song of the game starts with (`game.json` `instruments.list[0]`). */
  readonly defaultInstrument: string;
  /** The Shape id corresponding to the game's canonical Song Grid. */
  readonly canonicalShape: string;
  /** Column width of the game's canonical Song Grid (`game.json` `notes.perRow`). */
  readonly gridColumns: number;
  /** Ordered Nominal Ids of the game's canonical Song Grid (`game.json` `notes.canonicalNoteIds`). */
  readonly canonicalNoteIds: readonly number[];
  /** Every Shape declared by the game, keyed by Shape id. */
  readonly shapes: Readonly<Record<string, ShapeRule>>;
  /** Every shipped instrument of the game (Unlisted Instruments included), keyed by folder name. */
  readonly instruments: Readonly<Record<string, InstrumentRule>>;
};
