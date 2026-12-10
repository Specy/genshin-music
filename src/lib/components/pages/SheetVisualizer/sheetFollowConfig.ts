/**
 * How a sheet follows a listen (SheetFollow, sheetFollow.svelte.ts): the Sheet Visualizer's and
 * the Song Library's song sheet. Set here in the code only; there is no setting for it.
 *
 * SHEET_PLAYHEAD
 * - false: the frame being heard is marked (SheetFrame2's accent outline), a rest's empty frame
 *   too, so the mark steps through every frame at the song's pace; no playhead is drawn. As the
 *   sheets followed a listen before the playhead came (the owner, 2026-12-10: back to the frames
 *   being marked).
 * - true: the playhead (SheetPlayhead.svelte) moves along the frames at the song's pace, and only
 *   a frame with notes is marked: through a rest the mark stays on the last one heard (the
 *   owner, 2026-12-09).
 */
export const SHEET_PLAYHEAD: boolean = false;
