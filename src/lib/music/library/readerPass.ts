/**
 * The Reader Pass [0042], kept in memory only: every read of a Published Song's file carries it, so
 * that the music service counts the songs its reader opens under their Listening Limit. Signed in,
 * `library.readerPass` gives one for the Account with no check; signed out it answers CHECK_NEEDED,
 * with the checks it takes in the order to try them, the check runs (Turnstile, or proof of work
 * where Turnstile cannot load [0046], on the library's pages: ./readerCheck.ts) and the pass is asked
 * for again with its token, at once, since a token is for one use and lasts five minutes. A token of
 * proof of work that fails (its challenge was given to another network, as a phone moving between
 * Wi-Fi and mobile data meets) is worked out once more on a new challenge, once.
 *
 * A pass is renewed with less than five minutes left, and on PASS_NEEDED from a read (one that ran
 * out, or was given to another network address, as a phone moving between Wi-Fi and mobile data
 * meets): a new pass, and that read once more, once. A renewal that fails leaves the pass in use
 * until it runs out. It is dropped whenever who is signed in changes. A signed-in pass names the
 * Account and is never stored; a pass that took a check, which names nobody, is kept for the tab's
 * life (PassStore, in sessionStorage: forgotten as the tab closes, as the privacy page says), so that
 * a page loaded again in the tab, within the pass's hour, runs no check and asks the service's Worker
 * for no pass. It is used only while the App knows nobody is signed in. A pass that comes for
 * whoever was signed in before the change is never used, nor a refusal said for them: the read asks again for who is signed in now. A file that came is answered all the same: it is anyone's, and was counted. With no pass to be had (no check to
 * run, as no library page open; one that could not load, as Turnstile in mainland China; or one that
 * did not pass) a read goes with none, which the service still answers for the songs this reader
 * opened today and a few more a day: signing in is offered only when that read is refused. A check
 * that hangs instead of failing is given CHECK_BUDGET_MS by the keeper. If the keeper's timer
 * expires, the check is not run again until who is signed in changes or the page loads again. The
 * refusals that are left are said by a question that offers signing in (./listeningPrompts.ts).
 *
 * Only the browser reads files: the pages rendered on the server never do, and nothing here runs
 * there.
 */
import type {
  LibraryFileInput,
  MusicError,
  PublishedFile,
  ReaderCheck,
  ReaderPass,
} from '../contract';
import type { Answer, MusicAppService } from '../service';
import { music } from '../switch.svelte';
import { APP_NAME } from '$core/legacyConfig';

/** A pass with less left than this is renewed before it is used. */
export const RENEW_BEFORE_MS = 5 * 60 * 1000;

/**
 * How long a listen waits for the check before it reads with no pass, as the check counts as one that
 * cannot run here: Turnstile's script can hang rather than fail. A check that shows the person
 * something to answer (CheckWatch.asking) has the time a person takes instead. The work has its
 * own deadline (CheckWatch.extend).
 */
export const CHECK_BUDGET_MS = 5_000;

/**
 * What the check gives: a token for one use, or nothing, when it cannot run here. A token of proof
 * of work says so (`by`), since one that fails is worked out again on a new challenge.
 */
export type CheckRun =
  | { readonly kind: 'token'; readonly token: string; readonly by?: ReaderCheck }
  | { readonly kind: 'unavailable' };

/** What a run of the check is told by the keeper, and tells it. */
export interface CheckWatch {
  /** The service the pass is asked of, which a check of proof of work asks for its challenge. */
  readonly service: MusicAppService;
  /**
   * The checks the service takes, in the order to try them, as CHECK_NEEDED named them; null when it
   * named none, as a service from before proof of work [0046].
   */
  readonly checks: readonly ReaderCheck[] | null;
  /** Says that the check shows the person something to answer (a checkbox): its budget ends there. */
  readonly asking: () => void;
  /**
   * Gives the next check `ms` from now in place of what was left of its budget, or clears the
   * keeper's timer when that check has its own deadline.
   */
  readonly extend: (ms: number | null) => void;
  /** Aborted when the budget ran out: the check stops, since its answer is no longer waited for. */
  readonly signal: AbortSignal;
}

/** The check that lets a reader with no sign-in have a pass. */
export interface HumanCheck {
  run(watch: CheckWatch): Promise<CheckRun>;
}

/** A pass to read with, or none: the read goes with none. */
export type PassOutcome =
  | { readonly kind: 'pass'; readonly pass: string }
  | { readonly kind: 'none' };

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
  'PUBLISHED_SONG_NOT_FOUND' | 'PASS_NEEDED' | 'LISTENING_LIMIT_REACHED'
>;

/** Where a pass that took a check is kept for the tab's life, and read back by a page loaded again. */
export interface PassStore {
  read(): ReaderPass | null;
  write(pass: ReaderPass | null): void;
}

export interface PassKeeperPlace {
  readonly now: () => number;
  /** Who is signed in, as a number that changes with every change of it: a pass is for one. */
  readonly session: () => number;
  /**
   * The pass kept for the tab's life, and whether the App knows nobody is signed in now, the only
   * time a pass kept there is used. Neither: kept in memory only.
   */
  readonly store?: PassStore;
  readonly signedOut?: () => boolean;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The pass kept in `storage` under `key` for the tab's life (sessionStorage, which the browser
 * forgets as the tab closes). With no storage, or one that refuses, nothing is kept.
 */
export function tabPassStore(
  key: string,
  storage: () => Storage | null = () =>
    typeof sessionStorage === 'undefined' ? null : sessionStorage
): PassStore {
  return {
    read() {
      try {
        const value: unknown = JSON.parse(storage()?.getItem(key) ?? 'null');
        if (!isRecord(value) || typeof value['pass'] !== 'string') return null;
        const expiresAt = value['expiresAt'];
        if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
        return { pass: value['pass'], expiresAt: new Date(expiresAt) };
      } catch {
        return null;
      }
    },
    write(pass) {
      try {
        if (pass === null) storage()?.removeItem(key);
        else
          storage()?.setItem(
            key,
            JSON.stringify({ pass: pass.pass, expiresAt: pass.expiresAt.getTime() })
          );
      } catch {
        // No storage here: the pass is kept in memory only.
      }
    },
  };
}

const NO_ANSWER = { ok: false, error: { code: 'NO_ANSWER' } } as const;
/** How many reads of a file one readFile makes at most as who is signed in changes during them. */
const READS_FOR_SESSIONS = 3;
/** How long before it runs out a pass is no longer sent: the read would reach the service after. */
const LAST_USE_MS = 10_000;
const NONE: PassOutcome = { kind: 'none' };
const UNAVAILABLE: CheckRun = { kind: 'unavailable' };

export class ReaderPassKeeper {
  #held: Held | null = null;
  #asking: {
    readonly service: MusicAppService;
    readonly session: number;
    readonly outcome: Promise<PassOutcome>;
  } | null = null;
  /** Who was signed in when the check ran out of its budget: it is not run again for them. */
  #checkGone: number | null = null;
  readonly #place: PassKeeperPlace;

  constructor(place: PassKeeperPlace) {
    this.#place = place;
  }

  /** The pass kept for this service and who is signed in, while it is not due for renewal; null otherwise. */
  kept(service: MusicAppService): string | null {
    return this.#heldFor(service, RENEW_BEFORE_MS);
  }

  /** The pass kept for this service and who is signed in, with more than `left` milliseconds left. */
  #heldFor(service: MusicAppService, left: number): string | null {
    this.#restore(service);
    const held = this.#held;
    if (held === null || held.service !== service || held.session !== this.#place.session())
      return null;
    if (held.pass.expiresAt.getTime() - this.#place.now() <= left) return null;
    return held.pass.pass;
  }

  /**
   * The pass this tab kept, held again by a page loaded again, while the App knows nobody is signed
   * in; only when no pass is held for who is signed in now.
   */
  #restore(service: MusicAppService): void {
    const { store, signedOut } = this.#place;
    if (store === undefined || signedOut?.() !== true) return;
    const held = this.#held;
    const session = this.#place.session();
    if (held !== null && held.session === session) return;
    const pass = store.read();
    if (pass !== null) this.#held = { service, session, pass };
  }

  /** Forgets the pass held, and the one kept for the tab's life, refused or no one's now. */
  #forget(): void {
    this.#held = null;
    this.#place.store?.write(null);
  }

  /** With no new pass: the one kept, due for renewal but still good, or none. */
  #lasting(service: MusicAppService): PassOutcome {
    const pass = this.#heldFor(service, LAST_USE_MS);
    return pass === null ? NONE : { kind: 'pass', pass };
  }

  /**
   * Forgets the pass, any asking for one under way, and a check that ran out of time: who is signed in
   * changed, or it was refused.
   */
  drop(): void {
    this.#forget();
    this.#asking = null;
    this.#checkGone = null;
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

  /** Asks for a pass ahead of the first read, as a page shows a song the person could play. */
  prepare(service: MusicAppService): void {
    void this.passFor(service);
  }

  async #ask(service: MusicAppService, session: number): Promise<PassOutcome> {
    let answer = await askPass(service, {});
    // A pass given only after a check names nobody, and is the one kept for the tab's life.
    const checked = !answer.ok && answer.error.code === 'CHECK_NEEDED';
    if (!answer.ok && answer.error.code === 'CHECK_NEEDED') {
      const checks = checksOf(answer.error.checks);
      let check = this.#place.check();
      if (check === null || this.#checkGone === session) return this.#lasting(service);
      let run = await this.#run(check, { session, service, checks });
      // The page whose check it was closed while it ran (the person went on to another page, its
      // checkbox unanswered): the check of the page open now runs in its place, once.
      const next = this.#place.check();
      if (
        run.kind === 'unavailable' &&
        next !== null &&
        next !== check &&
        this.#checkGone !== session
      ) {
        check = next;
        run = await this.#run(check, { session, service, checks });
      }
      if (run.kind === 'unavailable') return this.#lasting(service);
      answer = await askPass(service, { check: run.token });
      // Proof of work whose token failed, as one sent from another network than its challenge was
      // given to: one new challenge, worked out once more, once.
      if (
        !answer.ok &&
        answer.error.code === 'CHECK_FAILED' &&
        run.by === 'work' &&
        session === this.#place.session() &&
        this.#checkGone !== session
      ) {
        const again = await this.#run(check, { session, service, checks: ['work'] });
        if (again.kind === 'token') answer = await askPass(service, { check: again.token });
      }
    }
    // A pass for whoever was signed in before is no one's now.
    if (session !== this.#place.session()) return NONE;
    if (!answer.ok) return this.#lasting(service);
    this.#held = { service, session, pass: answer.value };
    this.#place.store?.write(checked ? answer.value : null);
    return { kind: 'pass', pass: answer.value.pass };
  }

  /**
   * Runs the check within CHECK_BUDGET_MS, unless it asks the person something or sets its own
   * deadline. One that runs out of the keeper's budget is stopped, answers nothing, and is not
   * run again for who is signed in now.
   */
  #run(
    check: HumanCheck,
    asked: {
      readonly session: number;
      readonly service: MusicAppService;
      readonly checks: readonly ReaderCheck[] | null;
    }
  ): Promise<CheckRun> {
    const stop = new AbortController();
    return new Promise<CheckRun>((resolve) => {
      let settled = false;
      const ranOut = () => {
        if (settled) return;
        console.warn('library: the check took too long, and is not waited for again');
        this.#checkGone = asked.session;
        stop.abort();
        done(UNAVAILABLE);
      };
      let budget: ReturnType<typeof setTimeout> | undefined = setTimeout(ranOut, CHECK_BUDGET_MS);
      const done = (run: CheckRun) => {
        if (settled) return;
        settled = true;
        clearTimeout(budget);
        resolve(run);
      };
      const watch: CheckWatch = {
        service: asked.service,
        checks: asked.checks,
        asking: () => clearTimeout(budget),
        extend: (ms) => {
          if (settled) return;
          clearTimeout(budget);
          budget = ms === null ? undefined : setTimeout(ranOut, ms);
        },
        signal: stop.signal,
      };
      const failed = (error: unknown) => {
        console.warn('library: the check did not run', error);
        done(UNAVAILABLE);
      };
      try {
        check.run(watch).then(done, failed);
      } catch (error) {
        failed(error);
      }
    });
  }

  /**
   * Reads a song's file with the pass, or with none when none is to be had: on PASS_NEEDED to a read
   * with a pass, a new pass and the read once more, once. A refusal left after it is said
   * (PassKeeperPlace.say), and answered as it came.
   *
   * When who is signed in changes during the read, a pass asked for whoever was before is not
   * sent (the read waits for one for who is now), nor a refusal for them said: the read is asked
   * again for who is now, up to READS_FOR_SESSIONS times in all. A file that came is answered
   * whatever the session is now: it is the Published Song's, the same for anyone, and the service
   * has counted it already under the Listening Limit. Whose copy of it is kept is the caller's to
   * decide, by who was signed in as it asked (LibraryKeeper.keepFile, ./kept.ts).
   */
  async readFile(
    service: MusicAppService,
    song: Pick<LibraryFileInput, 'id' | 'version'>
  ): Promise<FileReadAnswer> {
    for (let reads = 1; ; reads++) {
      const session = this.#place.session();
      const answer = await this.#readFor(service, song, session);
      if (answer?.ok) return answer;
      if (answer !== null && session === this.#place.session()) {
        if (isListeningRefusal(answer.error)) this.#place.say(answer.error);
        return answer;
      }
      // A refusal for whoever was signed in before is not said to who is now: asked again for them.
      if (reads >= READS_FOR_SESSIONS) return NO_ANSWER;
    }
  }

  /**
   * One read of the file for the session `session`: null when the session changed before the read
   * was sent (nothing was read), or between a refusal and the read once more it would take.
   */
  async #readFor(
    service: MusicAppService,
    song: Pick<LibraryFileInput, 'id' | 'version'>,
    session: number
  ): Promise<FileReadAnswer | null> {
    let outcome = await this.passFor(service);
    if (session !== this.#place.session()) return null;
    let answer = await this.#read(service, song, outcome);
    // The service takes a pass it refuses as none: with no new pass, the read would meet the same answer.
    if (!answer.ok && answer.error.code === 'PASS_NEEDED' && outcome.kind === 'pass') {
      if (this.#held?.pass.pass === outcome.pass) this.#forget();
      outcome = await this.passFor(service);
      if (session !== this.#place.session()) return null;
      if (outcome.kind === 'pass') answer = await this.#read(service, song, outcome);
    }
    return answer;
  }

  async #read(
    service: MusicAppService,
    song: Pick<LibraryFileInput, 'id' | 'version'>,
    outcome: PassOutcome
  ): Promise<FileReadAnswer> {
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

/**
 * The checks CHECK_NEEDED named, each once, in their order; null when it named none, and the check's
 * own order is followed.
 */
function checksOf(named: readonly ReaderCheck[] | undefined): readonly ReaderCheck[] | null {
  if (named === undefined) return null;
  const once = named.filter((check, at) => named.indexOf(check) === at);
  return once.length === 0 ? null : once;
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
  store: tabPassStore(`${APP_NAME}_reader_pass`),
  signedOut: () => music.sessionRead && !music.signedIn,
  check: () => checks.at(-1) ?? null,
  say: sayRefusal,
});
