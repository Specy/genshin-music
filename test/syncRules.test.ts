import {describe, expect, it} from 'vitest'
import {
    SEND_HOLD_MS,
    afterPut,
    catchUpAfter,
    fetchedEffect,
    firstSignInOffer,
    folderChangeEffect,
    folderNameForService,
    keptBothName,
    movingTogether,
    newSongRecord,
    placeForNewSong,
    resolved,
    signOutPlan,
    songChangeEffect,
    songMark,
    unnamedFolderEffect,
    unnamedSongEffect,
    waitAfterNoAnswer,
    whatToSend,
} from '../src/lib/sync/rules'
import type {SongRecord} from '../src/lib/sync/memory'
import {buildComposedSong} from './builders'

// The rules of sync (src/lib/sync/rules.ts) as plain functions. A song file is game-dependent,
// so the songs here are built by the running game's own classes.

const record = (patch: Partial<SongRecord> = {}): SongRecord => ({
    ...newSongRecord('s1', 'p1', 0),
    version: 3,
    changed: false,
    edit: 4,
    ...patch,
})
const song = (name = 'Song') => ({...buildComposedSong().serialize(), id: 's1', folderId: null, name})

describe('the place of a new song [0037]', () => {
    const full = {allowed: 2, used: 2}
    const room = {allowed: 2, used: 1}

    it('is the device for a person not signed in, prompt or not', () => {
        expect(placeForNewSong({signedIn: false, prompted: true, lastPlace: 'account', allowance: null}))
            .toEqual({place: 'device', accountAvailable: false})
    })

    it('is "in my account" at a prompt while the Allowance has room, whatever was chosen last', () => {
        expect(placeForNewSong({signedIn: true, prompted: true, lastPlace: 'device', allowance: room}))
            .toEqual({place: 'account', accountAvailable: true})
    })

    it('cannot be the account with the Allowance full, and the device is preselected', () => {
        expect(placeForNewSong({signedIn: true, prompted: true, lastPlace: 'account', allowance: full}))
            .toEqual({place: 'device', accountAvailable: false})
    })

    it('follows the last choice where no prompt appears (a file read from disk, a copy)', () => {
        expect(placeForNewSong({signedIn: true, prompted: false, lastPlace: 'device', allowance: room}).place)
            .toBe('device')
        expect(placeForNewSong({signedIn: true, prompted: false, lastPlace: 'account', allowance: room}).place)
            .toBe('account')
        expect(placeForNewSong({signedIn: true, prompted: false, lastPlace: 'account', allowance: full}).place)
            .toBe('device')
    })

    it('counts an Allowance not heard of yet as having room', () => {
        expect(placeForNewSong({signedIn: true, prompted: true, lastPlace: 'device', allowance: null}).place)
            .toBe('account')
    })
})

describe('what a change read from the service does', () => {
    const synced = (version: number) => ({kind: 'song-synced' as const, position: 9, id: 's1', version})
    const deleted = (version: number) => ({kind: 'song-deleted' as const, position: 9, id: 's1', version})
    const madeLocal = (version: number) => ({kind: 'song-made-local' as const, position: 9, id: 's1', version})

    it('fetches a song new to the device, and a newer version of one it has', () => {
        expect(songChangeEffect(undefined, synced(1)).kind).toBe('fetch')
        expect(songChangeEffect(record(), synced(4)).kind).toBe('fetch')
    })

    it('does nothing with a version the device already agrees with, as its own put coming back', () => {
        expect(songChangeEffect(record(), synced(3)).kind).toBe('nothing')
        expect(songChangeEffect(record({version: 5}), deleted(4)).kind).toBe('nothing')
    })

    it('sends a move back to the device from the newer version, rather than fetching it', () => {
        expect(songChangeEffect(record({intent: 'local'}), synced(5))).toEqual({kind: 'raise', version: 5})
    })

    it('removes a deleted song with nothing waiting, and keeps one with an edit as a Local Song', () => {
        expect(songChangeEffect(record(), deleted(4)).kind).toBe('remove')
        expect(songChangeEffect(record({changed: true}), deleted(4)).kind).toBe('keep-as-local')
        expect(songChangeEffect(undefined, deleted(4)).kind).toBe('nothing')
    })

    it('keeps the device\'s copy as a Local Song when the song was moved back to another device', () => {
        expect(songChangeEffect(record(), madeLocal(4)).kind).toBe('forget')
        expect(songChangeEffect(record({changed: true}), madeLocal(4)).kind).toBe('forget')
    })
})

describe('what the Account\'s version does to the device', () => {
    it('is taken by a device that is only behind', () => {
        expect(fetchedEffect(record(), song('old'), song('new')).kind).toBe('take')
        expect(fetchedEffect(undefined, null, song()).kind).toBe('take')
    })

    it('is held beside the device\'s own edit', () => {
        expect(fetchedEffect(record({changed: true}), song('mine'), song('theirs')).kind).toBe('hold')
    })

    it('is adopted, with no conflict, when the device holds the very same song', () => {
        expect(fetchedEffect(record({changed: true}), song('same'), song('same')).kind).toBe('adopt')
    })

    it('comes back over a deletion made here without knowing of it', () => {
        expect(fetchedEffect(record({intent: 'deleted'}), null, song()).kind).toBe('take')
    })
})

describe('what the device sends', () => {
    const now = 100_000

    it('holds an edit back, then puts it from the version it last agreed with', () => {
        const edited = record({changed: true, editedAt: now - 1})
        expect(whatToSend(edited, true, null, now, false)).toEqual({kind: 'later', at: now - 1 + SEND_HOLD_MS})
        expect(whatToSend(edited, true, null, now + SEND_HOLD_MS, false))
            .toEqual({kind: 'put', startedFrom: 3, edit: 4})
        expect(whatToSend(edited, true, null, now, true)).toEqual({kind: 'put', startedFrom: 3, edit: 4})
    })

    it('sends a deletion and a move back to the device from the agreed version', () => {
        expect(whatToSend(record({intent: 'deleted'}), false, null, now, false))
            .toEqual({kind: 'delete', startedFrom: 3})
        expect(whatToSend(record({intent: 'local'}), true, null, now, false))
            .toEqual({kind: 'make-local', startedFrom: 3})
    })

    it('forgets what never reached the service', () => {
        expect(whatToSend(record({intent: 'deleted', version: 0}), false, null, now, false).kind).toBe('forget')
    })

    it('fetches again a Synced Song missing on the device, never deleting it everywhere', () => {
        expect(whatToSend(record(), false, null, now, false).kind).toBe('fetch')
    })

    it('sends nothing while the person has to pick a version, or while a refusal holds', () => {
        const other = {version: 4, song: song()}
        expect(whatToSend(record({changed: true, other}), true, null, now, true).kind).toBe('none')
        const full = record({changed: true, refusal: {code: 'ALLOWANCE_FULL'}})
        expect(whatToSend(full, true, {allowed: 1, used: 1}, now, true).kind).toBe('none')
        expect(whatToSend(full, true, {allowed: 2, used: 1}, now, true).kind).toBe('put')
        const large = record({changed: true, refusal: {code: 'FILE_TOO_LARGE', edit: 4}})
        expect(whatToSend(large, true, null, now, true).kind).toBe('none')
        expect(whatToSend({...large, edit: 5}, true, null, now, true).kind).toBe('put')
    })

    it('keeps an edit made while a put was on its way', () => {
        expect(afterPut(record({changed: true, edit: 5}), 4, 4)).toMatchObject({version: 4, changed: true})
        expect(afterPut(record({changed: true, edit: 4}), 4, 4)).toMatchObject({version: 4, changed: false})
    })
})

describe('the three answers to "changed on another device"', () => {
    const other = {version: 7, song: song('theirs')}
    const conflicted = record({changed: true, other})

    it('keeping this device\'s replaces the Account\'s, sent from its version at once', () => {
        expect(resolved(conflicted, other, 'device'))
            .toMatchObject({version: 7, changed: true, other: null, editedAt: 0})
    })

    it('keeping the Account\'s, or both, agrees with the Account\'s version', () => {
        for (const choice of ['account', 'both'] as const)
            expect(resolved(conflicted, other, choice)).toMatchObject({version: 7, changed: false, other: null})
    })

    it('names the copy as the owner chose, with words the interface gives', () => {
        expect(keptBothName('Starfall Overture', 'this device')).toBe('Starfall Overture (this device)')
    })
})

describe('signing out [0037]', () => {
    const records = [
        record({id: 'agreed'}),
        record({id: 'edited', changed: true}),
        record({id: 'moved', intent: 'local'}),
        record({id: 'gone', intent: 'deleted'}),
    ]

    it('removes Synced Songs and keeps Local Songs, and a song not sent when the person chose to remove it', () => {
        expect(signOutPlan(records, new Map([['edited', 4]]))).toEqual({remove: ['agreed', 'edited'], keep: ['moved']})
    })

    it('keeps the songs that could not be sent as Local Songs when the person asks', () => {
        expect(signOutPlan(records, new Map())).toEqual({remove: ['agreed'], keep: ['edited', 'moved']})
    })

    it('keeps a song not sent that was edited after the person chose to remove it', () => {
        expect(signOutPlan(records, new Map([['edited', 3]]))).toEqual({remove: ['agreed'], keep: ['edited', 'moved']})
    })
})

describe('the first sign-in on a device with songs', () => {
    it('offers its songs newest first, as many preselected as the Allowance has room for', () => {
        expect(firstSignInOffer(['c', 'b', 'a'], 2))
            .toEqual({songs: ['c', 'b', 'a'], preselected: ['c', 'b'], allFit: false, room: 2})
        expect(firstSignInOffer(['b', 'a'], 5)?.allFit).toBe(true)
        expect(firstSignInOffer([], 5)).toBeNull()
    })
})

describe('songs that travel together', () => {
    const chart = {...song(), id: 'chart', type: 'vsrg' as const, audioSongId: 'tune'}
    const tune = {...song(), id: 'tune'}

    it('takes a chart\'s song to the Account with it, and a song\'s charts back to the device', () => {
        expect(movingTogether(['chart'], [chart, tune], 'account').sort()).toEqual(['chart', 'tune'])
        expect(movingTogether(['tune'], [chart, tune], 'device').sort()).toEqual(['chart', 'tune'])
        expect(movingTogether(['tune'], [chart, tune], 'account')).toEqual(['tune'])
    })
})

describe('folders', () => {
    const put = {kind: 'folder-put' as const, position: 3, id: 'f', name: 'n', sortOrder: 'alphabetical' as const}

    it('takes the Account\'s folder unless this device\'s own change waits to win as the last write', () => {
        expect(folderChangeEffect(undefined, put)).toBe('write')
        expect(folderChangeEffect({id: 'f', account: 'p', pending: 'put', refused: false}, put)).toBe('nothing')
        expect(folderChangeEffect({id: 'f', account: 'p', pending: null, refused: false},
            {kind: 'folder-removed', position: 4, id: 'f'})).toBe('remove')
    })

    it('cuts a name to what the service takes', () => {
        expect(folderNameForService('x'.repeat(150))).toHaveLength(100)
        expect(folderNameForService('')).toBeNull()
    })
})

describe('marks and waits', () => {
    it('marks each Synced Song, and no Local Song', () => {
        expect(songMark(record(), null)?.status).toBe('up-to-date')
        expect(songMark(record({changed: true}), null)?.status).toBe('waiting')
        expect(songMark(record({changed: true, other: {version: 9, song: song()}}), null)?.status)
            .toBe('changed-elsewhere')
        expect(songMark(record({changed: true, refusal: {code: 'ALLOWANCE_FULL'}}), {allowed: 1, used: 1})?.status)
            .toBe('refused')
        expect(songMark(record({intent: 'local'}), null)).toBeNull()
    })

    it('waits longer after each pass with no answer, up to a ceiling', () => {
        const waits = [1, 2, 3, 4, 9].map(waitAfterNoAnswer)
        expect(waits).toEqual([...waits].sort((a, b) => a - b))
        expect(waits[3]).toBe(waits[4])
    })
})

describe('a read of the whole collection after the service forgot the place', () => {
    it('strikes off the song or folder each change names, whatever the change says', () => {
        const catchUp = {songs: ['s1', 's2'], folders: ['f1']}
        expect(catchUpAfter(catchUp, {kind: 'song-deleted', position: 4, id: 's1', version: 2}))
            .toEqual({songs: ['s2'], folders: ['f1']})
        expect(catchUpAfter(catchUp, {kind: 'folder-removed', position: 5, id: 'f1'}))
            .toEqual({songs: ['s1', 's2'], folders: []})
        expect(catchUpAfter(catchUp, {kind: 'folder-put', position: 6, id: 's1', name: 'F', sortOrder: 'alphabetical'}))
            .toEqual(catchUp)
    })

    it('removes a song it does not name that the device has not changed since it last agreed', () => {
        expect(unnamedSongEffect(record()).kind).toBe('remove')
    })

    it('keeps one changed here since, or held beside the Account\'s, as a Local Song', () => {
        expect(unnamedSongEffect(record({changed: true})).kind).toBe('keep-as-local')
        expect(unnamedSongEffect(record({other: {version: 4, song: song('Theirs')}})).kind).toBe('keep-as-local')
    })

    it('forgets a deletion or a move back to the device that waits: the Account has nothing left to tell', () => {
        expect(unnamedSongEffect(record({intent: 'deleted'})).kind).toBe('forget')
        expect(unnamedSongEffect(record({intent: 'local'})).kind).toBe('forget')
    })

    it('leaves a song that never reached the service, which is on its way', () => {
        expect(unnamedSongEffect(newSongRecord('s1', 'p1', 0)).kind).toBe('nothing')
    })

    it('removes a folder it does not name, unless a change of the device\'s own waits to be sent', () => {
        const folder = {id: 'f1', account: 'p1', refused: false}
        expect(unnamedFolderEffect({...folder, pending: null})).toBe('remove')
        expect(unnamedFolderEffect({...folder, pending: 'put'})).toBe('nothing')
        expect(unnamedFolderEffect({...folder, pending: 'remove'})).toBe('nothing')
    })
})
