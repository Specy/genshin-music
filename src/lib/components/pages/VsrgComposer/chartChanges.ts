/**
 * What the VSRG Composer counts as an unsaved edit of the chart open in it, apart from the edits
 * themselves: with the switch on (src/lib/music/switch.svelte.ts), an editor with no unsaved edit
 * takes a newer version of its chart (src/lib/music/editorSession.svelte.ts), so opening a chart
 * and loading its background song must not look like an edit; with the switch off, or nobody signed
 * in, it counts as it always did.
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

/**
 * The count of a chart's unsaved changes as a save marks what it wrote, through sync or as before it
 * (src/lib/music/editorSession.svelte.ts's SavedHistory): its position is the count when the save
 * began writing, and marking it takes that many off, so that an edit made while the save was under
 * way stays unsaved. Saves run one at a time, each taking its count as it begins: the counts never
 * overlap.
 */
export function chartHistory(
  count: () => number,
  set: (left: number) => void
): { readonly position: number; markSavepoint(at: number): void } {
  return {
    get position() {
      return count();
    },
    markSavepoint(at) {
      set(Math.max(0, count() - at));
    },
  };
}
