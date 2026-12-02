/**
 * The music App Service held in memory, keeping the server's rules (specy-services,
 * services/music/src/features): versions that rise by one on every change, a change refused when
 * it did not start from the server's version, one order of changes read a page at a time, the
 * Allowance, a deleted song kept for 30 days and brought back, and no more of them than the
 * Allowance, a song moved back to its device, folders, the notice of a deletion or of a song moved
 * back removed for good after CHANGES_KEPT_DAYS or past STAND_IN_NOTICES_KEPT_MAX so that a read
 * that started from an older place is answered PLACE_FORGOTTEN, input the Contract's schemas refuse
 * answered INPUT_REFUSED, and calls refused for a while, one by one, or never answered. It is for
 * the tests, which run the
 * engine against it, and for the demo in development (src/lib/music/demoService.ts); no build for
 * people loads it.
 */
import { gunzipSync } from 'fflate';
import { readSong, type GameId, type RefusalCode, type SongFile } from '@specy/song-format';
import { typedTextFault } from '$lib/music/text';
import { decodeSongFile } from './songFile';
import {
  CHANGES_KEPT_DAYS,
  CHANGES_PAGE_DEFAULT,
  CHANGES_PAGE_MAX,
  FOLDER_NAME_MAX,
  SONG_FILE_MAX_BYTES,
  SONG_FILE_MAX_UNPACKED_BYTES,
  SONG_NAME_MAX,
  isServiceId,
  type Allowance,
  type Change,
  type FolderSortOrder,
  type MusicProfile,
  type MusicService,
  type RefusalReason,
  type ServiceError,
  type SongFileRefusal,
} from './service';
import type { SerializedSong } from '$core/Songs/Song.svelte';

/** Why readSong refused a file, as the server says it (song-file/rules.ts, songFileRefusalOf). */
function songFileRefusalOf(code: RefusalCode): SongFileRefusal {
  switch (code) {
    case 'not-a-song':
    case 'not-one-song':
    case 'unknown-kind':
    case 'unknown-game':
      return 'not-a-song';
    case 'old-version':
      return 'old-version';
    case 'newer-version':
      return 'newer-version';
    default:
      return 'invalid';
  }
}

/**
 * A song's file read as the server reads it (song-file/read.ts), of a Synced Song or a Published
 * Song: gzip, at most SONG_FILE_MAX_UNPACKED_BYTES unpacked, JSON in UTF-8, and the song format
 * package's readSong. Its size before unpacking is the caller's to check first.
 */
export function readSongBytes(
  bytes: Uint8Array
):
  | { readonly ok: false; readonly reason: SongFileRefusal }
  | { readonly ok: true; readonly game: GameId; readonly song: SongFile } {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return { ok: false, reason: 'not-compressed' };
  let unpacked: Uint8Array;
  try {
    unpacked = gunzipSync(bytes);
  } catch {
    return { ok: false, reason: 'not-compressed' };
  }
  if (unpacked.byteLength > SONG_FILE_MAX_UNPACKED_BYTES)
    return { ok: false, reason: 'too-large-unpacked' };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unpacked));
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  const read = readSong(value);
  if (!read.ok) return { ok: false, reason: songFileRefusalOf(read.code) };
  return { ok: true, game: read.game, song: read.song };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a read carries from page to page, as the stand-in writes it: where the read started, the place
 * forgotten then, and whose collection it is, in the place of the server's seal. One written for
 * another Account, or that started after the page asks from, is none.
 */
function readingOf(
  text: string | undefined,
  account: string,
  after: number
): { readonly startedFrom: number; readonly forgotten: number } | null {
  const match = text === undefined ? null : /^(\d+)\.(\d+)\.(.*)$/.exec(text);
  if (match === null || match[3] !== account) return null;
  const startedFrom = Number(match[1]);
  return startedFrom > after ? null : { startedFrom, forgotten: Number(match[2]) };
}
const KEPT_MS = 30 * DAY_MS;
const CHANGES_KEPT_MS = CHANGES_KEPT_DAYS * DAY_MS;
export const STAND_IN_FOLDER_MAX = 200;
/**
 * The most notices of songs, and of folders, a collection keeps, as the server's scheduled job keeps
 * them (changes/rules.ts, NOTICES_KEPT_MAX): past it the oldest go for good.
 */
export const STAND_IN_NOTICES_KEPT_MAX = 1000;

/**
 * The name kept beside a Synced Song, as the server keeps it (songs/rules.ts, keptNameOf): at most
 * SONG_NAME_MAX code units, cut where it would split a character in two.
 */
function keptNameOf(name: string): string {
  if (name.length <= SONG_NAME_MAX) return name;
  const cut = name.slice(0, SONG_NAME_MAX);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

interface HeldSong {
  readonly version: number;
  /** `removed`: deleted, and removed for good since; only the notice of its deletion is left. */
  readonly state: 'synced' | 'deleted' | 'removed' | 'local';
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly position: number;
  readonly changedAt: number;
  readonly keptUntil: number | null;
}

interface HeldFolder {
  readonly name: string;
  readonly sortOrder: FolderSortOrder;
  readonly removed: boolean;
  readonly position: number;
  readonly changedAt: number;
}

type Stop = Extract<ServiceError, { readonly code: 'RATE_LIMITED' | 'NO_ANSWER' }>;
const INPUT_REFUSED = { ok: false, error: { code: 'INPUT_REFUSED' } } as const;

/** A version or a place, as the Contract takes one: a whole number from 0. */
const isVersion = (value: number) => Number.isSafeInteger(value) && value >= 0;
type SignedStop = Stop | Extract<ServiceError, { readonly code: 'SIGNED_OUT' | 'ACCOUNT_REFUSED' }>;

export interface MusicServiceStandIn {
  readonly service: MusicService;
  /** Every call made, by name, in order. */
  readonly calls: string[];
  signInAs(profile: MusicProfile): void;
  /** Ends the sign-in on the service's side, as an expired session does. */
  endSignIn(): void;
  refuseAccount(reason: RefusalReason | null): void;
  setAllowed(allowed: number): void;
  allowance(): Allowance;
  /** Refuses every call for `seconds`, saying when to try again. */
  limitFor(seconds: number): void;
  /**
   * Refuses the call named `call` (as `calls` names it, such as `songs.put`) for `seconds`, as
   * one of the server's limits does, and no other; 0 lifts it.
   */
  limitCall(call: string, seconds: number): void;
  /** Keeps at most `max` notices of songs, and of folders, in place of STAND_IN_NOTICES_KEPT_MAX. */
  keepNotices(max: number): void;
  /** No call is answered while offline. */
  setOffline(offline: boolean): void;
  /** The next call that changes something does it, and its answer is lost. */
  loseNextAnswer(): void;
  /** A song as the service holds it, with its file read back. */
  song(
    id: string
  ): { version: number; state: HeldSong['state']; song: SerializedSong | null } | null;
  folder(id: string): HeldFolder | null;
}

interface Collection {
  readonly songs: Map<string, HeldSong>;
  readonly folders: Map<string, HeldFolder>;
  top: number;
  /** The place of the last change removed for good: a device whose place is before it missed it. */
  forgotten: number;
}

export function musicServiceStandIn(clock: { now(): number }): MusicServiceStandIn {
  // One collection for each Account, as the service keeps one for each Account and game.
  const collections = new Map<string, Collection>();
  const calls: string[] = [];
  let profile: MusicProfile | null = null;
  let refused: RefusalReason | null = null;
  let allowed = 100;
  let limitedUntil = 0;
  const callsLimitedUntil = new Map<string, number>();
  let noticesKept = STAND_IN_NOTICES_KEPT_MAX;
  let offline = false;
  let loseAnswer = false;

  /** The Account the controls below look at: the one signed in, or last signed in. */
  let lastProfile = '';
  /** The collection of the Account signed in, or of the one last signed in for the controls. */
  function mine(key = profile?.id ?? ''): Collection {
    const found = collections.get(key);
    if (found !== undefined) return found;
    const made: Collection = { songs: new Map(), folders: new Map(), top: 0, forgotten: 0 };
    collections.set(key, made);
    return made;
  }
  const used = (collection = mine()) =>
    [...collection.songs.values()].filter((song) => song.state === 'synced').length;
  const nextPosition = () => (mine().top += 1);

  function gate(name: string): Stop | null {
    calls.push(name);
    if (offline) return { code: 'NO_ANSWER' };
    const now = clock.now();
    const until = Math.max(limitedUntil, callsLimitedUntil.get(name) ?? 0);
    if (now < until)
      return { code: 'RATE_LIMITED', retryAfterSeconds: Math.ceil((until - now) / 1000) };
    return null;
  }

  /** Who may call, once the call passed its gate: the sign-in, and the Account's state. */
  function signedCheck(): SignedStop | null {
    if (profile === null) return { code: 'SIGNED_OUT' };
    if (refused !== null) return { code: 'ACCOUNT_REFUSED', reason: refused };
    forgetOld(mine());
    return null;
  }

  function signedGate(name: string): SignedStop | null {
    return gate(name) ?? signedCheck();
  }

  /**
   * Removes for good what was deleted, or moved back to its device, CHANGES_KEPT_DAYS ago or more,
   * and the oldest notices past the most a collection keeps, as the server's scheduled jobs do; a
   * deleted song past its 30 days leaves only its notice.
   */
  function forgetOld(collection: Collection): void {
    const now = clock.now();
    const before = now - CHANGES_KEPT_MS;
    const forgetAt = (position: number) => {
      collection.forgotten = Math.max(collection.forgotten, position);
    };
    for (const [id, held] of collection.songs) {
      if (held.state === 'deleted' && held.keptUntil !== null && held.keptUntil <= now)
        collection.songs.set(id, { ...held, state: 'removed', keptUntil: null });
    }
    for (const [id, held] of collection.songs) {
      if (held.state === 'synced' || held.changedAt > before) continue;
      forgetAt(held.position);
      collection.songs.delete(id);
    }
    for (const [id, held] of collection.folders) {
      if (!held.removed || held.changedAt > before) continue;
      forgetAt(held.position);
      collection.folders.delete(id);
    }
    const past = <T extends { readonly position: number }>(notices: [string, T][]) =>
      notices.sort(([, a], [, b]) => b.position - a.position).slice(noticesKept);
    for (const [id, held] of past([...collection.songs].filter(([, s]) => s.state !== 'synced'))) {
      forgetAt(held.position);
      collection.songs.delete(id);
    }
    for (const [id, held] of past([...collection.folders].filter(([, f]) => f.removed))) {
      forgetAt(held.position);
      collection.folders.delete(id);
    }
  }

  /**
   * After a deletion, the deleted songs past the Allowance, the longest deleted first, removed for
   * good as the server removes them in the deletion's batch (songs/queries.ts, deleteSong): their
   * notice stays, at its place.
   */
  function removePastAllowance(collection: Collection): void {
    const deleted = [...collection.songs]
      .filter(([, held]) => held.state === 'deleted')
      .sort(([idA, a], [idB, b]) => b.changedAt - a.changedAt || (idA < idB ? 1 : -1));
    for (const [id, held] of deleted.slice(allowed))
      collection.songs.set(id, { ...held, state: 'removed', keptUntil: null });
  }

  /** Whether the answer of a change just made is lost on its way back. */
  function lost(): boolean {
    const was = loseAnswer;
    loseAnswer = false;
    return was;
  }

  const fileOf = (id: string, bytes: Uint8Array<ArrayBuffer>) =>
    new File([bytes], `${id}.json.gz`, { type: 'application/gzip' });

  const service: MusicService = {
    signIn: {
      async start() {
        const stop = gate('signIn.start');
        if (stop !== null) return { ok: false, error: stop };
        return { ok: true, value: { authorizeUrl: 'https://accounts.invalid/authorize' } };
      },
      async current() {
        const stop = gate('signIn.current');
        if (stop !== null) return { ok: false, error: stop };
        if (profile === null) return { ok: true, value: { signedIn: false } };
        if (refused !== null)
          return { ok: false, error: { code: 'ACCOUNT_REFUSED', reason: refused } };
        return { ok: true, value: { signedIn: true, profile } };
      },
      async end() {
        const stop = gate('signIn.end');
        if (stop !== null) return { ok: false, error: stop };
        const ended = profile !== null;
        profile = null;
        return { ok: true, value: { ended } };
      },
    },
    songs: {
      async put({ id, startedFrom, file }) {
        const stop = gate('songs.put');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id) || !isVersion(startedFrom) || file.size < 1) return INPUT_REFUSED;
        // As the server (songs/flow.ts, putSong): the file's size before the sign-in.
        if (file.size > SONG_FILE_MAX_BYTES)
          return { ok: false, error: { code: 'FILE_TOO_LARGE', maxBytes: SONG_FILE_MAX_BYTES } };
        const who = signedCheck();
        if (who !== null) return { ok: false, error: who };
        // Read before the checks, so that they and the write see the collection as it is then.
        const bytes = new Uint8Array(await file.arrayBuffer());
        const held = mine().songs.get(id);
        const version = held?.version ?? 0;
        if (startedFrom !== version)
          return { ok: false, error: { code: 'VERSION_MOVED_ON', version } };
        if (held?.state !== 'synced' && used() >= allowed)
          return { ok: false, error: { code: 'ALLOWANCE_FULL', allowed, used: used() } };
        // As the server, which reads the file once the put may be written.
        const read = readSongBytes(bytes);
        if (!read.ok) return { ok: false, error: { code: 'NOT_A_SONG', reason: read.reason } };
        mine().songs.set(id, {
          version: version + 1,
          state: 'synced',
          bytes,
          position: nextPosition(),
          changedAt: clock.now(),
          keptUntil: null,
        });
        if (lost()) return { ok: false, error: { code: 'NO_ANSWER' } };
        return { ok: true, value: { id, version: version + 1 } };
      },
      async get({ id }) {
        const stop = signedGate('songs.get');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id)) return INPUT_REFUSED;
        const held = mine().songs.get(id);
        if (held?.state !== 'synced') return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        return {
          ok: true,
          value: {
            id,
            version: held.version,
            file: fileOf(id, held.bytes),
            changedAt: new Date(held.changedAt),
          },
        };
      },
      async delete({ id, startedFrom }) {
        const stop = signedGate('songs.delete');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id) || !isVersion(startedFrom)) return INPUT_REFUSED;
        const held = mine().songs.get(id);
        const version = held?.version ?? 0;
        if (startedFrom !== version)
          return { ok: false, error: { code: 'VERSION_MOVED_ON', version } };
        if (held?.state !== 'synced') return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        const keptUntil = clock.now() + KEPT_MS;
        mine().songs.set(id, {
          ...held,
          version: version + 1,
          state: 'deleted',
          position: nextPosition(),
          changedAt: clock.now(),
          keptUntil,
        });
        removePastAllowance(mine());
        if (lost()) return { ok: false, error: { code: 'NO_ANSWER' } };
        return { ok: true, value: { id, version: version + 1, keptUntil: new Date(keptUntil) } };
      },
      async makeLocal({ id, startedFrom }) {
        const stop = signedGate('songs.makeLocal');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id) || !isVersion(startedFrom)) return INPUT_REFUSED;
        const held = mine().songs.get(id);
        const version = held?.version ?? 0;
        if (startedFrom !== version)
          return { ok: false, error: { code: 'VERSION_MOVED_ON', version } };
        if (held?.state !== 'synced') return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        mine().songs.set(id, {
          ...held,
          version: version + 1,
          state: 'local',
          position: nextPosition(),
          changedAt: clock.now(),
        });
        if (lost()) return { ok: false, error: { code: 'NO_ANSWER' } };
        return { ok: true, value: { id, version: version + 1 } };
      },
    },
    deletedSongs: {
      async list() {
        const stop = signedGate('deletedSongs.list');
        if (stop !== null) return { ok: false, error: stop };
        const now = clock.now();
        const kept = [...mine().songs.entries()]
          .flatMap(([id, held]) =>
            held.state === 'deleted' && held.keptUntil !== null && held.keptUntil > now
              ? [{ id, held, keptUntil: held.keptUntil }]
              : []
          )
          .sort((a, b) => b.held.changedAt - a.held.changedAt || (a.id < b.id ? -1 : 1))
          .map(({ id, held, keptUntil }) => ({
            id,
            name: keptNameOf(decodeSongFile(held.bytes, id)?.name ?? ''),
            version: held.version,
            deletedAt: new Date(held.changedAt),
            keptUntil: new Date(keptUntil),
          }));
        return { ok: true, value: { songs: kept } };
      },
      async get({ id }) {
        const stop = signedGate('deletedSongs.get');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id)) return INPUT_REFUSED;
        const held = mine().songs.get(id);
        if (held?.state !== 'deleted' || held.keptUntil === null || held.keptUntil <= clock.now())
          return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        return {
          ok: true,
          value: {
            id,
            version: held.version,
            file: fileOf(id, held.bytes),
            keptUntil: new Date(held.keptUntil),
          },
        };
      },
      async restore({ id }) {
        const stop = signedGate('deletedSongs.restore');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id)) return INPUT_REFUSED;
        const held = mine().songs.get(id);
        if (held?.state !== 'deleted' || held.keptUntil === null || held.keptUntil <= clock.now())
          return { ok: false, error: { code: 'SONG_NOT_FOUND' } };
        if (used() >= allowed)
          return { ok: false, error: { code: 'ALLOWANCE_FULL', allowed, used: used() } };
        mine().songs.set(id, {
          ...held,
          version: held.version + 1,
          state: 'synced',
          position: nextPosition(),
          changedAt: clock.now(),
          keptUntil: null,
        });
        return { ok: true, value: { id, version: held.version + 1 } };
      },
    },
    folders: {
      async put({ id, name, sortOrder }) {
        const stop = signedGate('folders.put');
        if (stop !== null) return { ok: false, error: stop };
        // The Contract's FolderName: a typed text of one line, as it is typed.
        if (!isServiceId(id) || typedTextFault(name, FOLDER_NAME_MAX) !== null)
          return INPUT_REFUSED;
        const present = [...mine().folders.values()].filter((folder) => !folder.removed).length;
        const held = mine().folders.get(id);
        if ((held === undefined || held.removed) && present >= STAND_IN_FOLDER_MAX)
          return { ok: false, error: { code: 'FOLDER_LIMIT_REACHED', max: STAND_IN_FOLDER_MAX } };
        mine().folders.set(id, {
          name,
          sortOrder,
          removed: false,
          position: nextPosition(),
          changedAt: clock.now(),
        });
        return { ok: true, value: { id } };
      },
      async remove({ id }) {
        const stop = signedGate('folders.remove');
        if (stop !== null) return { ok: false, error: stop };
        if (!isServiceId(id)) return INPUT_REFUSED;
        const held = mine().folders.get(id);
        if (held === undefined || held.removed) return { ok: true, value: { removed: false } };
        mine().folders.set(id, {
          ...held,
          removed: true,
          position: nextPosition(),
          changedAt: clock.now(),
        });
        return { ok: true, value: { removed: true } };
      },
    },
    changes: {
      async read({ after, reading, limit = CHANGES_PAGE_DEFAULT }) {
        const stop = signedGate('changes.read');
        if (stop !== null) return { ok: false, error: stop };
        if (!isVersion(after) || !Number.isInteger(limit) || limit < 1 || limit > CHANGES_PAGE_MAX)
          return INPUT_REFUSED;
        // As the server answers (its changes/rules.ts, pageForgotten). A later page of a read from
        // the start, which carries what its first page noted: nothing may have been removed for
        // good since. Any other page: its own place must not be behind the place forgotten.
        const carried = readingOf(reading, profile?.id ?? '', after);
        const forgotten = mine().forgotten;
        const missed =
          carried !== null && carried.startedFrom === 0 && after > 0
            ? forgotten > carried.forgotten
            : after > 0 && after < forgotten;
        if (missed) return { ok: false, error: { code: 'PLACE_FORGOTTEN' } };
        const all: Change[] = [];
        for (const [id, held] of mine().songs) {
          if (held.position <= after) continue;
          const kind =
            held.state === 'synced'
              ? 'song-synced'
              : held.state === 'local'
                ? 'song-made-local'
                : 'song-deleted';
          all.push({ kind, position: held.position, id, version: held.version });
        }
        for (const [id, held] of mine().folders) {
          if (held.position <= after) continue;
          all.push(
            held.removed
              ? { kind: 'folder-removed', position: held.position, id }
              : {
                  kind: 'folder-put',
                  position: held.position,
                  id,
                  name: held.name,
                  sortOrder: held.sortOrder,
                }
          );
        }
        all.sort((a, b) => a.position - b.position);
        const changes = all.slice(0, limit);
        const more = all.length > limit;
        const last = changes.at(-1);
        const next = more && last !== undefined ? last.position : Math.max(after, mine().top);
        const noted = carried ?? { startedFrom: after, forgotten };
        return {
          ok: true,
          value: {
            changes,
            next,
            more,
            allowance: { allowed, used: used() },
            reading: `${noted.startedFrom}.${noted.forgotten}.${profile?.id ?? ''}`,
          },
        };
      },
    },
  };

  return {
    service,
    calls,
    signInAs(next) {
      profile = next;
      lastProfile = next.id;
    },
    endSignIn() {
      profile = null;
    },
    refuseAccount(reason) {
      refused = reason;
    },
    setAllowed(next) {
      allowed = next;
    },
    allowance: () => ({ allowed, used: used(mine(lastProfile)) }),
    limitFor(seconds) {
      limitedUntil = clock.now() + seconds * 1000;
    },
    limitCall(call, seconds) {
      callsLimitedUntil.set(call, clock.now() + seconds * 1000);
    },
    keepNotices(max) {
      noticesKept = max;
    },
    setOffline(next) {
      offline = next;
    },
    loseNextAnswer() {
      loseAnswer = true;
    },
    song(id) {
      const held = mine(lastProfile).songs.get(id);
      if (held === undefined) return null;
      return { version: held.version, state: held.state, song: decodeSongFile(held.bytes, id) };
    },
    folder: (id) => mine(lastProfile).folders.get(id) ?? null,
  };
}
