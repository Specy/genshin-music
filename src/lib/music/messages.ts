/**
 * What the App says for each of the music Contract's codes (the interface study, section 3.16), as
 * keys of the App's translations in their `music` namespace. The service answers codes and never
 * words; the App says them in the person's language. A code with no message (null) is shown another
 * way by the page that met it: a mark on a song's row, a list read again from its start, a song
 * removed as the sync engine decides.
 */
import type { i18n_en } from '$i18n/locales/en';
import { i18n } from '$i18n/i18n';
import { t } from '$i18n/binding.svelte';
import type { RefusalReason } from '$lib/sync/service';
import {
  HANDLE_MAX,
  HANDLE_MIN,
  type Game,
  type MusicError,
  type SignInFailure,
  type SignInReturn,
  type UNREADABLE_RETURN,
} from './contract';
import type { TextFault, TitleFault } from './text';

export type MusicMessageKey = keyof (typeof i18n_en)['music'];

/**
 * Every value a music message puts in its text, each blank: what a message does not name is passed
 * blank, so that one call of `t` serves every key.
 */
const NO_VALUES = {
  song_name: '',
  name: '',
  used: '',
  allowed: '',
  max: '',
  app: '',
  notes: '',
  seconds: '',
  min: '',
  date: '',
  wait: '',
} as const satisfies Readonly<Record<string, ''>>;

export type MusicMessageValue = keyof typeof NO_VALUES;

export interface MusicMessage {
  readonly key: MusicMessageKey;
  readonly values?: Readonly<Partial<Record<MusicMessageValue, string | number>>>;
}

/** What a message needs to know of where the code was met. */
export interface MessageContext {
  /** The person's song a sync refusal is about, by its name. */
  readonly songName?: string;
  /** Whether the call changed the profile rather than published a song. */
  readonly profile?: boolean;
  /** For dates: the App's language when left out. */
  readonly locale?: string;
}

/** The Apps' own names, the same in every language. */
export const APP_NAMES = {
  sky: 'Sky Music',
  genshin: 'Genshin Music',
} as const satisfies Readonly<Record<Game, string>>;

const REFUSED = {
  suspended: 'account_suspended',
  closed: 'account_closed',
  removed: 'account_removed',
} as const satisfies Readonly<Record<RefusalReason, MusicMessageKey>>;

/**
 * A wait of `seconds` as the language says one, such as "in 30 seconds" or "in 2 hours": in whole
 * seconds, minutes or hours, rounded up, so that the App never says a time sooner than the service.
 */
export function waitOf(seconds: number, locale: string = i18n.language): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  if (seconds < 60) return format.format(Math.max(1, Math.ceil(seconds)), 'second');
  const minutes = Math.ceil(seconds / 60);
  // Just under an hour reads as an hour, not as 60 minutes.
  if (minutes < 60) return format.format(minutes, 'minute');
  return format.format(Math.ceil(seconds / (60 * 60)), 'hour');
}

const SIGN_IN_FAILED = {
  unreadable: 'sign_in_failed',
  expired: 'sign_in_expired',
  cancelled: 'sign_in_cancelled',
  platform_error: 'sign_in_failed',
  wrong_issuer: 'sign_in_failed',
  incomplete: 'sign_in_failed',
  platform_unavailable: 'sign_in_unavailable',
  platform_refused: 'sign_in_failed',
  platform_malformed: 'sign_in_failed',
  not_started_here: 'sign_in_failed',
} as const satisfies Readonly<
  Record<Exclude<SignInFailure, 'rate_limited'> | typeof UNREADABLE_RETURN, MusicMessageKey>
>;

export function messageOf(error: MusicError, context: MessageContext = {}): MusicMessage | null {
  switch (error.code) {
    case 'VERSION_MOVED_ON':
    case 'SONG_NOT_FOUND':
    case 'PLACE_FORGOTTEN':
    case 'NOTICE_NOT_FOUND':
    case 'CURSOR_NOT_VALID':
      return null;
    // The Listening Limit's refusals [0042] are said by a question of their own, which offers signing
    // in (library/listeningPrompts.ts), never by a toast; a check of proof of work the service does
    // not offer is never said: the read goes with no pass.
    case 'CHECK_NEEDED':
    case 'CHECK_FAILED':
    case 'WORK_NOT_OFFERED':
    case 'PASS_NEEDED':
    case 'LISTENING_LIMIT_REACHED':
      return null;
    // A file to publish that still remembers the Song Library: a fault of the App, which the page
    // that publishes says in the App's general words, never a message of its own.
    case 'FILE_REMEMBERS_LIBRARY':
      return null;
    // A Share Link that is not on [0047]: its page says so in its own words, and offers the Song
    // Library, never a toast.
    case 'SHARE_LINK_NOT_FOUND':
      return null;
    case 'SIGNED_OUT':
      return { key: 'signed_out' };
    case 'ACCOUNT_REFUSED':
      return { key: REFUSED[error.reason] };
    case 'RETURN_NOT_ALLOWED':
      return { key: 'sign_in_failed' };
    case 'RATE_LIMITED':
      return {
        key: 'rate_limited',
        values: { wait: waitOf(error.retryAfterSeconds, context.locale ?? i18n.language) },
      };
    case 'NO_ANSWER':
      return { key: 'no_answer' };
    case 'INPUT_REFUSED':
      return { key: 'input_refused' };
    case 'APP_OUT_OF_DATE':
      return { key: 'app_out_of_date' };
    case 'FILE_TOO_LARGE':
      return context.songName === undefined
        ? { key: 'file_too_large_to_publish' }
        : { key: 'file_too_large', values: { song_name: context.songName } };
    case 'ALLOWANCE_FULL':
      return { key: 'allowance_full', values: { used: error.used, allowed: error.allowed } };
    case 'FOLDER_LIMIT_REACHED':
      return { key: 'folder_limit_reached', values: { max: error.max } };
    case 'NOT_A_SONG':
      if (error.reason === 'old-version') return { key: 'old_version' };
      if (error.reason === 'newer-version') return { key: 'newer_version' };
      return { key: 'not_a_song' };
    case 'WRONG_GAME':
      return { key: 'wrong_game', values: { app: APP_NAMES[error.game] } };
    case 'CHART_NOT_ACCEPTED':
      return { key: 'chart_not_accepted' };
    case 'EMPTY_SONG':
      return {
        key: 'empty_song',
        values: { notes: error.minNotes, seconds: Math.ceil(error.minLengthMs / 1000) },
      };
    case 'ALREADY_IN_LIBRARY':
      return { key: 'already_in_library' };
    case 'NOTES_HIDDEN_BY_OWNER':
      return { key: 'notes_hidden_by_owner' };
    case 'REMIX_NOT_FOUND':
      return { key: 'remix_not_found' };
    case 'REMIX_OF_ITSELF':
      return { key: 'remix_of_itself' };
    case 'GAME_CHANGED':
      return { key: 'game_changed', values: { app: APP_NAMES[error.game] } };
    case 'TEXT_REFUSED':
      return { key: context.profile === true ? 'profile_text_refused' : 'text_refused' };
    case 'TEXT_CHECK_UNAVAILABLE':
      return {
        key: context.profile === true ? 'profile_check_unavailable' : 'text_check_unavailable',
      };
    case 'PUBLISHING_LIMIT_REACHED':
      return {
        key: 'publishing_limit_reached',
        values: { wait: waitOf(error.retryAfterSeconds, context.locale ?? i18n.language) },
      };
    case 'PUBLISHED_SONG_NOT_FOUND':
      return { key: 'published_song_not_found' };
    case 'REVIEW_OF_OWN_SONG':
      return { key: 'review_of_own_song' };
    case 'AUTHOR_NOT_FOUND':
      return { key: 'author_not_found' };
    case 'NOT_A_REMIX':
      return { key: 'not_a_remix' };
    case 'HANDLE_TAKEN':
      return { key: 'handle_taken' };
    case 'HANDLE_RESERVED':
      return { key: 'handle_reserved' };
    case 'HANDLE_CHANGED_RECENTLY':
      return {
        key: 'handle_changed_recently',
        values: {
          date: new Intl.DateTimeFormat(context.locale ?? i18n.language, {
            dateStyle: 'long',
          }).format(error.changeAfter),
        },
      };
  }
}

/**
 * What to say of a return from the accounts site; `name` is the profile's, once it is known, and
 * `locale` the App's language when left out.
 */
export function signInReturnMessage(
  ret: SignInReturn,
  name: string | null,
  locale: string = i18n.language
): MusicMessage {
  switch (ret.kind) {
    case 'signed-in':
      return name === null ? { key: 'signed_in' } : { key: 'signed_in_as', values: { name } };
    case 'refused':
      return { key: REFUSED[ret.reason] };
    case 'failed':
      if (ret.reason === 'rate_limited')
        return { key: 'rate_limited', values: { wait: waitOf(ret.retryAfterSeconds, locale) } };
      return { key: SIGN_IN_FAILED[ret.reason] };
  }
}

/** The rule a handle the App checks itself is held to (HANDLE_PATTERN). */
export const HANDLE_RULES_MESSAGE: MusicMessage = {
  key: 'handle_rules',
  values: { min: HANDLE_MIN, max: HANDLE_MAX },
};

/** Why the Contract's rules of text refuse a text the App checks itself (./text.ts), beside its length. */
export type TextRuleFault =
  | Extract<TextFault, 'character' | 'address' | 'outside' | 'claims'>
  | TitleFault;

const TEXT_FAULTS = {
  character: 'text_character',
  address: 'text_address',
  outside: 'text_outside',
  claims: 'text_claims',
  'handle-mark': 'text_handle_mark',
} as const satisfies Readonly<Record<TextRuleFault, MusicMessageKey>>;

/** What is said under a field whose text the Contract's rules refuse: what to change. */
export function textFaultText(fault: TextRuleFault): string {
  return musicText({ key: TEXT_FAULTS[fault] });
}

/** A message in the App's language, re-read when the language changes. */
export function musicText(message: MusicMessage): string {
  return t(`music:${message.key}`, { ...NO_VALUES, ...message.values });
}
