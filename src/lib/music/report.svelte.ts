/**
 * Reporting to the people who look after the Song Library (the interface study, 3.10; the owner's
 * choice 11), for anyone, signed in or not: one piece for what may be reported, a Published Song,
 * an author's profile or a Share Link (specy-services' decision 0047), each with the Contract's
 * reasons. One dialog of two steps
 * (src/lib/components/music/ReportNote.svelte, placed once in MusicShell) asks the reason, each with
 * its second line, then an optional note that only those people read, with a way back to the
 * reasons; the toast says it was sent, the same when it was sent before. The whole report takes its turn among the App's dialogs
 * (noticeDialogs.svelte.ts), so that no notice opens over it, and gives focus back to what the
 * page names, as the menu row it was started from is gone by then. Loaded only while the music
 * switch is on.
 */
import { logger } from '$stores/LoggerStore.svelte';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import {
  PROFILE_REPORT_REASONS,
  SHARE_LINK_REPORT_REASONS,
  SONG_REPORT_REASONS,
  type ProfileReportReason,
  type ReportInput,
  type ShareLinkReportReason,
  type SongReportReason,
} from './contract';
import { messageOf, musicText } from './messages';
import { giveFocusBack } from '../components/utility/focus';
import { holdDialogs } from './noticeDialogs.svelte';
import { music } from './switch.svelte';
import { withoutRefusedCharacters } from './textFit';

/**
 * A note as it is sent: without the characters no typed text may hold, a tab read as a space, and
 * trimmed, as the service reads it; '' for none. Only the owner reads it, so nothing of what it says
 * is the App's to refuse.
 */
function noteOf(typed: string): string {
  return withoutRefusedCharacters(typed, true).trim();
}

/**
 * What is reported: a Published Song, which may be a Remix, an author's profile, or a Share Link,
 * by the title its page shows (never the name inside its file, which nobody checked).
 */
export type ReportSubject =
  | {
      readonly about: 'song';
      readonly id: string;
      readonly title: string;
      /**
       * Whether it is known to be a Remix, which alone may be reported as "not made from the song
       * it names". The public Contract says so only by naming the song it was edited from
       * (LibrarySongPage.editedFrom), which it leaves out while that song is not shown: such a
       * Remix cannot be told from a song that is none, and is not offered the reason.
       */
      readonly remix: boolean;
    }
  | { readonly about: 'profile'; readonly id: string; readonly name: string }
  | { readonly about: 'share-link'; readonly id: string; readonly title: string };

/** A reason that may be chosen, with its second line. */
export interface ReportReason<T extends string = string> {
  readonly value: T;
  readonly text: string;
  readonly description?: string;
}

/** What the person answered: the reason, and the note as typed ('' for none). */
export interface ReportAnswer<T extends string = string> {
  readonly reason: T;
  readonly note: string;
}

/** The report's dialog while it is open: its first step asks the reason, its second the note. */
export interface ReportRequest {
  /** The question of the first step. */
  readonly question: string;
  readonly reasons: readonly ReportReason[];
  /** What the note holds as it opens: what the person typed for a report of it not sent. */
  readonly note: string;
  /** Where focus goes back as the dialog closes. */
  readonly returnFocus: Element | null;
  /** Ends the dialog: the reason chosen and the note, or null to send nothing. */
  close(answer: ReportAnswer | null): void;
}

class ReportDialog {
  open: ReportRequest | null = $state.raw(null);
}

export const reportDialog = new ReportDialog();

/** Asks the reason among `reasons`, then a note, in the one dialog; null when it was cancelled. */
function askReport<T extends string>(
  question: string,
  reasons: readonly ReportReason<T>[],
  note: string,
  returnFocus: Element | null
): Promise<ReportAnswer<T> | null> {
  reportDialog.open?.close(null);
  return new Promise((resolve) => {
    const request: ReportRequest = {
      question,
      reasons,
      note,
      returnFocus,
      close(answer) {
        if (reportDialog.open === request) reportDialog.open = null;
        // The reason is looked up among those this call offered, so that it is a T.
        const reason = reasons.find((one) => one.value === answer?.reason)?.value;
        resolve(answer === null || reason === undefined ? null : { reason, note: answer.note });
      },
    };
    reportDialog.open = request;
  });
}

/** The event a report sent counts as, by what it is about. */
const REPORTED = {
  song: 'library.song.reported',
  profile: 'library.author.reported',
  'share-link': 'library.share.reported',
} as const satisfies Readonly<Record<ReportInput['about'], string>>;

/**
 * The note typed for each subject whose report was not sent (a limit on calls, no answer), given
 * back when it is reported again, so that what was typed is not lost.
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read as a note opens, never shown
const unsentNotes = new Map<string, string>();

/** The subjects being reported now: a second press while one is asked or sent does nothing. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- asked before each report, never shown
const underWay = new Set<string>();

/**
 * Asks why `subject` is reported, and a note, and sends the report. Focus goes back to
 * `returnFocus` as the note closes: the control the report was opened from.
 */
export async function report(
  subject: ReportSubject,
  returnFocus: Element | null = document.activeElement
): Promise<void> {
  const service = music.service;
  const key = `${subject.about}:${subject.id}`;
  if (service === null || underWay.has(key)) return;
  underWay.add(key);
  const release = holdDialogs();
  try {
    let input: ReportInput;
    if (subject.about === 'song') {
      const answer = await askReport<SongReportReason>(
        t('library_song:report_song_question', { song_name: subject.title }),
        SONG_REPORT_REASONS.filter(
          (reason) => reason !== 'not-made-from-original' || subject.remix
        ).map((value) => ({
          value,
          text: t(`library_song:song_reason.${value}`),
          description: t(`library_song:song_reason_text.${value}`),
        })),
        unsentNotes.get(key) ?? '',
        returnFocus
      );
      if (answer === null) return;
      unsentNotes.set(key, answer.note);
      const note = noteOf(answer.note);
      input = {
        about: 'song',
        id: subject.id,
        reason: answer.reason,
        ...(note !== '' && { note }),
      };
    } else if (subject.about === 'share-link') {
      // A song's reasons, but for the one about a Remix: a shared song names no song it was made from.
      const answer = await askReport<ShareLinkReportReason>(
        t('library_song:report_song_question', { song_name: subject.title }),
        SHARE_LINK_REPORT_REASONS.map((value) => ({
          value,
          text: t(`library_song:song_reason.${value}`),
          description: t(`shared_song:reason_text.${value}`),
        })),
        unsentNotes.get(key) ?? '',
        returnFocus
      );
      if (answer === null) return;
      unsentNotes.set(key, answer.note);
      const note = noteOf(answer.note);
      input = {
        about: 'share-link',
        id: subject.id,
        reason: answer.reason,
        ...(note !== '' && { note }),
      };
    } else {
      const answer = await askReport<ProfileReportReason>(
        t('library_song:report_profile_question', { name: subject.name }),
        PROFILE_REPORT_REASONS.map((value) => ({
          value,
          text: t(`library_song:profile_reason.${value}`),
        })),
        unsentNotes.get(key) ?? '',
        returnFocus
      );
      if (answer === null) return;
      unsentNotes.set(key, answer.note);
      const note = noteOf(answer.note);
      input = {
        about: 'profile',
        id: subject.id,
        reason: answer.reason,
        ...(note !== '' && { note }),
      };
    }
    let answer: Awaited<ReturnType<typeof service.reports.send>>;
    try {
      answer = await service.reports.send(input);
    } catch (error) {
      console.error('library: the report was not sent', error);
      answer = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (answer.ok) {
      unsentNotes.delete(key);
      emit(REPORTED[input.about], { detail: input.reason });
      logger.success(t('library_song:report_sent'));
      return;
    }
    logger.error(
      t('toast:report_not_sent'),
      musicText(messageOf(answer.error) ?? { key: 'no_answer' })
    );
  } finally {
    release();
    underWay.delete(key);
    // A report that ended without the dialog leaves focus where it was.
    giveFocusBack(returnFocus, undefined);
  }
}
