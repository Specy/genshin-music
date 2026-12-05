# Song complexity calculator ("hard to play by hand")

Status: chosen
Started 2026-12-03.

## The spark

The user wants to improve the song complexity calculator algorithm beyond the current very simple one, using better heuristics to grade songs more accurately as a **"how hard it is to play by hand"** metric.

## Where it stands

Chosen: a **layout-aware Two-Hand Strain + Skill Pillars engine** split cleanly into a pluggable **Layout adapter** (so current grids like Genshin `3×7` / Sky `3×5` and future layouts like a straight piano plug in by implementing their geometry/reach rules) and a shared **playability engine** that produces both **one overall 1–5 grade** at a glance and a **"why it is hard" breakdown** shown on the song page. Both touchscreen and keyboard players use similar two-hand movements — up to 5 fingers per hand (up to 10 total, progressively harder rather than artificially capped at 4 fingers).

## Sketches

- **Hardest 5 seconds (bottleneck grader)**: Grade primarily by the nastiest short stretch so easy verses don't dilute a brutal peak. Reaction: not picked alone; user wants maximum accuracy with both an overall grade and a "why it is hard" explanation.
- **Full hand-choreography simulator**: Model hands/fingers moving across the key layout. Reaction: led to the key insight that players scale from one hand (simple tapped songs) to one full hand or two hands comfortably to needing both hands — and that on both touchscreens and keyboards, people make similar two-hand movements using up to 5 fingers per hand (10 total, though unlikely at the extreme).
- **Dexterity vs. predictability**: Separate physical demand from rhythm irregularity and pattern repeatability (muscle memory). Reaction: folded into the skill pillars of the chosen engine.
- **Explain _why_ it's hard (outside suggestion)**: Pair a glanceable grade with plain reasons / difficulty profile rather than one opaque number. Reaction: **resonated strongly** — user wants both the "why it is hard" on the song page and one overall grade at a glance.
- **Human-playability red-flag detector (outside suggestion, inverted)**: Flag inhuman/bot-only patterns rather than only smooth ranking. Reaction: kept as an open question to settle during grill.
- **Two-hand coordination core / 1-hand vs 2-hand badge / Hands vs Brain split**: Built three shapes directly off the 1-hand -> 2-hand staircase. Reaction: user switched to narrowing and added the requirement that any future layout (e.g. straight piano) can implement its own layout calculation.

## Reminders

- **Current placeholder ([complexity.ts](file:///home/dev/code/genshin-music/packages/song-format/src/complexity.ts), decided 2026-11-30)**: Explicitly marked as a temporary simple measure (50ms Chunks, +0.5 per extra chord key, 85th-percentile 4-second press rate, thresholds `[1.5, 3, 4.5, 6]`). Derived and never stored in song files, though the Song Library backend uses `@specy/song-format` for the `1..5` level. Still applies? Yes — replacing it inside `@specy/song-format` keeps server and app in sync.
- **`@specy/song-format` keeps instruments out ([schema.ts](file:///home/dev/code/genshin-music/packages/song-format/src/schema.ts), decided 2026-12-01) & songs store absolute Note Numbers ([ADR-0007](file:///home/dev/code/genshin-music/docs/adr/0007-absolute-note-numbers-basepoint.md))**: `@specy/song-format` only generates `storageId` and `tempoChangers` per game so adding an instrument needs no package release. Still applies? Kept intact by default via game-level canonical layout adapters, while allowing callers to pass an explicit layout adapter for per-layout/future-layout calculation.
- **Song Library UI & contract ([HANDOFF.md](file:///home/dev/code/genshin-music/HANDOFF.md), [SongPage.svelte](file:///home/dev/code/genshin-music/src/lib/components/music/library/SongPage.svelte))**: Library cards and filters use 5 levels (`1..5`, Very easy to Very hard) drawn as five colored diamonds (bars were rejected). `SongPage` already loads and parses the full song file (for Sheet/Listen/Play), so the "why it is hard" breakdown can render on the Song page (and Publish) with zero backend contract changes unless tags are also wanted on Library cards. Still applies? Yes — Song page shows the breakdown, overall grade stays glanceable.
- **VSRG Rating precedent ([vsrgRating.ts](file:///home/dev/code/genshin-music/src/lib/core/Songs/vsrgRating.ts), [ADR-0016](file:///home/dev/code/genshin-music/docs/adr/0016-generated-charts-earn-the-mute.md))**: VSRG charts already have a separate 1–10 Rating using decaying per-Lane strain and top-weighted windows; song Complexity stays distinct from it.

## Narrowing

- **Direction 1 (evolved) — Grid-aware Two-Hand Strain + Skill Pillars with a Pluggable Layout Adapter**: Split the engine into (a) a pluggable Layout adapter (2D geometry + hand-span/reach rules, supporting up to 5 fingers per hand / 10 total across both touchscreen and keyboard) and (b) a layout-agnostic Two-Hand Strain + Skill Pillars engine outputting both the `1..5` level and structured "why it's hard" breakdown. _Kept_: highest cross-device accuracy, low upkeep, cleanly extensible to straight pianos and future layouts.
- **Direction 2 — Full Instrument-Aware 10-Finger Choreography Simulator**: Exact per-instrument finger-by-finger path solver. _Let go_: high upkeep and brittle finger-assignment assumptions across players; two-hand spatial modeling with up to 5 fingers per hand captures the real physical strain without overfitting.
- **Direction 3 — Pitch-only Heuristic Upgrade (no grid geometry)**: Pitch/speed/rhythm rules only. _Let go_: blind to actual button layouts (e.g. Genshin's vertical octave vs a straight piano's horizontal octave) and cannot adapt to future layouts.

## Outcome

Chose **Direction 1 + Pluggable Layout Adapter**: separate layout geometry/reach rules (Genshin `3×7`, Sky `3×5`, and future layouts such as a straight piano) from a shared two-hand strain and skill-pillar engine (supporting 1-hand through full 2-hand / up to 10-finger play across both keyboard and touchscreen). Outputs one overall `1..5` grade at a glance plus a structured "why it is hard" breakdown shown on the song page. Left behind: pitch-only heuristics (layout-blind) and full finger-by-finger choreography solvers (overfit/heavy).

## Open questions

- Which tracks and notes count in Complexity (all tracks, or only audible tracks obeying Mute/Solo; how should multi-track songs and held-note sustain count; what about VSRG charts)?
- How should a layout adapter define geometry, note mapping (handling Basepoint, registered instruments, and out-of-grid/stranded notes), and hand reach/comfort?
- What are the exact skill pillars / heuristics and how are they combined over time (decaying strain, peak weighting, 1-hand vs 2-hand & hand independence, rhythm/pattern repetition) into a continuous score and the `1..5` levels?
- Should "beyond human / likely auto-play" be surfaced as a flag or simply saturate level 5?
- What exact "why it is hard" breakdown (pillars, play-style badge like 1-hand vs 2-hand, difficulty curve, or plain reasons) should appear on the Song page (and Publish / local Songs)?
- How will we calibrate and verify the thresholds against real songs?

## Next

- Design & implementation plan: [2026-12-03-song-complexity-design.md](../../superpowers/specs/2026-12-03-song-complexity-design.md)
- Decision record: [ADR-0020](../../adr/0020-song-format-carries-generated-instruments-and-shapes.md)
- Glossary: **Complexity** and **Complexity Layout** added to [CONTEXT.md](../../../CONTEXT.md)
