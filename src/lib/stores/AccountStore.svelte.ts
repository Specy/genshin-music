/**
 * Who is signed in to this App, for the pages to read, and the actions they call. The session
 * itself is the sync engine's (its memory is shared by every tab), so the state is read from
 * SyncStore; this store adds the person's music profile, their notices, and what the last return
 * from the accounts site said. The switch (src/lib/music/switch.svelte.ts) starts it.
 *
 * The profile and the notices are read as the App starts only when what was last read of them, in
 * this tab or kept in the browser by another (AccountKeeper), is ACCOUNT_KEPT_MS old or more: a page
 * loaded again, or another tab opened, asks the service's Worker for neither while they are fresh.
 * The account's pages want them newer (ACCOUNT_PAGE_FRESH_MS), and "Try again" reads them at once.
 * Who is signed in is still asked of the service at every start of a device signed in
 * (SyncEngine.start; one known signed out asks only once a day, or at a sign-in's return): sync's
 * calls name no Account, so that check is what notices another Account signed in in the meantime,
 * as in the other game's App, before anything is read or sent for the wrong one; nothing kept is
 * shown while nobody is signed in. What was kept goes as
 * soon as sync hears that the Account it was kept for is no longer the one signed in, however that
 * came about, and an answer that names another Account's profile is neither shown nor kept.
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
import { emit, eventWord } from '$lib/telemetry';
import { whenSessionEnds } from '$lib/music/switch.svelte';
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
}

/** What a change of the person's profile answers. */
export type ProfileUpdate = Awaited<ReturnType<MusicAppService['profile']['update']>>;

export type SignInRefusal = Extract<
  MusicError,
  { readonly code: 'RETURN_NOT_ALLOWED' | 'RATE_LIMITED' | 'INPUT_REFUSED' | 'NO_ANSWER' }
>;

/** How old the profile and notices read before may be for the App's start to show them, not read them. */
export const ACCOUNT_KEPT_MS = 15 * 60_000;

/** How old they may be for the account's pages, which read them again past it. */
export const ACCOUNT_PAGE_FRESH_MS = 60_000;

/**
 * The profile and notices of one Account as read from the service by a read that set out at `at`
 * (Date.now).
 */
export interface AccountKept {
  readonly account: ProfileId;
  readonly at: number;
  readonly ownProfile: OwnProfile;
  readonly notices: readonly Notice[];
}

/** A change made here to what is kept, without the rest of it, which another tab may have read since. */
export interface AccountKeptChange {
  readonly ownProfile?: OwnProfile;
  /** A notice marked read. */
  readonly read?: string;
}

/** Where they are kept for the other tabs and the next page load: one Account's at a time. */
export interface AccountKeeper {
  /**
   * What is kept for `account`; null when nothing is. What is kept for another Account, or names
   * another Account's profile, is forgotten.
   */
  read(account: ProfileId): Promise<AccountKept | null>;
  /** Keeps what was read, unless what is kept already for that Account was read later. */
  write(kept: AccountKept): void;
  /** Makes `change` to what is kept for `account`, when anything is; nothing is kept otherwise. */
  change(account: ProfileId, change: AccountKeptChange): void;
  forget(): void;
}

/** What was read for one Account from one service, while the store runs: it is theirs alone. */
interface Loaded {
  readonly service: MusicAppService;
  readonly account: ProfileId;
  readonly run: number;
  /** When it was read from the service (Date.now), here or by the tab that kept it. */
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
  private keeper: AccountKeeper | null = null;
  /** Stops waiting for the session of the Account whose profile and notices were kept to end. */
  private stopWatchingKept: (() => void) | null = null;
  /** The read of the service under way, which a load asked meanwhile waits for. */
  private reading: {
    readonly run: number;
    readonly account: ProfileId;
    /** The age it takes what is held or kept up to; 0 when it reads the service whatever. */
    readonly maxAgeMs: number;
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
   * mark of the sign-in it returns from, if that sign-in was started with one; and where the profile
   * and notices are kept for the other tabs and the next page load, if anywhere.
   */
  start = (
    service: MusicAppService,
    signInReturn: SignInReturn | null,
    mark: string | null = null,
    keeper: AccountKeeper | null = null
  ) => {
    this.run += 1;
    this.service = service;
    this.keeper = keeper;
    this.stopWatchingKept?.();
    this.stopWatchingKept = null;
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
    this.keeper = null;
    this.stopWatchingKept?.();
    this.stopWatchingKept = null;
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
   * told after, it would end this sign-in.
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
      if (this.sync.engine !== null && !(await this.sync.engine.settleSignOut()))
        return { code: 'NO_ANSWER' };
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
   */
  signOut = async (account?: ProfileId): Promise<SignOutOutcome> => {
    const engine = this.sync.engine;
    if (engine === null) return { kind: 'not-signed-in' };
    const outcome = await engine.signOut(account);
    if (outcome.kind === 'signed-out') {
      this.loaded = null;
      this.keeper?.forget();
      emit('account.signed-out', { detail: 'direct' });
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
      this.keeper?.forget();
      emit('account.signed-out', { detail: keepWaiting ? 'kept' : 'dropped' });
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
   * The profile and the notices of the person signed in: what this tab holds, or what the browser
   * kept, while it is less than `maxAgeMs` old; otherwise read from the service, keeping what it had
   * for them when unanswered. `0` always reads, as "Try again" asks. A read asked while one is under
   * way waits for it. An answer that comes back once the store stopped, or for an Account or a
   * service that is no longer the one, is dropped. With nobody signed in, what was kept goes.
   */
  load = async (maxAgeMs: number = ACCOUNT_KEPT_MS): Promise<void> => {
    const { service, run, keeper } = this;
    const account = this.signedInAccount();
    if (service === null || account === null) {
      this.loaded = null;
      if (service !== null) keeper?.forget();
      return;
    }
    const held = this.current();
    if (held !== null && this.fresh(held.at, maxAgeMs)) return;
    const reading = this.reading;
    if (maxAgeMs > 0 && reading !== null && reading.run === run && reading.account === account) {
      await reading.done;
      // One that took an older copy than this asks for is not enough: this one goes on.
      return reading.maxAgeMs <= maxAgeMs ? undefined : this.load(maxAgeMs);
    }
    const done = this.loadFor(service, keeper, account, run, held, maxAgeMs);
    this.reading = { run, account, maxAgeMs, done };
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

  /** What the browser kept, when fresh enough and newer than what this tab holds; else a read. */
  private async loadFor(
    service: MusicAppService,
    keeper: AccountKeeper | null,
    account: ProfileId,
    run: number,
    held: Loaded | null,
    maxAgeMs: number
  ): Promise<void> {
    const stored = maxAgeMs > 0 ? ((await keeper?.read(account)) ?? null) : null;
    if (run !== this.run || service !== this.service || account !== this.signedInAccount()) return;
    if (
      stored !== null &&
      this.fresh(stored.at, maxAgeMs) &&
      (held === null || stored.at > held.at)
    ) {
      this.loaded = {
        service,
        account,
        run,
        at: stored.at,
        ownProfile: stored.ownProfile,
        notices: this.withMarks(stored.notices),
      };
      return;
    }
    await this.read(service, account, run);
  }

  /**
   * Reads the profile and the notices from the service, and keeps them when both came. A profile of
   * another Account than the one sync says is signed in means the sign-in changed under it, as in
   * the other game's App: neither answer is taken, and who is signed in is asked again.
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
    const kept = this.current();
    const loaded: Loaded = {
      service,
      account,
      run,
      at: profile.ok && notices.ok ? at : (kept?.at ?? 0),
      ownProfile:
        profile.ok && profileChanges === this.profileChanges
          ? profile.value
          : (kept?.ownProfile ?? null),
      notices: this.withMarks(notices.ok ? notices.value.notices : (kept?.notices ?? [])),
    };
    this.loaded = loaded;
    if (profile.ok && notices.ok && loaded.ownProfile !== null)
      this.keep({ account, at, ownProfile: loaded.ownProfile, notices: loaded.notices });
  }

  /**
   * Keeps what was read for the other tabs and the next page load, until sync hears that its
   * Account is no longer the one signed in, in this tab or another: it is forgotten then, here too.
   */
  private keep(kept: AccountKept): void {
    const { keeper, run } = this;
    if (keeper === null) return;
    keeper.write(kept);
    if (this.stopWatchingKept !== null) return;
    const watch = () => {
      this.stopWatchingKept = whenSessionEnds(() => {
        this.stopWatchingKept = null;
        if (run !== this.run || keeper !== this.keeper) return;
        if (this.signedInAccount() === kept.account) return watch();
        keeper.forget();
        if (this.loaded?.account === kept.account) this.loaded = null;
      });
    };
    watch();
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
      this.keeper?.change(now.account, { ownProfile: answer.value });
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
    if (now !== null) {
      this.loaded = { ...now, notices: this.withMarks(now.notices) };
      this.keeper?.change(now.account, { read: id });
    }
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
