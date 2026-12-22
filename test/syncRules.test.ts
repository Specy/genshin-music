import {describe, expect, it} from 'vite-plus/test'
import {
    SEND_GAP_MS,
    SEND_HOLD_MS,
    afterPut,
    agreed,
    catchUpAfter,
    contentSince,
    editorSaveEffect,
    fetchedEffect,
    folderChangeEffect,
    folderHeld,
    folderLeftEffect,
    folderNameForService,
    foldersOfSyncedSongs,
    holding,
    linksAfter,
    mergedSave,
    movingTogether,
    newSongRecord,
    nextTry,
    openedVersion,
    placeForNewSong,
    resolved,
    savedEdit,
    shownLinks,
    signOutPlan,
    syncedSongIds,
    takenVersion,
    songChangeEffect,
    songMark,
    unnamedFolderEffect,
    unnamedSongEffect,
    waitAfterNoAnswer,
    whatToSend,
} from '../src/lib/sync/rules'
import {
    newAccountRecord,
    parseAccountRecord,
    parseFolderRecord,
    parseSongRecord,
    type Retry,
    type SongRecord,
    type SongWrites,
} from '../src/lib/sync/memory'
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

    it('preselects the device at a prompt even if the last choice was the account', () => {
        expect(placeForNewSong({signedIn: true, prompted: true, lastPlace: 'account', allowance: room}))
            .toEqual({place: 'device', accountAvailable: true})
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
        expect(placeForNewSong({signedIn: true, prompted: true, lastPlace: 'device', allowance: null}))
            .toEqual({place: 'device', accountAvailable: true})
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
        expect(songChangeEffect(record({version: 5}), synced(4)).kind).toBe('nothing')
        expect(songChangeEffect(record({version: 5}), deleted(5)).kind).toBe('nothing')
    })

    it('keeps a song that left the Account at a version before the one agreed on, as a service put back to an earlier time says', () => {
        for (const left of [deleted(4), madeLocal(4)]) {
            expect(songChangeEffect(record({version: 5}), left).kind).toBe('forget')
            expect(songChangeEffect(record({version: 5, changed: true}), left).kind).toBe('keep-as-local')
        }
    })

    it('fetches the newer version of a song whose move back to the device waits, which goes on from it', () => {
        const moving = record({intent: 'local'})
        expect(songChangeEffect(moving, synced(5)).kind).toBe('fetch')
        expect(fetchedEffect(moving, song('old'), song('new')).kind).toBe('take')
        expect(agreed(moving, 'p', 's1', 5, moving.edit, 'digest')).toMatchObject({intent: 'local', version: 5, changed: false})
        // With an edit here it does not move: the person picks a version first.
        const edited = record({intent: 'local', changed: true})
        expect(fetchedEffect(edited, song('mine'), song('theirs')).kind).toBe('hold')
        expect(holding(edited, 'p', 's1', {version: 5, song: song('theirs'), changedAt: null, local: null}).intent).toBe('synced')
    })

    it('removes a deleted song with nothing waiting, and keeps one with an edit as a Local Song', () => {
        expect(songChangeEffect(record(), deleted(4)).kind).toBe('remove')
        expect(songChangeEffect(record({changed: true}), deleted(4)).kind).toBe('keep-as-local')
        expect(songChangeEffect(undefined, deleted(4)).kind).toBe('nothing')
    })

    it('sends a song on its way to the Account over a move or a deletion from before', () => {
        const onItsWay = newSongRecord('s1', 'p1', 0)
        for (const left of [madeLocal(2), deleted(2)])
            expect(songChangeEffect(onItsWay, left)).toEqual({kind: 'start-from', version: 2})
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

    it('is adopted when it is the device\'s song as this device sends it, in another format (ADR-0024)', () => {
        expect(fetchedEffect(record({changed: true}), song('stored'), song('sent'), song('sent')).kind).toBe('adopt')
        expect(fetchedEffect(undefined, song('stored'), song('sent'), song('sent')).kind).toBe('adopt')
        expect(fetchedEffect(record({changed: true}), song('stored'), song('theirs'), song('sent')).kind).toBe('hold')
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
        expect(afterPut(record({changed: true, edit: 5}), 4, 4, now, 'digest')).toMatchObject({version: 4, changed: true})
        expect(afterPut(record({changed: true, edit: 4}), 4, 4, now, 'digest')).toMatchObject({version: 4, changed: false})
    })

    it('holds the first change after a quiet spell 10 seconds from that change, however many saves follow', () => {
        const first = savedEdit(record(), now)
        expect(first).toMatchObject({changed: true, edit: 5, editedAt: now, waitingSince: now})
        const again = savedEdit(savedEdit(first, now + 4_000), now + 8_000)
        expect(again).toMatchObject({edit: 7, editedAt: now + 8_000, waitingSince: now})
        expect(whatToSend(again, true, null, now + 9_000, false)).toEqual({kind: 'later', at: now + SEND_HOLD_MS})
        expect(whatToSend(again, true, null, now + SEND_HOLD_MS, false)).toEqual({kind: 'put', startedFrom: 3, edit: 7})
    })

    it('sends a song being edited at most every 5 minutes after its last put, unless asked to send now', () => {
        const sent = afterPut(record({changed: true, edit: 4}), 4, 4, now, 'digest')
        expect(sent).toMatchObject({changed: false, sentAt: now, waitingSince: null})
        const edited = savedEdit(sent, now + 12_000)
        expect(whatToSend(edited, true, null, now + 60_000, false)).toEqual({kind: 'later', at: now + SEND_GAP_MS})
        expect(whatToSend(edited, true, null, now + SEND_GAP_MS, false)).toEqual({kind: 'put', startedFrom: 4, edit: 5})
        expect(whatToSend(edited, true, null, now + 60_000, true)).toEqual({kind: 'put', startedFrom: 4, edit: 5})
        // A first change long after the last put is held 10 seconds alone.
        const later = savedEdit(sent, now + SEND_GAP_MS * 3)
        expect(whatToSend(later, true, null, now + SEND_GAP_MS * 3, false))
            .toEqual({kind: 'later', at: now + SEND_GAP_MS * 3 + SEND_HOLD_MS})
    })

    it('starts the gap again from a put that an edit came during', () => {
        const during = afterPut(record({changed: true, edit: 6}), 4, 5, now, 'digest')
        expect(during).toMatchObject({changed: true, sentAt: now, waitingSince: now})
        expect(whatToSend(during, true, null, now + SEND_HOLD_MS, false)).toEqual({kind: 'later', at: now + SEND_GAP_MS})
    })

    it('holds from the last edit a record kept before the first change was', () => {
        const older = record({changed: true, editedAt: now, waitingSince: null, sentAt: null})
        expect(whatToSend(older, true, null, now, false)).toEqual({kind: 'later', at: now + SEND_HOLD_MS})
    })

    it('sends a pick of this device\'s version at once, whenever the song was last sent', () => {
        const other = {version: 6, song: song(), changedAt: null, local: null}
        const picked = resolved(record({changed: true, other, sentAt: now, waitingSince: now}), other, 'device', 'digest')
        expect(whatToSend(picked, true, null, now + 1, false)).toEqual({kind: 'put', startedFrom: 6, edit: 5})
    })
})

describe('what sync remembers, as an earlier build kept it', () => {
    it('reads a song record with no waitingSince or sentAt, and an account record with no readAt', () => {
        const {waitingSince: _w, sentAt: _s, ...older} = newSongRecord('s1', 'p1', 5)
        expect(parseSongRecord(older)).toMatchObject({id: 's1', editedAt: 5, waitingSince: null, sentAt: null})
        const {readAt: _r, ...olderAccount} = newAccountRecord('p1')
        expect(parseAccountRecord({...olderAccount, position: 7})).toMatchObject({position: 7, readAt: 0})
        expect(parseAccountRecord({...olderAccount, readAt: 42})).toMatchObject({readAt: 42})
    })
})

describe('the three answers to "changed on another device"', () => {
    const other = {version: 7, song: song('theirs'), changedAt: 123, local: null}
    const conflicted = record({changed: true, other})

    it('keeping this device\'s replaces the Account\'s, sent from its version at once', () => {
        expect(resolved(conflicted, other, 'device', 'digest'))
            .toMatchObject({version: 7, versionChangedAt: 123, changed: true, other: null, editedAt: 0})
    })

    it('keeping the Account\'s, or both, agrees with the Account\'s version, which holds nothing of this device\'s own', () => {
        for (const choice of ['account', 'both'] as const)
            expect(resolved(conflicted, other, choice, 'digest')).toMatchObject({version: 7, versionChangedAt: 123, changed: false, other: null})
    })

    it('keeping the Account\'s keeps the name and folder this device gave the song since, and sends them', () => {
        const local = {...other, song: {...song('theirs'), folderId: 'f1'}, local: {name: 'theirs', folderId: null}}
        expect(takenVersion('s1', local)).toMatchObject({id: 's1', name: 'theirs', folderId: null})
        expect(takenVersion('s1', other)).toEqual({...other.song, id: 's1'})
        for (const choice of ['account', 'both'] as const)
            expect(resolved({...conflicted, edit: 3}, local, choice, 'digest')).toMatchObject({version: 7, changed: true, edit: 4, other: null})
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
        expect(folderChangeEffect({id: 'f', account: 'p', pending: 'put', refused: false, held: true}, put)).toBe('nothing')
        expect(folderChangeEffect({id: 'f', account: 'p', pending: null, refused: false, held: true},
            {kind: 'folder-removed', position: 4, id: 'f'})).toBe('remove')
        // Its own removal read back, or a folder it keeps as its own.
        expect(folderChangeEffect(undefined, {kind: 'folder-removed', position: 4, id: 'f'})).toBe('nothing')
    })

    it('cuts a name to what the service takes', () => {
        expect(folderNameForService('x'.repeat(150))).toHaveLength(100)
        expect(folderNameForService('')).toBeNull()
    })

    const synced = syncedSongIds([
        record({id: 'shared'}),
        record({id: 'on-its-way', version: 0}),
        record({id: 'leaving', intent: 'local'}),
        record({id: 'deleted', intent: 'deleted'}),
        record({id: 'other-account', account: 'p2'}),
    ], 'p1')
    const songIn = (id: string, folderId: string | null) => ({...song(id), id, folderId})

    it('counts as synced a song on its way to the Account, and not one leaving it or of another Account', () => {
        expect([...synced].sort()).toEqual(['on-its-way', 'shared'])
    })

    it('sends only the folders a Synced Song is in', () => {
        const songs = [
            songIn('shared', 'f-shared'),
            songIn('on-its-way', 'f-new'),
            songIn('leaving', 'f-leaving'),
            songIn('local', 'f-local'),
            songIn('other-account', 'f-other'),
            songIn('shared', null),
        ]
        expect([...foldersOfSyncedSongs(songs, synced)].sort()).toEqual(['f-new', 'f-shared'])
    })

    it('keeps a folder the Account no longer keeps while a Local Song of this device is in it', () => {
        expect(folderLeftEffect([], synced)).toBe('remove')
        expect(folderLeftEffect([songIn('shared', 'f'), songIn('on-its-way', 'f')], synced)).toBe('remove')
        expect(folderLeftEffect([songIn('shared', 'f'), songIn('local', 'f')], synced)).toBe('keep')
        expect(folderLeftEffect([songIn('leaving', 'f')], synced)).toBe('keep')
    })

    it('reads a folder remembered by an earlier build as one held by no Synced Song', () => {
        expect(parseFolderRecord({id: 'f', account: 'p', pending: null, refused: false}))
            .toEqual({id: 'f', account: 'p', pending: null, refused: false, retry: null, held: false})
        expect(parseFolderRecord({id: 'f', account: 'p', pending: null, refused: false, held: true})?.held).toBe(true)
    })
})

describe('what is tried again by itself', () => {
    const MINUTE = 60_000
    const refused = (until: number, tries = 1) => ({code: 'INPUT_REFUSED', edit: 1, tries, until}) as const
    const unread = (until: number) => ({code: 'VERSION_NOT_READ', version: 4, tries: 1, until}) as const

    it('waits twice as long each time, from 15 minutes to a day', () => {
        const waits: number[] = []
        let last: Retry | null = null
        for (let i = 0; i < 9; i++) {
            const next = nextTry(last, 0)
            waits.push(next.until / MINUTE)
            last = next
        }
        expect(waits).toEqual([15, 30, 60, 120, 240, 480, 960, 1440, 1440])
        expect(nextTry({tries: 5000, until: 0}, 7).until).toBe(7 + 1440 * MINUTE)
    })

    it('holds a song until its time, however it is asked, and not past the next edit', () => {
        const waiting = record({changed: true, edit: 1, refusal: refused(100)})
        for (const flush of [true, false]) expect(whatToSend(waiting, true, null, 99, flush)).toEqual({kind: 'later', at: 100})
        expect(whatToSend(waiting, true, null, 100, true).kind).toBe('put')
        expect(whatToSend({...waiting, edit: 2}, true, null, 50, true).kind).toBe('put')
        expect(whatToSend(record({intent: 'deleted', edit: 1, refusal: refused(100)}), false, null, 99, true).kind).toBe('later')
        expect(whatToSend(record({intent: 'deleted', edit: 1, refusal: refused(100)}), false, null, 100, true).kind).toBe('delete')
    })

    it('never sends a song over a version that did not read: it is fetched again, whatever is edited', () => {
        for (const edit of [1, 2])
            for (const onDevice of [true, false]) {
                const held = record({changed: true, edit, refusal: unread(100)})
                expect(whatToSend(held, onDevice, null, 99, true)).toEqual({kind: 'later', at: 100})
                expect(whatToSend(held, onDevice, null, 100, true)).toEqual({kind: 'fetch'})
            }
    })

    it('is read back as it was kept, and at once when an earlier build kept no time', () => {
        for (const refusal of [refused(100, 3), unread(100), {...unread(100), refused: true} as const])
            expect(parseSongRecord(record({refusal}))?.refusal).toEqual(refusal)
        expect(parseSongRecord({...record(), refusal: {code: 'INPUT_REFUSED', edit: 1}})?.refusal).toEqual(refused(0, 0))
        const folder = {id: 'f', account: 'p', pending: 'put', refused: true, retry: {tries: 2, until: 100}, held: true} as const
        expect(parseFolderRecord(folder)).toEqual(folder)
        expect([folderHeld(folder, 99), folderHeld(folder, 100), folderHeld({...folder, retry: null}, 100)]).toEqual([true, false, true])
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
        const catchUp = {songs: ['s1', 's2'], folders: ['f1'], links: ['s1']}
        expect(catchUpAfter(catchUp, {kind: 'song-deleted', position: 4, id: 's1', version: 2}))
            .toEqual({songs: ['s2'], folders: ['f1'], links: ['s1']})
        expect(catchUpAfter(catchUp, {kind: 'folder-removed', position: 5, id: 'f1'}))
            .toEqual({songs: ['s1', 's2'], folders: [], links: ['s1']})
        expect(catchUpAfter(catchUp, {kind: 'folder-put', position: 6, id: 's1', name: 'F', sortOrder: 'alphabetical'}))
            .toEqual(catchUp)
    })

    it('strikes off only the link of a song a change of its link names, never the song [0047]', () => {
        const catchUp = {songs: ['s1', 's2'], folders: [], links: ['s1']}
        expect(catchUpAfter(catchUp, {kind: 'song-unshared', position: 7, id: 's1'}))
            .toEqual({songs: ['s1', 's2'], folders: [], links: []})
        expect(catchUpAfter(catchUp, {kind: 'song-shared', position: 8, id: 's1', link: 'L'.repeat(22)}))
            .toEqual({songs: ['s1', 's2'], folders: [], links: []})
    })

    it('leaves a song it does not name on the device as a Local Song: deleted elsewhere or moved back there, nothing says which', () => {
        expect(unnamedSongEffect(record()).kind).toBe('forget')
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
        // One that waits for a pick beside the Account's is not: the Account holds none any more.
        const held = {version: 4, song: song('Theirs'), changedAt: null, local: null}
        expect(unnamedSongEffect({...newSongRecord('s1', 'p1', 0), other: held}).kind).toBe('keep-as-local')
    })

    it('removes a folder it does not name, unless a change of the device\'s own waits to be sent', () => {
        const folder = {id: 'f1', account: 'p1', refused: false, held: false}
        expect(unnamedFolderEffect({...folder, pending: null})).toBe('remove')
        expect(unnamedFolderEffect({...folder, pending: 'put'})).toBe('nothing')
        expect(unnamedFolderEffect({...folder, pending: 'remove'})).toBe('nothing')
    })
})

describe('an editor that holds a song open', () => {
    const writes = (patch: Partial<SongWrites> = {}): SongWrites => ({id: 's1', mark: 'm1', content: 'm1', account: null, ...patch})
    const opened = openedVersion('s1', song('Song'), writes())
    const edited = (name = 'Song') => ({...song(name), bpm: 999})

    it('knows whether anyone wrote the song\'s content since it opened it, by the mark it opened it under', () => {
        expect(opened).toEqual({id: 's1', content: 'm1', name: 'Song', folderId: null, base: song('Song')})
        expect(contentSince(opened, writes(), song())).toBe(false)
        // Written under the same mark by what notes none: the content tells.
        expect(contentSince(opened, writes(), {...song(), bpm: 199})).toBe(true)
        // A rename or a move to a folder is a write with a new mark, but not of the content.
        expect(contentSince(opened, writes({mark: 'm2'}), song())).toBe(false)
        expect(contentSince(opened, writes({mark: 'm2', content: 'm2'}), song())).toBe(true)
        // A song with no write noted, opened as such, until one is noted: what it opened is compared
        // with what the device holds, apart from its name and folder.
        const unnoted = openedVersion('s1', song(), undefined)
        expect(unnoted.base).toEqual(song())
        expect(contentSince(unnoted, undefined, {...song('Renamed'), folderId: 'f1'})).toBe(false)
        expect(contentSince(unnoted, writes({content: null}), song())).toBe(false)
        expect(contentSince(unnoted, undefined, {...song(), bpm: 199})).toBe(true)
        expect(contentSince(unnoted, writes(), song())).toBe(true)
    })

    it('writes a save made from what the device holds, keeping a name and a folder given meanwhile', () => {
        const now = {...song('Renamed elsewhere'), folderId: null}
        expect(editorSaveEffect(opened, edited(), record(), now, writes({mark: 'm3'}), false)).toEqual({kind: 'write'})
        expect(mergedSave(edited(), opened, now)).toMatchObject({name: 'Renamed elsewhere', folderId: null, bpm: 999})
        // Taken out of every folder elsewhere: "no folder" is kept too.
        const inFolder = openedVersion('s1', {...song(), folderId: 'f1'}, writes())
        expect(mergedSave({...edited(), folderId: 'f1'}, inFolder, {...song(), folderId: null}).folderId).toBeNull()
        // What the editor changed itself is its own.
        expect(mergedSave({...edited('Mine'), folderId: 'f2'}, opened, now)).toMatchObject({name: 'Mine', folderId: 'f2'})
    })

    it('holds a version sync took from the Account since beside the save, only while it is exactly the Account\'s', () => {
        const taken = writes({mark: 'm2', content: 'm2', account: {name: 'Theirs', folderId: null}})
        const theirs = song('Theirs')
        expect(editorSaveEffect(opened, edited(), record({versionChangedAt: 123, version: 5}), theirs, taken, false)).toEqual({
            kind: 'hold',
            other: {version: 5, song: theirs, changedAt: 123, local: null},
        })
        // Taken out of its folder since (a folder removed elsewhere): the held version is still the
        // Account's, and the folder this device gave it is kept beside it.
        const inFolder = writes({mark: 'm3', content: 'm2', account: {name: 'Theirs', folderId: 'f1'}})
        expect(editorSaveEffect(opened, edited(), record({version: 5}), theirs, inFolder, false)).toEqual({
            kind: 'hold',
            other: {version: 5, song: {...theirs, folderId: 'f1'}, changedAt: null, local: {name: 'Theirs', folderId: null}},
        })
        // With a change of this device's own on it (a rename not sent), or marked already, or
        // leaving the Account, or written by another tab: kept as a separate song.
        for (const now of [record({changed: true}), record({other: {version: 6, song: song('Held'), changedAt: null, local: null}}), record({intent: 'local'})])
            expect(editorSaveEffect(opened, edited(), now, theirs, taken, false)).toEqual({kind: 'copy', why: 'changed'})
        expect(editorSaveEffect(opened, edited(), record(), theirs, writes({mark: 'm2', content: 'm2'}), false)).toEqual({kind: 'copy', why: 'changed'})
        expect(editorSaveEffect(opened, edited(), undefined, theirs, writes({mark: 'm2', content: 'm2'}), false)).toEqual({kind: 'copy', why: 'changed'})
        // Written since with the very content the editor saves: nothing to keep apart.
        expect(editorSaveEffect(opened, edited(), record(), {...edited(), name: 'Other'}, writes({mark: 'm2', content: 'm2'}), false)).toEqual({kind: 'write'})
    })

    it('keeps a song no longer on the device as a new Local Song, saying why', () => {
        expect(editorSaveEffect(opened, edited(), undefined, null, undefined, true)).toEqual({kind: 'copy', why: 'deleted-elsewhere'})
        expect(editorSaveEffect(opened, edited(), record({intent: 'deleted'}), null, undefined, false)).toEqual({kind: 'copy', why: 'gone'})
        // Deleted elsewhere and kept here as a Local Song: written as any save of it.
        expect(editorSaveEffect(opened, edited(), undefined, song(), writes(), true)).toEqual({kind: 'write'})
    })
})

describe('Share Links as the Account\'s changes say them [0047]', () => {
    const one = 'A'.repeat(22)
    const two = 'B'.repeat(22)

    it('give a song the link a change names, one link a song, and take it off when it ended', () => {
        const shared = linksAfter([], {kind: 'song-shared', position: 1, id: 's1', link: one})
        expect(shared).toEqual([{song: 's1', link: one}])
        const again = linksAfter(shared, {kind: 'song-shared', position: 2, id: 's1', link: two})
        expect(again).toEqual([{song: 's1', link: two}])
        expect(linksAfter(again, {kind: 'song-unshared', position: 3, id: 's1'})).toEqual([])
        expect(linksAfter(again, {kind: 'song-unshared', position: 4, id: 's2'})).toEqual(again)
    })

    it('show only the links of the songs synced for the Account signed in', () => {
        const links = [{song: 's1', link: one}, {song: 's2', link: two}, {song: 'other', link: 'C'.repeat(22)}]
        const records = [record({id: 's1'}), record({id: 's2', intent: 'deleted'})]
        expect(shownLinks(links, records, 'p1')).toEqual(new Map([['s1', one]]))
        expect(shownLinks(links, records, null)).toEqual(new Map())
        expect(shownLinks(links, [record({id: 's1', account: 'someone-else-0001'})], 'p1')).toEqual(new Map())
    })
})
