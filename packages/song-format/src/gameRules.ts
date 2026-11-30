// What one game allows a song file to name. The data itself is generated from the app's own game
// configuration (scripts/generateGames.ts writes games.generated.ts), never written by hand here, and
// a test beside the app's tests fails when the two drift apart. A game's instruments are not part of
// it: an instrument is checked by the shape of its name alone (KEY_PATTERN in limits.ts).

export type GameRules = {
  /** What the game's files carry in `data.appName`. Legacy casing, never derived from the id. */
  readonly storageId: string;
  /** Each tempo changer's speed multiplier, indexed by the id a composed column stores. */
  readonly tempoChangers: readonly number[];
};
