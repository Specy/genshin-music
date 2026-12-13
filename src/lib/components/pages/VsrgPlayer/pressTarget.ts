/**
 * Which note a VSRG Player press is for. Its own module, free of pixi, so that it can be tested.
 *
 * A press is for the first note of its lane still WAITING to be hit, and a release for the hold
 * being held. A note already hit stays drawn until it has scrolled past; taking the lane's first
 * note whatever its state let it swallow the press meant for the next one in a fast stream.
 *
 * THE NOTES IN PLAY ARE A WINDOW, `notes[start]` up to but not including `notes[end]`, of the
 * run's notes in order of time, less those of them that have `gone` (see JudgedNote). Both
 * functions read it with plain loops and return a note of the array itself or a constant, never a
 * new object: a press is the moment a rhythm game's timing is felt, and every object made there is
 * garbage that brings the next collection, and its pause, closer.
 */
import { isNumberCloseTo } from '$core/utils/Utilities';

export enum HitObjectStatus {
  Idle,
  Pressed,
  Missed,
  Hit,
}

/** What a press is judged against: a note of a lane, where it is, and how it stands. */
export interface JudgedNote {
  readonly hitObject: { readonly index: number; readonly timestamp: number };
  status: HitObjectStatus;
  /**
   * The note has scrolled out of play. A note that has gone may still sit inside the window, behind
   * an earlier note still in play (a long hold keeps the window open while later taps expire), and
   * it counts for nothing there: no press or release is for it, and it is not 'taken'.
   */
  readonly gone: boolean;
}

/**
 * What a press does: the note it hits, or
 *  - 'taken': a hold still held as the run was paused is in its lane, so pressing again takes it
 *    up and hits nothing new;
 *  - 'empty': it hits nothing, since no note waiting in its lane is within `accuracy` of the press.
 */
export type PressTarget<T> = T | 'taken' | 'empty';

/**
 * What a press of `lane` at `timestamp` (on the judging clock) does, among the notes in play: the
 * window `notes[start..end)` less the notes that have gone.
 */
export function pressTarget<T extends JudgedNote>(
  notes: readonly T[],
  start: number,
  end: number,
  lane: number,
  timestamp: number,
  accuracy: number
): PressTarget<T> {
  // one pass: the first note waiting in the lane is remembered, but the whole window is still read,
  // since a hold held through a pause anywhere in the lane makes the press 'taken'
  let waiting: T | undefined;
  for (let i = start; i < end; i++) {
    const note = notes[i];
    if (note.gone || note.hitObject.index !== lane) continue;
    if (note.status === HitObjectStatus.Pressed) return 'taken';
    if (waiting === undefined && note.status === HitObjectStatus.Idle) waiting = note;
  }
  if (waiting === undefined || !isNumberCloseTo(waiting.hitObject.timestamp, timestamp, accuracy)) {
    return 'empty';
  }
  return waiting;
}

/** The hold a release of `lane` lets go of, if one is held among the notes in play. */
export function releaseTarget<T extends JudgedNote>(
  notes: readonly T[],
  start: number,
  end: number,
  lane: number
): T | undefined {
  for (let i = start; i < end; i++) {
    const note = notes[i];
    if (note.gone || note.hitObject.index !== lane) continue;
    if (note.status === HitObjectStatus.Pressed) return note;
  }
  return undefined;
}
