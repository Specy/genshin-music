# Composer Cut tool

**Date:** 2026-12-09 · **Status:** implemented on `ccr-80d197e3-emmlij` · **Requested by:** Specy

## Goal

Add **Cut** to the composer's tools panel: a way to **move** notes. Cut marks the selected notes,
and the paste that follows moves them, taking them out of where they were in the same Undo Step
that puts them where the paste lands.

Today a passage cannot be moved in a few presses. After **Copy** the panel is in paste mode: the
selection is emptied, and Erase, Delete and Move stay disabled until the clipboard is cleared. So
"copy, then erase" is impossible, and moving a passage takes copy → paste → Clear selection →
reselect the original range → erase. Cut makes it select → **Cut** → go to the target → **Paste**
or **Insert**.

## Decisions (asked and answered 2026-12-09)

| Question                    | Decision                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| When do the notes leave?    | **At the paste, not at the cut** (revised from "copy, then erase"). A cut that is never pasted would only be an Erase, which the panel already has. Spreadsheets (Excel, Google Sheets) and file managers (Explorer) work this way, and for the same reason this composer should: it is a fixed grid, and its clipboard does not outlive the panel. Music editors remove on cut, but their clipboard outlives everything. |
| What leaves at the paste?   | **What Erase would have taken at the cut:** every note starting in the cut columns (All layers), or that layer's notes only (Only layer N). The columns stay, so the song's length does not change.                                                                                                                                                                                                                       |
| Cancelling                  | **Nothing to undo.** Clear selection, closing the panel (its toggle or Back) or another song leave the song untouched. The 2026-08-22 rule stands unchanged: closing the panel ends the copy session, cut or copy.                                                                                                                                                                                                        |
| Edits between cut and paste | **The cut follows its notes, not their columns.** It remembers the note objects it marked, so adding or removing columns, other note edits, and undo or redo leave it aimed at the same notes. The paste takes out the ones still in the song. The alternative, Excel's rule that any edit cancels the cut, was rejected: making room at the destination (adding columns) is an ordinary step in a move.                  |
| After the paste             | **The cut is used up.** The clipboard pastes as an ordinary copy from then on, as the panel does today, so a second paste duplicates.                                                                                                                                                                                                                                                                                     |
| In another song             | **A copy.** The cut cannot reach a song that is no longer open, so nothing is taken out anywhere.                                                                                                                                                                                                                                                                                                                         |
| Keyboard shortcuts          | **None.** Button only, like Copy, Paste and Erase today. Clipboard shortcuts for all the tools can be their own change.                                                                                                                                                                                                                                                                                                   |
| Where the button goes       | **Under Copy, as a 4×2 grid.** Copy stops being the tall stacked tile and becomes a row button. The left column takes notes out (Copy, Cut, Erase, Delete); the right one puts them in or moves them (Paste, Insert, Move up, Move down). Same panel height.                                                                                                                                                              |

## Behaviour

- **The clipboard** is what Copy would have taken for the same selection and scope: cloned columns
  (tempo changers ride along) plus the source tracks' terms (`clipboardTracks()`, ADR-0007), so the
  paste restates the notes button for button. It is a **snapshot**: a cut note edited before the
  paste lands as it was cut.
- **The canvas** marks the cut columns with a fainter band in the tools selection's colour and a
  dashed outline around the range, in both views, and marks the range on the timeline the same
  way at its scale. The notes keep sounding: nothing in the song has changed yet.
- **The panel** is in paste mode, as after Copy: the selection is empty, Paste/Insert are enabled,
  Copy/Cut/Erase/Delete/Move are disabled, Clear selection is lit, and Cut (not Copy) shows as
  active. The Paste and Insert tooltips say they move.
- **The paste** (Paste splices new columns at the cursor, Insert merges into the columns from the
  cursor) first takes the marked notes out, then pastes. **One Undo Step**, so one undo puts the
  notes back where they were and off the destination. Taking out comes first so that an Insert
  onto a range that overlaps the cut keeps the notes it lands.
- **Spans across the edges** follow the existing rule that a column owns the notes starting in it.
  A note starting inside the cut and running past it moves whole. A note starting before the cut
  whose tail runs into it is not part of the cut.
- **Enabled when** the song is not locked by the MIDI importer and the clipboard is empty, like
  Erase. Allowed while playing.
- **An empty cut** (no notes in the chosen scope) still marks its columns, and its paste inserts
  silence (Paste) or nothing (Insert), as an empty copy does.

## Design

### 1. Model (`src/lib/core/Songs/ComposedSong.svelte.ts`)

- `export type CutSource = { columns: readonly NoteColumn[]; notes: ReadonlySet<ColumnNote> }`:
  the **live** columns a cut was made over (for the band) and the live notes it moves.
- `cutSource(selectedColumns, layer): CutSource`, a **read** beside `copyColumns`: it collects
  them, recording nothing.
- `pasteColumns(copied, insert, sourceTracks = [], cut?)` and
  `pasteLayer(copied, insert, layer, sourceTracks = [], cut?)` take an optional cut. Inside the
  paste's own Step, before anything else is written, `#takeCut(cut)` replaces the notes of every
  column holding a marked note (`#writeColumnNotes`, the primitive Erase records with). Notes no
  longer in the song are simply not found. `normalizeSpans`, which every paste already ends in,
  publishes the result.

### 2. Composer (`src/lib/components/pages/Composer/Composer.svelte`)

- The clipboard gains `cut: (CutSource & { song: ComposedSong }) | null`.
- `pendingCut = $derived(clipboard.cut?.song === song ? clipboard.cut : null)`. That one line
  makes a cut **a copy in any other song** without touching `loadSong`/`createNewSong`.
- `cutColumns(target)`: guarded by `songLocked`, fills the clipboard as `copyColumns` does plus the
  cut, then the same tail as Copy (`changes++`, resync, empty selection).
- `pasteColumns` hands `pendingCut` to the model and then drops `clipboard.cut`: the cut moves
  once.
- `toggleTools` and `resetSelection` empty the clipboard, cut included.
- `cutColumnIndexes = $derived(...)`: where the cut's live columns are now, in one pass over
  `song.columns`, so the band follows column inserts and removals. Handed to the canvas.

### 3. Canvas (`ComposerCanvas.svelte`, `ComposerRenderer.ts`, `ComposerCache.ts`)

- `cutColumns: number[]` on the renderer state, compared by identity in
  `needsUnconditionalRepaint` like `selectedColumns` (both are replaced, never edited).
- The cache bakes **four cut-band textures**, indexed by which range edges a column carries
  (none, left, right, both): a fill in the tools selection colour, dashes along the top and
  bottom, and dashed sides at the range's ends. Every column's dashes have the same period, so the
  line reads as continuous across columns.
- `ColumnView.paintSelection` gains the cut mark. The selected column still wins over it, as it
  wins over the tools selection; the tools selection wins over it too, although the two never
  meet (a cut empties the selection).
- The timeline marks each run of cut columns with the same faint fill and dashed lines along its
  top and bottom only, inset to clear the visible window's outline. (Revised 2026-12-09: a plain
  outline on the strip's edge hid its top and bottom under that outline, leaving two stray lines.)

### 4. Panel (`ComposerTools.svelte`)

- `functions.cutColumns`, `data.cutPending`.
- `cutContent` snippet: `~icons/fa6-solid/scissors`, label `t('common:cut')`.
- Grid areas (`h` = Cut): `'a a a a b b b b' 'h h h h c c c c' 'd d d d e e e e' 'f f f f g g g g'`.
- Copy becomes a row button (`1em` icon, bottom tooltip like Paste); the stacked-button path it
  alone used is removed.
- Copy is lit when the clipboard is a copy, Cut when it is a pending cut. Paste and Insert take
  move tooltips while a cut pends.

### 5. Strings (12 languages)

`common.cut`, and under `composer.tools`: `cut_notes` (Cut's tooltip), `paste_cut_notes` and
`insert_cut_notes` (Paste's and Insert's while a cut pends). English in
`src/lib/i18n/locales/en/index.ts`, `static/locales/en.json` regenerated, the 11 translations in
`static/locales/`.

### 6. Telemetry (`src/lib/telemetry/catalog/composer.ts`, ADR-0022)

- `composer.columns.cut`: detail all/layer, value = columns.
- `composer.columns.moved`: a paste that completes a cut, sent **instead of**
  `composer.columns.pasted`; detail insert/replace, value = columns.

### 7. Docs

- **CONTEXT.md**: a **Cut** entry under Composer Editing. The rules above (moves at the paste,
  follows its notes, moves once) are domain behaviour a future change has to keep.
- **Composer help page**: Copy's item mentions Cut; the paste item says Paste and Insert move a
  cut. The annotated screenshot `help-composer-2.webp` goes stale (no Cut button, tall Copy
  tile); retaking it is a manual job, out of scope.
- **No ADR** and **no changelog** line (6.0.0 shipped 2026-12-08; a release decision).

## Tests

- `test/undoRedo.test.ts`: `cutSource` in `READ_ONLY`; round-trip rows for a cut pasted by
  `pasteColumns` (splice and merge, the merge overlapping the cut) and by `pasteLayer`; a row where
  the cut survived a column insert in between.
- `test/reactivePublish.test.ts`: `cutSource` among the readers; a `pasteColumns` case with a cut.
- `test/undoRedoFuzz.test.ts`: a `cutSource` op that leaves a cut in the run; the paste ops spend
  it. Random edits and history walks land between the two, which is the "follows its notes" rule
  under fire.
- `test/composerToolsClipboard.test.ts`: behaviour on a real song (the paste moves exactly the
  marked notes; one undo restores; the layer scope; the overlap; a column inserted in between; a
  note deleted in between; another song's cut is a copy), and the component's wiring (AST).
- `test/composerRenderer.test.ts`: the band's textures per column and edge, the repaint on a new
  `cutColumns`, the timeline band.

## Verification

`pnpm run test`, `pnpm run check`, `pnpm run check:sky`, `pnpm run lint`, `pnpm run format:check`,
`pnpm run check:translations`, then the app in a browser (both views): cut, see the band, paste
elsewhere, undo, cancel. The Svelte MCP server failed to connect in this session, so svelte-check
and eslint stand in for its autofixer.

## Out of scope

- Keyboard shortcuts for Copy, Cut and Paste.
- A cut that removes columns ("cut time").
- The VSRG Composer's own tools.
- Retaking the composer help screenshots.
- Help page item 8 still says notes pushed past the canvas edge "will be deleted", untrue since the
  2026-08-29 move-tool spec.

## Known quirk, not touched here

`ComposedSong.pasteColumns(columns, insert)` reads inverted from its UI: the **Paste** button passes
`insert = false`, which splices new columns, and **Insert** passes `insert = true`, which merges
into the columns already there. The behaviour is right; only the parameter name misleads.
