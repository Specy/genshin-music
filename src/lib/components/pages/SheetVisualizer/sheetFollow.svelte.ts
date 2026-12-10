/**
 * A sheet that follows a listen (ListenStore), as the Player's sheet card follows a run
 * (ADR-0010): the Song Library's song sheet (SongSheet) and the Sheet Visualizer's. While its
 * song is the one listened to, the frame being heard is marked on its own cell, which the sheet
 * finds for it (SheetFrame2 draws each of a chunk's columns as one bare cell, in drawing order:
 * the Song Library's sheet in one grid, the Sheet Visualizer's in blocks of rows), and the frames
 * are neither drawn again nor told anything when the mark moves. The person's Playhead setting
 * (SheetVisualizerSettings' `playhead`, both sheets read it) says how: off, as it starts, every
 * frame is marked as its time comes, a rest's empty frame too, so the mark steps through a rest at
 * its pace and the sheet shows the song's tempo, and there is no playhead. On, only a frame with notes is marked (`marked`): through
 * a rest the mark stays on the last one heard, and the playhead alone goes on through the rest's
 * bare frames at its pace, so the line shows the song's tempo and the mark moves only as notes are
 * heard (the owner, 2026-12-09: a mark stepping through every rest as well was too much movement).
 * SheetFrame2 draws the mark.
 *
 * THE PLAYHEAD, while the setting is on (playheadIn, SheetPlayhead.svelte): a line that moves on from the heard frame's left
 * edge and reaches the next frame's as that one is heard, seen as if under the frames: it stands out
 * of them above and below, and its middle shows only where no frame with notes covers it, in the
 * gaps and over a rest's bare frame (the owner's pick of the mockups, 2026-12-09). The mark says
 * which frame is heard and jumps to it; the line says how long until the next, by how far it has to
 * go. Drawn OVER the frames, its middle hidden where they are, rather than under them: a tempo's
 * band is the cell's own fill, under the frame, and the Sheet Visualizer's blocks are each painted
 * whole (content-visibility), so a line under them was hidden by every band, there being no way in
 * between. It is one Web Animation a frame for where it is and one for whether its middle shows,
 * from one edge to the next at the listen's speed, which the compositor runs: nothing is read off
 * the clock on every frame the screen draws, only as each frame begins and on the mini player's
 * tick, when the animations are put back on the clock if they drifted.
 */
import { untrack } from 'svelte';
import { createSubscriber } from 'svelte/reactivity';
import { listenStore } from '$stores/ListenStore.svelte';
import { frameAt, nextFrameStart, type SheetTimeline } from '$core/Songs/VisualSong';

/**
 * How a sheet lays out its frames, for its playhead: rows of equal cells side by side from the
 * left of the box the line is drawn in, the first row at its top. In px.
 */
export interface SheetGrid {
  /** Frames a row. */
  readonly columns: number;
  /** From a cell's left to the next one's, and from a row's top to the next one's. */
  readonly cellWidth: number;
  readonly rowPitch: number;
  /** The frame drawn inside each cell (SheetFrame2 pads it): where it is in its cell, and its size. */
  readonly frameLeft: number;
  readonly frameTop: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
}

/**
 * The grid of a sheet whose first cell is `cell`, its rows `rowGap` apart, measured: a cell's size
 * off it, and its frame's box off the frame inside it. Null while it is not laid out. Measured when
 * the sheet is laid out again, never while the song plays.
 */
export function sheetGridOf(
  cell: Element | null,
  columns: number,
  rowGap: number
): SheetGrid | null {
  if (cell === null) return null;
  const box = cell.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const frame = cell.firstElementChild?.getBoundingClientRect() ?? box;
  return {
    columns,
    cellWidth: box.width,
    rowPitch: box.height + rowGap,
    frameLeft: frame.left - box.left,
    frameTop: frame.top - box.top,
    frameWidth: frame.width,
    frameHeight: frame.height,
  };
}

/**
 * How far the line stands out of the frames above and below, as a share of the room between two
 * rows' frames: two thirds of the way to the next row's, where it is plainly seen and still clear of
 * that row.
 */
const PLAYHEAD_REACH = 2 / 3;

/**
 * Whether the line's middle shows as it moves from `from` to `to` (px), as keyframes of its opacity
 * over the move: hidden while it crosses one of `covered`, the spans its middle is under a frame
 * with notes, in order; shown elsewhere.
 */
function middleKeyframes(
  from: number,
  to: number,
  covered: readonly (readonly [number, number])[]
): Keyframe[] {
  const span = to - from;
  const offsetAt = (x: number) => (span <= 0 ? 0 : Math.min(1, Math.max(0, (x - from) / span)));
  const shownAt = (x: number) => !covered.some(([start, end]) => x >= start && x <= end);
  const keyframes: Keyframe[] = [{ offset: 0, opacity: shownAt(from) ? 1 : 0 }];
  for (const [start, end] of covered) {
    const enter = offsetAt(start);
    const leave = offsetAt(end);
    if (leave <= 0 || enter >= 1) continue;
    if (enter > 0) keyframes.push({ offset: enter, opacity: 1 }, { offset: enter, opacity: 0 });
    if (leave < 1) keyframes.push({ offset: leave, opacity: 0 }, { offset: leave, opacity: 1 });
  }
  keyframes.push({ offset: 1, opacity: shownAt(to) ? 1 : 0 });
  return keyframes;
}

/** Where frame `frame` is in the timeline's `frames`; -1 when it is not one of the timed frames. */
function timedIndexOf(timeline: SheetTimeline, frame: number): number {
  const { frames } = timeline;
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (frames[middle] < frame) low = middle + 1;
    else high = middle;
  }
  return frames[low] === frame ? low : -1;
}

/**
 * Frame `frame`'s time, when it is one of the timed frames: when it begins, and the next timed frame
 * with when that one begins (the next null for the last, which lasts to `endMs`).
 */
function spanOf(timeline: SheetTimeline, frame: number, endMs: number) {
  const { frames, starts } = timeline;
  const at = timedIndexOf(timeline, frame);
  if (at < 0) return null;
  const next = at + 1 < frames.length ? frames[at + 1] : null;
  const fromMs = starts[at];
  return { fromMs, toMs: next === null ? Math.max(fromMs, endMs) : starts[at + 1], next };
}

/** How far behind the audio clock the line may fall, in ms, before it is put forward onto it. */
const PLAYHEAD_BEHIND_MS = 30;
/**
 * How far ahead of the audio clock the line may run, in ms, before it is put back onto it: further,
 * as a line seen to step back is worse than one a little early, and a listen's clock starts a few
 * tens of ms after its animation does (measured 2026-12-09: ~46 ms, a step back of 10px).
 */
const PLAYHEAD_AHEAD_MS = 150;

/**
 * How long after a frame's start the clock is read again, in ms: a timer is never early but may
 * wake a hair before the audio clock gets there, and a clock that stands still (the audio
 * suspended under a playing listen) must not be read in a tight loop.
 */
const WAKE_SLACK_MS = 4;

export class SheetFollow {
  readonly #readTimeline: () => SheetTimeline;
  readonly #key: () => string | null;
  readonly #playhead: () => boolean;
  /** Read once per sheet drawn, not on every frame of the clock. */
  readonly #timeline = $derived.by(() => this.#readTimeline());
  /** Moved on to have the playhead look at the clock again: a playhead waiting for its frame to begin. */
  #playheadWake = $state(0);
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
   * page's Listen gives the song (ListenRequest.key), null while there is no song; `playhead`
   * whether the person has the playhead on (the Sheet Visualizer's Playhead setting), read as it
   * changes.
   */
  constructor(timeline: () => SheetTimeline, key: () => string | null, playhead: () => boolean) {
    this.#readTimeline = timeline;
    this.#key = key;
    this.#playhead = playhead;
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
   * The frame the mark is on, in drawing order; -1 when the song is not followed. Without the
   * playhead (the setting off), the frame being heard, a rest's too. With it, the frame being
   * heard, or through a rest the last frame with notes before it, -1 before a song's first notes
   * (a song may begin with silence): it changes only as notes are heard, not with each rest.
   */
  readonly marked = $derived.by(() => {
    const frame = this.frame;
    const { frames, rests } = this.#timeline;
    if (!this.#playhead() || frame < 0 || !rests.has(frame)) return frame;
    for (let at = timedIndexOf(this.#timeline, frame) - 1; at >= 0; at--) {
      if (!rests.has(frames[at])) return frames[at];
    }
    return -1;
  });

  /**
   * Marks the cell of the frame the mark is on (`marked`; `cell(frame)`, null while it is not
   * drawn) with `data-heard`, and takes the mark off the one before. Called while a component is set up; `drawn` is read for
   * the cells it draws, so the mark is put again when they are.
   */
  markIn(cell: (frame: number) => Element | null, drawn: () => unknown): void {
    let marked: Element | null = null;
    $effect(() => {
      void drawn();
      const frame = this.marked;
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

  /**
   * Moves the playhead `line` (SheetPlayhead, its middle its first child) over the sheet laid out as
   * `grid` says, from the heard frame's left edge to the next timed frame's, which it reaches as
   * that frame begins: on the same row, to that frame; on a later row, to just past this row's end,
   * the line jumping down as the frame begins; after the last frame, across it, by the listen's end.
   * Its middle is hidden while it crosses a frame with notes. Paused, it stands where the listen
   * does. Hidden while the song is not followed. Called while a component is set up. Stopped while
   * the setting is off, when the hosts draw no line (`line` then gives none: undefined, or null
   * once the line they drew is taken away).
   */
  playheadIn(line: () => HTMLElement | null | undefined, grid: () => SheetGrid | null): void {
    let running: {
      readonly element: HTMLElement;
      readonly animations: readonly Animation[];
      readonly key: string;
    } | null = null;
    let wake: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(wake);
      for (const animation of running?.animations ?? []) animation.cancel();
      running = null;
    };
    $effect(() => {
      // Off, nothing of the listen is read for it: the line stops and is left to its host.
      if (!this.#playhead()) {
        untrack(() => {
          clearTimeout(wake);
          stop();
        });
        return;
      }
      const element = line() ?? undefined;
      const layout = grid();
      const frame = this.frame;
      const listen = this.listen;
      // every move of the listen (a seek, a pause, a speed, the mini player's tick) puts it on the clock again
      const current = listenStore.current;
      void this.#playheadWake;
      untrack(() => {
        clearTimeout(wake);
        if (running !== null && running.element !== element) stop();
        if (element === undefined) return;
        const span =
          listen === null || frame < 0 || layout === null || current === null
            ? null
            : spanOf(this.#timeline, frame, current.durationS * 1000);
        if (span === null || layout === null || current === null) {
          stop();
          element.style.visibility = 'hidden';
          return;
        }
        // read before anything is written, so that it costs no layout of its own
        const width = element.offsetWidth;
        const speed = listenStore.speedNow() || 1;
        const { columns, cellWidth, rowPitch, frameLeft, frameTop, frameWidth, frameHeight } =
          layout;
        const row = Math.floor(frame / columns);
        const edgeOf = (at: number) => (at % columns) * cellWidth + frameLeft;
        const from = edgeOf(frame);
        const to =
          span.next === null
            ? from + cellWidth
            : Math.floor(span.next / columns) === row
              ? edgeOf(span.next)
              : columns * cellWidth + frameLeft;
        // the frames with notes it crosses on its way, which hide its middle; a rest's bare frame does not
        const covered: (readonly [number, number])[] = [];
        const until = span.next === null ? frame + 1 : span.next;
        for (let at = frame; at < until && Math.floor(at / columns) === row; at++) {
          if (this.#timeline.rests.has(at)) continue;
          covered.push([edgeOf(at) - width / 2, edgeOf(at) + frameWidth + width / 2]);
        }
        const reach = (rowPitch - frameHeight) * PLAYHEAD_REACH;
        const top = row * rowPitch + frameTop - reach;
        const duration = Math.max(1, (span.toMs - span.fromMs) / speed);
        const atMs = (listen === 'paused' ? current.positionS : listenStore.positionNow()) * 1000;
        const at = Math.min(duration, Math.max(0, (atMs - span.fromMs) / speed));
        const middle = element.firstElementChild;
        element.style.visibility = 'visible';
        element.style.height = `${frameHeight + 2 * reach}px`;
        element.style.setProperty('--sheet-playhead-reach', `${reach}px`);
        // jsdom has no Web Animations: the line is put where it is, and stays
        if (typeof element.animate !== 'function' || !(middle instanceof HTMLElement)) {
          element.style.transform = `translate(${from + ((to - from) * at) / duration}px, ${top}px)`;
          return;
        }
        const key = `${from}:${to}:${top}:${duration}:${covered.flat().join(',')}`;
        if (running === null || running.key !== key) {
          stop();
          const timing: KeyframeAnimationOptions = { duration, easing: 'linear', fill: 'both' };
          const animations = [
            element.animate(
              [
                { transform: `translate(${from}px, ${top}px)` },
                { transform: `translate(${to}px, ${top}px)` },
              ],
              timing
            ),
            middle.animate(middleKeyframes(from, to, covered), timing),
          ];
          for (const animation of animations) animation.currentTime = at;
          running = { element, animations, key };
        } else {
          const ahead = Number(running.animations[0].currentTime ?? 0) - at;
          if (listen === 'paused' || ahead < -PLAYHEAD_BEHIND_MS || ahead > PLAYHEAD_AHEAD_MS) {
            for (const animation of running.animations) animation.currentTime = at;
          }
        }
        // Playing, but the clock not yet past the frame's start: the audio begins a little after
        // the listen does (its clock holds at its start until then), and a song may begin with
        // silence. The line waits at the frame's edge and looks at the clock again then.
        const waiting = listen === 'playing' && atMs <= span.fromMs;
        for (const animation of running.animations) {
          if (listen === 'paused' || waiting) animation.pause();
          else if (animation.playState === 'paused') animation.play();
        }
        if (waiting) {
          wake = setTimeout(
            () => (this.#playheadWake += 1),
            Math.max(16, (span.fromMs - atMs) / speed)
          );
        }
      });
    });
    $effect(() => () => stop());
  }
}
