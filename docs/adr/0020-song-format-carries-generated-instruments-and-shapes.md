# `@specy/song-format` carries generated game Shapes and instruments and validates instrument names strictly

Previously (`2026-12-01`), `@specy/song-format` intentionally omitted per-game instrument lists and checked `instrument.name` by ASCII name pattern alone so adding an instrument to a game never required releasing `@specy/song-format`. We decided (`2026-12-03`) to reverse that boundary: `packages/song-format/scripts/generateGames.ts` now generates every shipped instrument (including Unlisted Instruments) with its **Shape**, **Sustain** capability, **Nominal Id** list, and **Sounding Pitch** table alongside each game's Shapes and canonical **Song Grid**, and `readSong` validates every Track's `instrument.name` strictly against that game's generated roster (checking length bounds first so over-length names still refuse with `'too-long'`). The reason is that hand-playability **Complexity** needs exact per-instrument **Sustain** (so stored Duration counts as finger occupancy only on instruments that actually sustain, never on Lyre/Piano taps), exact **Shape** geometry, and exact register-resolved Note-Number-to-Button tables so the Song Library service and the app compute identical Complexity grades from the song file alone.

## Considered Options

- **Split validation from Complexity (regex-only `readSong`, generated playability table with fallback)** — rejected: the owner prefers a single strict truth for what instruments a game ships rather than carrying the generated roster while still accepting arbitrary unknown names in uploaded songs.
- **Keep `@specy/song-format` instrument-free and compute rich Complexity only in the app** — rejected: the Song Library backend uses `@specy/song-format` to index the `1–5` Complexity level, so moving Sustain/Shape heuristics into the app alone would make Library card grades disagree with the Song page.

## Consequences

- Adding or renaming an instrument in `src/lib/games/<id>/instruments/` now requires running `npm run generate --workspace=packages/song-format` (enforced by `test/songFormatDrift.test.ts`) and bumping `@specy/song-format` on the Song Library service before songs using the new instrument can be published.
- Cross-game or typos in `instrument.name` are refused cleanly at `readSong` with `'invalid-value'` rather than silently accepted.
- Instrument **Settings** (`instrument.settings`) remain shape-validated by `KEY_PATTERN`, leaving Variant/setting additions decoupled unless needed later.
