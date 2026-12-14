/**
 * The App's error logs as builds before Recent Errors kept them (`<APP_NAME>_Error_Logs`: the whole
 * text of each error, where it was caught, its time, page with query, count and code), moved once
 * into the error log's store, cleaned as every entry is, and the old key deleted (specy-services'
 * error reports plan, "Old data"). An old log has no build: the Dashboard reads its stack against
 * the build of the document it is sent in, and says it is a guess.
 */
import {
  cleanEntry,
  cleanErrorTextWithin,
  ENTRY_COUNT_MAX,
  ENTRY_MESSAGE_MAX,
  ENTRY_STACK_MAX,
  ErrorEntry,
  ERRORS_MAX,
  minuteOf,
  type ErrorKind,
} from '@specy/specy-client/errors';
import { ErrorName, ReportCode } from '@specy/specy-client/events';

/** Where each old source of a log goes: how it was caught, and the App's word for where. */
const OLD_SOURCES: Readonly<Record<string, { kind: ErrorKind; source?: string; name?: string }>> = {
  uncaught: { kind: 'uncaught' },
  rejection: { kind: 'rejection' },
  console: { kind: 'logged', source: 'console' },
  // A toast's and a sync line's text was what the person was shown, not an error's: no name to read.
  toast: { kind: 'shown', source: 'toast', name: 'Toast' },
  sync: { kind: 'logged', source: 'sync', name: 'Sync' },
};

/** "Name: message" on an error's first line, as the old logs wrote it (formatError). */
const NAMED = /^([A-Za-z_$][A-Za-z0-9_$.]*): ([\s\S]*)$/;

function field(value: object, name: string): unknown {
  return Reflect.get(value, name);
}

/** One old log as an error entry, cleaned; null for what cannot be read. */
export function entryOfOldLog(log: unknown): ErrorEntry | null {
  if (typeof log !== 'object' || log === null) return null;
  const source = field(log, 'source');
  const message = field(log, 'message');
  const time = field(log, 'time');
  const count = field(log, 'count');
  const page = field(log, 'page');
  const code = ReportCode.safeParse(field(log, 'code'));
  const from = typeof source === 'string' ? OLD_SOURCES[source] : undefined;
  if (from === undefined || typeof message !== 'string' || typeof time !== 'number') return null;
  if (!Number.isSafeInteger(time) || time < 0) return null;
  // What the old log said before the error itself, which the new one says by its kind.
  const text = from.kind === 'rejection' ? message.replace(/^Unhandled rejection: /, '') : message;
  // The causes the old log added after the error are left out: an entry's causes are read apart.
  const [first = '', ...rest] = text.split('\nCaused by: ')[0].split('\n');
  const named = from.name === undefined ? NAMED.exec(first) : null;
  const name = from.name ?? (named && ErrorName.safeParse(named[1]).success ? named[1] : 'Error');
  const said = from.name === undefined ? (named?.[2] ?? first) : text;
  const stack = from.name === undefined ? rest.join('\n').trim() : '';
  const at = minuteOf(time);
  const entry = ErrorEntry.safeParse({
    kind: from.kind,
    ...(from.source === undefined ? {} : { source: from.source }),
    name,
    message: cleanErrorTextWithin(said, ENTRY_MESSAGE_MAX),
    ...(stack === '' ? {} : { stack: cleanErrorTextWithin(stack, ENTRY_STACK_MAX) }),
    count:
      typeof count === 'number' && Number.isSafeInteger(count) && count >= 1
        ? Math.min(count, ENTRY_COUNT_MAX)
        : 1,
    firstAt: at,
    lastAt: at,
    page: typeof page === 'string' ? page : '',
    ...(code.success ? { code: code.data } : {}),
  });
  return entry.success ? cleanEntry(entry.data) : null;
}

/** The old logs as entries, the last ERRORS_MAX of them; what cannot be read is left out. */
export function entriesOfOldLogs(value: unknown): ErrorEntry[] {
  if (!Array.isArray(value)) return [];
  const logs: readonly unknown[] = value;
  return logs.flatMap((log) => entryOfOldLog(log) ?? []).slice(-ERRORS_MAX);
}

/**
 * Moves the logs under `oldKey` into the entries under `newKey`, before them, as they are older,
 * and deletes `oldKey`. Done once: there is nothing under `oldKey` after it. Silent when storage
 * fails; an unreadable old value is deleted all the same.
 */
export function moveOldLogs(storage: Storage, oldKey: string, newKey: string): void {
  try {
    const old = storage.getItem(oldKey);
    if (old === null) return;
    let moved: ErrorEntry[] = [];
    try {
      moved = entriesOfOldLogs(JSON.parse(old));
    } catch {
      // Not JSON: nothing to move.
    }
    if (moved.length > 0) {
      let kept: unknown[] = [];
      try {
        const now: unknown = JSON.parse(storage.getItem(newKey) ?? '[]');
        if (Array.isArray(now)) kept = now;
      } catch {
        // The error log drops what it cannot read.
      }
      storage.setItem(newKey, JSON.stringify([...moved, ...kept].slice(-ERRORS_MAX)));
    }
    storage.removeItem(oldKey);
  } catch {
    // Storage blocked or full: the old logs stay where they are, and are tried again next time.
  }
}
