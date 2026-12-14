# VSRG Composer: smooth scrolling, zoom, time ruler, then undo

**Date:** 2026-12-14 · **Status:** all four parts built and pushed to `beta` on 2026-12-14 (scrolling, zoom without the saved zoom, ruler without the play bar's time flag, undo in the model and on the page, ADR-0030), reviewed once with its ten findings fixed; both games' suites pass; not yet tried on a phone, and the page's undo wiring has no tests of its own · **Requested by:** Specy

## Goal

Bring four things the Composer gained to the VSRG Composer, in this order:

1. Smooth, physical scrolling of the canvas.
2. Zoom with the wheel and with a pinch.
3. A time ruler.
4. Undo and redo (last, because it touches the song model and every edit on the page).

Parts 1 to 3 change only the canvas (`VsrgComposerRenderer.ts`, `VsrgComposerCanvas.svelte`, the
texture cache) and a little of the page. Part 4 changes `VsrgSong`, the page and the track panel.

## Where the VSRG Composer stands (rechecked 2026-12-14)

The canvas work of 2026-12-13 is a good base. What scrolls is a pixi render group, so a frame that
only scrolls moves one matrix. Snap points, hit objects and timeline ticks are pooled and kept by
index. Draws are asked for and rendered once per frame at the display's rate (ADR-0028).

What is still as it was:

| Area                      | Today                                                                                                                                                                                                                        | File                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Wheel                     | `timestamp += deltaY / 1.2`, in ms. A notch moves 83 ms whatever the zoom: 8 px at the lowest zoom, 100 px at the highest. `deltaMode` and `deltaX` are not read. No `preventDefault`, so Ctrl+wheel zooms the browser page. | `VsrgComposerRenderer.ts` `handleWheel`           |
| Wheel with Scroll snap    | 100 px of delta jumps one snap point, with no movement in between.                                                                                                                                                           | same                                              |
| Drag                      | Pans 1:1 from the first pixel. No pointer capture: leaving the canvas ends the drag. The "was it a drag" test adds up movement in ms, so it changes with zoom. A release stops dead, or jumps to the nearest snap point.     | `setIsDragging`, `handleDrag`, `setIsNotDragging` |
| Two fingers               | Not handled. Both pointers write the same `previousPosition`, so the canvas jitters.                                                                                                                                         | same                                              |
| Zoom                      | A slider only (10 to 120, which is 0.1 to 1.2 px per ms), not saved. Every step rebuilds the whole texture cache and drops every pool, and the old cache is destroyed 500 ms later.                                          | `needsSizes` → `calculateSizes` → `generateCache` |
| Time                      | No time is printed anywhere. The top strip shows the background song's ticks, a thumb for the whole song, and breakpoints as fractions of its width.                                                                         | `drawTimeline`                                    |
| Breakpoint and seek moves | Jump.                                                                                                                                                                                                                        | `setTimestamp`                                    |
| Undo                      | None. The page counts edits in `changes`.                                                                                                                                                                                    | `+page.svelte`                                    |

Notes are placed on `pointertap` and a hit object is picked up on `pointerdown`. Both matter for
the pinch below.

## Part 1: smooth scrolling

### What changes for the person

- **Flick.** Letting go of a fast drag lets the canvas coast and slow down, as the Composer does.
- **Wheel by distance.** A notch or a trackpad swipe moves the canvas the same distance on screen
  at any zoom. A trackpad's sideways swipe scrolls the horizontal layout.
- **No more jumps.** Breakpoint jumps, the settle onto a snap point and the snap-mode wheel glide
  to where they are going.
- **A drag that holds.** It keeps going when the pointer leaves the canvas, and starts only after
  3 px, so a press that wobbles is still a tap.

### Design

One `Motion` value in the renderer, the same idea as the Composer's, with fewer kinds because the
scroll position here is a free time in ms and is not tied to a selection:

```ts
type Motion =
  | { kind: 'resting' }
  | { kind: 'dragging'; pointerId: number }
  | { kind: 'coasting'; from: number; to: number; startMs: number; durationMs: number }
  | { kind: 'easing'; from: number; to: number; startMs: number; durationMs: number };
```

- **Positions come from the clock.** `onFrame` reads `motionPositionAt(frameTimeMs)` and calls the
  existing `moveTo` and `onSeek`. The frame loop runs while `isPlaying` or the motion is not
  `resting`; today it runs only while playing.
- **Coast.** The Composer's numbers, so both editors feel the same: velocity from the last 100 ms
  of pointer samples, a flick from 0.4 px/ms, capped at 3 px/ms, exponential decay
  `λ = 0.0035/ms`, arrived at 0.5 px. The target is the release position plus `v / λ`, clamped to
  `[0, duration]`, and rounded to a snap point when Scroll snap is on.
- **Ease.** 140 ms, used by breakpoint jumps, the `vsrgComposerStore` seek command, the snap
  settle after a slow release, and the snap-mode wheel. A new target while one is running starts
  from where the canvas is.
- **Wheel, Scroll snap off.** Delta in px (`deltaMode` lines × 16, pages × canvas length), divided
  by the scale to get ms, applied directly. No added momentum: the OS and the trackpad supply it,
  as the Composer's wheel rule says. `preventDefault` always.
- **Wheel, Scroll snap on.** One snap point per 100 px of delta stays, because stepping line by
  line is how a chart is written. The step is eased, and further notches move the target.
- **What ends a coast or an ease:** a press on the canvas, the wheel, the timeline strip, playback
  starting, a new song, or `duration` shrinking under the target.
- **While playing**, a release never coasts. Playback goes on from the release position, as today.
- **Dragging a hit object** is unchanged in this part, except that it uses the same pointer
  capture and the same slop.
- **Click after a drag.** The 200 ms `preventClick` timer goes. A press that passed the slop is
  marked moved, and its tap is ignored for that pointer only.
- **Reduce motion.** With the OS setting on (`$lib/utils/reducedMotion`), no coast and no ease:
  the canvas jumps, as it does today.

### Files

- New `VsrgComposer/vsrgScroll.ts`: the `Motion` type, `motionPositionAt`, `coastFromRelease`,
  `wheelPx`. No pixi, no DOM, so plain tests reach it.
- New `$cmp/canvasFlick.ts`: the five flick and coast constants, moved out of
  `ComposerRenderer.ts`, which imports them back. No change to the Composer's behaviour.
- `VsrgComposerRenderer.ts`: the motion state, `onFrame`, the pointer and wheel handlers.
- `VsrgComposerCanvas.svelte`: `setPointerCapture`, `onpointercancel`, and `pointerId` passed to
  every handler.

### Tests

`test/vsrgScroll.test.ts`: a flick below the threshold does not coast, the cap, arrival at the
target, the clamp at both ends, rounding to a snap point, and wheel px at two zooms giving the
same screen distance. The renderer test gains: a release during playback does not coast, and a
press stops a coast where it is.

## Part 2: wheel and pinch zoom

### What changes for the person

- **Ctrl or Cmd + wheel** zooms. A trackpad pinch arrives the same way and works too.
- **Two fingers on a touch screen** zoom, and moving both pans.
- **The time under the pointer stays under it.** While the chart plays, the play bar stays put
  and the zoom opens around it.
- **The slider stays** and follows the zoom. The zoom is remembered on the device.

### Design

**Zoom must stop rebuilding textures.** A pinch sends 60 or more events a second, and each one
today makes a new cache and drops every pool. Two changes remove the scale from what is baked:

- _Snap points._ Their texture is a line in a transparent box as wide as one snap interval; the
  box is what takes the tap. Bake the line alone, and give every snap sprite one shared
  `hitArea` rectangle whose width is rewritten when the zoom changes.
- _Hit objects, trails and rings._ Their size is `min(keyHeight / k × scale, cap)`, so they shrink
  only below about half zoom. Bake them once at the cap and set the sprite's scale from the same
  formula.

After that a zoom step writes numbers only: the positions, which are already `time × scale` per
draw, one hit-area width and one sprite scale. `needsSizes` no longer lists `scaling`. The cache
is rebuilt only for size, orientation, key count, theme and track colours, as before. If shrunk
hit objects look soft, a rebake 150 ms after the zoom rests is the fallback; it should not be
needed.

**Who owns the zoom.** The renderer owns it during a gesture and tells the page through a new
`onScalingChange` callback, so the slider follows. A `scaling` prop equal to what the renderer
last published is ignored, which avoids applying one event twice a frame apart.

**Anchor.** With `p` the pointer's place along the time axis and `b` the play bar's offset:

```
anchorTime    = timestamp + (p - b) / scale
newTimestamp  = anchorTime - (p - b) / newScale      // then clamped to [0, duration]
```

While playing, and for the slider, `p = b`, so the timestamp does not move. With Scroll snap on,
the canvas eases to the nearest snap point 100 ms after the gesture rests.

**Inputs.**

- Wheel with `ctrlKey` or `metaKey`: `wheelZoomFactor` (`exp(-delta × 0.0025)`), moved from
  `composerInput.ts` to a shared `$cmp/canvasZoom.ts` beside `pinchSpan` and `pinchZoomFactor`.
- Pinch: the wrapper tracks pointers by id. A second pointer starts the pinch, ends any pan,
  coast or hit-object drag in hand, and marks the first press as moved so its release places
  nothing (notes are placed on tap, so nothing has been written yet). The factor is measured
  against the previous frame's span, as in the Composer, so reversing at an end responds at once.
  The midpoint is the anchor, and it moves with the fingers. When one finger lifts, the other
  does not pick the pan up again.
- Range: 10 to 120, clamped, as the slider has today.

**Saved zoom.** A new numeric VSRG Composer setting, written when a gesture rests.

### Files

- `VsrgComposerCache.ts`: the snap-point and hit-object bakes above.
- `VsrgComposerRenderer.ts`: `needsSizes`, the zoom handlers, hit area and sprite scale in the
  two draw functions, `handleSnapPointClick` reading the snap width from `sizes`.
- New `$cmp/canvasZoom.ts`; `composerInput.ts` re-exports from it.
- `+page.svelte`, `VsrgBottom.svelte`, `BaseSettings.ts`: the callback, the slider's value, the
  saved setting.

### Tests

Anchor arithmetic at both clamps; the factor functions keep their existing tests at the new
path; a renderer test that a `scaling` change calls `generateCache` zero times; a tap on a snap
point lands on the same timestamp at three zooms.

## Part 3: time ruler

### What changes for the person

- **A band of times along the song**, marked on beat lines: `0:00`, `0:04`, and with tenths
  (`0:04.5`) once the marks are closer than a second.
- **The play bar's exact time**, as a flag on the band: `1:23.456`.
- **Breakpoints on the band**, where they are in the song.
- **Press the band to go there.** The pressed time glides to the play bar. Dragging the band pans
  the canvas and never places a note, which gives touch screens a safe place to grab.

### Design

- **Where it is.** Horizontal layout: a 20 px band between the top strip and the lanes, on
  mobile too, as the Composer's Column Ruler. Vertical layout: a gutter down the left edge, wide
  enough for `0:00.0` printed upright (about 3 rem), with the lanes taking the rest of the width.
- **Which lines are marked.** Labels stand on the lines the canvas already draws. The step is
  the smallest of 1, 2, 4, 8, … beats that keeps labels 46 px apart (the Column Ruler's
  `MIN_LABEL_SPACING_PX`). Finer than a beat, every snap line is marked, but only when those are
  46 px apart themselves.
- **What a label reads.** The line's own time from the same `snapPoints` array the grid is drawn
  from, so a label can never disagree with the line it stands on.
- **Drawing.** Labels are pooled by index in their own layer inside the scrolling render group,
  so scrolling moves them with the same matrix and rewrites no text. A label's text is written
  only when its slot takes a new index or the step changes. The flag is one text outside the
  group, rewritten when the timestamp changes.
- **Press and drag.** A tap eases the pressed time to the play bar, snapped when Scroll snap is
  on. A drag is the Part 1 pan. No right-button behaviour.
- **The top strip** keeps its thumb, its ticks and its whole-song breakpoint marks. Nothing is
  removed.

### Files

- New `VsrgComposer/vsrgRuler.ts`: `rulerBeatStep`, `rulerLabelText`, and the band's size per
  layout. Pure, tested as `columnRuler.ts` is.
- `VsrgComposerRenderer.ts`: `sizes` gains the band, the lanes' origin moves by it, a
  `drawRuler`, and the band's pointer handlers.
- `VsrgComposerCache.ts`: lane sizes read the reduced area.

### Tests

The step ladder at five zooms and three tempos; label text across the one-second boundary; lane
hit-testing in both layouts with the band present.

## Part 4: undo and redo

### What changes for the person

- **Undo and Redo buttons** in the bottom bar, and Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z (Cmd on a Mac),
  rebindable on the keybinds page.
- **One gesture is one step**: a dragged note, a held key, a slider drag in a track's settings.
- **A recording take is one step**: everything tapped in from the keyboard between starting and
  stopping playback.
- **Undoing back to the last save makes the chart clean**, so leaving does not ask about changes
  that were undone.
- **Deleting a track no longer asks first**, since undo brings it back.
- **The canvas follows an undo** only when the change is off screen: then it glides to it.

### What is a step and what is not

A step covers what the chart's file records: hit objects (place, lane, hold, notes), tracks
(added, deleted, instrument, alias, pitch, volume, colour), length, bpm, key count, the Basepoint,
difficulty, breakpoints, and the background song with its mute and hide switches.

Not steps: the selection, the selected track, the tap, hold or delete hand, zoom, scroll, the
playback speed, the snap select (it is the grid being edited with, although the file stores
it), and the chart's name (it is written to the library at once, as in the Composer).

### Design

ADR-0013 applies as written: **recording lives inside `VsrgSong`'s mutators**, and the history is
the existing `UndoHistory<D>`, which was written to be shared (its header says so). The reasons
are the same as for `ComposedSong`: mutators have effects only the class knows. Placing a note
past the end lengthens the chart, a hold's tail removes notes in other tracks, and an instrument
change rewrites note numbers.

**Deltas.** Seven kinds:

```ts
type VsrgSongDelta =
  | {
      kind: 'hitObjectsReplaced';
      track: VsrgTrack;
      before: VsrgHitObject[];
      after: VsrgHitObject[];
    }
  | {
      kind: 'hitObjectChanged';
      hitObject: VsrgHitObject;
      field: 'timestamp' | 'index' | 'isHeld' | 'holdDuration' | 'notes';
      before: unknown;
      after: unknown;
    }
  | { kind: 'trackInserted'; index: number; track: VsrgTrack }
  | { kind: 'trackRemoved'; index: number; track: VsrgTrack }
  | { kind: 'trackChanged'; track: VsrgTrack; field: string; before: unknown; after: unknown }
  | {
      kind: 'fieldChanged';
      field: 'duration' | 'bpm' | 'keys' | 'pitch' | 'difficulty' | 'audioSongId';
      before: unknown;
      after: unknown;
    }
  | {
      kind: 'arrayReplaced';
      field: 'breakpoints' | 'trackModifiers';
      before: unknown[];
      after: unknown[];
    };
```

- **A track's hit objects become copy-on-write.** `VsrgTrack` today pushes, sorts and splices one
  array in place, and `moveHitObject` leaves it unsorted on purpose. Restoring the exact order
  from "added" and "removed" records would need the sort's effect recorded too. Assigning a new
  array for every add, remove and sort, and recording both references, restores any of them
  exactly. It costs one array copy per edit, where an add already sorts the whole array.
- **Detached objects ride by reference**, with no clone: a removed hit object or track waits in
  its delta and the same object comes back. Strict LIFO and the cleared redo branch make that
  safe, as in ADR-0013. The page's `selectedHitObject` therefore stays valid across an undo and
  redo of its removal.
- **Writes to one field of one hit object fold inside a step**: first `before`, last `after`. A
  drag or a held key is then one delta however many frames it lasts. `extendHeldHitObject`
  records this way and still publishes nothing.

**Every recorded write gets a mutator.** Four groups of writes bypass the song today and must be
routed through it:

| Today                                                                                         | Becomes                                                                 |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `vsrg.duration += 1000`, `vsrg.set({ bpm })`, `vsrg.set({ difficulty })`                      | `setDuration`, `setBpm`, `setDifficulty`                                |
| `vsrg.set({ pitch })` then `applyBasepointChange`                                             | one `changeBasepoint(scope, pitch)`, one step                           |
| `track.instrument.set({ volume })`, `track.set({ color })` on the live track, then `setTrack` | `setTrackField(index, patch)`, which reads the old value before writing |
| `setAudioSong` + `setDurationFromNotes`                                                       | one `setBackgroundSong(song, notes)`, one step                          |

`set()` stays for construction and for `id`, `name`, `folderId` and `snapPoint`.

**Steps and gestures.** One public mutator is one step, reentrant through `UndoHistory`'s depth
counter. `beginGroup` and `endGroup` bracket what spans time:

| Gesture                                       | Opens                              | Closes                                                                   |
| --------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------ |
| Dragging a hit object                         | the press that picks it up         | `releaseHitObject`, after its snap and its clearing of what it landed on |
| A recording take                              | the first key tapped while playing | playback stopping, or the last key coming up if later                    |
| A key held while stopped                      | key down                           | key up                                                                   |
| A slider or colour pick in the track settings | pointer down                       | pointer up or the picker closing                                         |

A group that changed nothing leaves no step.

**Where an edit was made.** A step's memo (`UndoStep.selected`, a number) holds the time of the
edit in ms: the hit object's timestamp, or -1 for an edit with no place (bpm, a track's volume).
After an undo or redo the page asks the renderer whether that time is in view, and eases to it
only when it is not.

**The page follows the song.** After every undo and redo the page runs one `followSong()`:

1. Close open groups and drop what is in hand: the renderer's dragged object, held keys.
2. Clear `selectedHitObject` if it left the chart (`forgetRemovedHitObjects`), and clamp
   `selectedTrack`.
3. Mirror `bpm`, `keys` and `pitch` into the settings panel, and the Basepoint into the audio
   player.
4. `calculateSnapPoints()` and `syncInstruments()`.
5. If `vsrg.audioSongId` is not the background that is loaded, load that one for the page only
   (the audible song, its ticks, its instruments), with no write to the chart. This needs
   `applyAudioSong` split into "write the chart" and "show the background". If the library no
   longer has that song, the canvas shows no background and a toast says so.

**Dirtiness.** `changes` and `chartHistory` go. The chart is dirty when `history.isDirty`, and
the history itself is the `SavedHistory` handed to `EditorSession.save` and `writtenAsBegun`, as
the Composer does it. A fresh history is attached in `adoptSong` after the background has loaded,
so loading is never a step. When that load did change the chart (the background is gone, or the
chart grew to its length), a new `UndoHistory.strand()` marks the saved position unreachable, the
state the class already has for an evicted savepoint: dirty until the next save, nothing to undo.

**Generate.** It writes a chart to the library and opens it through `adoptSong`, so it starts a
new history. A re-roll does the same. Undo does not reach across a generation; the chart that was
open before is in the library.

**Playback.** Undo and redo are allowed while the chart plays, except during a take.
`VsrgRunAudio` already resyncs on `structureVersion`.

### Files

- `VsrgSong.svelte.ts`: deltas, `attachHistory`, `#asStep`, `#rec`, `undo`, `redo`, the new
  mutators, copy-on-write in `VsrgTrack`.
- `UndoHistory.svelte.ts`: `strand()`.
- `+page.svelte`: groups, `followSong`, dirtiness, shortcuts, the background split, no confirm on
  Delete track. `chartChanges.ts` keeps `backgroundCounts` and loses `chartHistory`.
- `VsrgBottom.svelte`: the two buttons, icons from `~icons`, sized by ink.
- `VsrgTrackSettings.svelte`, `VsrgTop.svelte`: edits as patches.
- `VsrgComposerRenderer.ts`: `cancelDrag()`, `isInView(timestamp)`.
- `KeybindsStore.svelte.ts`: `undo` and `redo` under `vsrg_composer`. Twelve locales: two
  shortcut descriptions and two button labels.
- `docs/adr/0030-…`: VsrgSong records its own deltas; copy-on-write hit objects; the take.
  `CONTEXT.md`: Undo Step and Savepoint extended to the VSRG Composer, and **Take** defined.

### Tests

The Composer's spine, on `VsrgSong`:

- A table of every public mutator: do, undo, redo, undo, with `serialize()` equal at each stop.
- An exhaustiveness guard, so a mutator added later without a row fails.
- A seeded fuzz walk of random edits, undos and redos against a serialized shadow.
- Wiring: a drag is one step, a take is one step, undo to the savepoint is clean, a save during a
  drag strands, the background follows `audioSongId`.

## Order of work

| #   | Step                                                                  | Depends on                           |
| --- | --------------------------------------------------------------------- | ------------------------------------ |
| 1   | Scrolling: motion, coast, ease, wheel by distance, pointer capture    |                                      |
| 2   | Zoom: scale out of the cache, wheel zoom, pinch, saved zoom           | 1 (pointer tracking, ease)           |
| 3   | Ruler: band, labels, flag, press to go                                | 1 (ease), 2 (labels follow the zoom) |
| 4a  | Undo in the model: deltas, mutators, copy-on-write, tests             |                                      |
| 4b  | Undo on the page: groups, `followSong`, dirtiness, buttons, shortcuts | 4a, 1 (ease to the edit)             |

Each of 1, 2 and 3 can be committed and tried on its own. 4a can be built and tested with no
change to the page.

## Not in this plan

Selecting several notes, copy and paste, right-click carry, edge creep while dragging a note,
the track settings redesign, and the two Help panel bugs (the wrong tutorial link, the 6-key
keybinds shown for a 4-key chart).

## Decisions (all accepted as recommended, 2026-12-14)

| #   | Question                          | Recommended                                                                                                                           |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Snap-mode wheel                   | One snap point per notch, eased. Free pixel scrolling only with Scroll snap off.                                                      |
| 2   | Zoom anchor                       | The pointer or pinch midpoint when stopped, the play bar while playing and for the slider.                                            |
| 3   | Ruler in the vertical layout      | A left gutter that takes about 3 rem from the lanes. The alternative prints small labels over the lanes' left edge and takes no room. |
| 4   | Ruler labels under a second apart | Tenths (`0:04.5`). For the Composer's ruler you accepted repeated labels instead.                                                     |
| 5   | A recording take                  | One step for the whole take. The alternative is a step per tapped note, which the 256-step cap cuts off in a long take.               |
| 6   | Delete track                      | No question first, as the Composer dropped its own once undo existed.                                                                 |
| 7   | Snap select and difficulty        | Snap is not a step; difficulty is.                                                                                                    |
| 8   | Zoom                              | Saved on the device.                                                                                                                  |
