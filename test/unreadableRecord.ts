// A record the browser can no longer read, for the tests: Chromium keeps a large value in a file of
// its own, and when that file is gone every read of the value fails with NotReadableError, while
// reads of keys still work and every other record is read as before (plan
// docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, F22 to F25, measured with
// scripts/bench/unreadableValue.mjs). fake-indexeddb cannot lose a file, so a Dexie middleware
// fails the same reads here. The real thing is tried in a browser by scripts/bench/upgradeFromV4.mjs.
import type {DBCore, DBCoreTable, Middleware} from 'dexie'

/** The error Chromium gives for such a read, word for word. */
export function notReadable(): DOMException {
    return new DOMException('Data lost due to missing file. Affected record should be considered irrecoverable', 'NotReadableError')
}

function sameKey(a: unknown, b: unknown): boolean {
    try {
        return indexedDB.cmp(a, b) === 0
    } catch {
        return false
    }
}

/** What `unreadableRecords` answers: the middleware, and how many reads of a value it failed. */
export type Unreadable = {
    readonly middleware: Middleware<DBCore>
    /** The reads it failed so far. */
    readonly failed: () => number
    /** Makes the records readable again (the file is back), or every one of them unreadable again. */
    lose(lost: boolean): void
}

/**
 * A middleware for `db.use()` that fails every read of the value of the records `keys` of the store
 * `store`: `get`, `getMany`, a query for values that would answer one, and any cursor over the
 * store's values (it would stop at the record, F26). Reads of keys alone pass, and so do writes
 * and deletions (F24); a put or a deletion of such a record makes it readable, as a put over it
 * makes it whole in a browser (F24), until `lose(true)`.
 */
export function unreadableRecords(store: string, keys: readonly unknown[]): Unreadable {
    let lost = true
    let failed = 0
    /** The records written or deleted since they were lost. */
    const written: unknown[] = []
    const isLost = (key: unknown) =>
        lost && keys.some(each => sameKey(each, key)) && !written.some(each => sameKey(each, key))
    const fail = () => {
        failed++
        return Promise.reject(notReadable())
    }
    const middleware: Middleware<DBCore> = {
        stack: 'dbcore',
        name: `unreadable ${store}`,
        create: down => ({
            ...down,
            table(name: string): DBCoreTable {
                const table = down.table(name)
                if (name !== store) return table
                const primaryKeyOf = (value: unknown) => table.schema.primaryKey.extractKey?.(value)
                return {
                    ...table,
                    get: request => isLost(request.key) ? fail() : table.get(request),
                    getMany: request => request.keys.some(isLost) ? fail() : table.getMany(request),
                    query: async request => {
                        const answer = await table.query(request)
                        if (request.values === false) return answer
                        return answer.result.some(value => isLost(primaryKeyOf(value))) ? fail() : answer
                    },
                    openCursor: request => keys.some(isLost) && request.values !== false ? fail() : table.openCursor(request),
                    mutate: async request => {
                        const answer = await table.mutate(request)
                        if (request.type === 'put' || request.type === 'add') {
                            const mutated = request.keys ?? request.values.map(primaryKeyOf)
                            written.push(...mutated)
                        } else if (request.type === 'delete') {
                            written.push(...request.keys)
                        }
                        return answer
                    },
                }
            },
        }),
    }
    return {
        middleware,
        failed: () => failed,
        lose: now => {
            lost = now
            written.length = 0
        },
    }
}
