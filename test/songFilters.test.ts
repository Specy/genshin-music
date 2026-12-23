import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The Songs panel's Filters (src/lib/components/music/library/SongFilterMenu.svelte, placed by
// OriginFilter.svelte at the end of SongMenu's search field), and what they filter by that no song
// of the person's keeps: its Complexity and its length, worked out from the song as publishing works
// them out (src/lib/music/library/songFacts.svelte.ts). The button named by how many filters are on,
// its panel over the list and the ways it closes, the groups it holds signed in and signed out, the
// search and the filters together, the filter by who last edited a song alone and with the
// Source, and the facts worked out only while such a filter is on, one
// song at a time, once for each song as it is. Against the stand-in of the music App Service with a
// sync state of the test's own, as test/songPlaces.test.ts; the filter by place itself is there,
// the one by origin in test/ownDownloads.test.ts.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})
// What publishing works out of a song: here what each test says of each song, by its name.
vi.mock('../src/lib/music/library/publishFacts', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/library/publishFacts')>()
    return {...real, workedOutFacts: vi.fn(real.workedOutFacts)}
})

import {ANA, testSync} from './musicHarness.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, type SyncState} from '../src/lib/sync/engine'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {workedOutFacts} from '../src/lib/music/library/publishFacts'
import {factsOf, forgetFacts, workOut} from '../src/lib/music/library/songFacts.svelte'
import {readRememberedEditors} from '../src/lib/music/library/ownDownloads.svelte'
import {savedForm} from '../src/lib/music/lastEditor'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {recordSignedOutEdit} from '../src/lib/core/Services/editorIdentity'
import type {Complexity, PublishedFacts} from '../src/lib/music/contract'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import SheetVisualizerSongRow from '../src/lib/components/pages/SheetVisualizer/SheetVisualizerSongRow.svelte'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    if (mounted !== null) unmount(mounted)
    target.innerHTML = ''
    mounted = mount(component, {target, props})
    flushSync()
}

/** Lets the parts loaded behind the switch come in. */
const settle = () => new Promise(resolve => setTimeout(resolve, 30))
const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

/**
 * Each song's Complexity and length in minutes, as publishing would work them out; by its name.
 * Deep Water alone does not fit one keyboard.
 */
let facts: Record<string, readonly [Complexity, number]> = {}
const FACTS: Record<string, readonly [Complexity, number]> = {
    'Above the Clouds': [1, 0.5],
    'Basement Tapes': [3, 2],
    'Cold Harbour': [3, 4],
    'Deep Water': [5, 6],
}

function workedOut(song: SerializedSong): PublishedFacts | null {
    const known = facts[song.name]
    if (known === undefined) return null
    const [complexity, minutes] = known
    const keyboardFit = song.name === 'Deep Water' ? 60 : 100
    return {game: 'genshin', kind: 'composed', instruments: ['Lyre'], lengthMs: minutes * 60_000, noteCount: 5, bpm: 160, complexity, keyboardFit}
}
/** The names of the songs worked out so far, in the order they were. */
const workedOutNames = () => vi.mocked(workedOutFacts).mock.calls.map(([song]) => song.name)

/** Lists the person's songs as the store does, which the Filters work out. */
async function listed() {
    songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
}

/** Adds the four songs to the person's own; answers their IDs by name. */
async function addSongs(): Promise<Record<string, string>> {
    const ids: Record<string, string> = {}
    for (const name of Object.keys(FACTS)) ids[name] = await songService.addSong({...buildComposedSong().serialize(), name})
    await listed()
    return ids
}

/** The switch on, with no engine: the sync state is the test's own. */
function switchOn(state: SyncState) {
    music.service = musicAppStandIn({clock: Date, game: currentGame.id === 'sky' ? 'sky' : 'genshin'}).service
    music.ready = true
    testSync.engine = null
    testSync.state = state
}

/** Signed in, with the songs `inAccount` kept in the account. */
function signedIn(ids: Record<string, string>, inAccount: readonly string[]): SyncState {
    const marks = inAccount.map(name => [ids[name], {status: 'up-to-date', refusal: null}] as const)
    return {...SIGNED_OUT_STATE, session: {kind: 'signed-in', profile: ANA}, songs: new Map(marks)}
}

function panel() {
    show(SongMenu, {songs: [...songsStore.songs], SongComponent: SheetVisualizerSongRow, componentProps: {current: null, onClick: () => {}}, baseType: 'composed'})
}

// Each row's name, without its mark's tooltip, in the order of the names.
const names = () => [...target.querySelectorAll('.song-row')].map(row =>
    row.querySelector('.song-name-text')?.textContent?.trim() ?? ''
).sort()

const filtersButton = () => {
    const found = target.querySelector<HTMLButtonElement>('.song-filters-button')
    if (found === null) throw new Error(`no Filters button in: ${text()}`)
    return found
}
const filters = () => target.querySelector<HTMLElement>('.song-filter-menu')
/**
 * Waits for the Filters button: the panel's part of the Song Library comes in behind the switch,
 * the first time of the file as the test runner first reads it.
 */
const filtersLoaded = () => vi.waitFor(() => expect(target.querySelector('.song-filters-button')).not.toBeNull(), {timeout: 10000})
/** Opens the Filters at the end of the panel's search. */
async function openFilters() {
    await filtersLoaded()
    if (filters() === null) filtersButton().click()
    flushSync()
}
/** The names of the Filters' groups, as a screen reader hears each group named. */
const groupNames = () => [...target.querySelectorAll('.song-filter-menu .song-filter-group')]
    .map(group => text(document.getElementById(group.getAttribute('aria-labelledby') ?? '')))
/** The chips of the Filters' group `name`. */
const chipsOf = (name: string) => {
    const group = [...target.querySelectorAll('.song-filter-menu .song-filter-group')]
        .find(one => text(document.getElementById(one.getAttribute('aria-labelledby') ?? '')) === name)
    return [...(group?.querySelectorAll<HTMLButtonElement>('.chip') ?? [])]
}
const chipOf = (name: string, words: string) => {
    const found = chipsOf(name).find(one => text(one) === words)
    if (found === undefined) throw new Error(`no chip "${words}" in "${name}": ${text()}`)
    return found
}
const press = (name: string, words: string) => {
    chipOf(name, words).click()
    flushSync()
}
const buttonNamed = (words: string) => {
    const found = [...target.querySelectorAll<HTMLButtonElement>('.song-filter-menu button')].find(one => text(one) === words)
    if (found === undefined) throw new Error(`no button "${words}" in: ${text()}`)
    return found
}
/** What the foot of the Filters says of the songs still being worked out. */
const working = () => text(target.querySelector('.song-filter-working'))
const search = (value: string) => {
    const field = target.querySelector<HTMLInputElement>('.search input')
    if (field === null) throw new Error('no search')
    field.value = value
    field.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
}

beforeEach(() => {
    // jsdom has no media queries; the marks ask one for a phone's icon or a desktop's.
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    localStorage.clear()
    facts = {...FACTS}
    forgetFacts()
    vi.mocked(workedOutFacts).mockClear()
    vi.mocked(workedOutFacts).mockImplementation(workedOut)
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    music.service = null
    music.ready = false
    testSync.engine = null
    testSync.state = SIGNED_OUT_STATE
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    localStorage.clear()
    vi.restoreAllMocks()
})

describe('the Filters button, at the end of the search field', () => {
    it('is named "Filters", opens its panel over the list, and closes on Escape, a press outside and Done, the focus back on it', async () => {
        await addSongs()
        switchOn(SIGNED_OUT_STATE)
        panel()
        await filtersLoaded()
        const button = filtersButton()
        expect(button.closest('.search')).not.toBeNull()
        expect(button.getAttribute('aria-label')).toBe('Filters')
        expect(button.getAttribute('aria-expanded')).toBe('false')
        expect(filters()).toBeNull()
        const listed = names()
        expect(listed).toHaveLength(4)

        button.click()
        flushSync()
        expect(button.getAttribute('aria-expanded')).toBe('true')
        expect(filters()?.id).toBe(button.getAttribute('aria-controls'))
        expect(filters()?.getAttribute('role')).toBe('group')
        expect(filters()?.getAttribute('aria-label')).toBe('Song filters')
        // Over the list, from the search row it opens under: the list stays as it was, every row in it.
        expect(filters()?.closest('.song-menu-search-row')).not.toBeNull()
        expect(names()).toEqual(listed)

        // Escape, with the focus on a chip in it.
        chipOf('Length', 'Under 1 min').focus()
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
        flushSync()
        await vi.waitFor(() => expect(filters()).toBeNull())
        expect(button.getAttribute('aria-expanded')).toBe('false')
        expect(document.activeElement).toBe(button)

        // A press outside it, on the list.
        button.click()
        flushSync()
        chipOf('Length', 'Under 1 min').focus()
        target.querySelector<HTMLElement>('.song-row')?.click()
        flushSync()
        await vi.waitFor(() => expect(filters()).toBeNull())
        expect(document.activeElement).toBe(button)

        // "Done".
        button.click()
        flushSync()
        buttonNamed('Done').click()
        flushSync()
        await vi.waitFor(() => expect(filters()).toBeNull())
        expect(document.activeElement).toBe(button)

        // The button itself, pressed again.
        button.click()
        flushSync()
        expect(filters()).not.toBeNull()
        button.click()
        flushSync()
        await vi.waitFor(() => expect(filters()).toBeNull())
    })

    it('says how many filters are on, in its name and on itself, and "Clear all" lets every one go, the search kept', async () => {
        const ids = await addSongs()
        switchOn(signedIn(ids, ['Above the Clouds']))
        panel()
        search('Tapes')
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toEqual(['Saved in', 'Complexity', 'Length', 'Playable']), {timeout: 10000})
        expect(target.querySelector('.song-filters-count')).toBeNull()
        expect(() => buttonNamed('Clear all')).toThrow()
        press('Saved in', 'Account')
        press('Complexity', 'Very easy')
        press('Complexity', 'Medium')
        press('Length', '1–3 min')
        press('Playable', 'On one instrument')
        // A place, two levels, a range and playable: five.
        expect(filtersButton().getAttribute('aria-label')).toBe('Active filters: 5')
        expect(text(target.querySelector('.song-filters-count'))).toBe('5')
        expect(filtersButton().classList.contains('song-filters-button-on')).toBe(true)
        buttonNamed('Clear all').click()
        flushSync()
        expect(filtersButton().getAttribute('aria-label')).toBe('Filters')
        expect(target.querySelector('.song-filters-count')).toBeNull()
        expect(filtersButton().classList.contains('song-filters-button-on')).toBe(false)
        expect([...chipsOf('Saved in'), ...chipsOf('Complexity'), ...chipsOf('Length'), ...chipsOf('Playable')].map(chip => chip.getAttribute('aria-pressed'))).not.toContain('true')
        expect(() => buttonNamed('Clear all')).toThrow()
        expect(target.querySelector<HTMLInputElement>('.search input')?.value).toBe('Tapes')
        expect(names()).toEqual(['Basement Tapes'])
    })
})

describe('the groups of the Filters', () => {
    it('signed out, a song\'s Complexity and its length; signed in, where it is kept before them; each a group named by its heading', async () => {
        const ids = await addSongs()
        switchOn(SIGNED_OUT_STATE)
        panel()
        await openFilters()
        await settle()
        expect(groupNames()).toEqual(['Complexity', 'Length', 'Playable'])
        expect(target.querySelector('.song-filters')).toBeNull()
        for (const group of target.querySelectorAll('.song-filter-menu .song-filter-group')) expect(group.getAttribute('role')).toBe('group')
        // The Song Library's levels and ranges, each a chip saying whether it is pressed; the
        // Complexity's diamonds are hidden from a screen reader, which hears the word.
        expect(chipsOf('Complexity').map(chip => text(chip))).toEqual(['Very easy', 'Easy', 'Medium', 'Hard', 'Very hard'])
        expect(chipsOf('Complexity').map(chip => chip.querySelector('.complexity-mark')?.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true', 'true', 'true'])
        expect(chipsOf('Length').map(chip => text(chip))).toEqual(['Under 1 min', '1–3 min', '3–5 min', 'Over 5 min'])
        expect([...chipsOf('Complexity'), ...chipsOf('Length')].map(chip => chip.getAttribute('aria-pressed'))).not.toContain('true')

        switchOn(signedIn(ids, []))
        panel()
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toEqual(['Saved in', 'Complexity', 'Length', 'Playable']), {timeout: 10000})
        expect(chipsOf('Saved in').map(chip => text(chip))).toEqual(['Account', 'Device'])
    })
})

describe('the filter by who last edited a song', () => {
    const BEN = 'profile-ben-00000002'
    const NOTES = `notes-v1:${'N'.repeat(43)}`
    const FROM = {id: 'published-song-0001', version: 1}

    /**
     * Above the Clouds and Cold Harbour last edited by Ana, Basement Tapes by Ben; Cold Harbour and
     * Deep Water downloaded from the Song Library, Deep Water as it was.
     */
    async function editedSongs(): Promise<Record<string, string>> {
        const ids: Record<string, string> = {}
        const made: Record<string, Partial<SerializedSong>> = {
            'Above the Clouds': {editedBy: {id: ANA.id, notes: NOTES}},
            'Basement Tapes': {editedBy: {id: BEN, handle: 'ben', name: 'Ben', notes: NOTES}},
            'Cold Harbour': {editedBy: {id: ANA.id, notes: NOTES}, library: {downloadedFrom: FROM}},
            'Deep Water': {library: {downloadedFrom: FROM}},
        }
        for (const [name, more] of Object.entries(made)) ids[name] = await songService.addSong({...buildComposedSong().serialize(), name, ...more})
        await listed()
        return ids
    }

    it('is offered after the Source while a listed song was last edited by the person or by another, and keeps those songs, with the Source too', async () => {
        const ids = await editedSongs()
        switchOn(signedIn(ids, []))
        panel()
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toEqual(['Saved in', 'Source', 'Last edited', 'Complexity', 'Length', 'Playable']), {timeout: 10000})
        expect(chipsOf('Last edited').map(chip => text(chip))).toEqual(['By you', 'By others'])
        press('Last edited', 'By you')
        expect(names()).toEqual(['Above the Clouds', 'Cold Harbour'])
        expect(filtersButton().getAttribute('aria-label')).toBe('Active filters: 1')
        // With the Source: the Downloads the person changed.
        press('Source', 'Downloads')
        expect(names()).toEqual(['Cold Harbour'])
        expect(filtersButton().getAttribute('aria-label')).toBe('Active filters: 2')
        // One chip at a time.
        press('Last edited', 'By others')
        expect(chipsOf('Last edited').map(chip => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
        expect(names()).toEqual([])
        press('Source', 'Downloads')
        expect(names()).toEqual(['Basement Tapes'])
        // Pressed again, it lets its filter go; "Clear all" does too.
        press('Last edited', 'By others')
        expect(names()).toHaveLength(4)
        press('Last edited', 'By others')
        buttonNamed('Clear all').click()
        flushSync()
        expect(names()).toHaveLength(4)
        expect(chipsOf('Last edited').map(chip => chip.getAttribute('aria-pressed'))).toEqual(['false', 'false'])
    })

    it('follows the songs as they are saved and the person as they sign in and out: the line under a name and the filter alike', async () => {
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Basement Tapes', editedBy: {id: BEN, handle: 'ben', name: 'Ben', notes: NOTES}})
        await listed()
        const line = () => text(target.querySelector('.song-credits'))
        switchOn(signedIn({'Basement Tapes': id}, []))
        panel()
        await vi.waitFor(() => expect(line()).toBe('Last edited by Ben'), {timeout: 10000})
        // Ana edits it in an editor: the save names her, and the store shows the saved song.
        const stored = await songService.getSongById(id)
        if (stored === null) throw new Error('not stored')
        const song = songService.parseSong(stored)
        if (!(song instanceof ComposedSong)) throw new Error('not a composed song')
        song.columns[3] = song.columns[0].clone()
        await songsStore.updateSong(song, await savedForm(song))
        // Her own song, not from the Song Library: "Edited by you", and kept by "By you".
        await vi.waitFor(() => expect(line()).toBe('Edited by you'))
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toContain('Last edited'))
        press('Last edited', 'By you')
        expect(names()).toEqual(['Basement Tapes'])
        // Signed out on a device that never read her profile, she is someone else.
        switchOn(SIGNED_OUT_STATE)
        await vi.waitFor(() => expect(names()).toEqual([]))
        press('Last edited', 'By others')
        expect(names()).toEqual(['Basement Tapes'])
        expect(line()).toBe('Last edited by someone else')
    })

    it('is not offered while no listed song was last edited by anyone the App can name, but stays while one of its chips is on', async () => {
        for (const name of ['Above the Clouds', 'Basement Tapes']) await songService.addSong({...buildComposedSong().serialize(), name, updatedAt: 1_765_500_000_000 + name.length})
        await listed()
        switchOn(SIGNED_OUT_STATE)
        panel()
        await openFilters()
        await settle()
        expect(groupNames()).toEqual(['Complexity', 'Length', 'Playable'])
        // Basement Tapes was changed on this device while nobody was signed in: the person's.
        recordSignedOutEdit(1_765_500_000_000 + 'Basement Tapes'.length, undefined)
        readRememberedEditors()
        await vi.waitFor(() => expect(groupNames()).toEqual(['Last edited', 'Complexity', 'Length', 'Playable']))
        press('Last edited', 'By you')
        expect(names()).toEqual(['Basement Tapes'])
        localStorage.clear()
        readRememberedEditors()
        flushSync()
        expect(names()).toEqual([])
        expect(groupNames()).toEqual(['Last edited', 'Complexity', 'Length', 'Playable'])
    })
})

describe('the search and the filters together', () => {
    it('keep a song only when it matches the search and every group, any chip of a group', async () => {
        const ids = await addSongs()
        switchOn(signedIn(ids, ['Above the Clouds', 'Basement Tapes']))
        panel()
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toEqual(['Saved in', 'Complexity', 'Length', 'Playable']), {timeout: 10000})
        press('Complexity', 'Medium')
        await vi.waitFor(() => expect(names()).toEqual(['Basement Tapes', 'Cold Harbour']))
        // Every song worked out now.
        await vi.waitFor(() => expect(working()).toBe(''))
        // Any level chosen.
        press('Complexity', 'Very hard')
        expect(names()).toEqual(['Basement Tapes', 'Cold Harbour', 'Deep Water'])
        // And a range chosen, then any of two.
        press('Length', '3–5 min')
        expect(names()).toEqual(['Cold Harbour'])
        press('Length', 'Over 5 min')
        expect(names()).toEqual(['Cold Harbour', 'Deep Water'])
        // And where it is kept.
        press('Saved in', 'Account')
        expect(names()).toEqual([])
        press('Saved in', 'Device')
        expect(names()).toEqual(['Cold Harbour', 'Deep Water'])
        // And what is searched.
        search('Deep')
        expect(names()).toEqual(['Deep Water'])
        search('')
        expect(names()).toEqual(['Cold Harbour', 'Deep Water'])
        // And only what one instrument can play whole.
        press('Playable', 'On one instrument')
        expect(names()).toEqual(['Cold Harbour'])
        press('Playable', 'On one instrument')
        expect(names()).toEqual(['Cold Harbour', 'Deep Water'])
    })
})

describe('Complexity and length, worked out from the songs', () => {
    it('are worked out only once such a filter is on, one song at a time, the list showing those worked out that match', async () => {
        const ids = await addSongs()
        const read = songService.getSongById.bind(songService)
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        // Basement Tapes takes its time to be read.
        vi.spyOn(songService, 'getSongById').mockImplementation(async id => {
            if (id === ids['Basement Tapes']) await held
            return read(id)
        })
        switchOn(SIGNED_OUT_STATE)
        panel()
        await openFilters()
        await settle()
        expect(workedOutFacts).not.toHaveBeenCalled()
        expect(working()).toBe('')

        press('Complexity', 'Medium')
        // None worked out yet: none is listed, and the list grows as they are.
        expect(names()).toEqual([])
        await vi.waitFor(() => expect(working()).toBe('Checking song Complexity and length. Songs left: 3'))
        expect(target.querySelector('.song-filter-working')?.getAttribute('role')).toBe('status')
        // One at a time: the next waits for the song read now.
        await settle()
        expect(workedOutNames()).toEqual(['Above the Clouds'])
        expect(names()).toEqual([])
        release()
        await vi.waitFor(() => expect(names()).toEqual(['Basement Tapes', 'Cold Harbour']))
        await vi.waitFor(() => expect(working()).toBe(''))
        expect(workedOutNames()).toEqual(['Above the Clouds', 'Basement Tapes', 'Cold Harbour', 'Deep Water'])
    })

    it('are kept for the session, and worked out again for a song only once it changed', async () => {
        const ids = await addSongs()
        switchOn(SIGNED_OUT_STATE)
        panel()
        await openFilters()
        press('Complexity', 'Medium')
        await vi.waitFor(() => expect(names()).toEqual(['Basement Tapes', 'Cold Harbour']))
        await vi.waitFor(() => expect(workedOutFacts).toHaveBeenCalledTimes(4))

        // Let go and chosen again, and in a panel opened again: at once, and nothing worked out.
        press('Complexity', 'Medium')
        expect(names()).toHaveLength(4)
        press('Complexity', 'Medium')
        expect(names()).toEqual(['Basement Tapes', 'Cold Harbour'])
        panel()
        await openFilters()
        press('Complexity', 'Medium')
        expect(names()).toEqual(['Basement Tapes', 'Cold Harbour'])
        await settle()
        expect(working()).toBe('')
        expect(workedOutFacts).toHaveBeenCalledTimes(4)

        // Cold Harbour is edited: longer and harder now. It alone is worked out again.
        facts['Cold Harbour'] = [5, 6]
        const edited = buildComposedSong()
        edited.columns[5] = edited.columns[0].clone()
        await songService.updateSong(ids['Cold Harbour'], {...edited.serialize(), id: ids['Cold Harbour'], name: 'Cold Harbour'})
        await listed()
        await vi.waitFor(() => expect(names()).toEqual(['Basement Tapes']))
        expect(workedOutNames()).toEqual(['Above the Clouds', 'Basement Tapes', 'Cold Harbour', 'Deep Water', 'Cold Harbour'])
        press('Complexity', 'Very hard')
        expect(names()).toEqual(['Basement Tapes', 'Cold Harbour', 'Deep Water'])
    })

    it('puts each song in the Song Library\'s range of length, telling how many are left as it goes', async () => {
        const ids = await addSongs()
        const left: number[] = []
        const stop = workOut(songsStore.songs, number => left.push(number))
        await vi.waitFor(() => expect(left.at(-1)).toBe(0))
        stop()
        expect(left).toEqual([4, 3, 2, 1, 0])
        expect(factsOf(ids['Above the Clouds'])).toEqual({complexity: 1, length: 'under-1-min', playable: true})
        expect(factsOf(ids['Basement Tapes'])).toEqual({complexity: 3, length: '1-to-3-min', playable: true})
        expect(factsOf(ids['Cold Harbour'])).toEqual({complexity: 3, length: '3-to-5-min', playable: true})
        expect(factsOf(ids['Deep Water'])).toEqual({complexity: 5, length: 'over-5-min', playable: false})
        // A song nothing is worked out of (as a chart) is known as such: no filter keeps it.
        facts = {}
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Not a Song'})
        await listed()
        // The store's songs, listed again, are each looked at again; only the new one is worked out.
        const after: number[] = []
        workOut(songsStore.songs, number => after.push(number))
        await vi.waitFor(() => expect(after.at(-1)).toBe(0))
        expect(after).toEqual([5, 4, 3, 2, 1, 0])
        expect(workedOutNames()).toEqual(['Above the Clouds', 'Basement Tapes', 'Cold Harbour', 'Deep Water', 'Not a Song'])
        expect(factsOf(id)).toBeNull()
    })
})
