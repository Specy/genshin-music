// What one of the person's songs says of who it is by and who edited it: the one rule
// (src/lib/music/songCredits.ts), line by line, and the line under the name on a row of their songs
// (src/lib/components/music/library/SongCredits.svelte), for each kind of song. The line is drawn
// from what the panel read (creditedSongs, downloadsBySong, versionsShown, and what this device
// remembers of the person's edits), so these are filled by hand here; the unedited check's answer
// is the test's own.
import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

vi.mock('../src/lib/music/library/unedited.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/library/unedited.svelte')>()
    return {...real, uneditedDownload: vi.fn(() => undefined)}
})

import {RECEIPT_VECTOR} from '@specy/song-format/receiptVector'
import SongCredits from '$cmp/music/library/SongCredits.svelte'
import {recordSignedOutEdit, rememberEditor} from '$core/Services/editorIdentity'
import type {LibraryReceipt, SongLibrary} from '$core/Songs/songLibrary'
import type {LastEditor} from '$core/Songs/songHistory'
import {creditedSongs, downloadsBySong, readRememberedEditors, versionsShown} from '$lib/music/library/ownDownloads.svelte'
import {uneditedDownload} from '$lib/music/library/unedited.svelte'
import {songCredits, type CreditedSong, type EditorsHere} from '$lib/music/songCredits'
import {accountStore} from '$stores/AccountStore.svelte'

const ANA = 'profile_ana_0000000001'
const BEN = 'profile_ben_0000000002'
const RECEIPT: LibraryReceipt = {...RECEIPT_VECTOR, author: {id: 'profile_lima_000000003', handle: 'ana.lima', name: 'Ana Lima'}}
const RECEIPT_NOTES = RECEIPT.notes
const OTHER_NOTES = `notes-v1:${'Z'.repeat(43)}`
const SOURCE = {id: RECEIPT.song.id, version: RECEIPT.song.version}
const THEN = 1_765_000_000_000
const NOW = 1_765_500_000_000

const nobody: EditorsHere = {signedIn: null, remembered: new Set(), signedOutEdits: new Set()}
const song = (library: SongLibrary | undefined, editedBy?: LastEditor, updatedAt?: number): CreditedSong => ({library, editedBy, updatedAt})
const editor = (id: string, notes: string, shown: {handle?: string, name?: string} = {}): LastEditor => ({id, ...shown, notes})

describe('what a song says of who it is by', () => {
    it('a Download with a receipt is from its Published Song, by the author the receipt names', () => {
        expect(songCredits(song({receipt: RECEIPT}), nobody, undefined).from)
            .toEqual({...SOURCE, author: {handle: 'ana.lima', name: 'Ana Lima'}})
    })

    it('a Download with no receipt yet is from its Published Song, by no one named', () => {
        expect(songCredits(song({downloadedFrom: SOURCE}), nobody, undefined).from).toEqual({...SOURCE, author: null})
    })

    it('a song that is no Download is from nothing, and one that remembers being published is the person\'s', () => {
        expect(songCredits(song(undefined), nobody, undefined)).toEqual({from: null, publishedByYou: false, edited: null})
        expect(songCredits(song({publishedAs: {id: SOURCE.id}}), nobody, undefined)).toEqual({from: null, publishedByYou: true, edited: null})
    })
})

describe('who edited a song', () => {
    it('1. the person, when its last change of the notes is one this device made while nobody was signed in, whoever it names', () => {
        const here = {...nobody, signedOutEdits: new Set([NOW])}
        expect(songCredits(song(undefined, undefined, NOW), here, undefined).edited).toEqual({kind: 'you'})
        expect(songCredits(song({receipt: RECEIPT}, editor(BEN, OTHER_NOTES), NOW), {...here, signedIn: ANA}, true).edited).toEqual({kind: 'you'})
        // Another moment is not this device's.
        expect(songCredits(song(undefined, undefined, THEN), here, undefined).edited).toBeNull()
    })

    it('2. the person, when the Last Editor is the profile signed in', () => {
        expect(songCredits(song(undefined, editor(ANA, OTHER_NOTES)), {...nobody, signedIn: ANA}, undefined).edited).toEqual({kind: 'you'})
    })

    it('2. another person, with their handle and name, when the Last Editor is anyone else', () => {
        expect(songCredits(song(undefined, editor(BEN, OTHER_NOTES, {handle: 'ben', name: 'Ben'})), {...nobody, signedIn: ANA}, undefined).edited)
            .toEqual({kind: 'other', handle: 'ben', name: 'Ben'})
        expect(songCredits(song(undefined, editor(BEN, OTHER_NOTES)), {...nobody, signedIn: ANA}, undefined).edited).toEqual({kind: 'other'})
    })

    it('2. while nobody is signed in, the person is any profile this device remembers having signed in, and only then', () => {
        const remembered = new Set([ANA])
        expect(songCredits(song(undefined, editor(ANA, OTHER_NOTES)), {...nobody, remembered}, undefined).edited).toEqual({kind: 'you'})
        expect(songCredits(song(undefined, editor(BEN, OTHER_NOTES)), {...nobody, remembered}, undefined).edited).toEqual({kind: 'other'})
        // Signed in as Ben, a profile remembered from before is someone else.
        expect(songCredits(song(undefined, editor(ANA, OTHER_NOTES)), {...nobody, signedIn: BEN, remembered}, undefined).edited).toEqual({kind: 'other'})
    })

    it('2. on a Download with a receipt, only a Last Editor who left other notes than the version\'s', () => {
        const here = {...nobody, signedIn: ANA}
        expect(songCredits(song({receipt: RECEIPT}, editor(BEN, RECEIPT_NOTES)), here, true).edited).toBeNull()
        expect(songCredits(song({receipt: RECEIPT}, editor(BEN, OTHER_NOTES)), here, false).edited).toEqual({kind: 'other'})
        expect(songCredits(song({receipt: RECEIPT}, editor(ANA, OTHER_NOTES)), here, false).edited).toEqual({kind: 'you'})
        // A Download with no receipt has no notes to compare with: its Last Editor counts.
        expect(songCredits(song({downloadedFrom: SOURCE}, editor(BEN, RECEIPT_NOTES)), here, undefined).edited).toEqual({kind: 'other'})
    })

    it('3. someone, not known who, on a Download with a receipt the unedited check says was changed', () => {
        expect(songCredits(song({receipt: RECEIPT}), nobody, false).edited).toEqual({kind: 'unknown'})
        // A Last Editor who left the version's notes tells nothing: the change was made after them.
        expect(songCredits(song({receipt: RECEIPT}, editor(BEN, RECEIPT_NOTES)), nobody, false).edited).toEqual({kind: 'unknown'})
        expect(songCredits(song({receipt: RECEIPT}), nobody, true).edited).toBeNull()
        expect(songCredits(song({receipt: RECEIPT}), nobody, undefined).edited).toBeNull()
    })

    it('3. never on a Download with no receipt, whose unedited check answers "changed" whenever no file is kept', () => {
        expect(songCredits(song({downloadedFrom: SOURCE}), nobody, false).edited).toBeNull()
    })

    it('4. nobody otherwise', () => {
        expect(songCredits(song(undefined, undefined, NOW), nobody, undefined).edited).toBeNull()
        expect(songCredits(song({publishedAs: {id: SOURCE.id}}), nobody, false).edited).toBeNull()
    })
})

describe('the line under the name on a row of the person\'s songs', () => {
    let target: HTMLDivElement
    let mounted: ReturnType<typeof mount> | null = null

    /** Takes the line drawn before away, for another in the same test. */
    function unmountLine() {
        if (mounted !== null) unmount(mounted)
        mounted = null
    }

    function lineOf(id: string) {
        unmountLine()
        mounted = mount(SongCredits, {target, props: {id}})
        flushSync()
        const line = target.querySelector('.song-credits')
        const words = (selector: string) => line?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null
        return {
            kind: line?.getAttribute('data-credits-kind') ?? null,
            text: words('.song-credits-source'),
            pill: words('.song-credits-edited'),
            button: words('.song-credits-newer'),
        }
    }
    const download = (id: string, library: SongLibrary, editedBy?: LastEditor, updatedAt?: number) => {
        downloadsBySong.set(id, SOURCE)
        creditedSongs.set(id, song(library, editedBy, updatedAt))
    }
    const signInAs = (id: string) => vi.spyOn(accountStore, 'state', 'get').mockReturnValue({kind: 'signed-in', profile: {id, displayName: 'Ana'}})

    beforeEach(() => {
        target = document.createElement('div')
        document.body.appendChild(target)
        localStorage.clear()
        readRememberedEditors()
        vi.mocked(uneditedDownload).mockReturnValue(undefined)
    })

    afterEach(() => {
        unmountLine()
        target.remove()
        downloadsBySong.clear()
        creditedSongs.clear()
        versionsShown.clear()
        localStorage.clear()
        readRememberedEditors()
        vi.restoreAllMocks()
    })

    it('a Download, as downloaded: a book and its author, by name', () => {
        download('song', {receipt: RECEIPT})
        expect(lineOf('song')).toEqual({kind: 'library', text: 'by Ana Lima', pill: null, button: null})
    })

    it('names an author with no name by their handle, never both', () => {
        download('song', {receipt: {...RECEIPT, author: {...RECEIPT.author, name: null}}})
        expect(lineOf('song').text).toBe('by ana.lima')
    })

    it('a Download with no receipt yet: from the Song Library', () => {
        download('song', {downloadedFrom: SOURCE})
        expect(lineOf('song')).toEqual({kind: 'library', text: 'From the Song Library', pill: null, button: null})
    })

    it('a Download the person edited, signed in', () => {
        signInAs(ANA)
        download('song', {receipt: RECEIPT}, editor(ANA, OTHER_NOTES))
        expect(lineOf('song')).toMatchObject({text: 'by Ana Lima', pill: 'Edited by you'})
    })

    it('a Download the person edited on this device while nobody was signed in', () => {
        recordSignedOutEdit(NOW, undefined)
        readRememberedEditors()
        download('song', {receipt: RECEIPT}, undefined, NOW)
        expect(lineOf('song')).toMatchObject({text: 'by Ana Lima', pill: 'Edited by you'})
    })

    it('a Download another person edited, by their name, by their handle, or as someone else', () => {
        signInAs(ANA)
        download('named', {receipt: RECEIPT}, editor(BEN, OTHER_NOTES, {handle: 'ben', name: 'Ben'}))
        expect(lineOf('named').pill).toBe('Edited by Ben')
        download('handle', {receipt: RECEIPT}, editor(BEN, OTHER_NOTES, {handle: 'ben'}))
        expect(lineOf('handle').pill).toBe('Edited by ben')
        download('hidden', {receipt: RECEIPT}, editor(BEN, OTHER_NOTES))
        expect(lineOf('hidden').pill).toBe('Edited by someone else')
    })

    it('a Download that was changed, nobody named: "Edited"', () => {
        vi.mocked(uneditedDownload).mockReturnValue(false)
        download('song', {receipt: RECEIPT})
        expect(lineOf('song')).toMatchObject({text: 'by Ana Lima', pill: 'Edited'})
        expect(target.querySelector('[data-edited]')?.classList.contains('song-credits-pill')).toBe(true)
    })

    it('a Download whose author published a newer version: a button that downloads it', () => {
        download('song', {receipt: RECEIPT})
        versionsShown.set(SOURCE.id, SOURCE.version + 1)
        const line = lineOf('song')
        expect(line).toMatchObject({text: 'by Ana Lima', button: 'Download new version'})
        const button = target.querySelector('.song-credits-newer')
        expect(button?.tagName).toBe('BUTTON')
        // Each thing the line says is a pill of its own, the button one of them.
        expect([...target.querySelectorAll('.song-credits > *')].map(item => item.classList.contains('song-credits-pill'))).toEqual([true, true])
        expect(button?.getAttribute('data-newer-version')).toBe('song')
    })

    it('a song the person published: the profile glyph and "Published by you"', () => {
        creditedSongs.set('song', song({publishedAs: {id: SOURCE.id}}))
        expect(lineOf('song')).toEqual({kind: 'published', text: 'Published by you', pill: null, button: null})
    })

    it('a Download that is also the person\'s Published Song: "Published by you", never "by" themselves', () => {
        download('song', {receipt: RECEIPT, publishedAs: {id: SOURCE.id, receipt: RECEIPT}})
        expect(lineOf('song')).toEqual({kind: 'published', text: 'Published by you', pill: null, button: null})
    })

    it('a song not from the Song Library, last edited by another person: a pen and who', () => {
        signInAs(ANA)
        creditedSongs.set('named', song(undefined, editor(BEN, OTHER_NOTES, {handle: 'ben', name: 'Ben'})))
        expect(lineOf('named')).toEqual({kind: 'edited', text: 'Last edited by Ben', pill: null, button: null})
        creditedSongs.set('hidden', song(undefined, editor(BEN, OTHER_NOTES)))
        expect(lineOf('hidden').text).toBe('Last edited by someone else')
    })

    it('a song not from the Song Library, last edited by the person: a pen and "Edited by you"', () => {
        signInAs(ANA)
        creditedSongs.set('mine', song(undefined, editor(ANA, OTHER_NOTES), NOW))
        expect(lineOf('mine')).toEqual({kind: 'edited', text: 'Edited by you', pill: null, button: null})
    })

    it('a song the person published and edited: "Published by you", then "Edited by you"', () => {
        signInAs(ANA)
        creditedSongs.set('song', song({publishedAs: {id: SOURCE.id}}, editor(ANA, OTHER_NOTES)))
        expect(lineOf('song')).toEqual({kind: 'published', text: 'Published by you', pill: 'Edited by you', button: null})
    })

    it('any other song: no line', () => {
        expect(lineOf('never-read').kind).toBeNull()
        creditedSongs.set('untouched', song(undefined, undefined, NOW))
        expect(lineOf('untouched').kind).toBeNull()
    })

    it('counts a profile this device remembers as the person while nobody is signed in', () => {
        rememberEditor({id: ANA, signsEdits: true, shownAs: null})
        readRememberedEditors()
        creditedSongs.set('song', song(undefined, editor(ANA, OTHER_NOTES)))
        expect(lineOf('song')).toMatchObject({kind: 'edited', text: 'Edited by you'})
    })
})
