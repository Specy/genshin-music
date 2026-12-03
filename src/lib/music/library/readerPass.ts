/**
 * The Reader Pass [0042], kept in memory only: every read of a Published Song's file carries it, so
 * that the music service counts the songs its reader opens under their Listening Limit. Signed in,
 * `library.readerPass` gives one for the Account with no check; signed out it answers CHECK_NEEDED,
 * the check runs (Turnstile, on the library's pages: ./readerCheck.ts) and the pass is asked for
 * again with its token, at once, since a token is for one use and lasts five minutes.
 *
 * A pass is renewed with less than five minutes left, and on PASS_NEEDED from a read (one that ran
 * out, or was given to another network address, as a phone moving between Wi-Fi and mobile data
 * meets): a new pass, and that read once more, once. It is dropped whenever who is signed in changes,
 * and never stored, since a signed-in pass names the Account. With no check to run (one that could
 * not load, as Turnstile in mainland China, or no library page open) a read goes with no pass, which
 * the service lets through for a few songs a day. The refusals that are left are said by a question
 * that offers signing in (./listeningPrompts.ts).
 *
 * Only the browser reads files: the pages rendered on the server never do, and nothing here runs
 * there.
 */
import type { LibraryFileInput, MusicError, PublishedFile, ReaderPass } from '../contract';
import type { Answer, MusicAppService } from '../service';
import { music } from '../switch.svelte';

/** A pass with less left than this is renewed before it is used. */
export const RENEW_BEFORE_MS = 5 * 60 * 1000;

/** What the check gives: a token for one use, or nothing, when it cannot run here. */
export type CheckRun =
  { readonly kind: 'token'; readonly token: string } | { readonly kind: 'unavailable' };

/** The check that lets a reader with no sign-in have a pass. */
export interface HumanCheck {
  run(): Promise<CheckRun>;
}

/** A pass to read with, none (read with none), or the check refused: signing in is offered. */
export type PassOutcome =
  | { readonly kind: 'pass'; readonly pass: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'check-failed' };

/** The refusals of the Listening Limit, which a question says. */
export type ListeningRefusal = Extract<
  MusicError,
  { readonly code: 'PASS_NEEDED' | 'LISTENING_LIMIT_REACHED' | 'CHECK_FAILED' }
>;

export function isListeningRefusal(error: MusicError | null): error is ListeningRefusal {
  return (
    error !== null &&
    (error.code === 'PASS_NEEDED' ||
      error.code === 'LISTENING_LIMIT_REACHED' ||
      error.code === 'CHECK_FAILED')
  );
}

/** A read of a song's file, as the keeper answers it. */
export type FileReadAnswer = Answer<
  PublishedFile,
  'PUBLISHED_SONG_NOT_FOUND' | 'PASS_NEEDED' | 'LISTENING_LIMIT_REACHED' | 'CHECK_FAILED'
>;

export interface PassKeeperPlace {
  readonly now: () => number;
  /** Who is signed in, as a number that changes with every change of it: a pass is for one. */
  readonly session: () => number;
  /** The check of the library page open now; null where none is. */
  readonly check: () => HumanCheck | null;
  /** Says a refusal that is left after the pass and the read once more. */
  readonly say: (refusal: ListeningRefusal) => void;
}

interface Held {
  readonly service: MusicAppService;
  readonly session: number;
  readonly pass: ReaderPass;
}

const NO_ANSWER = { ok: false, error: { code: 'NO_ANSWER' } } as const;

export class ReaderPassKeeper {
  #held: Held | null = null;
  #asking: {
    readonly service: MusicAppService;
    readonly session: number;
    readonly outcome: Promise<PassOutcome>;
  } | null = null;
  readonly #place: PassKeeperPlace;

  constructor(place: PassKeeperPlace) {
    this.#place = place;
  }

  /** The pass kept for this service and who is signed in, while it has time left; null otherwise. */
  kept(service: MusicAppService): string | null {
    const held = this.#held;
    if (held === null || held.service !== service || held.session !== this.#place.session())
      return null;
    if (held.pass.expiresAt.getTime() - this.#place.now() < RENEW_BEFORE_MS) return null;
    return held.pass.pass;
  }

  /** Forgets the pass, and any asking for one under way: who is signed in changed, or it was refused. */
  drop(): void {
    this.#held = null;
    this.#asking = null;
  }

  /** A pass to read with: the one kept, the one being asked for, or a new one. */
  passFor(service: MusicAppService): Promise<PassOutcome> {
    const kept = this.kept(service);
    if (kept !== null) return Promise.resolve({ kind: 'pass', pass: kept });
    const session = this.#place.session();
    const asking = this.#asking;
    if (asking !== null && asking.service === service && asking.session === session)
      return asking.outcome;
    const outcome = this.#ask(service, session).finally(() => {
      if (this.#asking?.outcome === outcome) this.#asking = null;
    });
    this.#asking = { service, session, outcome };
    return outcome;
  }

  /** Asks for a pass ahead of the first read, as a library page opens. */
  prepare(service: MusicAppService): void {
    void this.passFor(service);
  }

  async #ask(service: MusicAppService, session: number): Promise<PassOutcome> {
    let answer = await askPass(service, {});
    if (!answer.ok && answer.error.code === 'CHECK_NEEDED') {
      const check = this.#place.check();
      let run: CheckRun = { kind: 'unavailable' };
      try {
        if (check !== null) run = await check.run();
      } catch (error) {
        console.warn('library: the check did not run', error);
      }
      if (run.kind === 'unavailable') return { kind: 'none' };
      answer = await askPass(service, { check: run.token });
    }
    if (answer.ok) {
      if (session === this.#place.session()) this.#held = { service, session, pass: answer.value };
      return { kind: 'pass', pass: answer.value.pass };
    }
    if (answer.error.code === 'CHECK_FAILED') return { kind: 'check-failed' };
    return { kind: 'none' };
  }

  /**
   * Reads a song's file with the pass: on PASS_NEEDED, a new pass and the read once more, once. A
   * refusal left after it is said (PassKeeperPlace.say), and answered as it came.
   */
  async readFile(
    service: MusicAppService,
    song: Pick<LibraryFileInput, 'id' | 'version'>
  ): Promise<FileReadAnswer> {
    let outcome = await this.passFor(service);
    let answer = await this.#read(service, song, outcome);
    if (!answer.ok && answer.error.code === 'PASS_NEEDED') {
      if (outcome.kind === 'pass' && this.#held?.pass.pass === outcome.pass) this.#held = null;
      outcome = await this.passFor(service);
      // With no pass to be had, reading again would meet the same answer.
      if (outcome.kind !== 'none') answer = await this.#read(service, song, outcome);
    }
    if (!answer.ok && isListeningRefusal(answer.error)) this.#place.say(answer.error);
    return answer;
  }

  async #read(
    service: MusicAppService,
    song: Pick<LibraryFileInput, 'id' | 'version'>,
    outcome: PassOutcome
  ): Promise<FileReadAnswer> {
    if (outcome.kind === 'check-failed') return { ok: false, error: { code: 'CHECK_FAILED' } };
    const input: LibraryFileInput =
      outcome.kind === 'pass'
        ? { id: song.id, version: song.version, pass: outcome.pass }
        : { id: song.id, version: song.version };
    try {
      return await service.public.songs.file(input);
    } catch (error) {
      console.warn('library: the file did not come', error);
      return NO_ANSWER;
    }
  }
}

async function askPass(
  service: MusicAppService,
  input: { readonly check?: string }
): ReturnType<MusicAppService['library']['readerPass']> {
  try {
    return await service.library.readerPass(input);
  } catch (error) {
    console.warn('library: no Reader Pass came', error);
    return NO_ANSWER;
  }
}

/** The checks the library pages open register, the last opened first. */
const checks: HumanCheck[] = [];

/** The check of a library page while it is open: answers what takes it away again. */
export function useReaderCheck(check: HumanCheck): () => void {
  checks.push(check);
  return () => {
    const at = checks.lastIndexOf(check);
    if (at >= 0) checks.splice(at, 1);
  };
}

/** The said refusal's question, loaded the first time one is said. */
function sayRefusal(refusal: ListeningRefusal): void {
  void import('./listeningPrompts')
    .then(({ sayListeningRefusal }) => sayListeningRefusal(refusal))
    .catch((error: unknown) => console.error('library: the question was not asked', error));
}

/** The App's keeper, for the person signed in on this device as the switch says. */
export const readerPasses = new ReaderPassKeeper({
  now: () => Date.now(),
  session: () => music.session,
  check: () => checks.at(-1) ?? null,
  say: sayRefusal,
});
