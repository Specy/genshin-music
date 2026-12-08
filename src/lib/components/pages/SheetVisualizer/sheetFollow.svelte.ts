/**
 * A sheet that follows a listen (ListenStore), as the Player's sheet card follows a run
 * (ADR-0010): the Song Library's song sheet (SongSheet) and the Sheet Visualizer's. While its
 * song is the one listened to, the frame being heard is marked on its own cell, which the sheet
 * finds for it (SheetFrame2 draws each of a chunk's columns as one bare cell, in drawing order:
 * the Song Library's sheet in one grid, the Sheet Visualizer's in blocks of rows), and the frames
 * are neither drawn again nor told anything when the mark moves. A rest
 * is marked too, as its time comes (sheetTimeline): the mark steps through it at its pace, so the
 * sheet shows the song's tempo. SheetFrame2 draws both marks.
 */
import { createSubscriber } from 'svelte/reactivity';
import { listenStore } from '$stores/ListenStore.svelte';
import { frameAt, nextFrameStart, type SheetTimeline } from '$core/Songs/VisualSong';

/**
 * How long after a frame's start the clock is read again, in ms: a timer is never early but may
 * wake a hair before the audio clock gets there, and a clock that stands still (the audio
 * suspended under a playing listen) must not be read in a tight loop.
 */
const WAKE_SLACK_MS = 4;

export class SheetFollow {
  readonly #readTimeline: () => SheetTimeline;
  readonly #key: () => string | null;
  /** Read once per sheet drawn, not on every frame of the clock. */
  readonly #timeline = $derived.by(() => this.#readTimeline());
  /**
   * The audio clock as a reactive read: it ticks when the next frame begins, while something
   * reads it (while the song plays), and stops with the last reader. Not on every frame the
   * screen draws: that kept the page drawing a new frame ~60 times a second for a mark that moves
   * a few times a second, and each of those frames cost the browser its layout bookkeeping. A
   * timer armed off a stale clock (a seek since) still wakes within a frame's length, and the
   * clock is read afresh then.
   */
  readonly #nextFrame = createSubscriber((update) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const now = listenStore.positionNow() * 1000;
      const next = nextFrameStart(this.#timeline, now);
      if (next === null) return;
      // The song's time goes by at the listen's speed: half as fast at 0.5.
      timer = setTimeout(
        () => {
          update();
          arm();
        },
        (next - now) / listenStore.speedNow() + WAKE_SLACK_MS
      );
    };
    arm();
    return () => clearTimeout(timer);
  });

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
   * off the audio clock as each frame begins, and again whenever the listen's state moves (a seek,
   * the mini player's tick); paused, off where the listen stands, which a seek moves. A frame that
   * has not changed is the same number, and nothing that reads it runs again.
   */
  readonly frame = $derived.by(() => {
    if (this.listen === null) return -1;
    if (this.listen === 'paused') {
      return frameAt(this.#timeline, (listenStore.current?.positionS ?? 0) * 1000);
    }
    void listenStore.current;
    this.#nextFrame();
    return frameAt(this.#timeline, listenStore.positionNow() * 1000);
  });

  /**
   * Marks the heard frame's cell (`cell(frame)`, null while it is not drawn) with `data-heard`,
   * and takes the mark off the one before. Called while a component is set up; `drawn` is read for
   * the cells it draws, so the mark is put again when they are.
   */
  markIn(cell: (frame: number) => Element | null, drawn: () => unknown): void {
    let marked: Element | null = null;
    $effect(() => {
      void drawn();
      const frame = this.frame;
      const next = frame < 0 ? null : cell(frame);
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
