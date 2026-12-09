/**
 * Which note a VSRG Player press is for. Its own module, free of pixi, so that it can be tested.
 *
 * A press is for the first note of its lane still WAITING to be hit, and a release for the hold
 * being held. A note already hit stays drawn until it has scrolled past; taking the lane's first
 * note whatever its state let it swallow the press meant for the next one in a fast stream.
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
}

/** What a press does. */
export type PressTarget<T> =
  /** A hold still held as the run was paused: pressing again takes it up, and hits nothing new. */
  | { readonly kind: 'taken' }
  /** It hits this note. */
  | { readonly kind: 'hit'; readonly note: T }
  /** It hits nothing: no note waiting in its lane is within `accuracy` of the press. */
  | { readonly kind: 'empty' };

/** What a press of `lane` at `timestamp` (on the judging clock) does, among the notes in play. */
export function pressTarget<T extends JudgedNote>(
  notes: readonly T[],
  lane: number,
  timestamp: number,
  accuracy: number
): PressTarget<T> {
  if (notes.some((n) => n.hitObject.index === lane && n.status === HitObjectStatus.Pressed)) {
    return { kind: 'taken' };
  }
  const note = notes.find((n) => n.hitObject.index === lane && n.status === HitObjectStatus.Idle);
  if (note === undefined || !isNumberCloseTo(note.hitObject.timestamp, timestamp, accuracy)) {
    return { kind: 'empty' };
  }
  return { kind: 'hit', note };
}

/** The hold a release of `lane` lets go of, if one is held. */
export function releaseTarget<T extends JudgedNote>(
  notes: readonly T[],
  lane: number
): T | undefined {
  return notes.find((n) => n.hitObject.index === lane && n.status === HitObjectStatus.Pressed);
}
