/**
 * Reporting to the people who look after the Song Library (the interface study, 3.10; the owner's
 * choice 11), for anyone, signed in or not: one piece for what may be reported, a Published Song or
 * an author's profile, each with the Contract's reasons. The App's select dialog asks the reason,
 * each with its second line; the note dialog (src/lib/components/music/ReportNote.svelte, placed
 * once in MusicShell) asks an optional note that only those people read; the toast says it was
 * sent, the same when it was sent before. The whole report takes its turn among the App's dialogs
 * (noticeDialogs.svelte.ts), so that no notice opens over it, and gives focus back to what the
 * page names, as the menu row it was started from is gone by then. Loaded only while the music
 * switch is on.
 */
import { asyncSelect, type AsyncSelectOption } from '$stores/AsyncPromptStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { t } from '$i18n/binding.svelte';
import {
  PROFILE_REPORT_REASONS,
  SONG_REPORT_REASONS,
  type ProfileReportReason,
  type ReportInput,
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

/** What is reported: a Published Song, which may be a Remix, or an author's profile. */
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
  | { readonly about: 'profile'; readonly id: string; readonly name: string };

/** The note dialog while it is open. */
export interface NoteRequest {
  /** The reason chosen, as the person read it. */
  readonly reason: string;
  /** What the note holds as it opens: what the person typed for a report of it not sent. */
  readonly note: string;
  /** Where focus goes back as the dialog closes. */
  readonly returnFocus: Element | null;
  /** Ends the dialog: the note, '' for none, or null to send nothing. */
  close(note: string | null): void;
}

class ReportNoteDialog {
  open: NoteRequest | null = $state.raw(null);
}

export const reportNote = new ReportNoteDialog();

function askNote(
  reason: string,
  note: string,
  returnFocus: Element | null
): Promise<string | null> {
  reportNote.open?.close(null);
  return new Promise((resolve) => {
    const request: NoteRequest = {
      reason,
      note,
      returnFocus,
      close(note) {
        if (reportNote.open === request) reportNote.open = null;
        resolve(note);
      },
    };
    reportNote.open = request;
  });
}

const CANCEL = 'cancel';

/** The reasons offered, each with its second line, and Cancel last, which has focus. */
async function chooseReason<T extends string>(
  question: string,
  reasons: readonly { readonly value: T; readonly text: string; readonly description?: string }[]
): Promise<T | null> {
  const options: AsyncSelectOption<T | typeof CANCEL>[] = [
    ...reasons,
    { value: CANCEL, text: t('common:cancel') },
  ];
  const answer = await asyncSelect(question, options, true, { focus: CANCEL });
  return reasons.find((reason) => reason.value === answer)?.value ?? null;
}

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
      const reason = await chooseReason<SongReportReason>(
        t('library_song:report_song_question', { song_name: subject.title }),
        SONG_REPORT_REASONS.filter(
          (reason) => reason !== 'not-made-from-original' || subject.remix
        ).map((value) => ({
          value,
          text: t(`library_song:song_reason.${value}`),
          description: t(`library_song:song_reason_text.${value}`),
        }))
      );
      if (reason === null) return;
      const typed = await askNote(
        t(`library_song:song_reason.${reason}`),
        unsentNotes.get(key) ?? '',
        returnFocus
      );
      if (typed === null) return;
      unsentNotes.set(key, typed);
      const note = noteOf(typed);
      input = { about: 'song', id: subject.id, reason, ...(note !== '' && { note }) };
    } else {
      const reason = await chooseReason<ProfileReportReason>(
        t('library_song:report_profile_question', { name: subject.name }),
        PROFILE_REPORT_REASONS.map((value) => ({
          value,
          text: t(`library_song:profile_reason.${value}`),
        }))
      );
      if (reason === null) return;
      const typed = await askNote(
        t(`library_song:profile_reason.${reason}`),
        unsentNotes.get(key) ?? '',
        returnFocus
      );
      if (typed === null) return;
      unsentNotes.set(key, typed);
      const note = noteOf(typed);
      input = { about: 'profile', id: subject.id, reason, ...(note !== '' && { note }) };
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
      logger.success(t('library_song:report_sent'));
      return;
    }
    logger.error(musicText(messageOf(answer.error) ?? { key: 'no_answer' }));
  } finally {
    release();
    underWay.delete(key);
    // A report that ended at its first question leaves focus where that question left it.
    giveFocusBack(returnFocus, undefined);
  }
}
