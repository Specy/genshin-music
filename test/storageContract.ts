// The contract every implementation of the storage interfaces must pass (songStorage.ts; plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.2). Phase 1 runs it
// against zangodb (test/storageZango.test.ts), phase 2 against Dexie, with this file unchanged: it
// knows the interfaces only, nothing of what is underneath.
//
// The tests marked DATA-LOSS GUARD are the ones whose failure means a player's song can be lost or
// damaged: read them before changing them.
//
// "The same song" is asserted with toStrictEqual, so a key lost or added on the way fails, an own key
// whose value is undefined included.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {beforeEach, describe, expect, it} from 'vite-plus/test'
import type {Library, LibraryOptions} from '$core/Services/Database/songStorage'
import {NOTE_FIELDS} from '$core/Services/Database/songRecords'
import {buildComposedSong, buildRecordedSong} from './builders'
import {readFixture} from './golden'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** The library's own game, and another one it knows. Made up, so that the rule is what is tested. */
export const CONTRACT_GAME = 'ContractGame'
export const CONTRACT_OTHER_GAME = 'ContractOtherGame'

export type ContractOptions = {
    /**
     * (From phase 2.) A song saved again with no `appName` keeps the `game` its record has. It needs
     * a record that keeps `game`; phase 1's zangodb stamps nothing on its records, so its run leaves
     * this off.
     */
    gameKeptOnResave?: boolean
}

type AnySong = Record<string, any>

function copy<T>(value: T): T {
    return structuredClone(value)
}

/** A song as an editor or an import hands it to storage: no id yet, in the library's own game. */
function asNew(song: AnySong, name: string): AnySong {
    const made = copy(song)
    made.id = null
    made.name = name
    if (made.data && typeof made.data === 'object') made.data.appName = CONTRACT_GAME
    return made
}

/** Realistic songs of every kind and format a library holds. */
function realisticSongs(): [string, AnySong][] {
    const oldFormat = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'test-songs', 'old-format-composed.json'), 'utf8'))
    return [
        ['composed v5', asNew(readFixture('composed-song-v5').serialized, 'Composed v5')],
        ['composed v3 (columns)', asNew(readFixture('composed-song').serialized, 'Composed v3')],
        ['recorded v4', asNew(readFixture('recorded-song-v4').serialized, 'Recorded v4')],
        ['recorded v2 (notes)', asNew(readFixture('recorded-song').serialized, 'Recorded v2')],
        ['vsrg v3', asNew(readFixture('vsrg-song-v3').serialized, 'Vsrg v3')],
        ['built composed', asNew(buildComposedSong().serialize(), 'Built composed')],
        ['built recorded', asNew(buildRecordedSong().serialize(), 'Built recorded')],
        // The oldest format: `songNotes` and `composedSong`, no `data`. As a library holds one once a
        // build gave it an id: with `type` null (no type can be read from it) and `folderId` null.
        ['oldest format', {
            ...copy(Array.isArray(oldFormat) ? oldFormat[0] : oldFormat),
            name: 'Oldest format',
            id: null,
            type: null,
            folderId: null,
        }],
    ]
}

function composedV5(name = 'Song'): AnySong {
    return asNew(readFixture('composed-song-v5').serialized, name)
}

function composedV3(name = 'Song v3'): AnySong {
    return asNew(readFixture('composed-song').serialized, name)
}

/** The song without its note fields, as a light song holds it (without the brand). */
function lightPart(song: AnySong): AnySong {
    const light: AnySong = {}
    for (const key of Object.keys(song)) {
        if (!(NOTE_FIELDS as readonly string[]).includes(key)) light[key] = song[key]
    }
    return light
}

const LIBRARY_A = {downloadedFrom: {id: 'downloadedFromSong01', version: 3}, publishedAs: {id: 'publishedAsSong0001'}}
const LIBRARY_B = {publishedAs: {id: 'publishedAsSong0002'}}

export function describeStorage(
    name: string,
    make: (options: LibraryOptions) => Library | Promise<Library>,
    options: ContractOptions = {}
) {
    describe(name, () => {
        let library: Library

        beforeEach(async () => {
            library = await make({game: CONTRACT_GAME, knownGames: [CONTRACT_GAME, CONTRACT_OTHER_GAME]})
        })

        /** Adds `song` and answers its id and the song as it is now stored. */
        async function stored(song: AnySong): Promise<{id: string, song: AnySong}> {
            const id = await library.songs.add(copy(song) as any)
            return {id, song: {...song, id}}
        }

        async function listedIds(): Promise<unknown[]> {
            return (await library.songs.allInfo()).map(info => info.song.id)
        }

        describe('songs', () => {
            it.each(realisticSongs())('add, then get, gives back the %s song as it was', async (_kind, song) => {
                const id = await library.songs.add(copy(song) as any)
                expect(typeof id).toBe('string')
                expect(id).not.toBe('')
                expect(await library.songs.get(id)).toStrictEqual({...song, id})
            })

            it('add gives a new id, whatever id the song brings, and does not change the song', async () => {
                const song = {...composedV5(), id: 'an-id-it-brings'}
                const given = copy(song)
                const first = await library.songs.add(song as any)
                const second = await library.songs.add(song as any)
                expect(song).toStrictEqual(given)
                expect(first).not.toBe('an-id-it-brings')
                expect(second).not.toBe(first)
                expect(await library.songs.get('an-id-it-brings')).toBeNull()
                expect(await listedIds()).toEqual([first, second])
            })

            it('get and info hand out a new object each time: changing one changes nothing stored', async () => {
                const {id, song} = await stored(composedV5())
                const got = await library.songs.get(id) as AnySong
                expect(await library.songs.get(id)).not.toBe(got)
                got.name = 'Changed'
                got.tracks.push({changed: true})
                got.data.appName = 'Changed'
                const info = await library.songs.info(id) as any
                info.song.data.bpm = 1
                const [listed] = await library.songs.allInfo() as any[]
                listed.song.name = 'Changed again'
                expect(await library.songs.get(id)).toStrictEqual(song)
                expect((await library.songs.info(id))!.song.name).toBe(song.name)
            })

            // DATA-LOSS GUARD: a save replaces, so a field the song no longer has is not left behind to be
            // read back in place of the new one (a v3 song saved as v5 kept `columns` under zangodb's merge).
            it('put replaces the stored song: a field the song no longer has is gone', async () => {
                const {id} = await stored(composedV3('Saved over'))
                const saved = {...composedV5('Saved over'), id, folderId: null}
                expect(saved).not.toHaveProperty('columns')
                expect(await library.songs.put(copy(saved) as any)).toBe(true)
                const got = await library.songs.get(id)
                expect(got).toStrictEqual(saved)
                expect(got).not.toHaveProperty('columns')
                expect(got).not.toHaveProperty('instruments')
            })

            it('put of a song that is not stored adds it, last, under its own id', async () => {
                const {id: first} = await stored(composedV5('First'))
                const song = {...composedV5('Put'), id: 'put-not-stored'}
                expect(await library.songs.put(copy(song) as any)).toBe(true)
                expect(await library.songs.get('put-not-stored')).toStrictEqual(song)
                expect(await listedIds()).toEqual([first, 'put-not-stored'])
            })

            // DATA-LOSS GUARD (and the sync engine's writeNoted relies on it): a save of a song deleted
            // meanwhile must not bring it back.
            it('put with onlyIfStored of a song that is not stored writes nothing and answers false', async () => {
                const {id: first, song: firstSong} = await stored(composedV5('First'))
                const song = {...composedV5('Ghost'), id: 'not-stored'}
                expect(await library.songs.put(copy(song) as any, {onlyIfStored: true})).toBe(false)
                expect(await library.songs.get('not-stored')).toBeNull()
                expect(await listedIds()).toEqual([first])
                expect(await library.songs.get(first)).toStrictEqual(firstSong)
            })

            it('put with onlyIfStored of a stored song writes it', async () => {
                const {id} = await stored(composedV5('Before'))
                const saved = {...composedV5('After'), id, folderId: null}
                expect(await library.songs.put(copy(saved) as any, {onlyIfStored: true})).toBe(true)
                expect(await library.songs.get(id)).toStrictEqual(saved)
            })

            describe('keepLibrary keeps what the stored song remembers of the Song Library', () => {
                it('a save that remembers nothing keeps the stored memory', async () => {
                    const {id} = await stored({...composedV5(), library: LIBRARY_A})
                    const saved = {...composedV5('Saved'), id}
                    await library.songs.put(copy(saved) as any, {keepLibrary: true})
                    const got = await library.songs.get(id) as AnySong
                    expect(got.library).toStrictEqual(LIBRARY_A)
                    expect(got.name).toBe('Saved')
                })

                it('a save that remembers something else keeps the stored memory', async () => {
                    const {id} = await stored({...composedV5(), library: LIBRARY_A})
                    await library.songs.put({...composedV5('Saved'), id, library: LIBRARY_B} as any, {keepLibrary: true})
                    expect((await library.songs.get(id) as AnySong).library).toStrictEqual(LIBRARY_A)
                })

                it('a stored song that remembers nothing makes the save remember nothing', async () => {
                    const {id} = await stored(composedV5())
                    await library.songs.put({...composedV5('Saved'), id, library: LIBRARY_B} as any, {keepLibrary: true})
                    const got = await library.songs.get(id) as AnySong
                    expect(got.library).toBeUndefined()
                    expect(got.name).toBe('Saved')
                })

                it('a save that remembers the same is written as it is', async () => {
                    const {id} = await stored({...composedV5(), library: LIBRARY_A})
                    const saved = {...composedV5('Saved'), id, library: copy(LIBRARY_A)}
                    await library.songs.put(copy(saved) as any, {keepLibrary: true})
                    expect(await library.songs.get(id)).toStrictEqual(saved)
                })

                it('without it, the save\'s own memory is written', async () => {
                    const {id} = await stored({...composedV5(), library: LIBRARY_A})
                    await library.songs.put({...composedV5('Saved'), id, library: LIBRARY_B} as any)
                    expect((await library.songs.get(id) as AnySong).library).toStrictEqual(LIBRARY_B)
                    const forgetting = {...composedV5('Forgets'), id}
                    await library.songs.put(copy(forgetting) as any)
                    expect(await library.songs.get(id)).toStrictEqual(forgetting)
                })

                it('a song that is not stored is added as it is', async () => {
                    const song = {...composedV5(), id: 'kept-library-new', library: LIBRARY_B}
                    expect(await library.songs.put(copy(song) as any, {keepLibrary: true})).toBe(true)
                    expect(await library.songs.get('kept-library-new')).toStrictEqual(song)
                })
            })

            // DATA-LOSS GUARD: a light song written as a whole song would replace the notes with none.
            it('put and add refuse a light song, and the stored notes are still there', async () => {
                const {id, song} = await stored(composedV5('Light'))
                const before = await listedIds()
                const info = await library.songs.info(id)
                const light = info!.song
                await expect(library.songs.put(light as any)).rejects.toThrow()
                await expect(library.songs.put({...light, name: 'x'} as any)).rejects.toThrow()
                await expect(library.songs.put({...light, name: 'x'} as any, {onlyIfStored: true})).rejects.toThrow()
                await expect(library.songs.put({...light, name: 'x'} as any, {keepLibrary: true})).rejects.toThrow()
                await expect(library.songs.add(light as any)).rejects.toThrow()
                await expect(library.songs.add({...light, id: null} as any)).rejects.toThrow()
                // the brand refused whatever its value, and on a song that has its notes too
                await expect(library.songs.put({...song, _light: undefined} as any)).rejects.toThrow()
                const [listed] = await library.songs.allInfo()
                await expect(library.songs.put({...listed.song} as any)).rejects.toThrow()
                expect(await library.songs.get(id)).toStrictEqual(song)
                expect(await listedIds()).toEqual(before)
            })

            it('put refuses a song with no id, and writes nothing', async () => {
                const {id, song} = await stored(composedV5())
                for (const missing of [null, undefined, '']) {
                    await expect(library.songs.put({...composedV5('No id'), id: missing} as any)).rejects.toThrow()
                }
                expect(await listedIds()).toEqual([id])
                expect(await library.songs.get(id)).toStrictEqual(song)
            })

            it('remove removes that song and no other; a missing one is no error', async () => {
                const {id: a, song: songA} = await stored(composedV5('A'))
                const {id: b} = await stored(composedV5('B'))
                await library.songs.remove(b)
                expect(await library.songs.get(b)).toBeNull()
                expect(await library.songs.info(b)).toBeNull()
                expect(await library.songs.get(a)).toStrictEqual(songA)
                await library.songs.remove('not-stored')
                await library.songs.remove(a, {fromCopyToo: true})
                expect(await library.songs.allInfo()).toEqual([])
            })

            it('clear removes every song, and the library goes on working', async () => {
                await stored(composedV5('A'))
                await stored(composedV5('B'))
                await library.songs.clear()
                expect(await library.songs.allInfo()).toEqual([])
                const {id} = await stored(composedV5('After'))
                await library.songs.clear({copyToo: true})
                expect(await library.songs.get(id)).toBeNull()
                const {id: again, song} = await stored(composedV5('Again'))
                expect(await library.songs.get(again)).toStrictEqual(song)
            })

            describe('patch', () => {
                // DATA-LOSS GUARD: a patch writes light fields only. The brand is never stored and the notes
                // are the ones that were stored.
                it('changes the light fields; the stored song has no `_light` and its notes unchanged', async () => {
                    const {id, song} = await stored(composedV5('Before'))
                    expect(await library.songs.patch(id, light => ({...light, name: 'After', folderId: 'folder'}))).toBe(true)
                    const got = await library.songs.get(id) as AnySong
                    expect(got).toStrictEqual({...song, name: 'After', folderId: 'folder'})
                    expect(got).not.toHaveProperty('_light')
                    expect(got.tracks).toStrictEqual(song.tracks)
                    expect(got.columnTempos).toStrictEqual(song.columnTempos)
                    expect((await library.songs.info(id))!.song).toStrictEqual({...lightPart(song), name: 'After', folderId: 'folder', _light: true})
                    // a whole song read after a patch can be written again
                    expect(await library.songs.put(got as any)).toBe(true)
                })

                it('keeps the notes of every format', async () => {
                    for (const [, song] of realisticSongs()) {
                        const {id, song: kept} = await stored(song)
                        await library.songs.patch(id, light => ({...light, name: 'Patched'}))
                        expect(await library.songs.get(id)).toStrictEqual({...kept, name: 'Patched'})
                    }
                })

                it('removes a light field the answer no longer has', async () => {
                    const {id, song} = await stored({...composedV5(), library: LIBRARY_A})
                    await library.songs.patch(id, ({library: _, ...light}: any) => light)
                    const got = await library.songs.get(id)
                    expect(got).not.toHaveProperty('library')
                    const {library: _gone, ...rest} = song
                    expect(got).toStrictEqual(rest)
                })

                it('hands `change` a copy of the light song, branded and without notes', async () => {
                    const {id, song} = await stored(composedV5())
                    let seen: any = null
                    expect(await library.songs.patch(id, light => {
                        seen = light
                        ;(light as any).name = 'Changed in place'
                        ;(light as any).data.appName = 'Changed in place'
                        return undefined
                    })).toBe(true)
                    expect(seen._light).toBe(true)
                    expect(seen.id).toBe(id)
                    for (const field of NOTE_FIELDS) expect(seen).not.toHaveProperty(field)
                    // undefined leaves the song as it is, whatever `change` did to its argument
                    expect(await library.songs.get(id)).toStrictEqual(song)
                })

                it('answers false, and does not call `change`, for a song that is not stored', async () => {
                    await stored(composedV5())
                    let called = false
                    expect(await library.songs.patch('not-stored', light => {
                        called = true
                        return light
                    })).toBe(false)
                    expect(called).toBe(false)
                    expect(await library.songs.get('not-stored')).toBeNull()
                })

                describe('refuses, before writing', () => {
                    const refusals: [string, (light: any) => any][] = [
                        ['a change that answers a promise', async (light: any) => ({...light, name: 'Async'})],
                        ['a thenable', (light: any) => ({...light, then: (resolve: any) => resolve(light)})],
                        ['another id', (light: any) => ({...light, id: 'another-id', name: 'Other'})],
                        ['no id', ({id: _, ...light}: any) => ({...light, name: 'No id'})],
                        ['a note field', (light: any) => ({...light, name: 'Notes', tracks: []})],
                        ['a note field that is undefined', (light: any) => ({...light, name: 'Notes', tracks: undefined})],
                        ['the oldest format\'s note field', (light: any) => ({...light, name: 'Notes', songNotes: []})],
                    ]
                    it.each(refusals)('%s', async (_what, change) => {
                        const {id, song} = await stored(composedV5('Unchanged'))
                        await expect(library.songs.patch(id, change)).rejects.toThrow()
                        expect(await library.songs.get(id)).toStrictEqual(song)
                        expect(await library.songs.get('another-id')).toBeNull()
                        expect(await listedIds()).toEqual([id])
                    })
                })

                it('a change that throws writes nothing, and its error is the answer', async () => {
                    const {id, song} = await stored(composedV5())
                    const failure = new Error('change failed')
                    await expect(library.songs.patch(id, () => {
                        throw failure
                    })).rejects.toBe(failure)
                    expect(await library.songs.get(id)).toStrictEqual(song)
                })
            })

            it('get, info, patch and remove answer "no such song" for null, undefined and \'\'', async () => {
                const {id, song} = await stored(composedV5())
                for (const missing of [null, undefined, '']) {
                    expect(await library.songs.get(missing)).toBeNull()
                    expect(await library.songs.info(missing)).toBeNull()
                    let called = false
                    expect(await library.songs.patch(missing, light => {
                        called = true
                        return light
                    })).toBe(false)
                    expect(called).toBe(false)
                    await library.songs.remove(missing)
                }
                expect(await listedIds()).toEqual([id])
                expect(await library.songs.get(id)).toStrictEqual(song)
            })

            it('list order: adds go last, removes close up, a put or patch of a stored song keeps its place', async () => {
                const {id: a, song: songA} = await stored(composedV5('A'))
                const {id: b} = await stored(composedV5('B'))
                const {id: c, song: songC} = await stored(composedV3('C'))
                expect(await listedIds()).toEqual([a, b, c])
                await library.songs.remove(b)
                const {id: d} = await stored(composedV5('D'))
                expect(await listedIds()).toEqual([a, c, d])
                await library.songs.put({...songA, name: 'A saved'} as any)
                await library.songs.put({...composedV5('C as v5'), id: c} as any, {onlyIfStored: true})
                await library.songs.patch(a, light => ({...light, name: 'A renamed'}))
                expect(await listedIds()).toEqual([a, c, d])
                await library.songs.put({...composedV5('E'), id: 'e-put'} as any)
                expect(await listedIds()).toEqual([a, c, d, 'e-put'])
                expect((await library.songs.allInfo()).map(info => info.song.name)).toEqual(['A renamed', 'C as v5', 'D', 'E'])
                expect(songC.name).toBe('C')
            })

            it('allInfo gives every song\'s light part, branded, with no notes, in list order', async () => {
                const added: AnySong[] = []
                for (const [, song] of realisticSongs()) added.push((await stored(song)).song)
                const infos = await library.songs.allInfo()
                expect(infos.map(info => info.song)).toStrictEqual(added.map(song => ({...lightPart(song), _light: true})))
                for (const info of infos) {
                    expect(typeof info.stored.revision).toBe('number')
                    expect(info.stored).toHaveProperty('createdAt')
                    expect(info.stored).toHaveProperty('writtenAt')
                    expect(info.stored).toHaveProperty('fromV4')
                    expect(typeof info.derived.version).toBe('number')
                    expect(await library.songs.info(info.song.id)).toStrictEqual(info)
                }
                const again = await library.songs.allInfo()
                expect(again[0]).not.toBe(infos[0])
                expect(again[0].song).not.toBe(infos[0].song)
            })

            it('each visits every whole song once, in list order, waiting for an async visit', async () => {
                const added: AnySong[] = []
                for (const [, song] of realisticSongs()) added.push((await stored(song)).song)
                const visited: AnySong[] = []
                let running = 0
                let most = 0
                const answer = await library.songs.each(async song => {
                    running++
                    most = Math.max(most, running)
                    await new Promise(resolve => setTimeout(resolve, 1))
                    visited.push(song)
                    ;(song as AnySong).name = 'Changed by the visit'
                    running--
                })
                expect(answer).toStrictEqual({damaged: []})
                expect(most).toBe(1)
                expect(visited.map(song => ({...song, name: undefined})))
                    .toStrictEqual(added.map(song => ({...song, name: undefined})))
                for (const song of added) expect(await library.songs.get(song.id)).toStrictEqual(song)
            })

            it('each of an empty library visits nothing', async () => {
                let visits = 0
                expect(await library.songs.each(() => {
                    visits++
                })).toStrictEqual({damaged: []})
                expect(visits).toBe(0)
            })

            it('a song with undefined fields keeps them as own keys through add, put and patch', async () => {
                const song = {...composedV5(), library: undefined, extra: undefined}
                const {id} = await stored(song)
                const got = await library.songs.get(id) as AnySong
                expect(got).toStrictEqual({...song, id})
                expect(Object.keys(got)).toEqual(expect.arrayContaining(['library', 'extra']))
                const saved = {...composedV5('Saved'), id, other: undefined}
                await library.songs.put(copy(saved) as any)
                expect(await library.songs.get(id)).toStrictEqual(saved)
                await library.songs.patch(id, light => ({...light, more: undefined} as any))
                const patched = await library.songs.get(id) as AnySong
                expect(patched).toStrictEqual({...saved, more: undefined})
                expect(Object.keys(patched)).toContain('more')
            })

            describe('info.game', () => {
                async function gameOf(song: AnySong): Promise<string> {
                    const {id} = await stored(song)
                    const info = await library.songs.info(id)
                    const listed = (await library.songs.allInfo()).find(each => each.song.id === id)
                    expect(listed!.game).toBe(info!.game)
                    return info!.game
                }

                it('is the song\'s appName when that is a known game', async () => {
                    expect(await gameOf(composedV5())).toBe(CONTRACT_GAME)
                    const other = composedV5('Other')
                    other.data.appName = CONTRACT_OTHER_GAME
                    expect(await gameOf(other)).toBe(CONTRACT_OTHER_GAME)
                })

                it('is the library\'s game for a song with no appName, an unknown one, or no data', async () => {
                    const none = composedV5('None')
                    delete none.data.appName
                    expect(await gameOf(none)).toBe(CONTRACT_GAME)
                    const unknown = composedV5('Unknown')
                    unknown.data.appName = 'NotAGameOfThisLibrary'
                    expect(await gameOf(unknown)).toBe(CONTRACT_GAME)
                    const [, oldest] = realisticSongs().find(([kind]) => kind === 'oldest format')!
                    expect(oldest).not.toHaveProperty('data')
                    expect(await gameOf(oldest)).toBe(CONTRACT_GAME)
                })

                // Off for zangodb, which keeps no `game` on its records (see ContractOptions).
                it.runIf(options.gameKeptOnResave)('a song saved again with no appName keeps the game it had', async () => {
                    const other = composedV5('Other')
                    other.data.appName = CONTRACT_OTHER_GAME
                    const {id} = await stored(other)
                    const resaved = {...other, id, data: {...other.data}}
                    delete resaved.data.appName
                    await library.songs.put(resaved as any)
                    expect((await library.songs.info(id))!.game).toBe(CONTRACT_OTHER_GAME)
                })
            })
        })

        type ValueCase = {
            store: 'folders' | 'themes'
            value: (name: string) => AnySong
            rename: (value: AnySong, name: string) => AnySong
            nameOf: (value: AnySong) => string
        }
        const valueCases: ValueCase[] = [
            {
                store: 'folders',
                value: name => ({...copy(readFixture('folder').named), id: null, name}),
                rename: (folder, name) => ({...folder, name}),
                nameOf: folder => folder.name,
            },
            {
                store: 'themes',
                value: name => {
                    const theme = copy(readFixture('theme').serialized)
                    theme.other.name = name
                    theme.id = null
                    return theme
                },
                rename: (theme, name) => ({...theme, other: {...theme.other, name}}),
                nameOf: theme => theme.other.name,
            },
        ]

        describe.each(valueCases)('$store', ({store, value, rename, nameOf}) => {
            const storage = () => library[store] as any

            async function added(name: string): Promise<AnySong> {
                const made = value(name)
                const id = await storage().add(copy(made))
                return {...made, id}
            }

            async function listedNames(): Promise<string[]> {
                return (await storage().all()).map(nameOf)
            }

            it('add gives a new id, and get and all give the value back as it was', async () => {
                const made = {...value('One'), id: 'brought'}
                const given = copy(made)
                const id = await storage().add(made)
                expect(made).toStrictEqual(given)
                expect(id).not.toBe('brought')
                expect(await storage().get(id)).toStrictEqual({...made, id})
                expect(await storage().get('brought')).toBeNull()
                expect(await storage().all()).toStrictEqual([{...made, id}])
            })

            it('all is in list order', async () => {
                await added('A')
                await added('B')
                await added('C')
                expect(await listedNames()).toEqual(['A', 'B', 'C'])
            })

            // DATA-LOSS GUARD: a rename must not move the folder or theme to the end of the list.
            it('put of a stored one replaces it and keeps its place (a rename)', async () => {
                const a = await added('A')
                const b = await added('B')
                await added('C')
                const renamed = rename(b, 'B renamed')
                await storage().put(copy(renamed))
                expect(await listedNames()).toEqual(['A', 'B renamed', 'C'])
                expect(await storage().get(b.id)).toStrictEqual(renamed)
                const {extraField: _none, ...withoutExtra} = {...a, extraField: 1}
                await storage().put({...a, extraField: 1})
                await storage().put(copy(withoutExtra))
                expect(await storage().get(a.id)).toStrictEqual(withoutExtra)
                expect(await listedNames()).toEqual(['A', 'B renamed', 'C'])
            })

            it('put of one that is not stored adds it last, under the id it brings', async () => {
                await added('A')
                const brought = {...value('From the Account'), id: 'id-the-account-gave'}
                await storage().put(copy(brought))
                expect(await storage().get('id-the-account-gave')).toStrictEqual(brought)
                expect(await listedNames()).toEqual(['A', 'From the Account'])
            })

            it('put refuses one with no id, and writes nothing', async () => {
                await added('A')
                for (const missing of [null, undefined, '']) {
                    await expect(storage().put({...value('No id'), id: missing})).rejects.toThrow()
                }
                expect(await listedNames()).toEqual(['A'])
            })

            it('remove and clear', async () => {
                const a = await added('A')
                const b = await added('B')
                await storage().remove(a.id)
                expect(await storage().get(a.id)).toBeNull()
                expect(await storage().all()).toStrictEqual([b])
                await storage().remove('not-stored')
                await storage().remove(b.id, {fromCopyToo: true})
                expect(await storage().all()).toEqual([])
                await added('C')
                await storage().clear()
                expect(await storage().all()).toEqual([])
                await added('D')
                await storage().clear({copyToo: true})
                expect(await storage().all()).toEqual([])
            })

            it('get answers null for a missing or empty id, and remove does nothing', async () => {
                const a = await added('A')
                for (const missing of [null, undefined, '']) {
                    expect(await storage().get(missing)).toBeNull()
                    await storage().remove(missing)
                }
                expect(await storage().get('not-stored')).toBeNull()
                expect(await storage().all()).toStrictEqual([a])
            })

            it('hands out a new object each time: changing one changes nothing stored', async () => {
                const a = await added('A')
                const got = await storage().get(a.id)
                expect(await storage().get(a.id)).not.toBe(got)
                got.id = 'changed'
                const [listed] = await storage().all()
                listed.type = 'changed'
                expect(await storage().all()).toStrictEqual([a])
            })
        })
    })
}
