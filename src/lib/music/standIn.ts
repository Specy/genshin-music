/**
 * The whole music App Service in memory, for the tests and for building pages before the real
 * client is wired in (./demoService.ts): the sync stand-in (src/lib/sync/standIn.ts) as it is, with
 * the rest of the Contract beside it. It keeps the rules of the server that pages depend on
 * (specy-services, services/music/src/features): who may publish what, the Song Library's order,
 * search, filters and pages, Reviews and their averages, Downloads, reports, notices and profiles,
 * hidden profiles and the names of Accounts that wait for their check, and Share Links [0047], kept
 * by the sync stand-in beside the songs they open. Input the Contract's schemas
 * refuse, by the rules of its text.ts (../music/text.ts) too, is answered INPUT_REFUSED, the App's
 * code for the server's BAD_REQUEST. Each call can be refused by a limit of its own (limitCall). The
 * demo imports it behind import.meta.env.DEV, which a production build drops.
 */
import { AVAILABLE_LANGUAGES } from '$i18n/i18n';
import { RIGHTS_WORDING, type RightsConfirmation } from './library/rightsWording';
import { gunzipSync, gzipSync } from 'fflate';
import {
  complexity,
  keyboardFit,
  LIMITS,
  makeReceiptKeyPair,
  notesFingerprint,
  RECEIPT_TEXT_REFUSED,
  signLibraryReceipt,
  songFacts,
  type LibraryReceipt,
  type ReceiptKey,
  type ReceiptPrivateJwk,
} from '@specy/song-format';
import { ShareLinkId as ShareLinkIdSchema } from '@specy/specy-client/music';
import {
  READER_PROOF_TOKEN_PREFIX,
  solveReaderChallenge,
  type ReaderProofSolution,
} from '@specy/specy-client/music/proof';
import {
  musicServiceStandIn,
  readSongBytes,
  type MusicServiceStandIn,
  type SharedSongNow,
} from '../sync/standIn';
import { STAND_IN_CHECK_TOKENS } from './library/readerCheck';
import { trustReceiptKey } from './receipts';
import { handleOfSearchedWord, searchable, searchedWords } from './library/view';
import {
  SONG_FILE_MAX_BYTES,
  isServiceId,
  type MusicProfile,
  type RefusalReason,
} from '../sync/service';
import {
  CHECK_TOKEN_MAX_LENGTH,
  READER_PASS_MAX_LENGTH,
  READER_PASS_SECONDS,
  READER_CHALLENGE_ALGORITHM,
  type ReaderChallenge,
  type ReaderCheck,
  type LibraryFileInput,
  FITS_ONE_KEYBOARD_FROM,
  GAMES,
  HANDLE_CHANGE_DAYS,
  HANDLE_HOLD_DAYS,
  HANDLE_PATTERN,
  INSTRUMENT_NAME_MAX,
  LIBRARY_INSTRUMENTS_MAX,
  LIBRARY_PAGE_DEFAULT,
  LIBRARY_PAGE_MAX,
  LIBRARY_SEARCH_MAX,
  LIBRARY_SEARCH_WORDS_MAX,
  LINK_NAME_PATTERNS,
  NOTICES_LIST_MAX,
  OWN_PUBLISHED_LIST_MAX,
  PROFILE_DESCRIPTION_MAX,
  PROFILE_LINKS_MAX,
  PROFILE_NAME_MAX,
  PUBLISHED_ARTIST_MAX,
  PUBLISHED_DESCRIPTION_MAX,
  PUBLISHED_KINDS,
  REMIXES_SHOWN,
  REPORT_NOTE_MAX,
  REVIEW_AVERAGE_MIN,
  REVIEW_SCORES,
  FIGURES_DAYS,
  SONG_CATEGORIES,
  SONG_CATEGORIES_MAX,
  PUBLISHED_VERSIONS_MAX,
  RECEIPTS_MAX,
  type CheckedTextField,
  type Game,
  type LengthRange,
  type LibraryOrder,
  type LibraryQuery,
  type LibrarySong,
  type MusicError,
  type Notice,
  type OwnProfile,
  type OwnPublishedSong,
  type OwnReview,
  type ProfileChange,
  type ProfileHidingReason,
  type ProfileLink,
  type ProfilePicture,
  type ProfileTextField,
  type PublicAuthor,
  type PublishedFacts,
  type PublishedSongState,
  type PublishedText,
  type ReportInput,
  type RestoringReason,
  type ReviewScore,
  type ReviewSpread,
  type ReviewSummary,
  type SongCategory,
  type SongHidingReason,
} from './contract';
import type { MusicAppService } from './service';
import {
  descriptionFault,
  handleReserved,
  oneLineFault,
  ownNameFault,
  plainTextFault,
  publishedTitleFault,
  shownLineFault,
} from './text';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** What a refusal under a Listening Limit says, as LISTENING_LIMIT_REACHED carries it. */
function admittedRefusal(refused: {
  readonly per: 'hour' | 'day';
  readonly limit: number;
  readonly retryAfterSeconds: number;
}): { readonly per: 'hour' | 'day'; readonly limit: number; readonly retryAfterSeconds: number } {
  return { per: refused.per, limit: refused.limit, retryAfterSeconds: refused.retryAfterSeconds };
}

/**
 * The server's own numbers, which its answers carry: a song needs this many notes over this long
 * (library/rules.ts, MIN_NOTES and MIN_LENGTH_MS), and an Account publishes this many times in a day
 * from its first publishing (limits/rules.ts, publishings).
 */
export const STAND_IN_MIN_NOTES = 10;
export const STAND_IN_MIN_LENGTH_MS = 2000;
export const STAND_IN_PUBLISHING_LIMIT = 30;

/** The ranges of length, from (inclusive) and to (exclusive), as the server reads them (reading/rules.ts). */
const LENGTH_RANGE_MS = {
  'under-1-min': { from: 0, to: 60_000 },
  '1-to-3-min': { from: 60_000, to: 180_000 },
  '3-to-5-min': { from: 180_000, to: 300_000 },
  'over-5-min': { from: 300_000, to: Number.POSITIVE_INFINITY },
} as const satisfies Readonly<Record<LengthRange, { readonly from: number; readonly to: number }>>;

type Stop = Extract<MusicError, { readonly code: 'RATE_LIMITED' | 'NO_ANSWER' }>;
type SignedStop = Stop | Extract<MusicError, { readonly code: 'SIGNED_OUT' | 'ACCOUNT_REFUSED' }>;
type FileRefusal = Extract<
  MusicError,
  {
    readonly code:
      | 'FILE_TOO_LARGE'
      | 'NOT_A_SONG'
      | 'FILE_REMEMBERS_LIBRARY'
      | 'WRONG_GAME'
      | 'CHART_NOT_ACCEPTED'
      | 'EMPTY_SONG';
  }
>;
/** The automatic check's verdict on the texts of a publishing (CheckedTextField) or of a profile (ProfileTextField). */
type TextVerdict<F extends CheckedTextField | ProfileTextField> =
  | { readonly code: 'TEXT_REFUSED'; readonly fields: readonly F[] }
  | { readonly code: 'TEXT_CHECK_UNAVAILABLE' }
  | null;

/** The answer to input the Contract's schemas refuse: the server's BAD_REQUEST, as the App reads it. */
const INPUT_REFUSED = { ok: false, error: { code: 'INPUT_REFUSED' } } as const;

/** No Share Link with this ID is on now, or its song is not at that version [0047]. */
const SHARE_LINK_NOT_FOUND = { ok: false, error: { code: 'SHARE_LINK_NOT_FOUND' } } as const;

/** Whether an ID has the Contract's shape of a Share Link's (ShareLinkId). */
const isShareLinkId = (id: string) => ShareLinkIdSchema.safeParse(id).success;

/** The ID of the key the stand-in signs Library Receipts with (ADR 0027). */
export const STAND_IN_RECEIPT_KEY_ID = 'stand-in-1';

let standInReceiptKeys: Promise<{ readonly privateJwk: ReceiptPrivateJwk }> | null = null;

/**
 * The stand-in's own key pair, made the first time a stand-in signs and shared by every stand-in
 * of the page, so that a receipt one of them signed checks under the others. Its public half is
 * trusted by the App from then on (receipts.ts). The pair lives in memory alone, and this module
 * is in no production build, so nothing signed with it is ever taken for the Song Library's.
 */
function receiptKeysOfStandIn(): Promise<{ readonly privateJwk: ReceiptPrivateJwk }> {
  standInReceiptKeys ??= makeReceiptKeyPair().then(({ publicJwk, privateJwk }) => {
    const key: ReceiptKey = { id: STAND_IN_RECEIPT_KEY_ID, origin: 'stand-in', jwk: publicJwk };
    trustReceiptKey(key);
    return { privateJwk };
  });
  return standInReceiptKeys;
}

interface HeldProfile {
  readonly id: string;
  accountName: string | null;
  /**
   * The Account's name as the server's scheduled check last judged it, and whether it may be shown
   * (profiles/name-check.ts): it is shown, and searched, only while it is the name judged and passed.
   */
  accountNameChecked: { readonly name: string; readonly shown: boolean } | null;
  handle: string | null;
  /** The handle the server generated for it, which every public profile has, shown while it is hidden. */
  generatedHandle: string | null;
  /** When the person last chose their handle; null while it is generated, or there is none. */
  handleChosenAt: number | null;
  name: string | null;
  picture: ProfilePicture | null;
  description: string | null;
  links: readonly ProfileLink[];
  public: boolean;
  hiddenFor: ProfileHidingReason | null;
  /** Whether the Last Editor is on for what leaves the person (ADR 0027): on until they turn it off. */
  signsEdits: boolean;
}

interface HeldReview {
  readonly overall: ReviewScore;
  readonly accuracy: ReviewScore | null;
  readonly playability: ReviewScore | null;
  readonly updatedAt: number;
}

interface HeldText {
  readonly title: string;
  readonly artist: string | null;
  readonly description: string | null;
  readonly categories: readonly SongCategory[];
  readonly remixOf: string | null;
}

/** A song's file read as the server reads it, before the rules of publishing. */
interface ReadFile {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly game: Game;
  /** Null for a rhythm-game chart. */
  readonly facts: PublishedFacts | null;
  readonly fingerprint: string;
  /** Whether it carries the format's `library` field or a Last Editor, which no Published Song's file may. */
  readonly remembersLibrary: boolean;
}

interface HeldSong extends HeldText {
  readonly id: string;
  readonly owner: string;
  readonly version: number;
  readonly state: PublishedSongState;
  readonly hiddenFor: SongHidingReason | null;
  readonly facts: PublishedFacts;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly fingerprint: string;
  /**
   * Each version's Notes Fingerprint and when it was published (the server's published_version):
   * what a Library Receipt of that version is made of, kept though only the current file is.
   */
  readonly versions: ReadonlyMap<
    number,
    { readonly fingerprint: string; readonly publishedAt: number }
  >;
  readonly publishedAt: number;
  readonly updatedAt: number;
  readonly signedInDownloads: Set<string>;
  signedOutDownloads: number;
  readonly byDay: Map<string, { signedIn: number; signedOut: number }>;
  readonly reviews: Map<string, HeldReview>;
}

/** A Listening Limit: different songs over a rolling hour (null for none) and over the UTC day. */
export interface StandInListeningLimit {
  readonly hour: number | null;
  readonly day: number;
}

/** The Listening Limits the stand-in counts by (listening/rules.ts, READER_LIMITS). */
export interface StandInListening {
  /** A signed-in Account, across both Apps. */
  readonly account: StandInListeningLimit;
  /** A caller with no sign-in and a Reader Pass for the check. */
  readonly caller: StandInListeningLimit;
  /** A caller with no sign-in and a Reader Pass for proof of work [0046], which reads fewer songs. */
  readonly callerWithWork: StandInListeningLimit;
  /** A caller with no pass, inside the same count: SONGS_WITHOUT_PASS a day. */
  readonly callerWithoutPass: StandInListeningLimit;
}

/** The service's own numbers [0042]. */
export const STAND_IN_LISTENING: StandInListening = {
  account: { hour: null, day: 300 },
  caller: { hour: 30, day: 100 },
  callerWithWork: { hour: 20, day: 50 },
  callerWithoutPass: { hour: 30, day: 10 },
};

/**
 * The stand-in's proof of work [0046]: a challenge's cost and how many counters a device tries at
 * most, small, so that a test or the demo works one out in a moment, as the local service's does.
 */
export const STAND_IN_WORK = { cost: 50, tries: 8 } as const;

export interface MusicStandInOptions {
  readonly clock: { now(): number };
  /** The Listening Limits; the service's own when left out. */
  readonly listening?: StandInListening;
  /** The game of the App the calls come from, as the server knows it by the calls' address. */
  readonly game: Game;
  /** The accounts site's address that `signIn.start` answers for a return to `returnTo`. */
  readonly authorizeUrl?: (returnTo: string) => string;
  /** The origins a sign-in may come back to; any http or https address when left out. */
  readonly returnOrigins?: readonly string[];
  /**
   * The checks CHECK_NEEDED names, in their order: Turnstile and then the work when left out, and
   * none at all with null, as a service from before proof of work [0046]. The work is offered
   * unless they leave it out.
   */
  readonly readerChecks?: readonly ReaderCheck[] | null;
}

/** A song put in the library as if its author had published it, past the checks of publishing. */
export interface SeededSong extends Partial<PublishedText> {
  readonly author: string;
  readonly title: string;
  readonly file: File;
  readonly publishedAt?: number;
}

export interface MusicAppStandIn extends MusicServiceStandIn {
  readonly service: MusicAppService;
  /** Every report received, in order, notes included. */
  readonly reports: readonly ReportInput[];
  /**
   * The server's scheduled check of an Account's name, as it judges the name the Account has now:
   * shown when `shown`, and the name passes the rules of a profile's own name. Until it is judged,
   * the profile shows its handle alone.
   */
  checkAccountName(profileId: string, shown: boolean): void;
  /** The automatic check refuses every text that holds this, whatever its case; null for none. */
  refuseText(text: string | null): void;
  /** While the automatic check does not answer, texts are refused for the moment. */
  setTextCheck(answers: boolean): void;
  /**
   * Refuses an Account (the one signed in, or last signed in, when none is named): its calls, and
   * its songs and profile in every public answer. Null lifts the refusal.
   */
  refuseAccount(reason: RefusalReason | null, profileId?: string): void;
  /**
   * The owner ends a Share Link, as after a report [0047]: it is removed for good, with no Notice to
   * the sharer. Whether it was on.
   */
  endShareLink(id: string): boolean;
  /** The owner's actions, each leaving the author a notice. */
  hideSong(id: string, reason: SongHidingReason): void;
  restoreSong(id: string, reason: RestoringReason): void;
  hideProfile(
    id: string,
    reason: ProfileHidingReason,
    statement?: Extract<Notice, { kind: 'profile-hidden' }>['statement']
  ): void;
  restoreProfile(id: string, reason: RestoringReason): void;
  /** A public profile with this handle, as a first publishing makes one. */
  addAuthor(
    profile: MusicProfile,
    handle: string,
    more?: {
      readonly name?: string;
      readonly picture?: ProfilePicture;
      readonly description?: string;
      readonly links?: readonly ProfileLink[];
    }
  ): void;
  /** Puts a song in the library with its facts worked out from its file; answers its ID. */
  addSong(song: SeededSong): Promise<string>;
  /**
   * The caller moves to another network address, as a phone between Wi-Fi and mobile data: a
   * Reader Pass given to the old one counts as none from the new one. With `withoutPassUsed`, the
   * new address has opened today as many songs as a read with no pass may, earlier than the last
   * hour, as one shared by many readers has: a read there with no pass, or with the old one, is
   * PASS_NEEDED.
   */
  changeNetwork(options?: { readonly withoutPassUsed?: boolean }): void;
  /** Every read of a song's file, its pass included, in order. */
  readonly fileReads: readonly LibraryFileInput[];
  addReview(
    songId: string,
    profileId: string,
    scores: {
      readonly overall: ReviewScore;
      readonly accuracy?: ReviewScore;
      readonly playability?: ReviewScore;
    }
  ): void;
  /**
   * Counts Downloads of a song: one for each of the Accounts `signedIn` not counted yet, and
   * `signedOut` without a sign-in; on the day of `at` too, among its Downloads by day, when given.
   */
  addDownloads(songId: string, signedIn: readonly string[], signedOut: number, at?: number): void;
}

function searchWords(search: string): readonly string[] {
  return [...new Set(searchedWords(search))].slice(0, LIBRARY_SEARCH_WORDS_MAX);
}

/** What a publishing's typed text is once the Contract's schema read it; null when it refuses it. */
function heldTextOf(input: PublishedText): HeldText | null {
  const { categories } = input;
  if (publishedTitleFault(input.title) !== null) return null;
  if (input.artist !== undefined && shownLineFault(input.artist, PUBLISHED_ARTIST_MAX) !== null)
    return null;
  if (
    input.description !== undefined &&
    descriptionFault(input.description, PUBLISHED_DESCRIPTION_MAX) !== null
  )
    return null;
  const title = input.title.trim();
  const artist = input.artist?.trim() ?? null;
  const description = input.description?.trim() ?? null;
  if (categories.length > SONG_CATEGORIES_MAX || new Set(categories).size !== categories.length)
    return null;
  if (!categories.every((category) => SONG_CATEGORIES.includes(category))) return null;
  return { title, artist, description, categories, remixOf: input.remixOf ?? null };
}

/** Whether a publishing says what the person confirmed, in words and a language the service knows. */
function confirmed(input: { readonly rights?: RightsConfirmation }): boolean {
  return (
    input.rights?.wording === RIGHTS_WORDING && AVAILABLE_LANGUAGES.includes(input.rights.language)
  );
}

const SEAL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The stand-in's own seal of a cursor, in the place of the server's HMAC: 22 characters. */
function sealOf(body: string): string {
  let hash = 0x811c9dc5;
  let seal = '';
  for (let at = 0; at < 22; at++) {
    for (const character of `${at}:${body}`) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    seal += SEAL_ALPHABET.charAt(hash % SEAL_ALPHABET.length);
  }
  return seal;
}

const ORDER_LETTER = { best: 'b', newest: 'n' } as const satisfies Readonly<
  Record<LibraryOrder, string>
>;

/** Where a page ended, from a cursor this stand-in made for the same order; null for any other. */
function afterOf(
  order: LibraryOrder,
  cursor: string
): { readonly key: number; readonly id: string } | null {
  const match = /^([bn])\.([0-9.eE+-]{1,32})\.([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{22})$/.exec(
    cursor
  );
  if (match === null || match[1] !== ORDER_LETTER[order]) return null;
  if (sealOf(`${match[1]}.${match[2]}.${match[3]}`) !== match[4]) return null;
  const key = Number(match[2]);
  return Number.isFinite(key) ? { key, id: match[3] } : null;
}

function cursorOf(order: LibraryOrder, key: number, id: string): string {
  const body = `${ORDER_LETTER[order]}.${key}.${id}`;
  return `${body}.${sealOf(body)}`;
}

/** A day in UTC, as YYYY-MM-DD. */
function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

const HANDLE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** How long a challenge of proof of work lasts, as the service's: five minutes. */
const READER_CHALLENGE_SECONDS = 300;

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/**
 * The key of one counter of a challenge, in hex: the device's own solver, asked to try that counter
 * alone (the next it would try is past the last four-byte one) with no prefix to meet; '' for a
 * counter that is not one.
 */
async function keyOf(challenge: ReaderChallenge, counter: number): Promise<string> {
  const anyKey = { ...challenge, parameters: { ...challenge.parameters, keyPrefix: '' } };
  try {
    const solved = await solveReaderChallenge(anyKey, { start: counter, step: 2 ** 32 });
    return solved?.derivedKey ?? '';
  } catch {
    return '';
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The challenge's signature and the solution a token of proof of work carries; null for one unread. */
function proofOf(
  token: string
): { readonly signature: string; readonly solution: ReaderProofSolution } | null {
  try {
    const base64 = token
      .slice(READER_PROOF_TOKEN_PREFIX.length)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isRecord(payload) || !isRecord(payload.challenge) || !isRecord(payload.solution))
      return null;
    const { signature } = payload.challenge;
    const { counter, derivedKey, time } = payload.solution;
    if (
      typeof signature !== 'string' ||
      typeof counter !== 'number' ||
      typeof derivedKey !== 'string'
    )
      return null;
    return {
      signature,
      solution: { counter, derivedKey, time: typeof time === 'number' ? time : 0 },
    };
  } catch {
    return null;
  }
}

export function musicAppStandIn(options: MusicStandInOptions): MusicAppStandIn {
  const { clock, game } = options;
  const listening = options.listening ?? STAND_IN_LISTENING;
  const sync = musicServiceStandIn(clock);
  const { calls } = sync;

  // The Listening Limit and the Reader Pass [0042] (listening/rules.ts and admission.ts): the passes
  // given, each for an Account or for the caller's network address of the time; the different songs
  // each reader opened in the UTC day, with when each was first opened; the caller's address.
  let network = 1;
  let passesGiven = 0;
  const passes = new Map<
    string,
    | { readonly kind: 'account'; readonly account: string; readonly expiresAt: number }
    | {
        readonly kind: 'caller';
        readonly network: number;
        readonly expiresAt: number;
        /** Given for proof of work, not the check. */
        readonly work: boolean;
      }
  >();
  const readerChecks =
    options.readerChecks === undefined ? (['turnstile', 'work'] as const) : options.readerChecks;
  const workOffered = readerChecks === null || readerChecks.includes('work');
  // The challenges of proof of work given, by their signature: to the network of the time, until
  // they run out, and each for one pass.
  const challenges = new Map<
    string,
    { readonly challenge: ReaderChallenge; readonly network: number; used: boolean }
  >();

  /** A new challenge, solved by a counter drawn from STAND_IN_WORK.tries, as the server draws it. */
  async function newChallenge(): Promise<ReaderChallenge> {
    const parameters: ReaderChallenge['parameters'] = {
      algorithm: READER_CHALLENGE_ALGORITHM,
      cost: STAND_IN_WORK.cost,
      data: {},
      expiresAt: Math.floor(clock.now() / 1000) + READER_CHALLENGE_SECONDS,
      keyLength: 32,
      keyPrefix: '',
      keySignature: randomHex(32),
      nonce: randomHex(16),
      salt: randomHex(16),
    };
    const counter = Math.floor(Math.random() * STAND_IN_WORK.tries);
    const key = await keyOf({ parameters, signature: '' }, counter);
    // The first half of the counter's key, as the server shows it.
    return { parameters: { ...parameters, keyPrefix: key.slice(0, 32) }, signature: randomHex(32) };
  }

  /** Whether a token of proof of work solves a challenge given here, to this network, unused and in time. */
  async function workPasses(token: string): Promise<boolean> {
    const sent = proofOf(token);
    const held = sent === null ? undefined : challenges.get(sent.signature);
    if (sent === null || held === undefined || held.used || held.network !== network) return false;
    if (held.challenge.parameters.expiresAt * 1000 <= clock.now()) return false;
    const key = await keyOf(held.challenge, sent.solution.counter);
    if (!key.startsWith(held.challenge.parameters.keyPrefix) || key !== sent.solution.derivedKey)
      return false;
    // Verification can overlap. Claim the verified challenge in one synchronous step.
    if (held.used) return false;
    held.used = true;
    return true;
  }
  const opened = new Map<string, { readonly day: string; readonly songs: Map<string, number> }>();
  const fileReads: LibraryFileInput[] = [];

  /** Whether reader `key` may open song `id` under `limit` now, counting it when it is new. */
  function admit(
    key: string,
    id: string,
    limit: StandInListeningLimit
  ):
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly per: 'hour' | 'day';
        readonly limit: number;
        readonly retryAfterSeconds: number;
      } {
    const now = clock.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const held = opened.get(key);
    const songs = held !== undefined && held.day === today ? held.songs : new Map<string, number>();
    opened.set(key, { day: today, songs });
    if (songs.has(id)) return { ok: true };
    if (songs.size >= limit.day) {
      const dayEnds = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
      return {
        ok: false,
        per: 'day',
        limit: limit.day,
        retryAfterSeconds: Math.max(1, Math.ceil((dayEnds - now) / 1000)),
      };
    }
    const inHour = [...songs.values()].filter((at) => at > now - HOUR_MS);
    if (limit.hour !== null && inHour.length >= limit.hour) {
      const frees = Math.min(...inHour) + HOUR_MS;
      return {
        ok: false,
        per: 'hour',
        limit: limit.hour,
        retryAfterSeconds: Math.max(1, Math.ceil((frees - now) / 1000)),
      };
    }
    songs.set(id, now);
    return { ok: true };
  }

  // What the sync stand-in keeps of who is signed in and of its switches, followed here through
  // the switches below, so that the calls of the rest of the Contract are gated alike.
  let profile: MusicProfile | null = null;
  let lastProfile = '';
  let offline = false;
  let limitedUntil = 0;
  const callsLimitedUntil = new Map<string, number>();
  const refusals = new Map<string, RefusalReason>();

  let refusedText: string | null = null;
  let textCheckAnswers = true;
  const profiles = new Map<string, HeldProfile>();
  /** Handles let go, kept for their last owner until `until`. */
  const heldHandles = new Map<string, { readonly by: string; readonly until: number }>();
  const songs = new Map<string, HeldSong>();
  /**
   * The notes each Account may not publish (library/queries.ts, refused_notes): every set a song of
   * its own carried while the owner had it hidden, by that song, freed when the song is restored.
   */
  const refusedNotes = new Map<string, { readonly fingerprint: string; readonly song: string }[]>();
  const notices = new Map<string, Notice[]>();
  const publishings = new Map<string, { readonly from: number; readonly count: number }>();
  const reports: ReportInput[] = [];
  let counter = 0;

  /** A new ID of 16 characters, as the server's random ones are at the least. */
  const nextId = (prefix: string) =>
    `${prefix}${String((counter += 1)).padStart(16 - prefix.length, '0')}`;

  function gate(name: string): Stop | null {
    calls.push(name);
    if (offline) return { code: 'NO_ANSWER' };
    const now = clock.now();
    const until = Math.max(limitedUntil, callsLimitedUntil.get(name) ?? 0);
    if (now < until)
      return { code: 'RATE_LIMITED', retryAfterSeconds: Math.ceil((until - now) / 1000) };
    return null;
  }

  /** The signed-in person's profile, or why the call stops. */
  function signed(
    name: string
  ):
    | { readonly ok: false; readonly error: SignedStop }
    | { readonly ok: true; readonly me: HeldProfile } {
    const stop = gate(name);
    if (stop !== null) return { ok: false, error: stop };
    return caller();
  }

  /** The signed-in person's profile, or why they may not call, once the call passed its gate. */
  function caller():
    | {
        readonly ok: false;
        readonly error: Extract<MusicError, { readonly code: 'SIGNED_OUT' | 'ACCOUNT_REFUSED' }>;
      }
    | { readonly ok: true; readonly me: HeldProfile } {
    if (profile === null) return { ok: false, error: { code: 'SIGNED_OUT' } };
    const reason = refusals.get(profile.id);
    if (reason !== undefined) return { ok: false, error: { code: 'ACCOUNT_REFUSED', reason } };
    return { ok: true, me: profileOf(profile.id) };
  }

  /** For a call that may go without a sign-in: the refusal of the Account signed in, if any. */
  function refusalOfCaller(): Extract<MusicError, { readonly code: 'ACCOUNT_REFUSED' }> | null {
    const reason = profile === null ? undefined : refusals.get(profile.id);
    return reason === undefined ? null : { code: 'ACCOUNT_REFUSED', reason };
  }

  function profileOf(id: string): HeldProfile {
    const found = profiles.get(id);
    if (found !== undefined) return found;
    const made: HeldProfile = {
      id,
      accountName: null,
      accountNameChecked: null,
      handle: null,
      generatedHandle: null,
      handleChosenAt: null,
      name: null,
      picture: null,
      description: null,
      links: [],
      public: false,
      hiddenFor: null,
      signsEdits: true,
    };
    profiles.set(id, made);
    return made;
  }

  /**
   * Whether an author's songs are shown: their Account not refused, their profile public with a
   * handle. A profile the owner hid keeps its songs in the library, under its generated handle
   * (reading/queries.ts, SHOWN_JOINED and AUTHOR_HANDLE).
   */
  const songsShown = (id: string) =>
    !refusals.has(id) && profileOf(id).public && profileOf(id).handle !== null;
  /** Whether an author's page is shown, and may be reported: as songsShown, and not hidden (profileShown). */
  const authorShown = (id: string) => songsShown(id) && profileOf(id).hiddenFor === null;
  const shown = (song: HeldSong) => song.state === 'public' && songsShown(song.owner);
  const shownSong = (id: string) => {
    const song = songs.get(id);
    return song !== undefined && shown(song) ? song : null;
  };
  /**
   * Whether `song` is one that a list's filters keep (reading/rules.ts, filterOf, and
   * queries.ts, filtered): of `game` unless it is null for every game, every word of `words`
   * somewhere in its text, and any of each list asked for.
   */
  const keptBy = (
    song: HeldSong,
    game: Game | null,
    words: readonly string[],
    query: Pick<
      LibraryQuery,
      'kinds' | 'complexity' | 'lengths' | 'instruments' | 'categories' | 'fitsOneKeyboard'
    >
  ) => {
    const any = <T>(wanted: readonly T[] | undefined, has: (value: T) => boolean) =>
      wanted === undefined || wanted.length === 0 || wanted.some(has);
    if (game !== null && song.facts.game !== game) return false;
    const author = publicAuthorOf(song.owner);
    const text = [song.title, song.artist ?? '', author.displayName ?? '', author.handle]
      .map(searchable)
      .join('\n');
    return (
      words.every((word) => {
        // A handle word matches the handle the song shows, whole (reading/queries.ts, filtered).
        const handle = handleOfSearchedWord(word);
        return handle === null ? text.includes(word) : author.handle === handle;
      }) &&
      any(query.kinds, (kind) => song.facts.kind === kind) &&
      any(query.complexity, (level) => song.facts.complexity === level) &&
      any(
        query.lengths,
        (range) =>
          song.facts.lengthMs >= LENGTH_RANGE_MS[range].from &&
          song.facts.lengthMs < LENGTH_RANGE_MS[range].to
      ) &&
      any(query.instruments, (name) => song.facts.instruments.includes(name)) &&
      any(query.categories, (category) => song.categories.includes(category)) &&
      (query.fitsOneKeyboard !== true || song.facts.keyboardFit >= FITS_ONE_KEYBOARD_FROM)
    );
  };
  /** Whether a list's filters are within the Contract's limits (LibraryQuery's schema). */
  const filtersFit = (query: Pick<LibraryQuery, 'search' | 'instruments'>) => {
    const instruments = query.instruments ?? [];
    return !(
      (query.search !== undefined && oneLineFault(query.search, LIBRARY_SEARCH_MAX) !== null) ||
      instruments.length > LIBRARY_INSTRUMENTS_MAX ||
      instruments.some((name) => name.length < 1 || name.length > INSTRUMENT_NAME_MAX)
    );
  };
  /** One of `owner`'s Published Songs, as the library holds it now. */
  const ownSong = (owner: string, id: string) => {
    const song = songs.get(id);
    return song !== undefined && song.owner === owner ? song : null;
  };

  /**
   * The song a Share Link opens now [0047], or null when it is in no public answer: no link with this
   * ID is on, or the sharer's Account is refused (suspended or Closed), as every public read leaves
   * out such an Account's songs.
   */
  /**
   * A Share Link's file as it is served (shares/flow.ts, readShareFile): while the sharer has the
   * Last Editor off, without a Last Editor that names them; in every other case, and whenever the
   * stored bytes do not unpack to a song, the bytes as stored.
   */
  function withoutSharersName(
    bytes: Uint8Array<ArrayBuffer>,
    account: string
  ): Uint8Array<ArrayBuffer> {
    if (profileOf(account).signsEdits) return bytes;
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(gunzipSync(bytes)));
      const song: unknown = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
      if (typeof song !== 'object' || song === null || !('editedBy' in song)) return bytes;
      const editor = song.editedBy;
      if (typeof editor !== 'object' || editor === null || !('id' in editor)) return bytes;
      if (editor.id !== account) return bytes;
      const { editedBy: _, ...rest } = song;
      const served = Array.isArray(parsed) ? [rest] : rest;
      return new Uint8Array(gzipSync(new TextEncoder().encode(JSON.stringify(served))));
    } catch {
      return bytes;
    }
  }

  function sharedNow(id: string): SharedSongNow | null {
    const now = sync.shareLinks.open(id);
    return now === null || refusals.has(now.account) ? null : now;
  }

  /** Another profile has this handle, or was generated it, or holds it (profiles/queries.ts). */
  function handleTaken(handle: string, by: string): boolean {
    const held = heldHandles.get(handle);
    if (held !== undefined && held.by !== by && held.until > clock.now()) return true;
    return [...profiles.values()].some(
      (other) => other.id !== by && (other.handle === handle || other.generatedHandle === handle)
    );
  }

  /** A handle as the server makes one at a first publishing: ten letters and digits, a letter first. */
  function generatedHandle(): string {
    for (;;) {
      let seed = (counter += 1) * 7919 + 104_729;
      let handle = 'k';
      while (handle.length < 10) {
        handle += HANDLE_ALPHABET.charAt(seed % HANDLE_ALPHABET.length);
        seed = Math.floor(seed / HANDLE_ALPHABET.length) + 17 * handle.length;
      }
      if (!handleTaken(handle, '') && !heldHandles.has(handle)) return handle;
    }
  }

  /** When the handle may next be changed, while a change is not allowed yet. */
  function handleChangeAfter(held: HeldProfile): number | null {
    if (held.handleChosenAt === null) return null;
    const after = held.handleChosenAt + HANDLE_CHANGE_DAYS * DAY_MS;
    return clock.now() < after ? after : null;
  }

  function ownProfileOf(held: HeldProfile): OwnProfile {
    const after = handleChangeAfter(held);
    return {
      id: held.id,
      handle: held.handle,
      name: held.name,
      accountName: held.accountName,
      picture: held.picture,
      description: held.description,
      links: held.links,
      public: held.public,
      hiddenFor: held.hiddenFor,
      handleChangeAfter: after === null ? null : new Date(after),
      signsEdits: held.signsEdits,
      shownAs: shownAsOf(held),
    };
  }

  /** How a public answer names the person now (publicAuthorOf): null while their profile is not public. */
  function shownAsOf(held: HeldProfile): OwnProfile['shownAs'] {
    if (!held.public || held.handle === null) return null;
    const shown = publicAuthorOf(held.id);
    return { handle: shown.handle, name: shown.displayName };
  }

  /**
   * A first publishing, or setting the profile up, makes it public, with a handle, and a generated
   * handle beside it, which every public profile has (profiles/queries.ts, writeProfile).
   */
  function makePublic(held: HeldProfile): void {
    held.public = true;
    held.generatedHandle ??= generatedHandle();
    held.handle ??= held.generatedHandle;
  }

  function textVerdict<F extends CheckedTextField | ProfileTextField>(
    texts: readonly {
      readonly field: F;
      readonly text: string | null;
    }[]
  ): TextVerdict<F> {
    const checked = texts.flatMap(({ field, text }) => (text === null ? [] : [{ field, text }]));
    const refusing = refusedText?.toLowerCase() ?? null;
    const fields =
      refusing === null
        ? []
        : checked
            .filter(({ text }) => text.toLowerCase().includes(refusing))
            .map(({ field }) => field);
    if (fields.length > 0) return { code: 'TEXT_REFUSED', fields };
    if (!textCheckAnswers && checked.length > 0) return { code: 'TEXT_CHECK_UNAVAILABLE' };
    return null;
  }

  /** Counts a publishing against the Account's limit for the day, or says when it may publish again. */
  function countPublishing(
    owner: string
  ): Extract<MusicError, { readonly code: 'PUBLISHING_LIMIT_REACHED' }> | null {
    const now = clock.now();
    const window = publishings.get(owner);
    if (window === undefined || now >= window.from + DAY_MS) {
      publishings.set(owner, { from: now, count: 1 });
      return null;
    }
    if (window.count >= STAND_IN_PUBLISHING_LIMIT)
      return {
        code: 'PUBLISHING_LIMIT_REACHED',
        limit: STAND_IN_PUBLISHING_LIMIT,
        retryAfterSeconds: Math.max(1, Math.ceil((window.from + DAY_MS - now) / 1000)),
      };
    publishings.set(owner, { from: window.from, count: window.count + 1 });
    return null;
  }

  /** Reads a song's file as the server does (song-file/read.ts): its size, gzip, JSON, the format. */
  async function readFile(file: File): Promise<
    | {
        readonly ok: false;
        readonly error: Extract<FileRefusal, { readonly code: 'FILE_TOO_LARGE' | 'NOT_A_SONG' }>;
      }
    | { readonly ok: true; readonly read: ReadFile }
  > {
    if (file.size > SONG_FILE_MAX_BYTES)
      return { ok: false, error: { code: 'FILE_TOO_LARGE', maxBytes: SONG_FILE_MAX_BYTES } };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = readSongBytes(bytes);
    if (!read.ok) return { ok: false, error: { code: 'NOT_A_SONG', reason: read.reason } };
    const facts = songFacts(read.song);
    const kind = PUBLISHED_KINDS.find((published) => published === facts.kind);
    return {
      ok: true,
      read: {
        bytes,
        game: read.game,
        facts:
          kind === undefined
            ? null
            : {
                game: read.game,
                kind,
                instruments: facts.instruments,
                lengthMs: Math.round(facts.lengthMs),
                noteCount: facts.noteCount,
                bpm: facts.bpm,
                complexity: complexity(read.song).level,
                // A chart has none, and is not published: its kind is none of the published ones.
                keyboardFit: read.song.type === 'vsrg' ? 0 : keyboardFit(read.song).percent,
              },
        fingerprint: await notesFingerprint(read.song),
        // A Last Editor counts with it: the library's own files name nobody it did not sign for.
        remembersLibrary: read.song.library !== undefined || read.song.editedBy !== undefined,
      },
    };
  }

  /** A file as a publishing takes it (library/rules.ts, publishableFacts). */
  async function publishable(
    file: File
  ): Promise<
    | { readonly ok: false; readonly error: FileRefusal }
    | { readonly ok: true; readonly read: ReadFile; readonly facts: PublishedFacts }
  > {
    const got = await readFile(file);
    if (!got.ok) return got;
    const { read } = got;
    // As the server reads it (library/rules.ts, remembersLibraryRefusal): before the game and kind.
    if (read.remembersLibrary) return { ok: false, error: { code: 'FILE_REMEMBERS_LIBRARY' } };
    if (read.game !== game) return { ok: false, error: { code: 'WRONG_GAME', game: read.game } };
    if (read.facts === null) return { ok: false, error: { code: 'CHART_NOT_ACCEPTED' } };
    if (read.facts.noteCount < STAND_IN_MIN_NOTES || read.facts.lengthMs < STAND_IN_MIN_LENGTH_MS)
      return {
        ok: false,
        error: {
          code: 'EMPTY_SONG',
          minNotes: STAND_IN_MIN_NOTES,
          minLengthMs: STAND_IN_MIN_LENGTH_MS,
        },
      };
    return { ok: true, read, facts: read.facts };
  }

  /** Why the notes or the credit of a publishing are refused (library/rules.ts, publishingRefusal). */
  function publishingRefusal(
    owner: string,
    fingerprint: string,
    remixOf: string | null,
    self: string | null
  ): Extract<
    MusicError,
    { readonly code: 'REMIX_NOT_FOUND' | 'NOTES_HIDDEN_BY_OWNER' | 'ALREADY_IN_LIBRARY' }
  > | null {
    if (remixOf !== null && shownSong(remixOf) === null) return { code: 'REMIX_NOT_FOUND' };
    // The song published again may carry its own notes again, and stays hidden
    // (library/queries.ts, notesRefused).
    const refused = (refusedNotes.get(owner) ?? []).some(
      (notes) => notes.fingerprint === fingerprint && notes.song !== self
    );
    if (refused) return { code: 'NOTES_HIDDEN_BY_OWNER' };
    // The song shown with the same notes that the refusal names: the caller's own first, then the
    // oldest (library/queries.ts, copyOf).
    const copies = [...songs.values()]
      .filter((song) => song.id !== self && shown(song) && song.fingerprint === fingerprint)
      .sort(
        (a, b) =>
          Number(b.owner === owner) - Number(a.owner === owner) ||
          a.publishedAt - b.publishedAt ||
          byId(a, b)
      );
    const [copy] = copies;
    return copy === undefined
      ? null
      : { code: 'ALREADY_IN_LIBRARY', song: copy.id, own: copy.owner === owner };
  }

  function summaryOf(song: HeldSong, min: number): ReviewSummary {
    const reviews = [...song.reviews.values()];
    const average = (scores: readonly number[]) =>
      scores.length >= Math.max(1, min)
        ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100
        : null;
    return {
      count: reviews.length,
      overall: average(reviews.map((review) => review.overall)),
      accuracy: average(
        reviews.flatMap((review) => (review.accuracy === null ? [] : [review.accuracy]))
      ),
      playability: average(
        reviews.flatMap((review) => (review.playability === null ? [] : [review.playability]))
      ),
    };
  }

  function spreadOf(song: HeldSong): ReviewSpread {
    const spread: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    for (const review of song.reviews.values()) spread[review.overall - 1] += 1;
    return spread;
  }

  /**
   * A song's place in the order "best" (reading/rules.ts, pointsOf and bestScore): signed-in
   * Downloads and Reviews, weighed by an average that leans to 3 while there are few, and a week of
   * newness for every tenfold of them.
   */
  function bestOf(song: HeldSong): number {
    const reviews = [...song.reviews.values()];
    const overallSum = reviews.reduce((sum, review) => sum + review.overall, 0);
    const leaning = (overallSum + 5 * 3) / (reviews.length + 5);
    const weight = Math.max(0, leaning - 2);
    const downloads = song.signedInDownloads.size;
    const points = Math.max((downloads + 2 * reviews.length) * weight, downloads / 3);
    const x = 1 + Math.max(0, Math.floor(points));
    const digits = String(x).length;
    const base = 10 ** (digits - 1);
    return digits - 1 + (x - base) / (9 * base) + song.publishedAt / (7 * DAY_MS);
  }

  /**
   * An author as the library names one (reading/queries.ts, AUTHOR_HANDLE and AUTHOR_NAME): of a
   * profile the owner hid, its generated handle and no name or picture; else its handle, and its own
   * name, or the Account's while that name is the one the check passed.
   */
  function publicAuthorOf(id: string): PublicAuthor {
    const held = profileOf(id);
    const hidden = held.hiddenFor !== null;
    const checked = held.accountNameChecked;
    const accountName =
      checked !== null && checked.shown && checked.name === held.accountName ? checked.name : null;
    return {
      id,
      handle: (hidden ? (held.generatedHandle ?? held.handle) : held.handle) ?? '',
      displayName: hidden ? null : (held.name ?? accountName),
      picture: hidden ? null : held.picture,
    };
  }

  /** A text as a receipt holds one (library/rules.ts): what the format refuses left out; null when nothing is left. */
  function receiptText(text: string | null): string | null {
    if (text === null) return null;
    const cleaned = text
      .replace(new RegExp(RECEIPT_TEXT_REFUSED.source, RECEIPT_TEXT_REFUSED.flags + 'g'), '')
      .slice(0, LIMITS.receiptTextLength);
    return cleaned === '' ? null : cleaned;
  }

  function receiptAuthorOf(id: string): LibraryReceipt['author'] {
    const shown = publicAuthorOf(id);
    return { id, handle: shown.handle, name: receiptText(shown.displayName) };
  }

  /**
   * What the Library Receipt of one version of a song says now (ADR 0027), naming its author as the
   * library shows them: nothing for a song that is not shown, or a version it keeps nothing of.
   */
  function receiptToSign(
    id: string,
    version: number
  ): Omit<LibraryReceipt, 'signature'> | undefined {
    const song = shownSong(id);
    const row = song?.versions.get(version);
    const title = song === null ? null : receiptText(song.title);
    if (song === null || row === undefined || title === null) return undefined;
    const original = song.remixOf === null ? null : shownSong(song.remixOf);
    const originalTitle = original === null ? null : receiptText(original.title);
    return {
      song: { id, version, title },
      author: receiptAuthorOf(song.owner),
      remixOf:
        original === null || originalTitle === null
          ? null
          : { id: original.id, title: originalTitle, author: receiptAuthorOf(original.owner) },
      publishedAt: song.publishedAt,
      updatedAt: row.publishedAt,
      signedAt: clock.now(),
      notes: row.fingerprint,
      key: STAND_IN_RECEIPT_KEY_ID,
    };
  }

  /** What a receipt says apart from when it was signed, as one text to compare. */
  const saidBy = (receipt: Omit<LibraryReceipt, 'signature'>) =>
    JSON.stringify({ ...receipt, signedAt: 0 });

  /** Each version's receipt as it was last signed, and what it said, by `id:version`. */
  const lastSigned = new Map<
    string,
    { readonly said: string; readonly receipt: Promise<LibraryReceipt> }
  >();

  /** The Library Receipt of one version of a song, signed now: none where there is nothing to say. */
  function receiptOf(id: string, version: number): Promise<LibraryReceipt | undefined> {
    const toSign = receiptToSign(id, version);
    if (toSign === undefined) return Promise.resolve(undefined);
    const receipt = receiptKeysOfStandIn().then(({ privateJwk }) =>
      signLibraryReceipt(toSign, privateJwk)
    );
    lastSigned.set(`${id}:${version}`, { said: saidBy(toSign), receipt });
    return receipt;
  }

  /**
   * The receipt that goes with a song's file: the version's as it was last signed, while that
   * still says what the library shows, and one signed now otherwise. A file is read often and its
   * receipt says the same each time, so the answer does not wait for a signature it already has,
   * which keeps a read of a file as quick here as it was before a receipt came with it.
   */
  function receiptWithFile(id: string, version: number): Promise<LibraryReceipt | undefined> {
    const toSign = receiptToSign(id, version);
    if (toSign === undefined) return Promise.resolve(undefined);
    const last = lastSigned.get(`${id}:${version}`);
    return last !== undefined && last.said === saidBy(toSign)
      ? last.receipt
      : receiptOf(id, version);
  }

  function librarySongOf(song: HeldSong): LibrarySong {
    return {
      id: song.id,
      version: song.version,
      title: song.title,
      artist: song.artist,
      author: publicAuthorOf(song.owner),
      facts: song.facts,
      downloads: song.signedInDownloads.size + song.signedOutDownloads,
      reviews: summaryOf(song, REVIEW_AVERAGE_MIN),
      publishedAt: new Date(song.publishedAt),
      updatedAt: new Date(song.updatedAt),
    };
  }

  function ownSongOf(song: HeldSong): OwnPublishedSong {
    return {
      id: song.id,
      version: song.version,
      state: song.state,
      title: song.title,
      artist: song.artist,
      description: song.description,
      categories: [...song.categories].sort(),
      remixOf: song.remixOf !== null && songs.has(song.remixOf) ? song.remixOf : null,
      facts: song.facts,
      publishedAt: new Date(song.publishedAt),
      updatedAt: new Date(song.updatedAt),
    };
  }

  /** Among equal keys, the lower ID first, as the server's orders break their ties. */
  const byId = (a: { readonly id: string }, b: { readonly id: string }) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

  /** The person's own, the most recently published first, again or not (library/queries.ts, listOwn). */
  const ownSongs = (owner: string) =>
    [...songs.values()]
      .filter((song) => song.owner === owner)
      .sort((a, b) => b.updatedAt - a.updatedAt || byId(a, b))
      .slice(0, OWN_PUBLISHED_LIST_MAX);

  /** The songs in an order, the first first: higher keys, and among equal keys lower IDs. */
  function inOrder(list: readonly HeldSong[], order: LibraryOrder) {
    return list
      .map((song) => ({ song, key: order === 'best' ? bestOf(song) : song.publishedAt }))
      .sort((a, b) => b.key - a.key || byId(a.song, b.song));
  }

  /** A page of `list`, or why the paging is refused: INPUT_REFUSED for a limit the schema refuses. */
  function pageOf(
    list: readonly HeldSong[],
    paging: { readonly order?: LibraryOrder; readonly cursor?: string; readonly limit?: number }
  ):
    | {
        readonly ok: false;
        readonly error: { readonly code: 'CURSOR_NOT_VALID' | 'INPUT_REFUSED' };
      }
    | { readonly ok: true; readonly songs: LibrarySong[]; readonly next: string | null } {
    const order = paging.order ?? 'best';
    const limit = paging.limit ?? LIBRARY_PAGE_DEFAULT;
    if (!Number.isInteger(limit) || limit < 1 || limit > LIBRARY_PAGE_MAX) return INPUT_REFUSED;
    const after = paging.cursor === undefined ? null : afterOf(order, paging.cursor);
    if (paging.cursor !== undefined && after === null)
      return { ok: false, error: { code: 'CURSOR_NOT_VALID' } };
    const rest = inOrder(list, order).filter(
      ({ song, key }) =>
        after === null || key < after.key || (key === after.key && song.id > after.id)
    );
    const page = rest.slice(0, limit);
    const last = page.at(-1);
    return {
      ok: true,
      songs: page.map(({ song }) => librarySongOf(song)),
      next:
        rest.length > limit && last !== undefined ? cursorOf(order, last.key, last.song.id) : null,
    };
  }

  /** The notes `song` carries now refused from its author under any other ID, while it is hidden. */
  function refuseNotesOf(song: HeldSong): void {
    const refused = refusedNotes.get(song.owner) ?? [];
    if (!refused.some((notes) => notes.fingerprint === song.fingerprint && notes.song === song.id))
      refused.push({ fingerprint: song.fingerprint, song: song.id });
    refusedNotes.set(song.owner, refused);
  }

  function noticesOf(owner: string): Notice[] {
    const found = notices.get(owner);
    if (found !== undefined) return found;
    const made: Notice[] = [];
    notices.set(owner, made);
    return made;
  }

  function changeSong(id: string, change: (song: HeldSong) => HeldSong): HeldSong | null {
    const song = songs.get(id);
    if (song === undefined) return null;
    const changed = change(song);
    songs.set(id, changed);
    return changed;
  }

  function countDay(song: HeldSong, signedIn: boolean): void {
    const day = dayOf(clock.now());
    const counts = song.byDay.get(day) ?? { signedIn: 0, signedOut: 0 };
    song.byDay.set(day, {
      signedIn: counts.signedIn + (signedIn ? 1 : 0),
      signedOut: counts.signedOut + (signedIn ? 0 : 1),
    });
  }

  /** A profile change as the Contract's schema reads it; null when it refuses it. */
  function changeOf(change: ProfileChange): ProfileChange | null {
    if (typeof change.name === 'string' && ownNameFault(change.name, PROFILE_NAME_MAX) !== null)
      return null;
    if (
      typeof change.description === 'string' &&
      descriptionFault(change.description, PROFILE_DESCRIPTION_MAX) !== null
    )
      return null;
    const name = typeof change.name === 'string' ? change.name.trim() : change.name;
    const description =
      typeof change.description === 'string' ? change.description.trim() : change.description;
    const links = change.links?.map((link) => ({ service: link.service, name: link.name.trim() }));
    if (
      links !== undefined &&
      (links.length > PROFILE_LINKS_MAX ||
        new Set(links.map((link) => link.service)).size !== links.length ||
        !links.every((link) => LINK_NAME_PATTERNS[link.service].test(link.name)))
    )
      return null;
    const handle = change.handle?.trim().toLowerCase();
    if (handle !== undefined && !HANDLE_PATTERN.test(handle)) return null;
    return { name, picture: change.picture, description, links, handle };
  }

  const authorizeUrl =
    options.authorizeUrl ??
    ((returnTo: string) =>
      `https://accounts.invalid/authorize?return_to=${encodeURIComponent(returnTo)}`);

  function returnAllowed(returnTo: string): boolean {
    let url: URL;
    try {
      url = new URL(returnTo);
    } catch {
      return false;
    }
    if (options.returnOrigins !== undefined) return options.returnOrigins.includes(url.origin);
    return url.protocol === 'https:' || url.protocol === 'http:';
  }

  const service: MusicAppService = {
    ...sync.service,
    signIn: {
      ...sync.service.signIn,
      async start(input) {
        const answer = await sync.service.signIn.start(input);
        if (!answer.ok) return answer;
        if (!returnAllowed(input.returnTo))
          return { ok: false, error: { code: 'RETURN_NOT_ALLOWED' } };
        return { ok: true, value: { authorizeUrl: authorizeUrl(input.returnTo) } };
      },
      async end() {
        const answer = await sync.service.signIn.end();
        if (answer.ok) profile = null;
        return answer;
      },
    },
    library: {
      async readerPass({ check }) {
        const stop = gate('library.readerPass');
        if (stop !== null) return { ok: false, error: stop };
        if (check !== undefined && (check.length < 1 || check.length > CHECK_TOKEN_MAX_LENGTH))
          return INPUT_REFUSED;
        const refusal = refusalOfCaller();
        if (refusal !== null) return { ok: false, error: refusal };
        const expiresAt = (Math.floor(clock.now() / 1000) + READER_PASS_SECONDS) * 1000;
        const pass = `stand-in-pass-${String((passesGiven += 1)).padStart(6, '0')}`;
        // Signed in, the pass names the Account and the check is not asked for, nor read.
        if (profile !== null) {
          passes.set(pass, { kind: 'account', account: profile.id, expiresAt });
          return { ok: true, value: { pass, expiresAt: new Date(expiresAt) } };
        }
        if (check === undefined)
          return {
            ok: false,
            error:
              readerChecks === null
                ? { code: 'CHECK_NEEDED' }
                : { code: 'CHECK_NEEDED', checks: [...readerChecks] },
          };
        const work = check.startsWith(READER_PROOF_TOKEN_PREFIX);
        // The check giving the service no answer lets the pass through, as the service does; a token
        // of proof of work passes or fails, never "no answer".
        const passed = work
          ? workOffered && (await workPasses(check))
          : check === STAND_IN_CHECK_TOKENS.passed || check === STAND_IN_CHECK_TOKENS.unavailable;
        if (!passed) return { ok: false, error: { code: 'CHECK_FAILED' } };
        passes.set(pass, { kind: 'caller', network, expiresAt, work });
        return { ok: true, value: { pass, expiresAt: new Date(expiresAt) } };
      },
      async readerChallenge() {
        const stop = gate('library.readerChallenge');
        if (stop !== null) return { ok: false, error: stop };
        if (!workOffered) return { ok: false, error: { code: 'WORK_NOT_OFFERED' } };
        const challenge = await newChallenge();
        challenges.set(challenge.signature, { challenge, network, used: false });
        return { ok: true, value: { challenge } };
      },
      async publish(input) {
        const stop = gate('library.publish');
        if (stop !== null) return { ok: false, error: stop };
        const text = heldTextOf(input);
        if (text === null || !confirmed(input) || input.file.size === 0) return INPUT_REFUSED;
        // In the server's order (library/flow.ts, publishWithFile): the file's size, the sign-in,
        // the limit of the day, the original named, the file read as a song, its notes as the
        // library holds them once the file is read, and the text last.
        if (input.file.size > SONG_FILE_MAX_BYTES)
          return { ok: false, error: { code: 'FILE_TOO_LARGE', maxBytes: SONG_FILE_MAX_BYTES } };
        const at = caller();
        if (!at.ok) return at;
        const { me } = at;
        const limited = countPublishing(me.id);
        if (limited !== null) return { ok: false, error: limited };
        if (text.remixOf !== null && shownSong(text.remixOf) === null)
          return { ok: false, error: { code: 'REMIX_NOT_FOUND' } };
        const file = await publishable(input.file);
        if (!file.ok) return file;
        const refusal = publishingRefusal(me.id, file.read.fingerprint, text.remixOf, null);
        if (refusal !== null) return { ok: false, error: refusal };
        const verdict = textVerdict([
          { field: 'title', text: text.title },
          { field: 'artist', text: text.artist },
          { field: 'description', text: text.description },
        ]);
        if (verdict !== null) return { ok: false, error: verdict };
        const now = clock.now();
        const song: HeldSong = {
          ...text,
          id: nextId('song'),
          owner: me.id,
          version: 1,
          state: 'public',
          hiddenFor: null,
          facts: file.facts,
          bytes: file.read.bytes,
          fingerprint: file.read.fingerprint,
          versions: new Map([[1, { fingerprint: file.read.fingerprint, publishedAt: now }]]),
          publishedAt: now,
          updatedAt: now,
          signedInDownloads: new Set(),
          signedOutDownloads: 0,
          byDay: new Map(),
          reviews: new Map(),
        };
        songs.set(song.id, song);
        makePublic(me);
        return {
          ok: true,
          value: {
            song: ownSongOf(song),
            author: { id: me.id, handle: me.handle ?? '' },
            receipt: await receiptOf(song.id, song.version),
          },
        };
      },
      async publishAgain(input) {
        const stop = gate('library.publishAgain');
        if (stop !== null) return { ok: false, error: stop };
        const text = heldTextOf(input);
        if (text === null || !confirmed(input) || input.file?.size === 0) return INPUT_REFUSED;
        // In the server's order (library/flow.ts, publishAgain): a song named as its own original
        // first, then as a first publishing. A file for another App's game is WRONG_GAME; one for
        // this App's game that the song is not of is GAME_CHANGED. The text alone reads neither the
        // notes nor the game, and keeps the file and the version.
        if (text.remixOf === input.id) return { ok: false, error: { code: 'REMIX_OF_ITSELF' } };
        if (input.file !== undefined && input.file.size > SONG_FILE_MAX_BYTES)
          return { ok: false, error: { code: 'FILE_TOO_LARGE', maxBytes: SONG_FILE_MAX_BYTES } };
        const at = caller();
        if (!at.ok) return at;
        const { me } = at;
        const limited = countPublishing(me.id);
        if (limited !== null) return { ok: false, error: limited };
        if (ownSong(me.id, input.id) === null)
          return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        if (text.remixOf !== null && shownSong(text.remixOf) === null)
          return { ok: false, error: { code: 'REMIX_NOT_FOUND' } };
        let read: { readonly read: ReadFile; readonly facts: PublishedFacts } | null = null;
        if (input.file !== undefined) {
          const file = await publishable(input.file);
          if (!file.ok) return file;
          // The song as it is once the file is read: it may have been taken down meanwhile.
          const now = ownSong(me.id, input.id);
          if (now === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
          if (now.facts.game !== file.facts.game)
            return { ok: false, error: { code: 'GAME_CHANGED', game: now.facts.game } };
          const refusal = publishingRefusal(me.id, file.read.fingerprint, text.remixOf, input.id);
          if (refusal !== null) return { ok: false, error: refusal };
          read = file;
        }
        const verdict = textVerdict([
          { field: 'title', text: text.title },
          { field: 'artist', text: text.artist },
          { field: 'description', text: text.description },
        ]);
        if (verdict !== null) return { ok: false, error: verdict };
        // Written as the server's last batch writes it: over the song as it is now, from its
        // version now, so that a take-down meanwhile holds and two at once give two versions.
        const held = ownSong(me.id, input.id);
        if (held === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        if (text.remixOf !== null && shownSong(text.remixOf) === null)
          return { ok: false, error: { code: 'REMIX_NOT_FOUND' } };
        const writtenAt = clock.now();
        const song: HeldSong = {
          ...held,
          ...text,
          version: read === null ? held.version : held.version + 1,
          facts: read?.facts ?? held.facts,
          bytes: read?.read.bytes ?? held.bytes,
          fingerprint: read?.read.fingerprint ?? held.fingerprint,
          // A new file is a new version, with a row of its own; the text alone adds none.
          versions:
            read === null
              ? held.versions
              : new Map([
                  ...held.versions,
                  [
                    held.version + 1,
                    { fingerprint: read.read.fingerprint, publishedAt: writtenAt },
                  ],
                ]),
          updatedAt: writtenAt,
        };
        songs.set(song.id, song);
        // A hidden song published again carries other notes, refused from its author too.
        if (song.state === 'hidden') refuseNotesOf(song);
        return {
          ok: true,
          value: {
            song: ownSongOf(song),
            author: { id: me.id, handle: me.handle ?? '' },
            receipt: await receiptOf(song.id, song.version),
          },
        };
      },
      async takeDown({ id }) {
        const at = signed('library.takeDown');
        if (!at.ok) return at;
        const song = songs.get(id);
        if (song === undefined || song.owner !== at.me.id)
          return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        if (song.state === 'hidden') refuseNotesOf(song);
        songs.delete(id);
        return { ok: true, value: { id } };
      },
      async listOwn() {
        const at = signed('library.listOwn');
        if (!at.ok) return at;
        return {
          ok: true,
          value: {
            author: { id: at.me.id, handle: at.me.handle },
            songs: ownSongs(at.me.id).map(ownSongOf),
          },
        };
      },
      async getOwn({ id }) {
        const at = signed('library.getOwn');
        if (!at.ok) return at;
        const song = songs.get(id);
        if (song === undefined || song.owner !== at.me.id)
          return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        return { ok: true, value: ownSongOf(song) };
      },
      async figures() {
        const at = signed('library.figures');
        if (!at.ok) return at;
        const now = clock.now();
        const days = Array.from({ length: FIGURES_DAYS }, (_, index) =>
          dayOf(now - (FIGURES_DAYS - 1 - index) * DAY_MS)
        );
        return {
          ok: true,
          value: {
            songs: ownSongs(at.me.id).map((song) => ({
              id: song.id,
              title: song.title,
              artist: song.artist,
              game: song.facts.game,
              publishedAt: new Date(song.publishedAt),
              state: song.state,
              hiddenFor: song.hiddenFor,
              downloads: {
                signedIn: song.signedInDownloads.size,
                signedOut: song.signedOutDownloads,
              },
              reviews: summaryOf(song, 1),
              reviewSpread: spreadOf(song),
              remixes: [...songs.values()].filter(
                (remix) => remix.remixOf === song.id && shown(remix)
              ).length,
              downloadsByDay: days.map((day) => ({
                day,
                ...(song.byDay.get(day) ?? { signedIn: 0, signedOut: 0 }),
              })),
            })),
          },
        };
      },
      async countDownload({ id }) {
        const stop = gate('library.countDownload');
        if (stop !== null) return { ok: false, error: stop };
        const refused = refusalOfCaller();
        if (refused !== null) return { ok: false, error: refused };
        const song = shownSong(id);
        if (song === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        if (profile === null) {
          song.signedOutDownloads += 1;
          countDay(song, false);
          return { ok: true, value: { counted: true } };
        }
        if (profile.id === song.owner || song.signedInDownloads.has(profile.id))
          return { ok: true, value: { counted: false } };
        song.signedInDownloads.add(profile.id);
        countDay(song, true);
        return { ok: true, value: { counted: true } };
      },
    },
    reviews: {
      async put(input) {
        const at = signed('reviews.put');
        if (!at.ok) return at;
        const scores = [input.overall, input.accuracy, input.playability];
        if (!scores.every((score) => score === undefined || REVIEW_SCORES.includes(score)))
          return INPUT_REFUSED;
        const song = shownSong(input.songId);
        if (song === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
        if (song.owner === at.me.id) return { ok: false, error: { code: 'REVIEW_OF_OWN_SONG' } };
        const review: HeldReview = {
          overall: input.overall,
          accuracy: input.accuracy ?? null,
          playability: input.playability ?? null,
          updatedAt: clock.now(),
        };
        song.reviews.set(at.me.id, review);
        return {
          ok: true,
          value: { songId: song.id, ...review, updatedAt: new Date(review.updatedAt) },
        };
      },
      async remove({ songId }) {
        const at = signed('reviews.remove');
        if (!at.ok) return at;
        return {
          ok: true,
          value: { removed: songs.get(songId)?.reviews.delete(at.me.id) ?? false },
        };
      },
      async getOwn({ songId }) {
        const at = signed('reviews.getOwn');
        if (!at.ok) return at;
        const held = songs.get(songId)?.reviews.get(at.me.id);
        const review: OwnReview | null =
          held === undefined ? null : { songId, ...held, updatedAt: new Date(held.updatedAt) };
        return { ok: true, value: { review } };
      },
    },
    shares: {
      async create({ songId }) {
        const stop = gate('shares.create');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(songId)) return INPUT_REFUSED;
        const at = caller();
        if (!at.ok) return at;
        const link = sync.shareLinks.share(songId);
        if (link === null) return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        return { ok: true, value: { id: link, songId } };
      },
      async end({ songId }) {
        const stop = gate('shares.end');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(songId)) return INPUT_REFUSED;
        const at = caller();
        if (!at.ok) return at;
        return { ok: true, value: { ended: sync.shareLinks.unshare(songId) } };
      },
    },
    reports: {
      async send(input) {
        const stop = gate('reports.send');
        if (stop !== null) return { ok: false, error: stop };
        const refused = refusalOfCaller();
        if (refused !== null) return { ok: false, error: refused };
        if (input.note !== undefined && plainTextFault(input.note, REPORT_NOTE_MAX) !== null)
          return INPUT_REFUSED;
        if (input.about === 'song') {
          const song = shownSong(input.id);
          if (song === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
          if (input.reason === 'not-made-from-original' && song.remixOf === null)
            return { ok: false, error: { code: 'NOT_A_REMIX' } };
        } else if (input.about === 'share-link') {
          if (!isShareLinkId(input.id)) return INPUT_REFUSED;
          if (sharedNow(input.id) === null) return SHARE_LINK_NOT_FOUND;
        } else if (!authorShown(input.id)) {
          return { ok: false, error: { code: 'AUTHOR_NOT_FOUND' } };
        }
        reports.push(input);
        return { ok: true, value: { received: true } };
      },
    },
    notices: {
      async list() {
        const at = signed('notices.list');
        if (!at.ok) return at;
        const list = [...noticesOf(at.me.id)]
          .sort((a, b) => b.at.getTime() - a.at.getTime() || byId(a, b))
          .slice(0, NOTICES_LIST_MAX);
        return { ok: true, value: { notices: list } };
      },
      async markRead({ id }) {
        const at = signed('notices.markRead');
        if (!at.ok) return at;
        const list = noticesOf(at.me.id);
        const index = list.findIndex((notice) => notice.id === id);
        const notice = list[index];
        if (notice === undefined) return { ok: false, error: { code: 'NOTICE_NOT_FOUND' } };
        list[index] = { ...notice, read: true };
        return { ok: true, value: { id } };
      },
    },
    profile: {
      async get() {
        const at = signed('profile.get');
        if (!at.ok) return at;
        return { ok: true, value: ownProfileOf(at.me) };
      },
      // That one value and nothing else: unlike `update`, it never makes the profile public.
      async setSignsEdits({ signsEdits }) {
        const at = signed('profile.setSignsEdits');
        if (!at.ok) return at;
        at.me.signsEdits = signsEdits;
        return { ok: true, value: ownProfileOf(at.me) };
      },
      async update(input) {
        const stop = gate('profile.update');
        if (stop !== null) return { ok: false, error: stop };
        const change = changeOf(input);
        if (change === null) return INPUT_REFUSED;
        const { handle } = change;
        // As the server (profiles/flow.ts, changeProfile): a reserved handle before the sign-in.
        if (handle !== undefined && handleReserved(handle))
          return { ok: false, error: { code: 'HANDLE_RESERVED' } };
        const at = caller();
        if (!at.ok) return at;
        const { me } = at;
        const newHandle = handle !== undefined && handle !== me.handle ? handle : null;
        if (newHandle !== null) {
          if (handleTaken(newHandle, me.id)) return { ok: false, error: { code: 'HANDLE_TAKEN' } };
          const after = handleChangeAfter(me);
          if (after !== null)
            return {
              ok: false,
              error: { code: 'HANDLE_CHANGED_RECENTLY', changeAfter: new Date(after) },
            };
        }
        const verdict = textVerdict([
          { field: 'name', text: change.name ?? null },
          { field: 'description', text: change.description ?? null },
        ]);
        if (verdict !== null) return { ok: false, error: verdict };
        const now = clock.now();
        if (change.name !== undefined) me.name = change.name;
        if (change.picture !== undefined) me.picture = change.picture;
        if (change.description !== undefined) me.description = change.description;
        if (change.links !== undefined) me.links = change.links;
        if (newHandle !== null) {
          if (me.handle !== null)
            heldHandles.set(me.handle, { by: me.id, until: now + HANDLE_HOLD_DAYS * DAY_MS });
          heldHandles.delete(newHandle);
          me.handle = newHandle;
          me.handleChosenAt = now;
        }
        makePublic(me);
        return { ok: true, value: ownProfileOf(me) };
      },
    },
    public: {
      songs: {
        async list(query) {
          const stop = gate('public.songs.list');
          if (stop !== null) return { ok: false, error: stop };
          if (!GAMES.includes(query.game) || !filtersFit(query)) return INPUT_REFUSED;
          const search = query.search?.trim() ?? null;
          const words = search === null ? [] : searchWords(search);
          const game = query.otherGames === true ? null : query.game;
          const matching = [...songs.values()].filter(
            (song) =>
              shown(song) &&
              keptBy(song, game, words, query) &&
              (query.madeFrom === undefined || song.remixOf === query.madeFrom)
          );
          const page = pageOf(matching, query);
          if (!page.ok) return page;
          return { ok: true, value: { songs: page.songs, next: page.next } };
        },
        async get({ id }) {
          const stop = gate('public.songs.get');
          if (stop !== null) return { ok: false, error: stop };
          const song = shownSong(id);
          if (song === null) return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
          const original = song.remixOf === null ? null : shownSong(song.remixOf);
          const remixes = inOrder(
            [...songs.values()].filter((remix) => remix.remixOf === song.id && shown(remix)),
            'best'
          );
          return {
            ok: true,
            value: {
              song: {
                ...librarySongOf(song),
                description: song.description,
                categories: [...song.categories].sort(),
              },
              reviewSpread: song.reviews.size >= REVIEW_AVERAGE_MIN ? spreadOf(song) : null,
              editedFrom: original === null ? null : librarySongOf(original),
              remixes: {
                songs: remixes.slice(0, REMIXES_SHOWN).map((remix) => librarySongOf(remix.song)),
                count: remixes.length,
              },
            },
          };
        },
        async file(input) {
          const { id, version, pass } = input;
          fileReads.push({ ...input });
          const stop = gate('public.songs.file');
          if (stop !== null) return { ok: false, error: stop };
          if (pass !== undefined && (pass.length < 1 || pass.length > READER_PASS_MAX_LENGTH))
            return INPUT_REFUSED;
          const song = shownSong(id);
          if (song === null || song.version !== version)
            return { ok: false, error: { code: 'PUBLISHED_SONG_NOT_FOUND' } };
          // A pass that ran out, is not one given here or was given to another address is none.
          const held = pass === undefined ? undefined : passes.get(pass);
          const valid =
            held !== undefined &&
            held.expiresAt > clock.now() &&
            (held.kind === 'account' || held.network === network)
              ? held
              : null;
          if (valid?.kind === 'account') {
            const admitted = admit(`account:${valid.account}`, id, listening.account);
            if (!admitted.ok)
              return {
                ok: false,
                error: {
                  code: 'LISTENING_LIMIT_REACHED',
                  signedIn: true,
                  ...admittedRefusal(admitted),
                },
              };
          } else {
            const limit =
              valid === null
                ? listening.callerWithoutPass
                : valid.work
                  ? listening.callerWithWork
                  : listening.caller;
            const admitted = admit(`network:${network}`, id, limit);
            if (!admitted.ok)
              return valid === null
                ? { ok: false, error: { code: 'PASS_NEEDED' } }
                : {
                    ok: false,
                    error: {
                      code: 'LISTENING_LIMIT_REACHED',
                      signedIn: false,
                      ...admittedRefusal(admitted),
                    },
                  };
          }
          const file = new File([song.bytes], `${id}.json.gz`, { type: 'application/gzip' });
          return {
            ok: true,
            value: { id, version, file, receipt: await receiptWithFile(id, version) },
          };
        },
        async receipts({ songs: asked }) {
          const stop = gate('public.songs.receipts');
          if (stop !== null) return { ok: false, error: stop };
          if (asked.length < 1 || asked.length > RECEIPTS_MAX) return INPUT_REFUSED;
          // One for each pair asked, each once, in the order asked: those of songs shown whose
          // version the library keeps something of (reading/flow.ts, readReceipts).
          const receipts: LibraryReceipt[] = [];
          // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one answer's, never shown
          const seen = new Set<string>();
          for (const { id, version } of asked) {
            if (seen.has(`${id}:${version}`)) continue;
            seen.add(`${id}:${version}`);
            const receipt = await receiptOf(id, version);
            if (receipt !== undefined) receipts.push(receipt);
          }
          return { ok: true, value: { receipts } };
        },
        async versions({ ids }) {
          const stop = gate('public.songs.versions');
          if (stop !== null) return { ok: false, error: stop };
          if (ids.length < 1 || ids.length > PUBLISHED_VERSIONS_MAX) return INPUT_REFUSED;
          // Ordered by ID, as the server reads them (reading/queries.ts, versionsOf).
          const found = [...new Set(ids)]
            .flatMap((id) => {
              const song = shownSong(id);
              return song === null ? [] : [{ id, version: song.version }];
            })
            .sort(byId);
          return { ok: true, value: { songs: found } };
        },
      },
      shares: {
        async get({ id }) {
          const stop = gate('public.shares.get');
          if (stop !== null) return { ok: false, error: stop };
          if (!isShareLinkId(id)) return INPUT_REFUSED;
          const now = sharedNow(id);
          if (now === null) return SHARE_LINK_NOT_FOUND;
          // The title is the file's name, checked as a Published Song's title is when the link is
          // read (decision 0047); refused, or not judged, it is none, never the unchecked name.
          const title =
            now.name === null || textVerdict([{ field: 'title', text: now.name }]) !== null
              ? null
              : now.name;
          const read = readSongBytes(now.bytes);
          return {
            ok: true,
            value: {
              id,
              game: read.ok ? read.game : game,
              title,
              version: now.version,
              // The sharer by their public handle, only while their author page is there (public, and
              // not hidden by the owner), as the service's authorOf names them; never by the
              // Account's name.
              author: authorShown(now.account)
                ? { id: now.account, handle: publicAuthorOf(now.account).handle }
                : null,
            },
          };
        },
        async file({ id, version }) {
          const stop = gate('public.shares.file');
          if (stop !== null) return { ok: false, error: stop };
          if (!isShareLinkId(id) || !Number.isSafeInteger(version) || version < 0)
            return INPUT_REFUSED;
          // Only the song's version now is there: one it moved on from is no file of the link's.
          const now = sharedNow(id);
          if (now === null || now.version !== version) return SHARE_LINK_NOT_FOUND;
          const bytes = withoutSharersName(now.bytes, now.account);
          const file = new File([bytes], `${now.song}.json.gz`, { type: 'application/gzip' });
          return { ok: true, value: { id, version, file } };
        },
      },
      authors: {
        async get(input) {
          const stop = gate('public.authors.get');
          if (stop !== null) return { ok: false, error: stop };
          if ((input.game !== undefined && !GAMES.includes(input.game)) || !filtersFit(input))
            return INPUT_REFUSED;
          if (!authorShown(input.id)) return { ok: false, error: { code: 'AUTHOR_NOT_FOUND' } };
          // As the service: of every game when the page names none (reading/rules.ts, authorFilterOf),
          // and the totals of the songs the filters keep.
          const words = input.search === undefined ? [] : searchWords(input.search.trim());
          const game = input.otherGames === true ? null : (input.game ?? null);
          const theirs = [...songs.values()].filter(
            (song) => song.owner === input.id && shown(song) && keptBy(song, game, words, input)
          );
          const page = pageOf(theirs, input);
          if (!page.ok) return page;
          const held = profileOf(input.id);
          return {
            ok: true,
            value: {
              author: {
                ...publicAuthorOf(input.id),
                songs: theirs.length,
                downloads: theirs.reduce(
                  (sum, song) => sum + song.signedInDownloads.size + song.signedOutDownloads,
                  0
                ),
                description: held.description,
                links: held.links,
              },
              songs: page.songs,
              next: page.next,
            },
          };
        },
        async find(input) {
          const stop = gate('public.authors.find');
          if (stop !== null) return { ok: false, error: stop };
          // The handle it has now, while its page is shown (reading/queries.ts, authorOfHandle).
          const handle = input.handle.toLowerCase();
          const found = [...profiles.values()].find(
            (held) => held.handle === handle && authorShown(held.id)
          );
          if (found === undefined) return { ok: false, error: { code: 'AUTHOR_NOT_FOUND' } };
          return { ok: true, value: { id: found.id, handle } };
        },
      },
    },
  };

  /** The owner's action on a song: its new state, and a notice for its author. */
  function ownerActs(
    id: string,
    state: PublishedSongState,
    hiddenFor: SongHidingReason | null,
    notice: (
      song: HeldSong,
      base: { readonly id: string; readonly at: Date; readonly read: false }
    ) => Notice
  ): void {
    const song = changeSong(id, (held) => ({ ...held, state, hiddenFor }));
    if (song === null) return;
    noticesOf(song.owner).push(
      notice(song, { id: nextId('notice'), at: new Date(clock.now()), read: false })
    );
  }

  return {
    ...sync,
    service,
    reports,
    fileReads,
    changeNetwork(options) {
      network += 1;
      if (options?.withoutPassUsed !== true) return;
      const now = clock.now();
      const songs = new Map<string, number>();
      for (let n = 0; n < listening.callerWithoutPass.day; n++)
        songs.set(`opened-elsewhere-${n}`, now - HOUR_MS - 1);
      opened.set(`network:${network}`, { day: new Date(now).toISOString().slice(0, 10), songs });
    },
    signInAs(next) {
      sync.signInAs(next);
      profile = next;
      lastProfile = next.id;
      profileOf(next.id).accountName = next.displayName;
      sync.refuseAccount(refusals.get(next.id) ?? null);
    },
    endSignIn() {
      sync.endSignIn();
      profile = null;
    },
    setOffline(next) {
      sync.setOffline(next);
      offline = next;
    },
    limitFor(seconds) {
      sync.limitFor(seconds);
      limitedUntil = clock.now() + seconds * 1000;
    },
    limitCall(call, seconds) {
      sync.limitCall(call, seconds);
      callsLimitedUntil.set(call, clock.now() + seconds * 1000);
    },
    checkAccountName(profileId, shown) {
      const held = profileOf(profileId);
      const name = held.accountName;
      held.accountNameChecked =
        name === null
          ? null
          : { name, shown: shown && ownNameFault(name, PROFILE_NAME_MAX) === null };
    },
    refuseAccount(reason, profileId = profile?.id ?? lastProfile) {
      if (reason === null) refusals.delete(profileId);
      else refusals.set(profileId, reason);
      if (profileId === (profile?.id ?? lastProfile)) sync.refuseAccount(reason);
    },
    refuseText(text) {
      refusedText = text;
    },
    setTextCheck(answers) {
      textCheckAnswers = answers;
    },
    endShareLink: (id) => sync.shareLinks.end(id),
    hideSong(id, reason) {
      const song = songs.get(id);
      if (song !== undefined) refuseNotesOf(song);
      ownerActs(id, 'hidden', reason, (song, base) => ({
        ...base,
        kind: 'song-hidden',
        song: { id: song.id, title: song.title },
        reason,
      }));
    },
    restoreSong(id, reason) {
      // Restored, every set of notes it carried while hidden is free again.
      const owner = songs.get(id)?.owner;
      if (owner !== undefined)
        refusedNotes.set(
          owner,
          (refusedNotes.get(owner) ?? []).filter((notes) => notes.song !== id)
        );
      ownerActs(id, 'public', null, (song, base) => ({
        ...base,
        kind: 'song-restored',
        song: { id: song.id, title: song.title },
        reason,
      }));
    },
    hideProfile(id, reason, statement) {
      profileOf(id).hiddenFor = reason;
      noticesOf(id).push({
        kind: 'profile-hidden',
        id: nextId('notice'),
        at: new Date(clock.now()),
        read: false,
        reason,
        ...(statement === undefined ? {} : { statement }),
      });
    },
    restoreProfile(id, reason) {
      profileOf(id).hiddenFor = null;
      noticesOf(id).push({
        kind: 'profile-restored',
        id: nextId('notice'),
        at: new Date(clock.now()),
        read: false,
        reason,
      });
    },
    addAuthor(next, handle, more = {}) {
      const held = profileOf(next.id);
      held.accountName = next.displayName;
      held.handle = handle;
      held.generatedHandle ??= generatedHandle();
      held.public = true;
      held.name = more.name ?? null;
      held.picture = more.picture ?? null;
      held.description = more.description ?? null;
      held.links = more.links ?? [];
    },
    async addSong(seed) {
      const got = await readFile(seed.file);
      if (!got.ok) throw new Error(`not a song to add: ${got.error.code}`);
      const { facts } = got.read;
      if (facts === null) throw new Error('a chart is not a song to add');
      const at = seed.publishedAt ?? clock.now();
      const song: HeldSong = {
        id: nextId('song'),
        owner: seed.author,
        version: 1,
        state: 'public',
        hiddenFor: null,
        title: seed.title,
        artist: seed.artist ?? null,
        description: seed.description ?? null,
        categories: seed.categories ?? [],
        remixOf: seed.remixOf ?? null,
        facts,
        bytes: got.read.bytes,
        fingerprint: got.read.fingerprint,
        versions: new Map([[1, { fingerprint: got.read.fingerprint, publishedAt: at }]]),
        publishedAt: at,
        updatedAt: at,
        signedInDownloads: new Set(),
        signedOutDownloads: 0,
        byDay: new Map(),
        reviews: new Map(),
      };
      songs.set(song.id, song);
      makePublic(profileOf(seed.author));
      // Signed as the song is added, as a publishing signs one, so that its file has it at hand.
      await receiptOf(song.id, song.version);
      return song.id;
    },
    addReview(songId, profileId, scores) {
      songs.get(songId)?.reviews.set(profileId, {
        overall: scores.overall,
        accuracy: scores.accuracy ?? null,
        playability: scores.playability ?? null,
        updatedAt: clock.now(),
      });
    },
    addDownloads(songId, signedIn, signedOut, at) {
      const song = songs.get(songId);
      if (song === undefined) return;
      const added = signedIn.filter((id) => !song.signedInDownloads.has(id)).length;
      for (const id of signedIn) song.signedInDownloads.add(id);
      song.signedOutDownloads += signedOut;
      if (at === undefined) return;
      const day = dayOf(at);
      const counts = song.byDay.get(day) ?? { signedIn: 0, signedOut: 0 };
      song.byDay.set(day, {
        signedIn: counts.signedIn + added,
        signedOut: counts.signedOut + signedOut,
      });
    },
  };
}
