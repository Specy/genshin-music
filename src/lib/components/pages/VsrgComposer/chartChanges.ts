/**
 * What the VSRG Composer counts as an unsaved edit of the chart open in it, apart from the edits
 * themselves, which are its Undo Steps (ADR-0030): with the switch on
 * (src/lib/music/switch.svelte.ts), an editor with no unsaved edit takes a newer version of its
 * chart (src/lib/music/editorSession.svelte.ts), so opening a chart and loading its background song
 * must not look like an edit; with the switch off, or nobody signed in, it counts as it always did.
 * Where it counts, the page strands the chart's fresh history (UndoHistory.strand): dirty until the
 * next save, with nothing to undo.
 */

/** What loading a chart's background song can change of the chart. */
export interface ChartShape {
  readonly audioSongId: string | null;
  readonly duration: number;
}

/**
 * Whether setting a chart's background song counts as an edit: a song the person set, always; one
 * loaded with the chart (`loading`), with the switch on (`on`), only where it changed the chart
 * from `before` to `after`: a background song no longer there, or a length it grew to.
 */
export function backgroundCounts(
  before: ChartShape,
  after: ChartShape,
  loading: boolean,
  on: boolean
): boolean {
  if (!loading || !on) return true;
  return before.audioSongId !== after.audioSongId || before.duration !== after.duration;
}
