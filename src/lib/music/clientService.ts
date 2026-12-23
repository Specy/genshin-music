/**
 * The music App Service itself, behind the App's interface (./service.ts): its typed client from the
 * Contract's package (@specy/specy-client/music/client), and its part for signing in
 * (@specy/specy-client/sign-in). The switch opens it when a service is configured
 * (src/lib/sync/config.ts, MUSIC_SERVICE_ORIGIN), behind a dynamic import (./start.ts), so that a
 * build with none loads nothing of it.
 *
 * The Contract's calls go with the browser's credentials, so that the browser sends the service's
 * sign-in cookie itself: the page never holds a token [0015]. The public reads go without
 * credentials, as plain GETs that the edge keeps for everyone. Every call answers instead of
 * throwing: an error the Contract declares is its code with its data spread in, an input the
 * service refused (BAD_REQUEST) is INPUT_REFUSED, and anything else, no connection or an answer
 * the client cannot read, is NO_ANSWER.
 *
 * The service may be newer than this build. What it answers is read by this build's Contract
 * (readAnswer), and an error this build does not know is INPUT_REFUSED, whose words end with
 * "update the app". An answer with the status 426, before all of these and whatever its body, is
 * the service saying that it no longer serves this build (APP_OUT_OF_DATE, ./outOfDate.ts).
 */
import { createMusicClient, isDefinedError, safe } from '@specy/specy-client/music/client';
import { startSignIn } from '@specy/specy-client/sign-in';
import type { MusicAppService } from './service';
import { requestIds, withRequestId } from '$lib/telemetry/requestIds';
import { eventWord, mark } from '$lib/telemetry';
import { span } from '$lib/telemetry';
import { musicContract, musicDataArchive } from '@specy/specy-client/music';
import {
  authorInput,
  listInput,
  listOf,
  musicPublicContract,
  readAnswer,
  type ContractProcedure,
} from './publicReads';
import { APP_OUT_OF_DATE, type AppOwnError, type ContractErrorView } from '../sync/service';
import { sayOutOfDate } from './outOfDate';

/** A call of the client: its answer, and the errors its procedure declares. */
type Call<T, E> = Promise<T> & { readonly __error?: { readonly type: E } };

type Settled<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ContractErrorView<E> | AppOwnError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value is a plain object, as every answer of the Contract is once the client read it. */
function isPlainObject(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Whether `error`, as the App holds it, is one of the errors the call's procedure declares: the
 * client marks an error as defined only when the service sent it as one its own Contract declares.
 */
function isDeclared<E>(
  thrown: unknown,
  error: { readonly code: string }
): error is ContractErrorView<E> {
  return isDefinedError(thrown) && isRecord(thrown) && thrown['code'] === error.code;
}

/**
 * The error of the call's procedure that `thrown` is, as the App holds it, or null when this build's
 * Contract does not declare it for the procedure or its data does not fit: a service newer than this
 * build may answer with either.
 */
async function declaredError<T, E>(
  thrown: unknown,
  procedure: ContractProcedure<T>
): Promise<ContractErrorView<E> | null> {
  if (!isRecord(thrown) || typeof thrown['code'] !== 'string') return null;
  const { code } = thrown;
  const { errorMap } = procedure['~orpc'];
  if (!Object.hasOwn(errorMap, code)) return null;
  const read = await errorMap[code]?.data?.['~standard'].validate(thrown['data']);
  if (read?.issues !== undefined) return null;
  const error = { ...(isRecord(read?.value) ? read.value : {}), code };
  return isDeclared<E>(thrown, error) ? error : null;
}

/**
 * Whether a call was answered with the status 426 (Upgrade Required): by the service, or by anything
 * in front of it, which need not know the form of its answers. The client keeps the response on the
 * error of an answer it cannot read, and as the cause of one it can.
 */
function isOutOfDate(thrown: unknown): boolean {
  if (!isRecord(thrown)) return false;
  const { response } = thrown;
  return isRecord(response) ? response['status'] === 426 : isOutOfDate(thrown['cause']);
}

/** What a call that ended with no answer of its Contract is to the App: `thrown` as its own error. */
function ownError(thrown: unknown): AppOwnError {
  if (isOutOfDate(thrown)) return { code: APP_OUT_OF_DATE };
  const code = isRecord(thrown) ? thrown['code'] : null;
  // oRPC's BAD_REQUEST, which no procedure declares, or an error this build does not know.
  if (code === 'BAD_REQUEST' || isDefinedError(thrown)) return { code: 'INPUT_REFUSED' };
  return { code: 'NO_ANSWER' };
}

/**
 * A call's answer as the App's interface gives it, read by its procedure's Contract (readAnswer).
 * `stream`: the answer is the data download's records, which are written as they come. `unasked`: the
 * App makes the call by itself, for people who are signed out too, so that it does not say that this
 * build is out of date to someone who asked the service nothing (sync says it to who is signed in,
 * SyncStore).
 *
 * `start` makes the call here, so that the request ID the client gives it as it starts (the
 * Contract's calls, never the public reads) is known to be this call's: a failure that goes to the
 * App's logs carries it (withRequestId), and its Error Report with it ($lib/telemetry).
 */
async function settle<T, E>(
  start: () => Call<T, E>,
  procedure: ContractProcedure<NoInfer<T>>,
  { stream = false, unasked = false } = {}
): Promise<Settled<T, E>> {
  const before = requestIds.last();
  const call = start();
  const sent = requestIds.last();
  const requestId = sent !== before ? sent : null;
  const result = await safe(call);
  // Every answer of the Contract is an object of its output's shape; anything else, such as a page a
  // network put in the service's place, is no answer the Contract knows.
  if (result.isSuccess) {
    if (stream) return { ok: true, value: result.data };
    const answer = isPlainObject(result.data) ? await readAnswer(result.data, procedure) : null;
    if (answer !== null) return { ok: true, value: answer.value };
    console.error('music: the service answered something else', result.data);
    return failed({ code: 'NO_ANSWER' });
  }
  const thrown: unknown = result.error;
  const declared = isOutOfDate(thrown) ? null : await declaredError<T, E>(thrown, procedure);
  if (declared !== null) return failed(declared);
  const own = ownError(thrown);
  if (own.code === APP_OUT_OF_DATE && !unasked) sayOutOfDate();
  if (own.code === 'NO_ANSWER' || isDefinedError(thrown))
    console.error('music: the service gave no answer', withRequestId(thrown, requestId));
  return failed(own);
}

/**
 * A call that ended without what it asked for, as `settle` answers it: also a step of the trail an
 * Error Report made later carries (`call.failed`, with the code as a word), which shows that a
 * call had failed before whatever went wrong. Counted nowhere.
 */
function failed<E extends { readonly code: string }>(error: E): { ok: false; error: E } {
  mark('call.failed', eventWord(error.code));
  return { ok: false, error };
}

/**
 * The service for an App where signing in cannot work (MUSIC_SIGN_IN_HERE, a local run against Beta's
 * service): no one is ever signed in, and the service is asked nothing about it, since it would not
 * take the call from here; signing in itself is never started (../music/account.ts, signIn).
 */
export function withoutSignIn(service: MusicAppService): MusicAppService {
  return {
    ...service,
    signIn: {
      ...service.signIn,
      current: async () => ({ ok: true, value: { signedIn: false } }),
      end: async () => ({ ok: true, value: { ended: false } }),
    },
  };
}

/**
 * The music App Service at `origin`, such as https://nightchime-api.specy.app; `fetch` replaces the
 * browser's, for the tests.
 */
export function openClientService(
  origin: string,
  fetch?: (url: string, init: RequestInit) => Promise<Response>
): MusicAppService {
  const client = createMusicClient({
    origin,
    // A fresh ID per call, the last one kept for a report of a failed call ($lib/telemetry).
    requestId: requestIds.next,
    ...(fetch !== undefined && { fetch }),
  });
  return {
    accountData: {
      async download() {
        const exportedAt = new Date();
        const result = await settle(
          () => client.accountData.download(),
          musicContract.accountData.download,
          { stream: true }
        );
        if (!result.ok) return result;
        try {
          const parts: string[] = [];
          for await (const part of musicDataArchive(result.value, exportedAt)) parts.push(part);
          return { ok: true, value: new Blob(parts, { type: 'application/json' }) };
        } catch {
          return { ok: false, error: { code: 'NO_ANSWER' } };
        }
      },
    },
    signIn: {
      // Through the sign-in part, which checks that the answer is a web page's address; the store
      // sends the browser there (AccountStore.signIn).
      async start(input) {
        let address: string | null = null;
        const started = await startSignIn(client.signIn, {
          returnTo: input.returnTo,
          go: (to) => {
            address = to;
          },
        });
        switch (started.kind) {
          case 'started':
            return { ok: true, value: { authorizeUrl: address ?? started.address } };
          case 'return-not-allowed':
            return { ok: false, error: { code: 'RETURN_NOT_ALLOWED' } };
          case 'rate-limited':
            return {
              ok: false,
              error: { code: 'RATE_LIMITED', retryAfterSeconds: started.retryAfterSeconds },
            };
          case 'no-answer': {
            console.error('music: the sign-in did not start', started.error);
            const error = ownError(started.error);
            if (error.code === APP_OUT_OF_DATE) sayOutOfDate();
            return { ok: false, error };
          }
        }
      },
      current: () =>
        settle(() => client.signIn.current(), musicContract.signIn.current, { unasked: true }),
      end: () => settle(() => client.signIn.end(), musicContract.signIn.end, { unasked: true }),
    },
    songs: {
      put: (input) => settle(() => client.songs.put(input), musicContract.songs.put),
      get: (input) => settle(() => client.songs.get(input), musicContract.songs.get),
      delete: (input) => settle(() => client.songs.delete(input), musicContract.songs.delete),
      makeLocal: (input) =>
        settle(() => client.songs.makeLocal(input), musicContract.songs.makeLocal),
    },
    deletedSongs: {
      list: () => settle(() => client.deletedSongs.list(), musicContract.deletedSongs.list),
      get: (input) => settle(() => client.deletedSongs.get(input), musicContract.deletedSongs.get),
      restore: (input) =>
        settle(() => client.deletedSongs.restore(input), musicContract.deletedSongs.restore),
    },
    folders: {
      put: (input) => settle(() => client.folders.put(input), musicContract.folders.put),
      remove: (input) => settle(() => client.folders.remove(input), musicContract.folders.remove),
    },
    changes: {
      read: (input) => settle(() => client.changes.read(input), musicContract.changes.read),
    },
    library: {
      readerPass: (input) =>
        settle(() => client.library.readerPass(input), musicContract.library.readerPass),
      readerChallenge: (signal) =>
        settle(
          () => client.library.readerChallenge({}, { signal }),
          musicContract.library.readerChallenge
        ),
      publish: (input) =>
        settle(
          () => client.library.publish({ ...input, categories: listOf(input.categories) }),
          musicContract.library.publish
        ),
      publishAgain: (input) =>
        settle(
          () => client.library.publishAgain({ ...input, categories: listOf(input.categories) }),
          musicContract.library.publishAgain
        ),
      takeDown: (input) =>
        settle(() => client.library.takeDown(input), musicContract.library.takeDown),
      listOwn: () => settle(() => client.library.listOwn(), musicContract.library.listOwn),
      getOwn: (input) => settle(() => client.library.getOwn(input), musicContract.library.getOwn),
      figures: () => settle(() => client.library.figures(), musicContract.library.figures),
      countDownload: (input) =>
        settle(() => client.library.countDownload(input), musicContract.library.countDownload),
    },
    reviews: {
      put: (input) => settle(() => client.reviews.put(input), musicContract.reviews.put),
      remove: (input) => settle(() => client.reviews.remove(input), musicContract.reviews.remove),
      getOwn: (input) => settle(() => client.reviews.getOwn(input), musicContract.reviews.getOwn),
    },
    shares: {
      create: (input) => settle(() => client.shares.create(input), musicContract.shares.create),
      end: (input) => settle(() => client.shares.end(input), musicContract.shares.end),
    },
    reports: {
      send: (input) => settle(() => client.reports.send(input), musicContract.reports.send),
    },
    notices: {
      list: () => settle(() => client.notices.list(), musicContract.notices.list),
      markRead: (input) =>
        settle(() => client.notices.markRead(input), musicContract.notices.markRead),
    },
    profile: {
      get: () => settle(() => client.profile.get(), musicContract.profile.get),
      setSignsEdits: (input) =>
        settle(() => client.profile.setSignsEdits(input), musicContract.profile.setSignsEdits),
      update: (input) =>
        settle(
          () => client.profile.update({ ...input, links: listOf(input.links) }),
          musicContract.profile.update
        ),
    },
    public: {
      songs: {
        // Each page of the Song Library read, timed where it came (the first page, Show more, an
        // author's songs).
        async list(input) {
          const read = span('timing.library.page');
          const got = await settle(
            () => client.public.songs.list(listInput(input)),
            musicPublicContract.songs.list
          );
          if (got.ok) read();
          return got;
        },
        get: (input) => settle(() => client.public.songs.get(input), musicPublicContract.songs.get),
        file: (input) =>
          settle(() => client.public.songs.file(input), musicPublicContract.songs.file),
        versions: (input) =>
          settle(
            () => client.public.songs.versions({ ids: listOf(input.ids) }),
            musicPublicContract.songs.versions,
            { unasked: true }
          ),
        receipts: (input) =>
          settle(
            () => client.public.songs.receipts({ songs: listOf(input.songs) }),
            musicPublicContract.songs.receipts,
            { unasked: true }
          ),
      },
      authors: {
        get: (input) =>
          settle(
            () => client.public.authors.get(authorInput(input)),
            musicPublicContract.authors.get
          ),
        find: (input) =>
          settle(() => client.public.authors.find(input), musicPublicContract.authors.find),
      },
      shares: {
        get: (input) =>
          settle(() => client.public.shares.get(input), musicPublicContract.shares.get),
        file: (input) =>
          settle(() => client.public.shares.file(input), musicPublicContract.shares.file),
      },
    },
  };
}
