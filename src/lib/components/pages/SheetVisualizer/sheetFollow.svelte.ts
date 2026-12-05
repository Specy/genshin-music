/**
 * A sheet that follows a listen (ListenStore), as the Player's sheet card follows a run
 * (ADR-0010): the Song Library's song sheet (SongSheet) and the Sheet Visualizer's. While its
 * song is the one listened to, the frame being heard is marked on its own cell of the sheet's
 * grid (SheetFrame2 draws a chunk's columns as bare cells of it, so the cell at a frame's index is
 * the frame), and the frames are neither drawn again nor told anything when the mark moves. A rest
 * is marked too, as its time comes (sheetTimeline): the mark steps through it at its pace, so the
 * sheet shows the song's tempo. SheetFrame2 draws both marks.
 */
import { createSubscriber } from 'svelte/reactivity';
import { listenStore } from '$stores/ListenStore.svelte';
import { frameAt, type SheetTimeline } from '$core/Songs/VisualSong';

/**
 * The audio clock as a reactive read: it ticks each animation frame while something reads it,
 * that is while the song plays, and stops with the last reader.
 */
const everyFrame = createSubscriber((update) => {
  let next = requestAnimationFrame(function tick() {
    update();
    next = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(next);
});

export class SheetFollow {
  readonly #readTimeline: () => SheetTimeline;
  readonly #key: () => string | null;
  /** Read once per sheet drawn, not on every frame of the clock. */
  readonly #timeline = $derived.by(() => this.#readTimeline());

  /**
   * `timeline` is the sheet's frames as drawn (sheetTimeline of its chunks); `key` the key its
   * page's Listen gives the song (ListenRequest.key), null while there is no song.
   */
  constructor(timeline: () => SheetTimeline, key: () => string | null) {
    this.#readTimeline = timeline;
    this.#key = key;
  }

  /**
   * This song's listen, once it has begun: `playing`, or `paused` where it stands. Null while it
   * loads, once it ended (the store leaves it paused at its start), and for another song's.
   */
  readonly listen = $derived.by((): 'playing' | 'paused' | null => {
    const current = listenStore.current;
    const key = this.#key();
    if (key === null || current === null || current.key !== key) return null;
    if (current.phase === 'playing') return 'playing';
    return current.phase === 'paused' && current.positionS > 0 ? 'paused' : null;
  });

  /**
   * The frame being heard, in drawing order; -1 when the song is not followed. Playing, it is read
   * off the audio clock each animation frame; paused, off where the listen stands, which a seek
   * moves. A frame that has not changed is the same number, and nothing that reads it runs again.
   */
  readonly frame = $derived.by(() => {
    if (this.listen === null) return -1;
    if (this.listen === 'paused') {
      return frameAt(this.#timeline, (listenStore.current?.positionS ?? 0) * 1000);
    }
    everyFrame();
    return frameAt(this.#timeline, listenStore.positionNow() * 1000);
  });

  /**
   * Marks the heard frame's cell in `grid()` with `data-heard`, and takes the mark off the one
   * before. Called while a component is set up; `drawn` is read for the cells it draws, so the
   * mark is put again when they are.
   */
  markIn(grid: () => Element | undefined, drawn: () => unknown): void {
    let marked: Element | null = null;
    $effect(() => {
      void drawn();
      const frame = this.frame;
      const next = frame < 0 ? null : (grid()?.children[frame] ?? null);
      if (next === marked) return;
      marked?.removeAttribute('data-heard');
      next?.setAttribute('data-heard', '');
      marked = next;
    });
    $effect(() => () => {
      marked?.removeAttribute('data-heard');
      marked = null;
    });
  }
}
