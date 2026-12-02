// `.svelte.ts` so that its state is reactive. Not collected as a suite (vitest's include is
// `test/**/*.test.ts`).
//
// An editor as the Composer is one: a ComposedSong with its history of edits, held through the
// EditorSession it saves through (Composer.svelte's `editing`), clean exactly while its history
// sits at its savepoint. The Composer's own component needs the App's audio, canvas and services,
// which no test here stands up, so this probe makes the calls the Composer makes, with a real song
// and a real history: it opens a song through the session, saves it through the session with its
// history when the switch is on and as the App always did otherwise, and opens a newer version in
// its place when it holds no unsaved change.
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {EditorSession} from '../src/lib/music/editorSession.svelte'

/** `fallback` is the save the App made before sync, which the probe makes when sync does not. */
export function editorProbe(fallback: (song: SerializedSong) => Promise<void>) {
    let song: ComposedSong | null = $state.raw(null)
    let reloads = $state(0)
    /** The songs the editor went on with in place of the one it held, as the page's address follows. */
    const moves: [string, string][] = []
    const probe = {
        get song() { return song },
        get reloads() { return reloads },
        moves,
    }
    /** Shows `next` with a history of its own, as the Composer's loadSong does. */
    function show(next: SerializedSong): ComposedSong {
        const parsed = ComposedSong.deserialize(next)
        parsed.attachHistory()
        song = parsed
        return parsed
    }
    let session: EditorSession | null = null
    const stop = $effect.root(() => {
        const made = new EditorSession({
            songId: () => song?.id ?? null,
            clean: () => song?.history?.isDirty !== true,
            reload: (next, opened) => {
                show(next)
                made.hold(opened)
                reloads += 1
            },
            moved: (from, to) => { moves.push([from, to]) },
        })
        session = made
    })
    const own = () => {
        if (session === null) throw new Error('no session')
        return session
    }
    const held = () => {
        if (song === null) throw new Error('no song')
        return song
    }
    return {
        probe,
        get session() { return own() },
        /** Opens the stored song `id`, as the Composer opens one from its menu. */
        async open(id: string) {
            const opened = await own().open(id)
            if (opened === null) throw new Error(`no song ${id}`)
            show(opened.song)
            own().hold(opened.opened)
        },
        /** Shows `read`, a stored song read with no version, as the Composer does before sync runs. */
        showRead(read: SerializedSong) {
            show(read)
            own().hold(null, read)
        },
        /** An edit not saved yet, recorded in the history: a column added, and the tempo `bpm`. */
        edit(bpm: number) {
            const now = held()
            now.addColumns(1, 'end')
            now.bpm = bpm
        },
        /** Saves as the Composer's updateSong does: through sync when the switch is on. */
        async save(): Promise<'sync' | 'before'> {
            const now = held()
            const through = own().tracks(now.id) && (await own().save(now, now.history))
            if (!through) {
                await fallback(now.serialize())
                now.history?.markSavepoint()
            }
            return through ? 'sync' : 'before'
        },
        stop,
    }
}

/**
 * A session for an editor whose song and count of changes the test holds itself, as the VSRG
 * Composer's page does (its own component needs the App's canvas and audio): made in an effect root,
 * as a component makes it.
 */
export function sessionFor(parts: ConstructorParameters<typeof EditorSession>[0]) {
    const made: {session: EditorSession | null} = {session: null}
    const stop = $effect.root(() => {
        made.session = new EditorSession(parts)
    })
    const {session} = made
    if (session === null) throw new Error('no session')
    return {session, stop}
}
