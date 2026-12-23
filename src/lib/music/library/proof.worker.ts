/**
 * The Web Worker that works out a challenge of proof of work [0046] (./proofWork.ts), started by the
 * page's check (./readerCheck.ts, workCheck) through Vite's `?worker`, from a file of the App's own
 * origin: nothing is made from a blob, and the pages' content policy is the same.
 */
import { serveProofWork } from './proofWork';

serveProofWork(self);
