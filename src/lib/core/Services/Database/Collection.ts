import ZangoDb from "@insertish/zangodb"

export type BaseObject = Object & {
    id: string | null
}

export interface Collection<T extends BaseObject> {
    remove(query: Query<T>): Promise<void>

    removeById(id: string): Promise<void>

    insert(data: T): Promise<void>

    update(query: Query<T>, data: T): Promise<void>

    updateById(id: string, data: T): Promise<void>

    findOne(query: Query<T>): Promise<T | null>

    findOneById(id: string): Promise<T | null>

    find(query: Query<T>): Promise<T[]>

    updateWith(query: Record<string, unknown>, spec: UpdateSpec): Promise<void>
}

/**
 * zangodb's update operators as they are. `$set` of an undefined value leaves an own key, `$unset`
 * removes the key (plan fact F17). Each field name is a dotted path to zangodb, so a name holding a
 * "." or starting with "$" does not name a field.
 */
export type UpdateSpec = {
    $set?: Record<string, unknown>
    $unset?: Record<string, "">
}

/** What zangodb's collection keeps of its database, which its types leave out. */
type ConnectionCallback = (error: unknown, connection?: IDBDatabase) => void
type ConnectedCollection = ZangoDb.Collection & {_db: {_getConn(cb: ConnectionCallback): void}}

/** Settles as `transaction` ends: once it is on disk, or with the reason it was undone. */
function endOf(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.addEventListener("complete", () => resolve())
        transaction.addEventListener("abort", () => {
            reject(transaction.error ?? new DOMException("The write was undone", "AbortError"))
        })
    })
}

/**
 * Runs `write` on `collection` and answers once what it wrote is on disk, or rejects with the reason
 * it is not. zangodb does not do this alone: its update and remove answer before their transaction
 * is committed, and its insert never answers when the commit is undone. A browser undoes a commit
 * on a full disk (QuotaExceededError), after every request of it succeeded, so a save answered
 * earlier would say a song is stored that is not.
 *
 * zangodb opens a connection of its own for each call, and its transaction on it: `write` gets the
 * collection with one that says when its transactions end. What is written stays zangodb's.
 */
async function committed(
    collection: ZangoDb.Collection,
    write: (collection: ZangoDb.Collection) => Promise<void>
): Promise<void> {
    const {_db: db} = collection as ConnectedCollection
    const ends: Promise<void>[] = []
    let undone: (reason: unknown) => void = () => {}
    const failure = new Promise<never>((_, reject) => undone = reject)
    const watched: ConnectedCollection = Object.create(collection, {
        _db: {
            value: Object.create(db, {
                _getConn: {
                    value: (cb: ConnectionCallback) => db._getConn((error, connection) => {
                        if (connection !== undefined) {
                            const open = connection.transaction.bind(connection)
                            connection.transaction = (...args) => {
                                const transaction = open(...args)
                                const end = endOf(transaction)
                                end.catch(undone)
                                ends.push(end)
                                return transaction
                            }
                        }
                        cb(error, connection)
                    })
                }
            })
        }
    })
    await Promise.race([write(watched), failure])
    await Promise.all(ends)
}

export class ZangoCollection<T extends BaseObject> implements Collection<T> {
    private instance: ZangoDb.Collection

    constructor(collection: ZangoDb.Collection) {
        this.instance = collection
    }

    insert(data: T): Promise<void> {
        return committed(this.instance, collection => collection.insert(data))
    }

    // Not `committed`: listing the songs writes an id into a song that has none with this
    // (zangoStorage.ts, ensureMigration), and a write it cannot make must not fail the listing.
    update(query: Query<T>, data: T): Promise<void> {
        return this.instance.update(query as Object, data)
    }

    updateById(id: string, data: T): Promise<void> {
        return committed(this.instance, collection => collection.update({id}, data))
    }

    findOne(query: Query<T>): Promise<T | null> {
        return this.instance.findOne(query as Object) as Promise<T | null>
    }

    find(query: Query<T>): Promise<T[]> {
        return this.instance.find(query as Object).toArray() as Promise<T[]>
    }

    findOneById(id: string): Promise<T | null> {
        return this.instance.findOne({id}) as Promise<T | null>
    }

    remove(query: Query<T>): Promise<void> {
        return committed(this.instance, collection => collection.remove(query as Object))
    }

    removeById(id: string): Promise<void> {
        return committed(this.instance, collection => collection.remove({id}))
    }

    // The query may name `_id`, which Query<T> does not know: it picks one record by its key.
    updateWith(query: Record<string, unknown>, spec: UpdateSpec): Promise<void> {
        return committed(this.instance, collection => collection.update(query, spec))
    }
}

// this black magic type excludes all keys from an object which aren't strings, numbers or null
export type Query<T> = Partial<T> & Partial<Record<keyof T, QueryableTypes>>
type QueryableTypes = string | number | null

