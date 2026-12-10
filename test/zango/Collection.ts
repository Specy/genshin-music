// zangodb's collections, as the zangodb build used them (see ./Database.ts). Deleted in phase 5.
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

export class ZangoCollection<T extends BaseObject> implements Collection<T> {
    private instance: ZangoDb.Collection

    constructor(collection: ZangoDb.Collection) {
        this.instance = collection
    }

    insert(data: T): Promise<void> {
        return this.instance.insert(data)
    }

    update(query: Query<T>, data: T): Promise<void> {
        return this.instance.update(query as Object, data)
    }

    updateById(id: string, data: T): Promise<void> {
        return this.instance.update({id}, data)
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
        return this.instance.remove(query as Object)
    }

    removeById(id: string): Promise<void> {
        return this.instance.remove({id})
    }

    // The query may name `_id`, which Query<T> does not know: it picks one record by its key.
    updateWith(query: Record<string, unknown>, spec: UpdateSpec): Promise<void> {
        return this.instance.update(query, spec)
    }
}

// this black magic type excludes all keys from an object which aren't strings, numbers or null
export type Query<T> = Partial<T> & Partial<Record<keyof T, QueryableTypes>>
type QueryableTypes = string | number | null

