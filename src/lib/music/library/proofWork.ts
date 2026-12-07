/**
 * Proof of work in a Web Worker [0046]: what the page and a worker of ./proof.worker.ts tell each
 * other, and the worker's half. The page gives each worker the challenge with its own first counter
 * and the step between its counters, as many as there are workers, so that they share the counters
 * between them; a worker answers the counter that solved it, or null when none of its own did, and
 * stops on `stop`. The worker loads @specy/specy-client/music/proof alone, which imports nothing.
 */
import { solveReaderChallenge, type ReaderProofSolution } from '@specy/specy-client/music/proof';
import type { ReaderChallenge } from '../contract';

/**
 * The only key derivation a challenge asks for (the Contract's READER_CHALLENGE_ALGORITHM), written
 * here so that the worker loads nothing of the Contract.
 */
const ALGORITHM: ReaderChallenge['parameters']['algorithm'] = 'PBKDF2/SHA-256';

/** What the page asks of a worker: to work on a challenge from `start`, `step` apart, or to stop. */
export type ProofRequest =
  | {
      readonly kind: 'solve';
      readonly challenge: ReaderChallenge;
      readonly start: number;
      readonly step: number;
    }
  | { readonly kind: 'stop' };

/** What a worker answers: the solution, or null when none of its counters solves the challenge. */
export interface ProofAnswer {
  readonly solution: ReaderProofSolution | null;
}

/** What of a worker's global scope the work uses. */
export interface ProofScope {
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: ProofAnswer): void;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** The challenge as the page sent it; null for anything else. */
function challengeOf(value: unknown): ReaderChallenge | null {
  if (!isRecord(value) || typeof value.signature !== 'string') return null;
  const p = value.parameters;
  if (!isRecord(p) || p.algorithm !== ALGORITHM || !isRecord(p.data)) return null;
  const { cost, expiresAt, keyLength, keyPrefix, keySignature, nonce, salt } = p;
  if (!isWhole(cost) || !isWhole(expiresAt) || !isWhole(keyLength)) return null;
  if (
    typeof keyPrefix !== 'string' ||
    typeof keySignature !== 'string' ||
    typeof nonce !== 'string' ||
    typeof salt !== 'string'
  )
    return null;
  const data: Record<string, string> = {};
  for (const [key, text] of Object.entries(p.data)) {
    if (typeof text !== 'string') return null;
    data[key] = text;
  }
  return {
    parameters: {
      algorithm: ALGORITHM,
      cost,
      data,
      expiresAt,
      keyLength,
      keyPrefix,
      keySignature,
      nonce,
      salt,
    },
    signature: value.signature,
  };
}

/** The page's request; null for anything else. */
export function proofRequestOf(value: unknown): ProofRequest | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'stop') return { kind: 'stop' };
  if (value.kind !== 'solve' || !isWhole(value.start) || !isWhole(value.step) || value.step < 1)
    return null;
  const challenge = challengeOf(value.challenge);
  return challenge === null
    ? null
    : { kind: 'solve', challenge, start: value.start, step: value.step };
}

/** A worker's answer; undefined for anything else. */
export function proofAnswerOf(value: unknown): ReaderProofSolution | null | undefined {
  if (!isRecord(value) || !('solution' in value)) return undefined;
  const solution = value.solution;
  if (solution === null) return null;
  if (
    !isRecord(solution) ||
    !isWhole(solution.counter) ||
    typeof solution.derivedKey !== 'string' ||
    typeof solution.time !== 'number'
  )
    return undefined;
  return { counter: solution.counter, derivedKey: solution.derivedKey, time: solution.time };
}

/** The worker's half: works on each challenge it is given, the last one only, until told to stop. */
export function serveProofWork(scope: ProofScope): void {
  let working: AbortController | null = null;
  scope.addEventListener('message', (event) => {
    const request = proofRequestOf(event.data);
    if (request === null) return;
    working?.abort();
    working = null;
    if (request.kind === 'stop') return;
    const own = new AbortController();
    working = own;
    const { challenge, start, step } = request;
    solveReaderChallenge(challenge, { start, step, signal: own.signal }).then(
      (solution) => {
        if (!own.signal.aborted) scope.postMessage({ solution });
      },
      (error: unknown) => {
        console.warn('library: the work did not run', error);
        if (!own.signal.aborted) scope.postMessage({ solution: null });
      }
    );
  });
}
