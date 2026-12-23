/**
 * JSON with every object's keys in order, so that two equal values read the same whatever order
 * their fields were written in. Undefined fields are left out, as JSON.stringify leaves them, and
 * so is the database's own `_id`, which is no part of what was stored.
 */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
    if (typeof value === 'object' && value !== null) {
        const object = value as Record<string, unknown>
        const keys = Object.keys(object)
            .filter((key) => key !== '_id' && object[key] !== undefined)
            .sort()
        return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`
    }
    return JSON.stringify(value) ?? 'null'
}
