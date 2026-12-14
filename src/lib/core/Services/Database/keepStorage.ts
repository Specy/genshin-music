// Asks the browser to keep the App's storage (navigator.storage.persist()), so that it is not
// cleared when the device runs low on space. Asked only when the person does something: the
// welcome card's two buttons, and every save of a song, folder or theme (the song storage). Never
// at start: Firefox shows a prompt for it, and a prompt nobody asked for is one people refuse.
//
// Once the storage is kept, nothing is asked again. A refusal is not remembered here: Chromium
// decides by itself and may grant it later, and Firefox remembers the person's answer, so asking
// again on the next save shows no second prompt. Saves that come while one ask is under way share it.
//
// A refusal is said (whenStorageNotKept) once per page load, and only to a person who has something
// to lose. A browser without the API is never told anything: there is nothing it could do.

let asking: Promise<boolean | null> | null = null
let kept = false
let told = false
let sayNotKept: (() => void) | null = null

/** What to do the first time an ask is refused while there is data. The App's shell sets it. */
export function whenStorageNotKept(say: () => void): void {
    sayNotKept = say
}

/**
 * Asks to keep the storage, and answers whether it is kept. `hasData` says whether the person has
 * anything stored: a save has, and leaves it out.
 */
export async function keepStorage(hasData: () => boolean | Promise<boolean> = () => true): Promise<boolean> {
    const answer = await ask()
    if (answer !== false || told || !sayNotKept) return answer === true
    told = true
    if (await Promise.resolve().then(hasData).catch(() => false)) sayNotKept()
    else told = false
    return false
}

// True or false, the browser's answer (false when the ask failed); null, a browser without the API.
function ask(): Promise<boolean | null> {
    if (kept) return Promise.resolve(true)
    if (asking) return asking
    const storage = typeof navigator === "undefined" ? undefined : navigator.storage
    if (!storage?.persist || !storage.persisted) return Promise.resolve(null)
    asking = storage.persisted()
        .then(persisted => persisted || storage.persist())
        .then(persisted => {
            kept = persisted
            return persisted
        })
        .catch(error => {
            console.error(error)
            return false
        })
        .finally(() => {
            asking = null
        })
    return asking
}

/** Whether the storage is kept, without asking for it. */
export async function storageIsKept(): Promise<boolean> {
    if (kept) return true
    const storage = typeof navigator === "undefined" ? undefined : navigator.storage
    if (!storage?.persisted) return false
    try {
        kept = await storage.persisted()
    } catch {
        return false
    }
    return kept
}
