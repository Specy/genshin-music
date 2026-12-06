# Song Complexity: Layout-Aware Hand Playability Design

Date: 2026-12-03
Status: Accepted (settled from [2026-12-03-song-complexity-heuristics.md](../../wizspec/brainstorms/2026-12-03-song-complexity-heuristics.md))

## Goal

Replace the placeholder press-rate Complexity calculator in `packages/song-format/src/complexity.ts` with a layout-aware **"how hard it is to play by hand"** model that:

1. Produces **one overall `1–5` Complexity level** at a glance (for Song Library cards, filters, Publish, and local Songs filtering, with zero backend contract changes).
2. Produces a structured **"why it is hard" breakdown** (5 skill pillars, top drivers, 1-hand vs 2-hand style, active layout, beyond-human flag with specific physical reasons) shown on the Song page from the song file it already loads.
3. Separates physical **Shape / Layout geometry** from the scoring engine so future Shapes (including a straight piano or non-grid arrangements) plug in cleanly by implementing a single `ComplexityLayout` adapter.

## Settled Decisions

1. **Audible Tracks merged together**: Complexity grades only audible **Tracks** (obeying `muted` and **Solo**, identical to `isTrackAudible`), merged into 50ms **Chunks** with duplicate simultaneous presses on the same button collapsed. An empty or fully muted song scores level 1 with zero strain.
2. **Sustain-aware finger occupancy**: Held **Duration** counts as finger occupancy _only_ on Tracks whose instrument declares **Sustain** (with re-pressing a held key releasing its prior hold cleanly). Non-sustaining instruments ignore stored Duration and score as taps only.
3. **Strict generated game, Shape, and instrument metadata in `@specy/song-format` (ADR-0020)**: `packages/song-format/scripts/generateGames.ts` generates each game's Shapes, canonical Song Grid, and full instrument roster (including Unlisted Instruments: `{ shape, sustain, nominals, soundings }`), guarded by `test/songFormatDrift.test.ts`. `readSong` validates `instrument.name` strictly against the game's generated roster (checking max length first so over-length strings still refuse with `'too-long'`).
4. **Multi-Track Shapes and Stranded Notes**: Each audible Track resolves its Note Numbers through its own instrument and effective **Basepoint** (`track.instrument.pitch || song.pitch`). **Stranded Notes** (unvoiced by their Track's instrument) are dropped. When all audible voiced Tracks share one **Shape**, notes map directly onto that Shape; when audible Tracks mix different Shapes, notes widen onto the game's canonical **Song Grid** via each button's **Nominal Id**. Callers may pass an explicit `ComplexityLayout` override to grade a song on any Shape (e.g., an 88-key straight piano).
5. **VSRG handling**: VSRG charts (`song.type === 'vsrg'`) map onto a built-in 1×N horizontal Lane-strip `ComplexityLayout` (`vsrg-4k` / `vsrg-6k`) with fixed left/right lane splitting and holds active, keeping `complexity(SongFile)` total while remaining separate from the app's 1–10 VSRG **Rating**.
6. **Two-hand model (up to 5 fingers per hand / 10 total)**: Both keyboard and touchscreen players use similar two-hand movements capable of up to 5 fingers per hand (10 total, progressively harder rather than artificially capped at 4), modeled with a 2D resting `HandBox` per hand so stationary finger spans produce zero wrist jump cost.
   - **Players by fingers (amended 2026-12-06, supersedes the 5-finger hand above)**: nobody presses with five fingers of a hand; four is the most and three the common most, beginners play with one finger per hand or two, and more fingers marks a more advanced player. A player is now _fingers per hand × hands_: `maxFingersPerHand` (Shape layouts carry the human limit, `HUMAN_FINGERS_PER_HAND = 4`) and `hands` (1 = every key on one hand, no chord split). The layout's `fingerSpacing` (grids: 1) sets how far a hand reaches without a finger travelling, `(f − 1) × spacing + 0.5` with f fingers and nothing with one.
     - **Fingers needed** (`breakdown.fingers`): the fewest per hand that cover the chords with both hands (a chord of up to 2f keys splits f + f), letting 1% of Chunks (at least one) be thinned as stray chords.
     - **Level**: graded for a beginner, with as few fingers as the chords allow, capped at 2, on one hand or both, whichever scores lower. One hand may use up to 2 fingers; it is not tried when more than 10% of Chunks need more. The hand style comes from that comparison: `one-hand` when one hand is no harder, `either` within 0.4 at the same level, else `two-hands`.
     - **Beyond human**: speed and span come from the run at the fingers needed; `too-many-keys` is more than 8 keys at once (two hands of four).
     - **Hand choice is a beam search**: the greedy per-Chunk choice could not leave a hand on the bass for the next bass note, so with one finger stepping graded harder than skipping and a slow bass added more Movement than a fast one. The six cheapest ways of playing (one per hand placement) are kept per Chunk, three choices tried from each, the cheapest path wins. About 3.5× the old cost: ~220 ms for 20,000 notes.
7. **Five weighted pillars combined osu!-style**:
   - **`pace`** (weight `1.00`): Per-hand exponentially decaying strain (`L2` norm across hands so single-hand bursts out-score two-hand alternation at the same total speed) blended with global stream strain, rapid same-key jack / single-hand trill strain, and multi-key breadth.
   - **`chords`** (weight `0.86`): Simultaneous pressed + sustained keys (up to 10 fingers, steep penalty past human limits), intra-hand grip stretch, held-finger overlap when pressing new notes on an already-pinned hand, and a discount when repeating an identical static chord voicing.
   - **`jumps`** (weight `0.82`): Physical 2D wrist shift outside a hand's relaxed envelope divided by that hand's own free travel time (from its last press or sustained hold release), so a 5-finger piano span costs zero jump load while a piano octave incurs real horizontal leap cost.
     - **Finger reach (amended 2026-12-06)**: on button grids two resting hands reach every key, so a wrist never shifts and the pillar read _None_ on every song. A layout's `freeReach` (grids: `1.5`, just past a diagonal neighbour; replaced the same day by `fingerSpacing`, see _Players by fingers_) now also scores how far a hand's fingers travel from the keys it last pressed (shortest key-to-key distance, the rest of a chord moving with the hand) past that free distance, on the same time curve and weight as a wrist shift; the larger of the two counts. Reach also weighs in choosing the hand (and in recruiting the second one), so a far key goes to the nearer hand instead of one hand hopping. Stepping to neighbours (`A-S-D-F-D-S`) stays free; cycling `A-S-D-F` scores the F→A hop. Lane strips and the piano leave `freeReach` undefined: fingers rest over lanes, and the piano's leaps are wrist shifts.
   - **`hands`** (weight `0.78`): Polyphonic hand independence (asymmetric left/right press rates, simultaneous chords mixed with single-hand lines, and multi-key cross-hand sweeps) cleanly separated from simple single-note alternation.
   - **`rhythm`** (weight `0.52`): Inter-onset timing irregularity with ±25ms human timing jitter tolerance and musical recognition of binary (`1:1, 2:1, 4:1`) and dotted (`3:1, 3:2`) subdivisions, paired with jitter-tolerant 4-gram phrase novelty.
   - **osu!-style weighted Minkowski combining (`p = 2.45`)**: Applied per disjoint 1.5-second active section (skipping silent gaps > 3s so stray late notes never dilute a song, and anchored at each active segment's start for exact time-shift and composed/recorded parity), so co-occurring demands amplify each other while Hero levels stay consistent with their top pillars (`SCORE_LEVEL_EDGES = [1.8, 3.4, 5.2, 7.2]`, `PILLAR_LEVEL_EDGES = [1.35, 3.0, 4.6, 6.6]`). Active sections aggregate via a bounded top-16 geometric curve with a fixed 2-section outlier trim on songs ≥ 18s (ignoring isolated 1-second flourishes while preserving choruses and solos in long songs).
   - **Physical beyond-human limits**: Reported with explicit `beyondHumanReasons` (`'too-many-keys'`, `'unreachable-span'`, `'extreme-speed'`) rather than an arbitrary composite score cutoff.
8. **Song Page "why it is hard" UI**:
   - The hero FactPill keeps the glanceable 1–5 `<ComplexityMark>` from `song.facts.complexity`.
   - Once `SongPage` loads the song file (already fetched for Sheet/Listen/Play), it publishes the sheet immediately and asynchronously imports the Zod-free `@specy/song-format/complexity` subpath (`complexityFromRaw`) to render a dedicated `ComplexityBreakdown` glass card showing:
     - Hand-style indicator (`One hand`, `One or two hands`, `Two hands`), plus a subtle notice and specific physical reason chips if `beyondHuman` is true.
     - One plain-English summary line naming the top driver(s) (or noting that the song is light and comfortable to play by hand, or goes past typical hand limits).
     - All 5 pillars using the 5-diamond `<ComplexityMark>` (distinguishing 0-demand `"None"` with 0 filled diamonds from 1–5) with subtle emphasis on the primary drivers.
   - Zero changes to the Song Library backend contract are required.

## Implementation Plan

1. **Generate strict game/Shape/instrument data (`packages/song-format`)**:
   - Extend `GameRules` (`gameRules.ts`) with `canonicalShape`, `canonicalNoteIds`, `shapes`, and `instruments` (mirroring `registry.ts`'s `normalizeNotes` derivation for `nominal` and `sounding`, including `register`, `pitched`, and `sustain`).
   - Update `scripts/generateGames.ts`, run `npm run generate --workspace=packages/song-format`, update `schema.ts` to validate `instrument.name` strictly per game, and expand `test/songFormatDrift.test.ts` to pin Shapes, instruments, `sustain`, and `sounding` tables against `gamesMeta`.
   - Update cross-game test helpers (`test/songPage.test.ts`, `test/libraryPage.test.ts`, `test/profilePages.test.ts`) and `packages/song-format/test/hostile.test.ts` / `facts.test.ts` so foreign-game songs carry real instruments of their own game.
2. **Create pluggable layout module (`packages/song-format/src/complexityLayout.ts`)**:
   - Define `ButtonPosition`, `PlayableNoteRef`, `ComplexityLayout`, `createGridLayout`, `createPianoLayout` (reference/extensibility helper for straight keyboards), and built-in game Shape layouts + VSRG lane-strip layouts.
3. **Implement two-hand 5-pillar engine (`packages/song-format/src/complexity.ts`)**:
   - Extract audible voiced playable events with exact composed/recorded millisecond parity.
   - Chunk into 50ms windows + active sustained holds (25ms legato tolerance).
   - Run O(N) sequential two-hand assignment (up to 5 fingers/hand, 10 total).
   - Compute per-window `pace`, `chords`, `jumps`, `hands`, `rhythm`, osu!-style weighted p-norm (`p = 1.65`), sustained peak aggregation, hand style, top drivers, `beyondHuman`, and `1–5` levels.
   - Export all public types and layout helpers from `packages/song-format/src/index.ts`.
4. **Calibrate & test thoroughly (`packages/song-format/test/`)**:
   - Verify empty/muted songs, Solo & Mute filtering, Stranded Note exclusion, Sustain vs non-Sustain hold impact, 1-hand vs 2-hand & hand independence separation, calm-song-with-flourish stability vs real chorus detection, repetition discount, time-shift & composed/recorded parity, straight-piano vs `genshin-3x7` octave-jump contrast, performance on large songs, and review updated `fixture-facts.json`.
5. **Add Song Page breakdown UI & translations**:
   - Create `src/lib/components/music/library/ComplexityBreakdown.svelte` following `docs/STYLE_GUIDE.md` and `HANDOFF.md` glass-card tokens.
   - Wire into `src/lib/components/music/library/SongPage.svelte` using the already-loaded `got.song` file via dynamic `import('@specy/song-format')`.
   - Add clear user-facing copy in `src/lib/i18n/locales/en/index.ts` and add UI tests in `test/songPage.test.ts` / `test/libraryPieces.test.ts`.
6. **Verify everything**:
   - Run `npm run test:song-format`, `npm run test:genshin`, `npm run test:sky`, `npm run check`, `npm run check:sky`, `npm run lint`, and `npm run check:translations`.
