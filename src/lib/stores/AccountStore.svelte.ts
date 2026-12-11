/**
 * Who is signed in to this App, for the pages to read, and the actions they call. The session
 * itself is the sync engine's (its memory is shared by every tab), so the state is read from
 * SyncStore; this store adds the person's music profile, their notices, and what the last return
 * from the accounts site said. The switch (src/lib/music/switch.svelte.ts) starts it.
 *
 * The profile and the notices are read as the App starts, and held in this tab's memory alone: the
 * account's pages read them again once what the tab holds is ACCOUNT_PAGE_FRESH_MS old, loads asked
 * together share one read, and "Try again" reads them at once. An answer that names another
 * Account's profile than the one sync says is signed in is not shown: who is signed in is asked
 * again. Who is signed in is asked of the service at every start of a device signed in
 * (SyncEngine.start; one known signed out asks only once a day, or at a sign-in's return): sync's
 * calls name no Account, so that check is what notices another Account signed in in the meantime,
 * as in the other game's App, before anything is read or sent for the wrong one.
 */
import type { SignOutOutcome, SyncEngine, SyncState } from '$lib/sync/engine';
import type { MusicProfile, ProfileId, RefusalReason } from '$lib/sync/service';
import type {
  MusicError,
  Notice,
  OwnProfile,
  ProfileChange,
  SignInReturn,
} from '$lib/music/contract';
import type { MusicAppService } from '$lib/music/service';
import { returnAddress } from '$lib/music/signInReturn';
import { rememberEditor } from '$core/Services/editorIdentity';
import { emit, eventWord } from '$lib/telemetry';
import { library } from '$core/Services/library';
import { syncStore } from './SyncStore.svelte';

export type AccountState =
  /** `ended`: the sign-in ended on the service's side, and the person did not sign out. */
  | { readonly kind: 'signed-out'; readonly ended: boolean }
  | { readonly kind: 'signed-in'; readonly profile: MusicProfile }
  | { readonly kind: 'refused'; readonly profile: MusicProfile; readonly reason: RefusalReason };

/** What the store reads of sync: SyncStore, or an engine of the tests' own. */
export interface SyncHandle {
  readonly state: SyncState;
  readonly engine: SyncEngine | null;
  /**
   * The engine once sync has started (SyncStore's): sync waits for the songs' storage, and a
   * sign-in asked before waits for it. Null when sync cannot start (stopped, or storage failed or
   * newer): the sign-in is refused. Without it, a sign-in goes on with no engine.
   */
  readonly whenStarted?: () => Promise<SyncEngine | null>;
}

/** What a change of the person's profile answers. */
export type ProfileUpdate = Awaited<ReturnType<MusicAppService['profile']['update']>>;
/** What turning the Last Editor on or off answers. */
export type SignsEditsAnswer = Awaited<ReturnType<MusicAppService['profile']['setSignsEdits']>>;

export type SignInRefusal = Extract<
  MusicError,
  { readonly code: 'RETURN_NOT_ALLOWED' | 'RATE_LIMITED' | 'INPUT_REFUSED' | 'NO_ANSWER' }
>;

/** How old the profile and notices this tab holds may be for the account's pages, which read them again past it. */
export const ACCOUNT_PAGE_FRESH_MS = 60_000;

/** What was read for one Account from one service, while the store runs: it is theirs alone. */
interface Loaded {
  readonly service: MusicAppService;
  readonly account: ProfileId;
  readonly run: number;
  /** When the read of it from the service set out (Date.now). */
  readonly at: number;
  readonly ownProfile: OwnProfile | null;
  readonly notices: readonly Notice[];
}

/** Whether an address is a web page's, http or https. */
function isWebAddress(address: string): boolean {
  try {
    const { protocol } = new URL(address);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

export class AccountStore {
  /** What the return from the accounts site said when the App opened, for a page to say once. */
  signInReturn: SignInReturn | null = $state.raw(null);
  /** True while a first sign-in returning to /account is redirecting to /account/profile. */
  redirectingToProfile = $state(false);
  /**
   * The same return, for the part of the App that started that sign-in with a mark of its own
   * (signInReturn.ts): taken once, by that mark only.
   */
  private markedReturn: { readonly mark: string; readonly said: SignInReturn } | null = null;
  private service: MusicAppService | null = $state.raw(null);
  /** The read of the service under way, which a load asked meanwhile waits for. */
  private reading: {
    readonly run: number;
    readonly account: ProfileId;
    readonly done: Promise<void>;
  } | null = null;
  /** Counts the starts and stops, so that an answer that comes back after one is dropped. */
  private run = $state.raw(0);
  private loaded: Loaded | null = $state.raw(null);
  /**
   * The notices marked read while the store runs: a read of the notices that set out before the
   * mark came back keeps them read.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read only when `loaded` is set, which is the state shown
  private readonly markedRead = new Set<string>();
  /**
   * Counts the changes of the profile the service answered: a read that set out before one came
   * back keeps the profile that change answered, which is newer than what the read found.
   */
  private profileChanges = 0;
  private readonly sync: SyncHandle;
  private readonly navigate: (url: string) => void;
  private readonly now: () => number;

  constructor(
    sync: SyncHandle,
    navigate: (url: string) => void = (url) => window.location.assign(url),
    now: () => number = () => Date.now()
  ) {
    this.sync = sync;
    this.navigate = navigate;
    this.now = now;
  }

  get state(): AccountState {
    const { session } = this.sync.state;
    switch (session.kind) {
      case 'signed-out':
        return { kind: 'signed-out', ended: false };
      case 'ended':
        return { kind: 'signed-out', ended: true };
      case 'signed-in':
        return { kind: 'signed-in', profile: session.profile };
      case 'refused':
        return { kind: 'refused', profile: session.profile, reason: session.reason };
    }
  }

  /** The person's own music profile, as last read; null while signed out or not read yet. */
  get ownProfile(): OwnProfile | null {
    return this.current()?.ownProfile ?? null;
  }

  /** The person's notices, read or not, the newest first, as last read. */
  get notices(): readonly Notice[] {
    return this.current()?.notices ?? [];
  }

  get unreadNotices(): number {
    return this.notices.filter((notice) => !notice.read).length;
  }

  /**
   * Takes the service to call, and what the address the App opened at says of a return, with the
   * mark of the sign-in it returns from, if that sign-in was started with one.
   */
  start = (
    service: MusicAppService,
    signInReturn: SignInReturn | null,
    mark: string | null = null
  ) => {
    this.run += 1;
    this.service = service;
    this.reading = null;
    this.signInReturn = signInReturn;
    this.redirectingToProfile = false;
    this.markedReturn =
      signInReturn !== null && mark !== null ? { mark, said: signInReturn } : null;
    this.loaded = null;
    this.markedRead.clear();
  };

  /** What the return from the accounts site said, handed once to whoever says it. */
  takeSignInReturn = (): SignInReturn | null => {
    const taken = this.signInReturn;
    this.signInReturn = null;
    return taken;
  };

  /**
   * What the return said, for the part that started its sign-in with `mark`, once; null for any
   * other mark, and when the App did not open at the return of a sign-in started with one.
   */
  takeMarkedReturn = (mark: string): SignInReturn | null => {
    const marked = this.markedReturn;
    if (marked === null || marked.mark !== mark) return null;
    this.markedReturn = null;
    return marked.said;
  };

  stop = () => {
    this.run += 1;
    this.service = null;
    this.reading = null;
    this.signInReturn = null;
    this.redirectingToProfile = false;
    this.markedReturn = null;
    this.loaded = null;
    this.markedRead.clear();
  };

  /**
   * Leaves for the accounts site, to come back to `returnTo`, marked with `mark` when one is given;
   * or says why it cannot. The end of a sign-out the service was not told of yet is told first:
   * told after, it would end this sign-in. Before sync has started it waits for sync, and is refused
   * as unanswered (NO_ANSWER) when sync cannot start: never left to go on later by itself.
   */
  signIn = async (
    returnTo: string = window.location.href,
    mark?: string
  ): Promise<SignInRefusal | null> => {
    const refusal = await this.startSignIn(returnTo, mark);
    if (refusal !== null)
      emit('account.sign-in.failed', { detail: eventWord(refusal.code), value: 1 });
    return refusal;
  };

  private startSignIn = async (
    returnTo: string,
    mark: string | undefined
  ): Promise<SignInRefusal | null> => {
    const { service } = this;
    if (service === null) return { code: 'NO_ANSWER' };
    try {
      // Sync starts only once the songs' storage is ready (music/start.ts): a sign-in asked before
      // waits for it, so that the end of a sign-out is still told first. While it cannot start
      // (storage failed or newer, or the start stopped) the sign-in is refused at once: the session
      // it would bring back could not be read here.
      let engine = this.sync.engine;
      if (engine === null && this.sync.whenStarted !== undefined) {
        engine = await this.sync.whenStarted();
        if (engine === null) return { code: 'NO_ANSWER' };
      }
      if (service !== this.service) return { code: 'NO_ANSWER' };
      if (engine !== null && !(await engine.settleSignOut())) return { code: 'NO_ANSWER' };
      const answer = await service.signIn.start({ returnTo: returnAddress(returnTo, mark) });
      if (!answer.ok) return answer.error;
      // Only a web page's address, as the Contract's package goes to, so that an answer cannot run
      // script in the App's page.
      if (!isWebAddress(answer.value.authorizeUrl)) {
        console.error('music: the sign-in address is not a web page', answer.value.authorizeUrl);
        return { code: 'NO_ANSWER' };
      }
      emit('account.sign-in.started');
      this.navigate(answer.value.authorizeUrl);
      return null;
    } catch (error) {
      console.error('music: the sign-in did not start', error);
      return { code: 'NO_ANSWER' };
    }
  };

  /**
   * Signs `account` out through the sync engine, which sends what waits first; another Account
   * signed in since stops it. When some songs could not be sent it stops and names them:
   * finishSignOut or cancelSignOut follows the person's answer.
   *
   * A sign-out is done once what it removed from this device is gone from the copy of the v4
   * stores too (plan D2): it waits for `library.purged()`, which never rejects. A failure there is
   * the library's to log and try again at the next start, never the sign-out's.
   */
  signOut = async (account?: ProfileId): Promise<SignOutOutcome> => {
    const engine = this.sync.engine;
    if (engine === null) return { kind: 'not-signed-in' };
    const outcome = await engine.signOut(account);
    if (outcome.kind === 'signed-out') {
      this.loaded = null;
      emit('account.signed-out', { detail: 'direct' });
      await library.purged();
    }
    return outcome;
  };

  /**
   * Ends a stopped sign-out, keeping the songs that could not be sent on this device, or not, as
   * the sync engine decides from what changed since the person was asked.
   */
  finishSignOut = async (keepWaiting: boolean): Promise<SignOutOutcome> => {
    const engine = this.sync.engine;
    if (engine === null) return { kind: 'not-signed-in' };
    const outcome = await engine.finishSignOut(keepWaiting);
    if (outcome.kind === 'signed-out') {
      this.loaded = null;
      emit('account.signed-out', { detail: keepWaiting ? 'kept' : 'dropped' });
      // Done once the copy of the v4 stores has let go of what left, as signOut.
      await library.purged();
    }
    return outcome;
  };

  cancelSignOut = async () => {
    await this.sync.engine?.cancelSignOut();
  };

  /** Asks the service who is signed in, then reads the profile and the notices again. */
  refresh = async () => {
    await this.sync.engine?.refreshSignIn();
    await this.load(0);
  };

  /**
   * The profile and the notices of the person signed in: what this tab holds, while it is less than
   * `maxAgeMs` old; otherwise read from the service, keeping what it had for them when unanswered.
   * `0` always reads, as "Try again" asks. A load asked while a read is under way waits for it. An
   * answer that comes back once the store stopped, or for an Account or a service that is no longer
   * the one, is dropped.
   */
  load = async (maxAgeMs: number = ACCOUNT_PAGE_FRESH_MS): Promise<void> => {
    const { service, run } = this;
    const account = this.signedInAccount();
    if (service === null || account === null) {
      this.loaded = null;
      return;
    }
    const held = this.current();
    if (held !== null && this.fresh(held.at, maxAgeMs)) return;
    const reading = this.reading;
    if (maxAgeMs > 0 && reading !== null && reading.run === run && reading.account === account)
      return reading.done;
    const done = this.read(service, account, run);
    this.reading = { run, account, done };
    try {
      await done;
    } finally {
      if (this.reading?.done === done) this.reading = null;
    }
  };

  /** Whether what was read at `at` is less than `maxAgeMs` old; never with 0. */
  private fresh(at: number, maxAgeMs: number): boolean {
    const age = this.now() - at;
    return maxAgeMs > 0 && age >= 0 && age < maxAgeMs;
  }

  /**
   * Reads the profile and the notices from the service. A profile of another Account than the one
   * sync says is signed in means the sign-in changed under it, as in the other game's App: neither
   * answer is taken, and who is signed in is asked again.
   */
  private async read(service: MusicAppService, account: ProfileId, run: number): Promise<void> {
    const { profileChanges } = this;
    const at = this.now();
    const [profile, notices] = await Promise.all([service.profile.get(), service.notices.list()]);
    if (run !== this.run || service !== this.service || account !== this.signedInAccount()) return;
    if (profile.ok && profile.value.id !== account) {
      await this.sync.engine?.refreshSignIn();
      return;
    }
    const held = this.current();
    // Kept on the device too: a save made offline names the person as this said (editorIdentity.ts).
    // Not a profile read before a change the person made since: it would put back, for every
    // export made from here on, the Last Editor setting they just turned off.
    if (profile.ok && profileChanges === this.profileChanges) rememberEditor(profile.value);
    this.loaded = {
      service,
      account,
      run,
      at: profile.ok && notices.ok ? at : (held?.at ?? 0),
      ownProfile:
        profile.ok && profileChanges === this.profileChanges
          ? profile.value
          : (held?.ownProfile ?? null),
      notices: this.withMarks(notices.ok ? notices.value.notices : (held?.notices ?? [])),
    };
  }

  /**
   * Changes the person's profile. The profile it answers becomes theirs as the store holds it only
   * while the same Account is signed in, in the same run; null when nobody's profile is read.
   */
  updateProfile = async (change: ProfileChange): Promise<ProfileUpdate | null> => {
    const asked = this.current();
    if (asked === null) return null;
    let answer: ProfileUpdate;
    try {
      answer = await asked.service.profile.update(change);
    } catch (error) {
      console.error('music: the profile was not changed', error);
      return { ok: false, error: { code: 'NO_ANSWER' } };
    }
    const now = this.current();
    if (
      answer.ok &&
      answer.value.id === asked.account &&
      now !== null &&
      now.run === asked.run &&
      now.account === asked.account
    ) {
      this.profileChanges += 1;
      this.loaded = { ...now, ownProfile: answer.value };
      rememberEditor(answer.value);
    }
    return answer;
  };

  /**
   * Turns the Last Editor on or off for what leaves the person (ADR 0027): a file they export, and
   * what their Share Links serve. Unlike a change of the profile, it never makes the profile
   * public. Null when nobody's profile is read.
   */
  setSignsEdits = async (signsEdits: boolean): Promise<SignsEditsAnswer | null> => {
    const asked = this.current();
    if (asked === null) return null;
    let answer: SignsEditsAnswer;
    try {
      answer = await asked.service.profile.setSignsEdits({ signsEdits });
    } catch (error) {
      console.error('music: the Last Editor setting was not changed', error);
      return { ok: false, error: { code: 'NO_ANSWER' } };
    }
    const now = this.current();
    if (
      answer.ok &&
      answer.value.id === asked.account &&
      now !== null &&
      now.run === asked.run &&
      now.account === asked.account
    ) {
      this.profileChanges += 1;
      this.loaded = { ...now, ownProfile: answer.value };
      rememberEditor(answer.value);
    }
    return answer;
  };

  markNoticeRead = async (id: string) => {
    const asked = this.current();
    if (asked === null) return;
    const answer = await asked.service.notices.markRead({ id });
    if (!answer.ok || asked.run !== this.run) return;
    this.markedRead.add(id);
    const now = this.current();
    if (now !== null) this.loaded = { ...now, notices: this.withMarks(now.notices) };
  };

  private withMarks(notices: readonly Notice[]): readonly Notice[] {
    return notices.map((notice) =>
      !notice.read && this.markedRead.has(notice.id) ? { ...notice, read: true } : notice
    );
  }

  /** The Account signed in now, whose profile and notices may be shown. */
  private signedInAccount(): ProfileId | null {
    const { session } = this.sync.state;
    return session.kind === 'signed-in' ? session.profile.id : null;
  }

  /** What was loaded, while it is still for this run, this service and the Account signed in. */
  private current(): Loaded | null {
    const { loaded } = this;
    if (loaded === null) return null;
    const same =
      loaded.run === this.run &&
      loaded.service === this.service &&
      loaded.account === this.signedInAccount();
    return same ? loaded : null;
  }
}

export const accountStore = new AccountStore(syncStore);
