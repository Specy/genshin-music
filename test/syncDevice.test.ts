import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {SONG_FILE_COMPRESSION, SONG_FILE_GZIP_LEVEL, decodeSongFile, encodeSongFile, sameContent, sameSong} from '../src/lib/sync/songFile'
import {
    handleSongFileMessage,
    startSongFileWorker,
    type SongFileWorkerRequest,
    type SongFileWorkerResponse,
    type SongFileWorkerScope,
} from '../src/lib/sync/songFileWorkerService'
import {createSongFileCodec, type SongFileWorkerLike} from '../src/lib/sync/songFileWorker'
import {SONG_FILE_MAX_BYTES} from '../src/lib/sync/service'
import {MUSIC_SERVICE_ORIGIN, isMusicServiceAddress} from '../src/lib/sync/config'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'
import {FIRST_READ_SLOW_MS, FIRST_READ_STUCK_MS, watchFirstRead} from '../src/lib/sync/firstReadWatch'
import {missedWrites} from '../src/lib/sync/outsideMemory'
import {newSongRecord} from '../src/lib/sync/rules'
import {listenToLibrary, noteMissedWrites, syncHooks, type SyncListener} from '../src/lib/sync/hooks'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {browserDevice} from '../src/lib/sync/browserDevice'
import {SyncEngine, type PageVisibility, type SyncClock} from '../src/lib/sync/engine'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {broadcastTabs, inMemoryTabs, inTabLock, type SyncLock} from '../src/lib/sync/tabs'
import {inMemoryDevice} from '../src/lib/sync/device'
import {MemoryGivenUp, MemoryReplaced} from '../src/lib/sync/replaced'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {Folder} from '../src/lib/core/Folder'
import {_folderService} from '../src/lib/core/Services/FolderService'
import {APP_NAME, songService} from './imports'
import {buildComposedSong, buildRecordedSong} from './builders'

// What sync needs of the device: a song's file as it travels, the memory beside the songs, the
// address the service worker keeps nothing from, and what the stores tell sync.

describe('a song\'s file as it travels', () => {
    const song = {...buildComposedSong().serialize(), id: 'song-1', folderId: null}

    it('is the stored song, compressed with gzip, and comes back the same', () => {
        const bytes = encodeSongFile(song)
        expect(SONG_FILE_COMPRESSION).toBe('gzip')
        expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b])
        expect(bytes.length).toBeLessThan(JSON.stringify(song).length)
        const back = decodeSongFile(bytes, 'song-1')
        expect(back).not.toBeNull()
        expect(back && sameSong(back, song)).toBe(true)
        expect(back?.data.appName).toBe(APP_NAME)
    })

    it('takes the ID the service gave it, and leaves the database\'s own key behind', () => {
        const back = decodeSongFile(encodeSongFile({...song, _id: 7} as typeof song), 'other-id')
        expect(back?.id).toBe('other-id')
        expect(back && '_id' in back).toBe(false)
    })

    it('is no song when it is not gzip, not JSON or not shaped as a song', () => {
        expect(decodeSongFile(new Uint8Array([1, 2, 3]), 'x')).toBeNull()
        expect(decodeSongFile(encodeSongFile({...song, name: 3} as unknown as typeof song), 'x')).toBeNull()
    })

    it('keeps a recorded song well under the limit', () => {
        const recorded = {...buildRecordedSong().serialize(), id: 'r', folderId: null}
        expect(encodeSongFile(recorded).length).toBeLessThan(SONG_FILE_MAX_BYTES)
    })

    it('two songs that hold the same are the same, whatever the order of their fields', () => {
        const reordered = Object.fromEntries(Object.entries(song).reverse()) as typeof song
        expect(sameSong(song, reordered)).toBe(true)
        expect(sameSong(song, {...song, bpm: song.bpm + 1})).toBe(false)
    })

    it('uses level 6 gzip compression', () => {
        expect(SONG_FILE_GZIP_LEVEL).toBe(6)
    })

    it('two songs hold the same content when only their ID, name, folder or memory of the Song Library differ', () => {
        expect(sameContent(song, {...song, id: 'other', name: 'Renamed', folderId: 'folder-1'})).toBe(true)
        expect(sameContent(song, {...song, library: {publishedAs: {id: 'published-song-00042'}}})).toBe(true)
        expect(sameContent(song, {...song, bpm: song.bpm + 1})).toBe(false)
    })

    describe('worker codec', () => {
        function fakeWorker() {
            const messageListeners: Array<(event: MessageEvent<SongFileWorkerResponse>) => void> = []
            const errorListeners: Array<() => void> = []
            const inbox: SongFileWorkerRequest[] = []
            let terminated = false
            const worker: SongFileWorkerLike = {
                postMessage(message) {
                    inbox.push(structuredClone(message))
                },
                addEventListener(type: 'message' | 'error' | 'messageerror', listener: unknown) {
                    if (type === 'message') messageListeners.push(listener as (event: MessageEvent<SongFileWorkerResponse>) => void)
                    else errorListeners.push(listener as () => void)
                },
                terminate() {
                    terminated = true
                },
            }
            const emit = (response: SongFileWorkerResponse) => {
                const cloned = structuredClone(response)
                for (const listener of messageListeners) listener({data: cloned} as MessageEvent<SongFileWorkerResponse>)
            }
            return {
                worker,
                inbox,
                isTerminated: () => terminated,
                ready() {
                    emit({type: 'ready'})
                },
                deliver(index = 0) {
                    const [request] = inbox.splice(index, 1)
                    const {response} = handleSongFileMessage(request)
                    emit(response)
                },
                crash() {
                    for (const listener of errorListeners) listener()
                },
            }
        }

        function inThreadWorker(): SongFileWorkerLike & {readonly terminated: () => boolean} {
            const clientMessageListeners: Array<(event: MessageEvent<SongFileWorkerResponse>) => void> = []
            const workerMessageListeners: Array<(event: MessageEvent<SongFileWorkerRequest>) => void> = []
            let terminated = false
            const scope: SongFileWorkerScope = {
                addEventListener(_type, listener) {
                    workerMessageListeners.push(listener)
                },
                postMessage(response) {
                    const cloned = structuredClone(response)
                    queueMicrotask(() => {
                        if (terminated) return
                        for (const listener of clientMessageListeners) {
                            listener({data: cloned} as MessageEvent<SongFileWorkerResponse>)
                        }
                    })
                },
            }
            startSongFileWorker(scope)
            return {
                postMessage(request) {
                    if (terminated) return
                    const cloned = structuredClone(request)
                    queueMicrotask(() => {
                        if (terminated) return
                        for (const listener of workerMessageListeners) {
                            listener({data: cloned} as MessageEvent<SongFileWorkerRequest>)
                        }
                    })
                },
                addEventListener(type: 'message' | 'error' | 'messageerror', listener: unknown) {
                    if (type === 'message') {
                        clientMessageListeners.push(listener as (event: MessageEvent<SongFileWorkerResponse>) => void)
                    }
                },
                terminate() {
                    terminated = true
                },
                terminated: () => terminated,
            }
        }

        it('holds requests until ready and round-trips encode and decode, even out of order', async () => {
            const created: ReturnType<typeof fakeWorker>[] = []
            const codec = createSongFileCodec(() => {
                const next = fakeWorker()
                created.push(next)
                return next.worker
            }, {idleMs: 0, silenceMs: 0})

            const second = {...song, id: 'song-2', bpm: song.bpm + 10}
            const firstEncode = codec.encode(song)
            const secondEncode = codec.encode(second)
            expect(created).toHaveLength(1)
            // Requests are held until the worker announces readiness.
            expect(created[0].inbox).toHaveLength(0)

            created[0].ready()
            expect(created[0].inbox).toHaveLength(2)

            // Resolve second before first to verify ID correlation.
            created[0].deliver(1)
            created[0].deliver(0)
            const [bytes1, bytes2] = await Promise.all([firstEncode, secondEncode])

            const decode1 = codec.decode(bytes1, 'song-1')
            const decode2 = codec.decode(bytes2, 'song-2')
            created[0].deliver(0)
            created[0].deliver(0)
            const [back1, back2] = await Promise.all([decode1, decode2])

            expect(back1 && sameSong(back1, song)).toBe(true)
            expect(back2 && sameSong(back2, second)).toBe(true)
            // Caller's Uint8Array must stay intact (never detached).
            expect(bytes1.byteLength).toBeGreaterThan(0)
            expect(bytes2.byteLength).toBeGreaterThan(0)
            codec.dispose()
            expect(created[0].isTerminated()).toBe(true)
        })

        it('runs end-to-end through startSongFileWorker with structuredClone and falls back on non-cloneable input without killing the worker', async () => {
            let spawns = 0
            const codec = createSongFileCodec(() => {
                spawns += 1
                return inThreadWorker()
            }, {idleMs: 0, silenceMs: 0})

            const bytes = await codec.encode(song)
            const back = await codec.decode(bytes, 'song-1')
            expect(back && sameSong(back, song)).toBe(true)
            expect(spawns).toBe(1)

            // Non-cloneable input (like a reactive proxy or function property) falls back per call
            // while keeping the healthy worker alive.
            const uncloneable = {...song, extra: () => {}} as unknown as typeof song
            const fallbackBytes = await codec.encode(uncloneable)
            expect(decodeSongFile(fallbackBytes, 'song-1')).not.toBeNull()

            const afterBytes = await codec.encode(song)
            expect(decodeSongFile(afterBytes, 'song-1')).not.toBeNull()
            expect(spawns).toBe(1)
            codec.dispose()
        })

        it('falls back synchronously on unavailable or crashed workers, respawns cleanly, and ignores stale worker events', async () => {
            const noWorker = createSongFileCodec(() => null, {idleMs: 0, silenceMs: 0})
            const syncBytes = await noWorker.encode(song)
            const syncBack = await noWorker.decode(syncBytes, 'song-1')
            expect(syncBack && sameSong(syncBack, song)).toBe(true)

            const created: ReturnType<typeof fakeWorker>[] = []
            const codec = createSongFileCodec(() => {
                const next = fakeWorker()
                created.push(next)
                return next.worker
            }, {idleMs: 0, silenceMs: 0})

            const inFlight = codec.encode(song)
            created[0].ready()
            created[0].crash()
            const recovered = await inFlight
            expect(created[0].isTerminated()).toBe(true)
            expect(decodeSongFile(recovered, 'song-1')).not.toBeNull()

            // Next call spawns a fresh worker instead of staying permanently disabled.
            const nextCall = codec.encode(song)
            expect(created).toHaveLength(2)
            created[1].ready()
            // A late error from the dead first worker must not disturb the replacement.
            created[0].crash()
            expect(created[1].isTerminated()).toBe(false)
            created[1].deliver(0)
            expect(decodeSongFile(await nextCall, 'song-1')).not.toBeNull()
            codec.dispose()
        })

        it('terminates a silent worker after the watchdog timeout, falls back, and respawns next call', async () => {
            vi.useFakeTimers()
            try {
                const created: ReturnType<typeof fakeWorker>[] = []
                const codec = createSongFileCodec(() => {
                    const next = fakeWorker()
                    created.push(next)
                    return next.worker
                }, {idleMs: 0, silenceMs: 400})

                // Worker never even announces ready.
                const stalled = codec.encode(song)
                vi.advanceTimersByTime(400)
                const fallbackBytes = await stalled
                expect(created[0].isTerminated()).toBe(true)
                expect(decodeSongFile(fallbackBytes, 'song-1')).not.toBeNull()

                // Next call spawns a fresh worker and completes normally.
                const next = codec.encode(song)
                expect(created).toHaveLength(2)
                created[1].ready()
                created[1].deliver(0)
                expect(decodeSongFile(await next, 'song-1')).not.toBeNull()
                codec.dispose()
            } finally {
                vi.useRealTimers()
            }
        })

        it('terminates an idle worker and respawns lazily on the next call', async () => {
            vi.useFakeTimers()
            try {
                const created: ReturnType<typeof fakeWorker>[] = []
                const codec = createSongFileCodec(() => {
                    const next = fakeWorker()
                    created.push(next)
                    return next.worker
                }, {idleMs: 500, silenceMs: 0})

                const p1 = codec.encode(song)
                created[0].ready()
                created[0].deliver(0)
                await p1
                expect(created[0].isTerminated()).toBe(false)

                vi.advanceTimersByTime(500)
                expect(created[0].isTerminated()).toBe(true)

                const p2 = codec.encode(song)
                expect(created).toHaveLength(2)
                created[1].ready()
                created[1].deliver(0)
                await p2
                codec.dispose()
            } finally {
                vi.useRealTimers()
            }
        })
    })
})

describe('the music App Service\'s address', () => {
    it('is empty for now, so the service worker forbids nothing more than before', () => {
        expect(MUSIC_SERVICE_ORIGIN).toBe('')
        expect(isMusicServiceAddress(new URL('https://example.com/rpc/songs/get'))).toBe(false)
    })

    it('once configured, matches every request to that origin and no other', () => {
        const origin = 'https://music.example'
        expect(isMusicServiceAddress(new URL('https://music.example/rpc/changes/read?x=1'), origin)).toBe(true)
        expect(isMusicServiceAddress(new URL('https://music.example.evil/rpc'), origin)).toBe(false)
        expect(isMusicServiceAddress(new URL('http://music.example/rpc'), origin)).toBe(false)
        expect(isMusicServiceAddress(new URL('https://app.example/rpc'), 'not an address')).toBe(false)
    })
})

describe('the device\'s memory of sync in IndexedDB', () => {
    it('changes a record in one step, so that changes made together are all kept', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        await memory.changeSong('s1', () => ({...newSongRecord('s1', 'p', 0), edit: 0}))
        await Promise.all(Array.from({length: 10}, () =>
            memory.changeSong('s1', stored => stored && {...stored, edit: stored.edit + 1})))
        expect((await memory.song('s1'))?.edit).toBe(10)
        await memory.changeSong('s1', () => undefined)
        expect(await memory.song('s1')).toBeUndefined()
    })

    it('starts an Account and the device at their defaults, and keeps what is set', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        expect(await memory.account('p')).toMatchObject({position: 0, allowance: null, lastPlace: 'account'})
        await memory.changeAccount('p', stored => ({...stored, position: 12, allowance: {allowed: 100, used: 3}}))
        expect(await memory.account('p')).toMatchObject({position: 12, allowance: {allowed: 100, used: 3}})
        expect((await memory.device()).session).toEqual({kind: 'signed-out'})
        await memory.changeDevice(stored => ({...stored, session: {kind: 'signed-in', profile: {id: 'p', displayName: null}}}))
        expect((await memory.device()).session.kind).toBe('signed-in')
    })

    it('holds the other version of a song whole, beside the record, with the time the service wrote each', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        const song = {...buildComposedSong().serialize(), id: 's1', folderId: null}
        const other = {version: 4, song, changedAt: 1_700_000_000_000}
        await memory.changeSong('s1', () => ({...newSongRecord('s1', 'p', 0), other, versionChangedAt: 1_600_000_000_000}))
        expect(await memory.song('s1')).toMatchObject({other, versionChangedAt: 1_600_000_000_000})
    })

    it('notes the writes of each song apart from its record, a Local Song\'s too', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        expect(await memory.writes('local-1')).toBeUndefined()
        await memory.changeWrites('local-1', () => ({id: 'local-1', mark: 'm2', content: 'm1', account: null}))
        expect(await memory.writes('local-1')).toEqual({id: 'local-1', mark: 'm2', content: 'm1', account: null})
        const account = {name: 'In the Account', folderId: 'f1'}
        await memory.changeWrites('s1', () => ({id: 's1', mark: 'm3', content: 'm3', account}))
        expect(await memory.writes('s1')).toEqual({id: 's1', mark: 'm3', content: 'm3', account})
        expect(await memory.song('local-1')).toBeUndefined()
        await memory.changeWrites('local-1', () => undefined)
        expect(await memory.writes('local-1')).toBeUndefined()
    })

    it('makes a developer\'s database from before the first published version anew, whichever it was', async () => {
        const song = {...buildComposedSong().serialize(), id: 's1', folderId: null}
        for (const version of [1, 2]) {
            const name = `sync-memory-${Math.random()}`
            await new Promise<void>((resolve, reject) => {
                const request = indexedDB.open(name, version)
                request.onupgradeneeded = () => {
                    const db = request.result
                    db.createObjectStore('songs', {keyPath: 'id'})
                    db.createObjectStore('folders', {keyPath: 'id'})
                    db.createObjectStore('accounts', {keyPath: 'profile'})
                    db.createObjectStore('device')
                    if (version === 2) db.createObjectStore('writes', {keyPath: 'id'})
                    request.transaction?.objectStore('songs').put({
                        id: 's1', account: 'p', intent: 'synced', version: 3, changed: true, edit: 2, editedAt: 5, other: {version: 4, song}, refusal: null,
                    })
                }
                request.onsuccess = () => {
                    request.result.close()
                    resolve()
                }
                request.onerror = () => reject(request.error)
            })
            const memory = indexedDbSyncMemory(name)
            expect(await memory.song('s1')).toBeUndefined()
            await memory.changeWrites('s1', () => ({id: 's1', mark: 'm1', content: 'm1', account: null}))
            expect((await memory.writes('s1'))?.mark).toBe('m1')
        }
    })

    it('reads a held version kept with nothing of this device\'s own beside it', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        const song = {...buildComposedSong().serialize(), id: 's1', folderId: null}
        await memory.changeSong('s1', () => ({...newSongRecord('s1', 'p', 0), other: {version: 4, song, changedAt: null, local: {name: 'Here', folderId: null}}}))
        expect((await memory.song('s1'))?.other?.local).toEqual({name: 'Here', folderId: null})
    })

    it('says what it asked of the database and has no answer to, and nothing once it is answered', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        expect(memory.waiting()).toEqual([])
        const read = memory.device()
        expect(memory.waiting()).toEqual(['open 0 s'])
        await read
        expect(memory.waiting()).toEqual([])
    })

    it('says an open that never answers, with how long it has waited, and that another connection holds the database once told', async () => {
        // A database that answers nothing, as a stalled one: the request only takes its handlers.
        const request: {onblocked?: () => void} = {}
        const factory = {open: () => request} as unknown as IDBFactory
        const memory = indexedDbSyncMemory('never-answers', {factory})
        const started = Date.now()
        void memory.device()
        void memory.songs()
        expect(memory.waiting(started + 12_000)).toEqual(['open 12 s'])
        request.onblocked?.()
        expect(memory.waiting(started + 80_000)).toEqual(['open, held by another connection 80 s'])
    })

    it('given up on, fails what waited and every later call, writes nothing late, and says once the database answers', async () => {
        const name = `sync-memory-${Math.random()}`
        const other = indexedDbSyncMemory(name)
        await other.changeDevice(stored => ({...stored, endOwed: true}))
        // Another connection keeps the device's record in a write that does not end.
        const db = await new Promise<IDBDatabase>(resolve => {
            const request = indexedDB.open(name)
            request.onsuccess = () => resolve(request.result)
        })
        const holding = db.transaction('device', 'readwrite').objectStore('device')
        let held = true
        const again = () => { if (held) holding.get('nothing').onsuccess = again }
        again()
        const memory = indexedDbSyncMemory(name)
        const changing = memory.changeDevice(stored => ({...stored, endOwed: false}))
        const refused = expect(changing).rejects.toBeInstanceOf(MemoryGivenUp)
        await vi.waitFor(() => expect(memory.waiting()).toEqual(['write device 0 s']))
        const answered = vi.fn()
        const answers = memory.giveUp().then(answered)
        await refused
        await expect(memory.device()).rejects.toBeInstanceOf(MemoryGivenUp)
        expect(answered).not.toHaveBeenCalled()
        held = false
        await answers
        expect((await other.device()).endOwed).toBe(true)
        db.close()
    })

    it('opens the database again when the browser closed the connection it held, and keeps reading and writing', async () => {
        // The connections the memory opens, so that the test can close them as a browser does.
        const connections: IDBDatabase[] = []
        const factory = {
            open: (name: string, version?: number) => {
                const request = indexedDB.open(name, version)
                request.addEventListener('success', () => connections.push(request.result))
                return request
            },
        } as unknown as IDBFactory
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`, {factory})
        await memory.changeDevice(stored => ({...stored, session: {kind: 'signed-in', profile: {id: 'p', displayName: null}}}))
        // Closed with no close event, as when the page hides before the browser says so.
        connections[0].close()
        expect((await memory.device()).session.kind).toBe('signed-in')
        connections[1].close()
        await memory.changeAccount('p', stored => ({...stored, position: 3}))
        connections[2].close()
        expect((await memory.account('p')).position).toBe(3)
        expect(connections).toHaveLength(4)
        // With the close event, the next call opens a new connection without failing first.
        // fake-indexeddb sends no close event of its own: the handler is called as the browser would.
        connections[3].onclose?.call(connections[3], new Event('close'))
        expect((await memory.songs())).toEqual([])
        expect(connections).toHaveLength(5)
        expect(memory.waiting()).toEqual([])
    })

    describe('once a newer build of the App took the database over', () => {
        /** Opens the database `name` as a later build would, at a later version. */
        function openLater(name: string, version: number) {
            return new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(name, version)
                request.onupgradeneeded = () => request.result.createObjectStore('later')
                request.onsuccess = () => resolve(request.result)
                request.onerror = () => reject(request.error)
            })
        }

        it('in another tab while this one had it open: this tab lets it go, writes no song through sync, and asks for a reload', async () => {
            const name = `sync-memory-${Math.random()}`
            const replaced = vi.fn()
            const memory = indexedDbSyncMemory(name, {replaced})
            const engine = new SyncEngine({service: musicServiceStandIn({now: () => 0}).service, memory, device: inMemoryDevice(), lock: inTabLock(), clock: {now: () => 0, after: () => () => {}}})
            await memory.changeWrites('s1', () => ({id: 's1', mark: 'm1', content: 'm1', account: null}))
            const later = await openLater(name, 4)
            expect(replaced).toHaveBeenCalled()
            const write = vi.fn(async () => {})
            await expect(engine.songWritten('s1', write, true)).rejects.toBeInstanceOf(MemoryReplaced)
            expect(write).not.toHaveBeenCalled()
            const remove = vi.fn(async () => {})
            await expect(engine.songRemoving('s1', remove)).rejects.toBeInstanceOf(MemoryReplaced)
            expect(remove).not.toHaveBeenCalled()
            later.close()
        })

        /** The name keeping both gives a copy, as the interface words it in English. */
        const copyName = (song: string) => `${song} (this device)`

        /** What the database `db`, opened by the later build, holds under `key` in `store`. */
        function stored(db: IDBDatabase, store: string, key: string) {
            return new Promise<unknown>((resolve, reject) => {
                const request = db.transaction(store, 'readonly').objectStore(store).get(key)
                request.onsuccess = () => resolve(request.result)
                request.onerror = () => reject(request.error)
            })
        }

        /**
         * A tab of this device with the song 's1' saved through sync, and an editor holding it open,
         * when a later build takes the database over; `heard` hears what the other tabs hear.
         */
        async function takenOverWhileEditing() {
            const name = `sync-memory-${Math.random()}`
            const memory = indexedDbSyncMemory(name)
            const device = inMemoryDevice()
            const tabs = inMemoryTabs()
            const engine = new SyncEngine({service: musicServiceStandIn({now: () => 0}).service, memory, device, lock: inTabLock(), clock: {now: () => 0, after: () => () => {}}, tabs: tabs.channel()})
            const song = {...buildComposedSong().serialize(), id: 's1', name: 'Base', folderId: null, bpm: 100}
            await device.writeSong(song)
            await engine.songSaved('s1')
            const opened = await engine.openSong('s1')
            if (opened === null) throw new Error('no song')
            const mark = (await memory.writes('s1'))?.mark
            const heard = vi.fn()
            tabs.channel().listen(heard)
            const refreshed = vi.spyOn(device, 'refreshed')
            const later = await openLater(name, 4)
            return {engine, device, opened, song, mark, heard, refreshed, later}
        }

        it('an editor\'s save is kept as a new song only on this device, named as a copy, and nothing else changes', async () => {
            const {engine, device, opened, song, mark, heard, refreshed, later} = await takenOverWhileEditing()
            const saved = await engine.saveEdited({...opened.song, bpm: 111}, opened.opened, copyName)
            expect(saved).toMatchObject({kind: 'copied', why: 'replaced', name: 'Base (this device)'})
            if (saved.kind !== 'copied') throw new Error('not copied')
            expect(saved.copy).not.toBe('s1')
            expect(saved.opened).toMatchObject({id: saved.copy, name: 'Base (this device)', folderId: null})
            expect(await device.song(saved.copy)).toMatchObject({id: saved.copy, name: 'Base (this device)', bpm: 111})
            // The song it was opened from is as it was, and there is no other song.
            expect(await device.song('s1')).toEqual(song)
            expect([...device.songsById.keys()].sort()).toEqual(['s1', saved.copy].sort())
            // Nothing written in the memory the later build holds: the mark of 's1' stays, and the new song has none.
            expect(await stored(later, 'writes', 's1')).toMatchObject({mark})
            expect(await stored(later, 'writes', saved.copy)).toBeUndefined()
            expect(await stored(later, 'songs', saved.copy)).toBeUndefined()
            // This tab's list, and the later build's tab, hear of it as of a song added here.
            expect(refreshed).toHaveBeenCalled()
            expect(heard).toHaveBeenCalled()
            later.close()
        })

        it('the next save from that editor goes into the same new song, and every other change stays refused', async () => {
            const {engine, device, opened, later} = await takenOverWhileEditing()
            const first = await engine.saveEdited({...opened.song, bpm: 111}, opened.opened, copyName)
            if (first.kind !== 'copied') throw new Error('not copied')
            const second = await engine.saveEdited({...first.song, bpm: 112}, first.opened, copyName)
            expect(second).toMatchObject({kind: 'copied', why: 'replaced', copy: first.copy, name: 'Base (this device)'})
            expect(await device.song(first.copy)).toMatchObject({name: 'Base (this device)', bpm: 112})
            expect(device.songsById.size).toBe(2)
            expect((await device.song('s1'))?.bpm).toBe(100)
            const write = vi.fn(async () => {})
            await expect(engine.songWritten(first.copy, write, false)).rejects.toBeInstanceOf(MemoryReplaced)
            await expect(engine.songWritten('s1', write, true)).rejects.toBeInstanceOf(MemoryReplaced)
            expect(write).not.toHaveBeenCalled()
            const remove = vi.fn(async () => {})
            await expect(engine.songRemoving(first.copy, remove)).rejects.toBeInstanceOf(MemoryReplaced)
            expect(remove).not.toHaveBeenCalled()
            later.close()
        })

        it('a new song changed or deleted in another tab since is not written over: the next save is another new song', async () => {
            const {engine, device, opened, later} = await takenOverWhileEditing()
            const first = await engine.saveEdited({...opened.song, bpm: 111}, opened.opened, copyName)
            if (first.kind !== 'copied') throw new Error('not copied')
            // The later build's tab edits it.
            await device.writeSong({...first.song, bpm: 150})
            const second = await engine.saveEdited({...first.song, bpm: 112}, first.opened, copyName)
            if (second.kind !== 'copied') throw new Error('not copied')
            expect(second.copy).not.toBe(first.copy)
            expect((await device.song(first.copy))?.bpm).toBe(150)
            expect(await device.song(second.copy)).toMatchObject({name: 'Base (this device)', bpm: 112})
            // And deletes the second.
            await device.removeSong(second.copy)
            const third = await engine.saveEdited({...second.song, bpm: 113}, second.opened, copyName)
            if (third.kind !== 'copied') throw new Error('not copied')
            expect(third.copy).not.toBe(second.copy)
            expect(await device.song(third.copy)).toMatchObject({name: 'Base (this device)', bpm: 113})
            later.close()
        })

        it('before this tab opened it: the same', async () => {
            const name = `sync-memory-${Math.random()}`
            ;(await openLater(name, 9)).close()
            const replaced = vi.fn()
            const memory = indexedDbSyncMemory(name, {replaced})
            await expect(memory.writes('s1')).rejects.toBeInstanceOf(MemoryReplaced)
            expect(replaced).toHaveBeenCalled()
        })
    })
})

describe('what the stores tell sync', () => {
    let stop = () => {}
    afterEach(() => stop())

    function listen() {
        const listener: SyncListener = {
            songAdded: vi.fn(async () => null),
            songSaved: vi.fn(async () => {}),
            songWritten: vi.fn(async (_id: string, write: () => Promise<unknown>) => { await write() }),
            songRemembering: vi.fn(async (_id: string, write: () => Promise<unknown>) => {
                await write()
                return true
            }),
            seen: vi.fn(async () => ({mark: 'seen'})),
            replaceUnchanged: vi.fn(async (_id: string, _seen: {mark: string | null}, write: () => Promise<unknown>) => {
                await write()
                return {mark: 'after'}
            }),
            songRemoving: vi.fn(async (_id: string, remove: () => Promise<unknown>) => {
                await remove()
                return 'removed' as const
            }),
            songsCleared: vi.fn(async () => {}),
            foldersCleared: vi.fn(async () => {}),
            folderSaved: vi.fn(async () => {}),
            folderRemoved: vi.fn(async () => {}),
        }
        stop = listenToLibrary(listener)
        return listener
    }

    it('a song added, saved, renamed and deleted', async () => {
        const listener = listen()
        const song = buildComposedSong()
        const id = await songsStore.addSong(song, {place: 'account', account: 'profile-ana-00000001'})
        expect(listener.songAdded).toHaveBeenCalledWith(id, {place: 'account', account: 'profile-ana-00000001'})
        song.id = id
        await songsStore.updateSong(song)
        await songsStore.renameSong(id, 'Renamed')
        // Each written as one step with sync's own writes of songs: an edit, then a rename, which is
        // no write of the content.
        expect(vi.mocked(listener.songWritten).mock.calls.map(call => [call[0], call[2]])).toEqual([[id, true], [id, false]])
        expect((await songService.getSongById(id))?.name).toBe('Renamed')
        // Removed as the person was asked about it: the song as it was then goes with the removal.
        expect(await songsStore.removeAsked(id, 'Renamed', async () => true)).toBe(true)
        expect(listener.seen).toHaveBeenCalledWith(id)
        expect(vi.mocked(listener.songRemoving).mock.calls.map(call => [call[0], call[2]])).toEqual([[id, {mark: 'seen'}]])
        expect(await songService.getSongById(id)).toBeNull()
    })

    it('a song added with no prompt says no place', async () => {
        const listener = listen()
        const id = await songsStore.addSong(buildComposedSong())
        expect(listener.songAdded).toHaveBeenCalledWith(id, undefined)
        await songService.removeSong(id)
    })

    it('a folder made, renamed and removed', async () => {
        const listener = listen()
        await folderStore.createFolder('Sync test folder')
        await folderStore.sync()
        const folder = folderStore.folders.find(candidate => candidate.name === 'Sync test folder')
        expect(folder?.id).toBeTruthy()
        if (!folder) return
        expect(listener.folderSaved).toHaveBeenCalledWith(folder.id)
        await folderStore.renameFolder(folder, 'Renamed folder')
        expect(listener.folderSaved).toHaveBeenCalledTimes(2)
        await folderStore.removeFolder(folder)
        expect(listener.folderRemoved).toHaveBeenCalledWith(folder.id)
    })

    it('every song deleted at once, as one step with sync\'s writes of songs', async () => {
        const listener = listen()
        await songsStore._DANGEROUS_CLEAR_ALL_SONGS()
        expect(listener.songsCleared).toHaveBeenCalledTimes(1)
    })

    it('every folder deleted at once, which takes none off the Account', async () => {
        const listener = listen()
        await folderStore._DANGEROUS_CLEAR_ALL_FOLDERS()
        expect(listener.foldersCleared).toHaveBeenCalledTimes(1)
        expect(listener.folderRemoved).not.toHaveBeenCalled()
    })

    it('nothing at all once sync stops listening', async () => {
        const listener = listen()
        stop()
        const id = await songsStore.addSong(buildComposedSong())
        expect(listener.songAdded).not.toHaveBeenCalled()
        await songService.removeSong(id)
    })
})

describe('the songs written while sync does not listen', () => {
    beforeEach(() => localStorage.clear())
    afterEach(() => noteMissedWrites(null))

    it('are noted by ID where sync is meant to run, an edit over a rename, until sync noted them', async () => {
        const missed = missedWrites('missed-writes-test')
        noteMissedWrites(missed)
        const song = buildComposedSong()
        song.id = await songsStore.addSong(song)
        const other = await songsStore.addSong(buildComposedSong())
        expect(missed.all().size).toBe(0)
        await songsStore.renameSong(song.id, 'Renamed')
        await songsStore.renameSong(other, 'Renamed too')
        expect([...missed.all()]).toEqual([[song.id, 'details'], [other, 'details']])
        await songsStore.updateSong(song)
        await songsStore.renameSong(song.id, 'Renamed again')
        expect([...missed.all()]).toEqual([[song.id, 'content'], [other, 'details']])
        missed.forget(song.id)
        missed.forget(other)
        expect(Object.keys(localStorage).filter(key => key.includes('missed'))).toEqual([])
        await songService.removeSong(song.id)
        await songService.removeSong(other)
    })

    it('are written, and not noted, where sync never runs', async () => {
        const id = await songsStore.addSong(buildComposedSong())
        await songsStore.renameSong(id, 'Renamed')
        expect((await songService.getSongById(id))?.name).toBe('Renamed')
        expect(Object.keys(localStorage).filter(key => key.includes('missed'))).toEqual([])
        await songService.removeSong(id)
    })
})

describe('the app\'s database as sync writes it', () => {
    it('writes a song received under its own ID, whole, replacing what was stored', async () => {
        const device = browserDevice()
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Before', id: null})
        const stored = await songService.getSongById(id)
        if (stored === null) throw new Error('not stored')
        const received = Object.fromEntries(Object.entries({...stored, name: 'After'}).filter(([key]) => key !== 'bpm')) as typeof stored
        await device.writeSong(received)
        const after = await songService.getSongById(id)
        expect(after?.name).toBe('After')
        expect(after?.bpm).toBeUndefined()
        expect((await songService.getSongs()).filter(song => song.id === id)).toHaveLength(1)
        await device.writeSong({...received, id: 'received-new', name: 'New here'})
        expect((await songService.getSongById('received-new'))?.name).toBe('New here')
        await device.removeSong('received-new')
        await device.removeSong(id)
    })

    it('makes a folder under the Account\'s ID, and a removal takes its songs out of it', async () => {
        const device = browserDevice()
        await device.writeFolder({id: 'account-folder', name: 'From the account', sortOrder: 'alphabetical'})
        expect((await device.folders()).find(folder => folder.id === 'account-folder'))
            .toMatchObject({name: 'From the account', filterType: 'alphabetical'})
        await device.writeFolder({id: 'account-folder', name: 'Renamed', sortOrder: 'date-created'})
        expect((await device.folders()).filter(folder => folder.id === 'account-folder')).toHaveLength(1)
        await device.writeSong({...buildComposedSong().serialize(), id: 'in-folder', folderId: 'account-folder'})
        await device.removeFolder('account-folder')
        expect((await device.folders()).some(folder => folder.id === 'account-folder')).toBe(false)
        expect((await songService.getSongById('in-folder'))?.folderId).toBeNull()
        await device.removeSong('in-folder')
    })
})


/** A lock within one tab that counts the tasks waiting for it, so a test can see one wait. */
function countedLock(): SyncLock & {readonly waiting: number} {
    const inner = inTabLock()
    let waiting = 0
    return {
        get waiting() { return waiting },
        run<T>(task: () => Promise<T>): Promise<T> {
            waiting += 1
            return inner.run(() => {
                waiting -= 1
                return task()
            })
        },
    }
}

describe('the App\'s own writes of songs, as one step with sync\'s [0037]', () => {
    const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
    let stop = () => {}
    afterEach(() => {
        stop()
        songsStore.songs.splice(0, songsStore.songs.length)
    })

    /**
     * This device as the App runs it, its database and stores with sync listening, holding a song in
     * the Account in `folderId`; another device of the same Account has sent a newer version of it,
     * which this device's sync holds at its write until the test lets it go on.
     */
    async function versionArriving(folderId: string | null = null) {
        const clock: SyncClock = {now: () => Date.now(), after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const device = browserDevice()
        const songLock = countedLock()
        const engine = new SyncEngine({service: standIn.service, memory: inMemorySyncMemory(), device, lock: inTabLock(), songLock, clock})
        stop = listenToLibrary(engine)
        await engine.start()
        const song = buildComposedSong()
        song.folderId = folderId
        const id = await songsStore.addSong(song, {place: 'account', account: PROFILE.id})
        await engine.syncNow()
        const stored = await songService.getSongById(id)
        if (stored === null) throw new Error('not stored')
        // As the store reads it: whole, in place of what it held (see the folder test below).
        songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
        const there = standIn.song(id)?.song
        if (there === null || there === undefined) throw new Error('not in the account')
        // The other device's edit: another tempo.
        await standIn.service.songs.put({id, startedFrom: standIn.song(id)?.version ?? 0, file: new File([encodeSongFile({...there, bpm: 233})], 's.json.gz')})
        let reached = false
        let open = () => {}
        const held = new Promise<void>(resolve => { open = resolve })
        const write = device.writeSong
        device.writeSong = async written => {
            if (written.bpm === 233 && !reached) {
                reached = true
                await held
            }
            return write(written)
        }
        const reading = engine.syncNow()
        await vi.waitFor(() => expect(reached).toBe(true))
        return {id, stored, engine, standIn, songLock, reading, open}
    }

    it('a move to a folder, from a row read before the version came, is made on that version, not over it', async () => {
        const {id, stored, engine, standIn, songLock, reading, open} = await versionArriving()
        // The row's own path: the song it read, then the move.
        const moving = songsStore.addSongToFolder(stored, 'folder-1')
        await vi.waitFor(() => expect(songLock.waiting).toBeGreaterThan(0))
        open()
        await Promise.all([reading, moving])
        expect(await songService.getSongById(id)).toMatchObject({bpm: 233, folderId: 'folder-1'})
        await engine.syncNow()
        expect(standIn.song(id)?.song).toMatchObject({bpm: 233, folderId: 'folder-1'})
    })

    it('clearing a folder while a version is written takes the song out of it, keeping that version', async () => {
        const {id, engine, standIn, songLock, reading, open} = await versionArriving('folder-1')
        const clearing = songsStore.clearSongsInFolder('folder-1')
        await vi.waitFor(() => expect(songLock.waiting).toBeGreaterThan(0))
        open()
        await Promise.all([reading, clearing])
        expect(await songService.getSongById(id)).toMatchObject({bpm: 233, folderId: null})
        await engine.syncNow()
        expect(standIn.song(id)?.song).toMatchObject({bpm: 233, folderId: null})
    })

    it('a deletion asked while a version is written asks once it is; answered after the song changed again, it is not made, and is said', async () => {
        logger.clearToasts()
        const {id, stored, songLock, reading, open} = await versionArriving()
        let answer = (_yes: boolean) => {}
        let asking = false
        const asked = new Promise<boolean>(resolve => { answer = resolve })
        const removing = songsStore.removeAsked(id, stored.name, () => {
            asking = true
            return asked
        })
        // The question waits for the version being written: it asks about the song as it is then.
        await vi.waitFor(() => expect(songLock.waiting).toBeGreaterThan(0))
        expect(asking).toBe(false)
        open()
        await reading
        await vi.waitFor(() => expect(asking).toBe(true))
        // Renamed in another tab while the person is asked.
        await songsStore.renameSong(id, 'Renamed while asked')
        answer(true)
        expect(await removing).toBe(false)
        expect((await songService.getSongById(id))?.bpm).toBe(233)
        await vi.waitFor(() => expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain(`"${stored.name}" changed before it could be deleted. Review it before trying again.`))
    })

    it('a folder removed looks again at each song as the person answered: one written since stays in it, and so does the folder, which is said', async () => {
        const clock: SyncClock = {now: () => Date.now(), after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const engine = new SyncEngine({service: standIn.service, memory: inMemorySyncMemory(), device: browserDevice(), lock: inTabLock(), clock})
        stop = listenToLibrary(engine)
        await engine.start()
        logger.clearToasts()
        const folder = new Folder('Festival')
        folder.id = await folderStore.addFolder(folder)
        const ids: string[] = []
        for (const name of ['Left alone', 'Renamed meanwhile']) {
            const song = buildComposedSong()
            song.name = name
            song.folderId = folder.id
            ids.push(await songsStore.addSong(song, {place: 'account', account: PROFILE.id}))
        }
        // The list of songs as the store reads it: whole, put in place of what it held, as the read
        // each addSong starts does, so that one of those finishing later lists no song twice.
        songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
        const [alone, renamed] = ids
        // Renamed in another tab while the person is asked.
        const removed = await folderStore.removeFolderAsked(folder, async () => {
            await songsStore.renameSong(renamed, 'Renamed meanwhile, again')
            return true
        })
        expect(removed).toBe(false)
        expect((await songService.getSongById(alone))?.folderId).toBeNull()
        expect((await songService.getSongById(renamed))?.folderId).toBe(folder.id)
        expect((await _folderService.getFolders()).some(one => one.id === folder.id)).toBe(true)
        // Named as it is now, whether this tab's list of songs was read again since the rename or not.
        await vi.waitFor(() => expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain(
            'Couldn\'t delete "Festival" because these songs changed: Renamed meanwhile, again. They stayed in the folder. Review them before trying again.'))
        // Asked again, with nothing written meanwhile: it goes, and its songs leave it.
        await songsStore.sync()
        songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
        expect(await folderStore.removeFolderAsked(folder, async () => true)).toBe(true)
        expect((await songService.getSongById(renamed))?.folderId).toBeNull()
        expect((await _folderService.getFolders()).some(one => one.id === folder.id)).toBe(false)
        for (const id of ids) await songService.removeSong(id)
    })
})

describe('what a song remembers of the Song Library, as the App writes it with sync running', () => {
    const PROFILE = {id: 'profile-two-abcdef', displayName: 'Two'}
    const PUBLISHED = 'published-song-00042'
    let stop = () => {}
    afterEach(() => stop())

    /** This device as the App runs it, with sync listening, and a song of the person's in the Account. */
    async function synced() {
        const clock: SyncClock = {now: () => Date.now(), after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const memory = inMemorySyncMemory()
        const engine = new SyncEngine({service: standIn.service, memory, device: browserDevice(), lock: inTabLock(), clock})
        stop = listenToLibrary(engine)
        await engine.start()
        const id = await songsStore.addSong(buildComposedSong(), {place: 'account', account: PROFILE.id})
        await engine.syncNow()
        return {id, engine, standIn, memory}
    }

    const remember = (id: string, published: string | null) =>
        syncHooks.remembering(id, () => songService.setSongLibrary(id, () => published === null ? undefined : {publishedAs: {id: published}}))

    it('is written as a rename is: no change of the content, which an open editor saves into, keeping it; and it goes to the Account', async () => {
        const {id, engine, standIn, memory} = await synced()
        const opened = await engine.openSong(id)
        if (opened === null) throw new Error('not opened')
        const before = await memory.writes(id)
        expect(await remember(id, PUBLISHED)).toBe(true)
        const after = await memory.writes(id)
        expect(after?.mark).not.toBe(before?.mark)
        expect(after?.content ?? null).toBe(before?.content ?? null)
        await engine.syncNow()
        expect(standIn.song(id)?.song).toMatchObject({library: {publishedAs: {id: PUBLISHED}}})
        // The editor's save, from the song as it opened it, remembering nothing: written into the
        // song, not kept apart, and what the song remembers stays.
        const saved = await engine.saveEdited({...opened.song, bpm: 140}, opened.opened, name => `${name} (copy)`)
        expect(saved.kind).toBe('saved')
        expect(await songService.getSongById(id)).toMatchObject({bpm: 140, library: {publishedAs: {id: PUBLISHED}}})
        // Forgotten, and the editor saves again from a song that remembered it: it stays forgotten.
        expect(await remember(id, null)).toBe(true)
        expect((await songService.getSongById(id))?.library).toBeUndefined()
        const again = await engine.saveEdited({...opened.song, bpm: 141, library: {publishedAs: {id: PUBLISHED}}}, saved.opened, name => `${name} (copy)`)
        expect(again.kind).toBe('saved')
        expect((await songService.getSongById(id))?.library).toBeUndefined()
        await engine.syncNow()
        expect(standIn.song(id)?.song).toMatchObject({bpm: 141})
        expect(standIn.song(id)?.song).not.toHaveProperty('library')
        await songService.removeSong(id)
    })

    it('waits while the song is changed on another device: nothing is written until a version is picked', async () => {
        const {id, memory} = await synced()
        const song = await songService.getSongById(id)
        if (song === null) throw new Error('not stored')
        await memory.changeSong(id, stored => stored && {...stored, other: {version: 9, song, changedAt: null, local: null}})
        const mark = (await memory.writes(id))?.mark
        expect(await remember(id, PUBLISHED)).toBe(false)
        expect((await songService.getSongById(id))?.library).toBeUndefined()
        expect((await memory.writes(id))?.mark).toBe(mark)
        await songService.removeSong(id)
    })
})

describe('a start that does not read the device\'s memory of sync', () => {
    /** A watch whose time is the test's: `pass` moves it on and runs what came due. */
    function watched(options: {waiting?: string[], locks?: Pick<LockManager, 'query'>} = {}) {
        let now = 0
        let read = false
        const due: {at: number, run: () => void, cancelled: boolean}[] = []
        const said: {line: string, stalled: boolean}[] = []
        const watch = watchFirstRead({
            read: () => read,
            waiting: () => options.waiting ?? ['open 10 s'],
            lockNames: ['Game-sync', 'Game-sync-songs'],
            say: (line, stalled) => said.push({line, stalled}),
            locks: options.locks,
            page: () => 'visible',
            now: () => now,
            after(ms, run) {
                const entry = {at: now + ms, run, cancelled: false}
                due.push(entry)
                return () => { entry.cancelled = true }
            },
        })
        return {
            watch,
            said,
            async pass(ms: number) {
                now += ms
                for (const entry of due.filter(entry => !entry.cancelled && entry.at <= now)) {
                    entry.cancelled = true
                    entry.run()
                }
                // What is said waits for the browser's answer about the locks.
                await new Promise(resolve => setTimeout(resolve, 0))
            },
            readNow() {
                read = true
                watch.heard()
            },
        }
    }
    const lock = (name: string): LockInfo => ({name, mode: 'exclusive', clientId: 'another'})

    it('says nothing when the read comes in time', async () => {
        const {said, pass, readNow} = watched()
        await pass(200)
        readNow()
        await pass(FIRST_READ_STUCK_MS)
        expect(said).toEqual([])
    })

    it('says what it waits on, the locks of sync another copy holds and whether the page is shown, then how long the read took', async () => {
        const locks = {query: async () => ({held: [lock('Game-sync'), lock('unrelated')], pending: [lock('Game-sync-songs')]})}
        const {said, pass, readNow} = watched({locks})
        await pass(FIRST_READ_SLOW_MS)
        expect(said).toEqual([{
            line: 'sync: the start has not read this device\'s memory of sync after 10 s. Waiting on: open 10 s. '
                + 'Locks of sync: held Game-sync; waited for Game-sync-songs. The page is visible.',
            stalled: true,
        }])
        await pass(32_000)
        readNow()
        expect(said[1]).toEqual({line: 'sync: the start read this device\'s memory of sync after 42 s.', stalled: false})
        await pass(FIRST_READ_STUCK_MS)
        expect(said).toHaveLength(2)
    })

    it('says it once more past the minute a browser gives an unfinished write, and no more once stopped', async () => {
        const {watch, said, pass} = watched({waiting: []})
        await pass(FIRST_READ_SLOW_MS)
        await pass(FIRST_READ_STUCK_MS - FIRST_READ_SLOW_MS)
        expect(said.map(({line}) => line)).toEqual([
            'sync: the start has not read this device\'s memory of sync after 10 s. Waiting on: nothing asked of the database. Locks of sync: not known here. The page is visible.',
            'sync: the start has not read this device\'s memory of sync after 75 s. Waiting on: nothing asked of the database. Locks of sync: not known here. The page is visible.',
        ])
        watch.stop()
        watch.heard()
        expect(said).toHaveLength(2)
    })
})

describe('what a page hears from the other tabs while it is hidden', () => {
    const open = new Set<FakeChannel>()
    /** A channel between the copies of one test, as the browser's is between tabs. */
    class FakeChannel extends EventTarget {
        readonly name: string
        constructor(name: string) {
            super()
            this.name = name
            open.add(this)
        }
        postMessage(data: unknown) {
            for (const other of open) if (other !== this && other.name === this.name) other.dispatchEvent(new MessageEvent('message', {data}))
        }
    }
    /** A page the test shows and hides, waiting for what its listeners do. */
    function testPage(shown: boolean) {
        let visible = shown
        const listeners = new Set<() => Promise<void>>()
        const page: PageVisibility = {
            visible: () => visible,
            onChange(changed) {
                listeners.add(changed)
                return () => listeners.delete(changed)
            },
        }
        async function turn(to: boolean) {
            visible = to
            for (const changed of [...listeners]) await changed()
        }
        return {page, show: () => turn(true), hide: () => turn(false)}
    }
    function tabsOf(page: PageVisibility) {
        const tabs = broadcastTabs('Game-tabs', page)
        if (tabs === undefined) throw new Error('no channel')
        return tabs
    }
    /** What an engine's listener starts on a message ends a moment later. */
    const settled = () => new Promise(resolve => setTimeout(resolve, 0))

    beforeEach(() => vi.stubGlobal('BroadcastChannel', FakeChannel))
    afterEach(() => {
        vi.unstubAllGlobals()
        open.clear()
    })

    it('a page that is shown hears them at once', () => {
        const other = tabsOf(testPage(true).page)
        const here = tabsOf(testPage(true).page)
        const heard = vi.fn()
        here.sync.listen(heard)
        other.sync.tell()
        expect(heard).toHaveBeenCalledTimes(1)
    })

    it('a hidden page hears nothing, however often it is told, and hears once when it is shown again', async () => {
        const other = tabsOf(testPage(true).page)
        const {page, show, hide} = testPage(false)
        const here = tabsOf(page)
        const heard = vi.fn()
        here.sync.listen(heard)
        for (let told = 0; told < 50; told++) other.sync.tell()
        expect(heard).not.toHaveBeenCalled()
        await show()
        expect(heard).toHaveBeenCalledTimes(1)
        // Shown, it hears as any page does; hidden again, it keeps what it is told once more.
        other.sync.tell()
        expect(heard).toHaveBeenCalledTimes(2)
        await hide()
        other.sync.tell()
        expect(heard).toHaveBeenCalledTimes(2)
        await show()
        expect(heard).toHaveBeenCalledTimes(3)
    })

    it('a hidden page hears each Account whose Published Songs changed once, when it is shown again', async () => {
        const other = tabsOf(testPage(true).page)
        const {page, show} = testPage(false)
        const here = tabsOf(page)
        const published: string[] = []
        const synced = vi.fn()
        here.published.listen(account => void published.push(account))
        here.sync.listen(synced)
        other.published.tell('ana')
        other.published.tell('bo')
        other.published.tell('ana')
        expect(published).toEqual([])
        await show()
        expect(published).toEqual(['ana', 'bo'])
        expect(synced).not.toHaveBeenCalled()
    })

    it('a page shown again hears nothing when it was told nothing, or stopped listening', async () => {
        const other = tabsOf(testPage(true).page)
        const {page, show, hide} = testPage(true)
        const here = tabsOf(page)
        const untold = vi.fn()
        const stopped = vi.fn()
        here.sync.listen(untold)
        await hide()
        await show()
        expect(untold).not.toHaveBeenCalled()
        const stop = here.published.listen(stopped)
        await hide()
        other.published.tell('ana')
        stop()
        await show()
        expect(stopped).not.toHaveBeenCalled()
    })

    it('a hidden page still tells the others', () => {
        const other = tabsOf(testPage(true).page)
        const here = tabsOf(testPage(false).page)
        const heard = vi.fn()
        other.sync.listen(heard)
        here.sync.tell()
        expect(heard).toHaveBeenCalledTimes(1)
    })

    it('a hidden copy of the App asks nothing of the memory of sync, and reads no songs, when another copy tells it; shown again, it reads', async () => {
        const asked: string[] = []
        const memory = new Proxy(inMemorySyncMemory(), {
            get(target, key, receiver) {
                const value: unknown = Reflect.get(target, key, receiver)
                if (typeof value !== 'function') return value
                return (...given: unknown[]) => {
                    asked.push(String(key))
                    return Reflect.apply(value, target, given)
                }
            },
        })
        const device = inMemoryDevice()
        const refreshed = vi.spyOn(device, 'refreshed')
        const {page, show, hide} = testPage(true)
        const engine = new SyncEngine({
            service: musicServiceStandIn({now: () => 0}).service,
            memory,
            device,
            lock: inTabLock(),
            clock: {now: () => 0, after: () => () => {}},
            tabs: tabsOf(page).sync,
            page,
        })
        const other = tabsOf(testPage(true).page)
        await engine.start()
        try {
            // Shown, it reads on what it is told: the test does see a read.
            other.sync.tell()
            await settled()
            expect(asked).toContain('device')
            expect(refreshed).toHaveBeenCalledTimes(1)
            // Hidden, the page sends what waits, and is then told three times.
            await hide()
            await settled()
            asked.length = 0
            refreshed.mockClear()
            for (let told = 0; told < 3; told++) other.sync.tell()
            await settled()
            expect(asked).toEqual([])
            expect(refreshed).not.toHaveBeenCalled()
            await show()
            await settled()
            expect(asked).toContain('device')
            expect(refreshed).toHaveBeenCalledTimes(1)
        } finally {
            engine.stop()
        }
    })
})
