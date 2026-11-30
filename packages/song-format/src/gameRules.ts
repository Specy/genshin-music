// What one game allows a song file to name. The data itself is generated from the app's own game
// configuration (scripts/generateGames.ts writes games.generated.ts), never written by hand here, and
// a test beside the app's tests fails when the two drift apart.

/** A Setting Kind's rules for a stored value. Variant is the only kind the app implements. */
export type SettingRules = {
  readonly kind: 'variant';
  /** The option ids a track may store for this setting. */
  readonly options: readonly string[];
};

export type InstrumentRules = {
  /** The Instrument Settings the instrument declares, by setting id. Absent when it declares none. */
  readonly settings?: Readonly<Record<string, SettingRules>>;
};

export type GameRules = {
  /** What the game's files carry in `data.appName`. Legacy casing, never derived from the id. */
  readonly storageId: string;
  /** Every instrument a song of this game may name, Unlisted Instruments included, by name. */
  readonly instruments: Readonly<Record<string, InstrumentRules>>;
  /** Each tempo changer's speed multiplier, indexed by the id a composed column stores. */
  readonly tempoChangers: readonly number[];
};
