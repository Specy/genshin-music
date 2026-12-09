/**
 * The signed-in person's own music profile and notices, as last read, kept in this browser
 * (localStorage, which every tab of the App shares) for the Account they belong to: a page loaded
 * again, or another tab, shows them without asking the music service's Worker for them again while
 * they are fresh enough (AccountStore.load). Only one Account's are kept: another Account's read
 * replaces them, and signing out forgets them, as does the App finding nobody signed in. What is
 * read back is checked against the Contract's own shapes, so a copy left by another build, or
 * changed by hand, is never shown: it is read again from the service.
 *
 * Loaded by the App's start (./start.ts) only while the music switch is on.
 */
import { musicContract } from '@specy/specy-client/music';
import type { AccountKept, AccountKeeper } from '$stores/AccountStore.svelte';
import { answersContract } from './publicReads';

/** How a date is written, so that it is read back as one. */
const DATE = '$date';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** JSON.stringify's replacer: a Date (seen in its holder, before its own toJSON) as `{ $date }`. */
function writeDates(this: unknown, key: string, value: unknown): unknown {
  const original = isRecord(this) ? this[key] : undefined;
  return original instanceof Date ? { [DATE]: original.getTime() } : value;
}

/** JSON.parse's reviver: `{ $date }` as the Date it was. */
function readDates(_key: string, value: unknown): unknown {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value[DATE] === 'number')
    return new Date(value[DATE]);
  return value;
}

/**
 * The profile and notices kept in `storage` under `key`. With no storage, or one that refuses (some
 * private modes), nothing is kept and every load reads the service, as before.
 */
export function browserAccountKeeper(
  key: string,
  storage: () => Storage | null = () => (typeof localStorage === 'undefined' ? null : localStorage)
): AccountKeeper {
  return {
    async read(account) {
      let value: unknown;
      try {
        value = JSON.parse(storage()?.getItem(key) ?? 'null', readDates);
      } catch {
        return null;
      }
      if (!isRecord(value) || value['account'] !== account) return null;
      const { at, ownProfile, notices } = value;
      if (typeof at !== 'number' || !Number.isFinite(at)) return null;
      if (ownProfile !== null && !(await answersContract(ownProfile, musicContract.profile.get)))
        return null;
      if (!(await answersContract({ notices }, musicContract.notices.list))) return null;
      return { account, at, ownProfile, notices } as AccountKept;
    },
    write(kept) {
      try {
        storage()?.setItem(key, JSON.stringify(kept, writeDates));
      } catch {
        // Full or refused: nothing is kept, and the next load reads the service.
      }
    },
    forget() {
      try {
        storage()?.removeItem(key);
      } catch {
        // Nothing could be kept there either.
      }
    },
  };
}
