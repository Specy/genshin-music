/**
 * The person's own Review of a Published Song, as the "Your review" card writes it (the interface
 * study, 3.7, and the addition A8): each score is sent as it is pressed, one at a time, shown at
 * once and put back if the service refuses it. A change that gets no answer may have been saved
 * all the same, so the Review is read again before anything is shown as saved or not. A score
 * pressed while signed out is kept in this tab for the one sign-in started from that press, and
 * sent only on that sign-in's return, when it signed in: every other outcome drops it. Loaded only
 * while the music switch is on.
 */
import { APP_NAME } from '$core/legacyConfig';
import { logger } from '$stores/LoggerStore.svelte';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import { REVIEW_SCORES, type OwnReview, type ReviewScore, type SignInReturn } from '../contract';
import type { MusicAppService } from '../service';
import { signIn } from '../account';
import { newSignInMark } from '../signInReturn';
import { errorText } from './songActions';

export type ScoreRow = 'overall' | 'accuracy' | 'playability';

export interface Scores {
  readonly overall: ReviewScore | null;
  readonly accuracy: ReviewScore | null;
  readonly playability: ReviewScore | null;
}

export const NO_SCORES: Scores = { overall: null, accuracy: null, playability: null };

function scoresOf(review: OwnReview | null): Scores {
  return review === null
    ? NO_SCORES
    : { overall: review.overall, accuracy: review.accuracy, playability: review.playability };
}

function sameScores(a: Scores, b: Scores): boolean {
  return a.overall === b.overall && a.accuracy === b.accuracy && a.playability === b.playability;
}

/** Where the score pressed while signed out waits, in this tab, and for how long. */
const KEPT = `${APP_NAME}_music_review_kept`;
const KEPT_FOR_MS = 30 * 60 * 1000;

interface Kept {
  readonly songId: string;
  readonly overall: ReviewScore;
  /** The mark of the sign-in it was kept for (signInReturn.ts). */
  readonly mark: string;
  readonly at: number;
}

function keepScore(kept: Kept): void {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(kept));
  } catch (error) {
    console.warn('library: the score was not kept', error);
  }
}

function forgetKeptScore(): void {
  try {
    sessionStorage.removeItem(KEPT);
  } catch (error) {
    console.warn('library: the kept score was not forgotten', error);
  }
}

function readKept(): Kept | null {
  let kept: unknown;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
  } catch {
    return null;
  }
  if (typeof kept !== 'object' || kept === null) return null;
  if (!('songId' in kept) || !('overall' in kept) || !('mark' in kept) || !('at' in kept))
    return null;
  const { songId, mark, at } = kept;
  const overall = REVIEW_SCORES.find((score) => score === kept.overall);
  if (typeof songId !== 'string' || typeof mark !== 'string' || typeof at !== 'number') return null;
  return overall === undefined ? null : { songId, overall, mark, at };
}

/**
 * Signs in to send `overall`, pressed while signed out on the song `songId` (A8): the score is
 * kept for the sign-in started here and for no other. Answers whether the browser is leaving; when
 * it is not, nothing stays kept.
 */
export async function signInToReview(
  songId: string,
  overall: ReviewScore,
  now: number = Date.now()
): Promise<boolean> {
  const mark = newSignInMark();
  keepScore({ songId, overall, mark, at: now });
  const leaving = await signIn(mark);
  if (!leaving) forgetKeptScore();
  return leaving;
}

/**
 * The score kept for `songId`, taken as the App opens again after the sign-in it was kept for: the
 * score when that sign-in's own return (`returned`, asked by its mark) says it signed in, while it
 * is fresh; null otherwise. Whatever it answers, nothing stays kept: a kept score is sent once,
 * and never after another sign-in, one that failed or was cancelled, or none.
 */
export function takeKeptScore(
  songId: string,
  returned: (mark: string) => SignInReturn | null,
  now: number = Date.now()
): ReviewScore | null {
  const kept = readKept();
  forgetKeptScore();
  if (kept === null || kept.songId !== songId || now - kept.at > KEPT_FOR_MS) return null;
  return returned(kept.mark)?.kind === 'signed-in' ? kept.overall : null;
}

/**
 * The person's Review of one song, for one Account. `still` says whether the card that asked is
 * still shown, for the same song and the same Account: an answer that comes back otherwise is
 * dropped. `changed` is called once the Review changed at the service, for the song's figures.
 */
export class ReviewDraft {
  /** What the service holds of the person's Review: null for none. */
  private saved: OwnReview | null = null;
  /** The score kept through a sign-in, sent once the Review is read. */
  private kept: ReviewScore | null = null;
  /** Whether the person's Review was read; scores are taken only once it was. */
  read = $state(false);
  /** Whether it is being read. */
  reading = $state(false);
  /** Whether it could not be read, or read again after a change that got no answer. */
  failed = $state(false);
  /** The scores shown: those saved, and the one being sent. */
  shown: Scores = $state.raw(NO_SCORES);
  /** The row being sent, or the Review being removed; null while nothing is. */
  sending: ScoreRow | 'remove' | null = $state(null);
  /** Whether the service said the song is the person's own, which they cannot review. */
  own = $state(false);
  /** What the card last said of the Review: saved, removed, or why not. */
  said = $state('');

  readonly songId: string;
  private readonly service: MusicAppService;
  private readonly still: () => boolean;
  private readonly changed: () => void;

  constructor(
    service: MusicAppService,
    songId: string,
    still: () => boolean,
    changed: () => void = () => {}
  ) {
    this.service = service;
    this.songId = songId;
    this.still = still;
    this.changed = changed;
  }

  private async getOwn(): Promise<Awaited<ReturnType<MusicAppService['reviews']['getOwn']>>> {
    try {
      return await this.service.reviews.getOwn({ songId: this.songId });
    } catch (error) {
      console.error('library: the review was not read', error);
      return { ok: false, error: { code: 'NO_ANSWER' } };
    }
  }

  /**
   * Says `text` on the card, and as a toast unless `toast` is false: a short success as the
   * toast's heading, an error under the heading of what did not happen (`heading`).
   */
  private say(
    text: string,
    kind: 'success' | 'error',
    toast: boolean = true,
    heading: string = t('toast:review_not_saved')
  ): void {
    this.said = text;
    if (!toast) return;
    if (kind === 'success') logger.success(text);
    else logger.error(heading, text);
  }

  private take(review: OwnReview | null): void {
    this.saved = review;
    this.shown = scoresOf(review);
  }

  /**
   * Reads the person's Review, again after it could not be; then sends `kept`, a score kept
   * through their sign-in, which waits for a read that succeeds.
   */
  load = async (kept: ReviewScore | null = null): Promise<void> => {
    if (kept !== null) this.kept = kept;
    if (this.reading || this.sending !== null) return;
    this.reading = true;
    this.failed = false;
    this.said = '';
    const answer = await this.getOwn();
    if (!this.still()) return;
    this.reading = false;
    if (!answer.ok) {
      this.failed = true;
      // A limit on calls says how long to wait; anything else, that the Review was not read.
      this.say(
        answer.error.code === 'RATE_LIMITED'
          ? errorText(answer.error)
          : t('library_song:review_not_read'),
        'error',
        false
      );
      return;
    }
    this.take(answer.value.review);
    this.read = true;
    const waiting = this.kept;
    this.kept = null;
    if (waiting !== null) await this.press('overall', waiting);
  };

  /**
   * A press of `score` on `row`. A press of the score already set takes it back: on Overall the
   * whole Review is removed, on Accuracy or Playability that score alone. A press while another is
   * sent does nothing.
   */
  press = async (row: ScoreRow, score: ReviewScore): Promise<void> => {
    if (!this.read || this.own || this.sending !== null) return;
    if (this.shown[row] !== score) return this.send(row, score);
    if (row === 'overall') return this.remove();
    return this.send(row, null);
  };

  /**
   * Sends the Review with `score` on `row` (null takes Accuracy's or Playability's back): shown at
   * once, with the row marked as sending; put back and said why when it is refused. Accuracy or
   * Playability before the overall score is set is not sent.
   */
  private send = async (row: ScoreRow, score: ReviewScore | null): Promise<void> => {
    const before = this.shown;
    const overall = row === 'overall' ? score : before.overall;
    if (overall === null) return;
    const next: Scores = { ...before, [row]: score };
    this.shown = next;
    this.sending = row;
    this.said = '';
    let answer: Awaited<ReturnType<MusicAppService['reviews']['put']>>;
    try {
      answer = await this.service.reviews.put({
        songId: this.songId,
        overall,
        ...(next.accuracy !== null && { accuracy: next.accuracy }),
        ...(next.playability !== null && { playability: next.playability }),
      });
    } catch (error) {
      console.error('library: the review was not sent', error);
      answer = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!this.still()) return;
    if (answer.ok) {
      this.sending = null;
      this.take(answer.value);
      if (score !== null) emit('library.song.reviewed', { detail: row, value: score });
      this.say(t('library_song:review_saved'), 'success', row === 'overall');
      this.changed();
      return;
    }
    if (answer.error.code === 'NO_ANSWER') {
      await this.settle(next);
      return;
    }
    this.sending = null;
    const kept = scoresOf(this.saved);
    this.shown = { ...this.shown, [row]: kept[row] };
    if (this.shown.overall === null) this.shown = NO_SCORES;
    if (answer.error.code === 'REVIEW_OF_OWN_SONG') this.own = true;
    this.say(errorText(answer.error), 'error');
  };

  /** Removes the person's Review; said once it is gone, or why it is not. */
  remove = async (): Promise<void> => {
    if (!this.read || this.sending !== null || this.saved === null) return;
    this.sending = 'remove';
    this.said = '';
    let answer: Awaited<ReturnType<MusicAppService['reviews']['remove']>>;
    try {
      answer = await this.service.reviews.remove({ songId: this.songId });
    } catch (error) {
      console.error('library: the review was not removed', error);
      answer = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!this.still()) return;
    if (answer.ok) {
      this.sending = null;
      this.take(null);
      emit('library.review.removed');
      this.say(t('library_song:review_removed'), 'success');
      this.changed();
      return;
    }
    if (answer.error.code === 'NO_ANSWER') {
      await this.settle(null);
      return;
    }
    this.sending = null;
    this.say(errorText(answer.error), 'error', true, t('toast:review_not_removed'));
  };

  /**
   * After a change that got no answer, which the service may have made all the same: the Review is
   * read again, still marked as sending, and what it holds is shown and said. Read no better, the
   * Review is not known: the card says so, with "Try again".
   */
  private async settle(sent: Scores | null): Promise<void> {
    const answer = await this.getOwn();
    if (!this.still()) return;
    this.sending = null;
    if (!answer.ok) {
      this.read = false;
      this.failed = true;
      this.shown = NO_SCORES;
      this.say(t('library_song:review_not_known'), 'error');
      return;
    }
    const before = this.saved;
    this.take(answer.value.review);
    const now = scoresOf(answer.value.review);
    if (sent === null ? answer.value.review === null : sameScores(now, sent))
      this.say(
        sent === null ? t('library_song:review_removed') : t('library_song:review_saved'),
        'success'
      );
    else
      this.say(
        t('library:no_answer'),
        'error',
        true,
        t(sent === null ? 'toast:review_not_removed' : 'toast:review_not_saved')
      );
    if (!sameScores(scoresOf(before), now)) this.changed();
  }

  /** Whether the person has a Review saved, which "Remove my review" removes. */
  get hasSaved(): boolean {
    return this.shown.overall !== null && this.sending !== 'overall';
  }
}
