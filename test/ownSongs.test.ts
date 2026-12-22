import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// One's own Published Songs and their figures (src/lib/components/music/library/OwnSongsCard.svelte,
// OwnSongsPage.svelte, DownloadsChart.svelte and src/lib/music/library/figures.svelte.ts; the owner's
// choice 12, the interface study 3.2, 3.9 and 3.14), against the stand-in of the music App Service
// (test/musicHarness.svelte.ts): the account page's card and the page in each state, the figures'
// numbers, the chart and what it says to a screen reader, a hidden song, and the "⋯".

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
})
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) =>
        path
            .replace(/\/\[\[(\w+)\]\]/g, (_found, key: string) => (params[key] === undefined ? '' : `/${params[key]}`))
            .replace(/\[(\w+)(?:=\w+)?\]/g, (_found, key: string) => params[key] ?? ''),
    asset: (file: string) => `/${file}`,
}))
vi.mock('$app/state', async () => ({page: (await import('./libraryAddress.svelte')).testPage}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, startHarness, type Harness} from './musicHarness.svelte'
import {openAt} from './libraryAddress.svelte'
import OwnSongsCard from '../src/lib/components/music/library/OwnSongsCard.svelte'
import OwnSongsPage from '../src/lib/components/music/library/OwnSongsPage.svelte'
import AccountPage from '../src/lib/components/music/AccountPage.svelte'
import {averageOf, barPath, barsOf, chartOf, combinedDays, dayWords, daysTotalOf, FIGURES_SHARED_MS, orderedSongs, OwnFigures, totalsOf} from '../src/lib/music/library/figures.svelte'
import {changesOf, hearTabs, publishedSongsChanged} from '../src/lib/music/library/publishedChanges.svelte'
import {readPublishedSongs, takeDown} from '../src/lib/music/library/publish.svelte'
import {copyOf} from '../src/lib/components/music/library/OwnSongMenu.svelte'
import {game as currentGame} from '$game'
import {music} from '../src/lib/music/switch.svelte'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {FIGURES_DAYS, OWN_PUBLISHED_LIST_MAX, type SongFigures} from '../src/lib/music/contract'
import {broadcastTabs} from '../src/lib/sync/tabs'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {hasVisitedPage} from '../src/lib/stores/PageVisitStore.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {goto} from '$app/navigation'
import {buildComposedSong} from './builders'
import type {SongLibrary} from '../src/lib/core/Songs/songLibrary'

const DAY_MS = 24 * 60 * 60 * 1000
const MIRA = {id: 'profile-mira-0000001', displayName: 'Mira Lune'}
const NOW = Date.now()

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

function show(component: Component) {
    mounted = mount(component, {target})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const all = (selector: string, within: Element = target) => [...within.querySelectorAll(selector)]
const field = <E extends Element>(selector: string) => target.querySelector<E>(selector)
const button = (name: string) => {
    const found = all('button').find(candidate => text(candidate) === name)
    if (!(found instanceof HTMLButtonElement)) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const fileOf = (name: string) => new File([encodeSongFile({...buildComposedSong().serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
const day = (ago: number) => new Date(NOW - ago * DAY_MS).toISOString().slice(0, 10)
/** A day as the page writes it in English, its spaces as text() reads them. */
const shownDay = (of: string) => dayWords(of, 'en').replace(/\s+/g, ' ')
/** Opens a song card's details on the figures page, by its small chart. */
function openDetails(card: Element) {
    const trend = card.querySelector<HTMLButtonElement>('.own-figures-trend')
    if (trend === null) throw new Error('no small chart')
    trend.click()
    flushSync()
}

/**
 * Whether the page's styles give `element` a ring of its own while the keyboard is on it: the App
 * takes every outline away (App.css), and jsdom does not match :focus-visible itself.
 */
function focusRing(element: Element): boolean {
    return [...document.styleSheets].some(sheet => [...sheet.cssRules].some(rule =>
        rule instanceof CSSStyleRule && rule.selectorText.includes(':focus-visible') &&
        rule.style.getPropertyValue('outline') !== '' && element.matches(rule.selectorText.replaceAll(':focus-visible', ''))
    ))
}

/** Opens a row's "⋯" within `within` and answers its row named `name`. */
function menuRow(within: Element, name: string): HTMLButtonElement {
    within.querySelector<HTMLButtonElement>('.own-song-more .song-button')?.click()
    flushSync()
    const row = all('.own-song-more .floating-dropdown-children button', within).find(one => text(one).startsWith(name))
    if (!(row instanceof HTMLButtonElement)) throw new Error(`no menu row "${name}" in: ${text(within)}`)
    return row
}

/**
 * Ana's songs: Starfall Overture, the oldest, with Downloads on two days, four Reviews and a Remix
 * by Mira; Old Tune, hidden for its title; and Paper Boats, the newest, with nothing yet.
 */
async function seedAna(h: Harness) {
    h.standIn.addAuthor(MIRA, 'miralune')
    const starfall = await h.standIn.addSong({author: ANA.id, title: 'Starfall Overture', file: fileOf('Starfall Overture'), publishedAt: NOW - 20 * DAY_MS})
    h.standIn.addDownloads(starfall, ['listener-a', 'listener-b'], 5, NOW - 3 * DAY_MS)
    h.standIn.addDownloads(starfall, ['listener-c'], 1200, NOW)
    for (const [at, overall] of ([5, 4, 4, 3] as const).entries())
        h.standIn.addReview(starfall, `listener-${at}`, {overall, ...(at < 2 && {accuracy: 4 as const}), ...(at === 0 && {playability: 5 as const})})
    await h.standIn.addSong({author: MIRA.id, title: 'Starfall (lyre)', file: fileOf('Starfall (lyre)'), remixOf: starfall, publishedAt: NOW - DAY_MS})
    const old = await h.standIn.addSong({author: ANA.id, title: 'Old Tune', file: fileOf('Old Tune'), publishedAt: NOW - 10 * DAY_MS})
    h.standIn.hideSong(old, 'misleading')
    const boats = await h.standIn.addSong({author: ANA.id, title: 'Paper Boats', file: fileOf('Paper Boats'), publishedAt: NOW - 2 * DAY_MS})
    return {starfall, old, boats}
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    localStorage.clear()
    openAt('/account/published')
})

/**
 * The time moves on by more than a minute, as when the page is opened again later: the reading the
 * card or page shared no longer serves the next one that opens. (vi.restoreAllMocks puts it back.)
 */
const realNow = Date.now
let minutesLater = 0
function aMinuteLater() {
    minutesLater += 1
    vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + minutesLater * FIGURES_SHARED_MS)
}

afterEach(async () => {
    minutesLater = 0
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
})

describe('what the figures are worked out into', () => {
    const figures = (over: Partial<SongFigures>): SongFigures => ({
        id: 'song-0000000000000001', title: 'A', state: 'public', hiddenFor: null,
        downloads: {signedIn: 0, signedOut: 0}, reviews: {count: 0, overall: null, accuracy: null, playability: null},
        reviewSpread: [0, 0, 0, 0, 0], remixes: 0, downloadsByDay: [], ...over,
    })

    it('totals every song, the hidden ones too', () => {
        expect(totalsOf([
            figures({downloads: {signedIn: 2, signedOut: 3}, reviews: {count: 4, overall: 4, accuracy: null, playability: null}, remixes: 1}),
            figures({state: 'hidden', hiddenFor: 'broken', downloads: {signedIn: 1, signedOut: 0}, remixes: 2}),
        ])).toEqual({songs: 2, downloads: 6, signedIn: 3, signedOut: 3, reviews: 4, remixes: 3})
        expect(totalsOf([])).toEqual({songs: 0, downloads: 0, signedIn: 0, signedOut: 0, reviews: 0, remixes: 0})
    })

    it('finds the total and the busiest day, the later of two equal ones; none on days with nothing', () => {
        const chart = chartOf([
            {day: '2026-11-01', signedIn: 1, signedOut: 2},
            {day: '2026-11-02', signedIn: 0, signedOut: 0},
            {day: '2026-11-03', signedIn: 3, signedOut: 0},
        ])
        expect(chart.total).toBe(6)
        expect(chart.most).toEqual({day: '2026-11-03', total: 3})
        expect(chart.days.map(one => one.total)).toEqual([3, 0, 3])
        expect(chartOf([{day: '2026-11-01', signedIn: 0, signedOut: 0}]).most).toBeNull()
    })

    it('draws each day side by side, as tall as its share of the most, from the baseline', () => {
        const bars = barsOf([{total: 4}, {total: 0}, {total: 2}], 30, 40)
        expect(bars).toEqual([
            {x: 1, width: 8, y: 0, height: 40},
            {x: 11, width: 8, y: 40, height: 0},
            {x: 21, width: 8, y: 20, height: 20},
        ])
        expect(barsOf([], 30, 40)).toEqual([])
        expect(barsOf([{total: 1}], 0, 40)).toEqual([])
        // Rounded at the top only, and never more than the bar allows.
        expect(barPath({x: 0, width: 8, y: 20, height: 20})).toBe('M0,40 V24 Q0,20 4,20 H4 Q8,20 8,24 V40 Z')
        expect(barPath({x: 0, width: 8, y: 38, height: 2})).toBe('M0,40 V40 Q0,38 2,38 H6 Q8,38 8,40 V40 Z')
    })

    it('adds every song\'s days up as one, the oldest first, and counts the Downloads of a song\'s days', () => {
        const days = combinedDays([
            figures({downloadsByDay: [{day: '2026-11-02', signedIn: 1, signedOut: 0}, {day: '2026-11-03', signedIn: 0, signedOut: 4}]}),
            figures({downloadsByDay: [{day: '2026-11-01', signedIn: 2, signedOut: 0}, {day: '2026-11-03', signedIn: 1, signedOut: 1}]}),
        ])
        expect(days).toEqual([
            {day: '2026-11-01', signedIn: 2, signedOut: 0},
            {day: '2026-11-02', signedIn: 1, signedOut: 0},
            {day: '2026-11-03', signedIn: 1, signedOut: 5},
        ])
        expect(combinedDays([])).toEqual([])
        expect(daysTotalOf(days)).toBe(9)
    })

    it('averages every song\'s Reviews together, each song weighing as many as it has; none without an average', () => {
        const reviewed = (count: number, overall: number | null) => figures({reviews: {count, overall, accuracy: null, playability: null}})
        expect(averageOf([reviewed(3, 5), reviewed(1, 1), reviewed(0, null)])).toBe(4)
        expect(averageOf([reviewed(0, null)])).toBeNull()
        expect(averageOf([])).toBeNull()
    })

    it('orders the songs newest first as given, by Downloads in all, or by rating then Reviews, ties kept in order', () => {
        const song = (title: string, downloads: number, count: number, overall: number | null) =>
            figures({title, downloads: {signedIn: 0, signedOut: downloads}, reviews: {count, overall, accuracy: null, playability: null}})
        const songs = [song('A', 5, 0, null), song('B', 9, 2, 4), song('C', 5, 5, 4), song('D', 1, 1, 5)]
        const titles = (list: readonly SongFigures[]) => list.map(one => one.title)
        expect(orderedSongs(songs, 'newest')).toBe(songs)
        expect(titles(orderedSongs(songs, 'downloads'))).toEqual(['B', 'A', 'C', 'D'])
        expect(titles(orderedSongs(songs, 'rating'))).toEqual(['D', 'C', 'B', 'A'])
        expect(titles(songs)).toEqual(['A', 'B', 'C', 'D'])
    })

    it('writes a day of the service, in UTC, as each language writes a short date, kept on one line', () => {
        expect(dayWords('2026-11-20', 'en')).toBe('Nov\u00a020')
        expect(dayWords('2026-11-20', 'ja')).toBe('11月20日')
        expect(dayWords('2026-11-20', 'ru')).toBe('20\u00a0нояб.')
        expect(dayWords('not a day', 'en')).toBe('not a day')
    })
})

describe('the account page\'s card', () => {
    it('shows its shape, then the songs, the newest first, each with its state, the average of its Reviews and its Downloads', async () => {
        harness = await startHarness()
        await seedAna(harness)
        let release = () => {}
        const figures = harness.standIn.service.library.figures
        vi.spyOn(harness.standIn.service.library, 'figures').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(figures()) }))
        show(OwnSongsCard)
        expect(text(field('h2'))).toBe('Your published songs')
        expect(field('.own-songs-placeholder')?.getAttribute('aria-busy')).toBe('true')
        release()
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        // Their number beside the heading, once they are read.
        expect(text(field('h2'))).toBe('Your published songs 3')
        // Its title, its state, then the strip's three columns: no average before a Review (says so),
        // the Downloads and the Remixes, quiet at none.
        expect(all('.own-songs-row').map(row => `${text(row.querySelector('.own-songs-main'))} ${text(row.querySelector('.own-songs-state'))} ${text(row.querySelector('.own-songs-figures'))}`)).toEqual([
            'Paper Boats Public No reviews yet 0 0',
            'Old Tune Hidden No reviews yet 0 0',
            'Starfall Overture Public 4.0 1.2K 1',
        ])
        expect(all('.own-songs-row')[0].querySelectorAll('[role="img"]')).toHaveLength(2)
        // A hidden song's row is marked, with a sign before its state, and a strip under it says why.
        expect(all('.own-songs-row').map(row => row.classList.contains('own-songs-row-hidden'))).toEqual([false, true, false])
        expect(all('.own-songs-row')[1].querySelector('.own-songs-state svg')).not.toBeNull()
        expect(all('.own-songs-row').map(row => row.querySelector('.own-songs-why') !== null)).toEqual([false, true, false])
        expect(text(all('.own-songs-row')[1].querySelector('.own-songs-why'))).toBe(
            'Reason: Its title or description doesn\'t match the song. Only you can see it until a moderator restores it.'
        )
        // Not from this device's song: the strip has no "Publish update", the "⋯" says why.
        expect(all('button', all('.own-songs-row')[1].querySelector('.own-songs-why') ?? target)).toHaveLength(0)
        const starfall = all('.own-songs-row')[2]
        expect(all('[role="img"]', starfall).map(figure => figure.getAttribute('aria-label'))).toEqual([
            'Average: 4.0 out of 5 stars, from 4 reviews',
            '1.2K downloads',
            '1 remix',
        ])
        // A hidden song has no page to open.
        expect(starfall.querySelector('a')?.getAttribute('href')).toMatch(/^\/library\/song\/song\w+\/starfall-overture$/)
        expect(all('.own-songs-row')[1].querySelector('a')).toBeNull()
        // The way to the figures is beside the heading, and so is the way to publish another song.
        expect(field('.own-songs-head')?.contains(button('View stats'))).toBe(true)
        expect(all('.own-songs-head a').map(link => [text(link), link.getAttribute('href')])).toEqual([['Publish a song', '/library/publish']])
        button('View stats').click()
        expect(goto).toHaveBeenCalledWith('/account/published')
    })

    it('with no song published, says how one is published, and offers no page of figures', async () => {
        harness = await startHarness()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain("You haven't published a song yet."))
        expect(text()).toContain('In Play & Practice or the Composer, open a song\'s "⋯" menu and choose "Publish to the Song Library".')
        expect(all('button')).toHaveLength(0)
        // No number beside the heading; the way to publish one stays.
        expect(text(field('h2'))).toBe('Your published songs')
        expect(all('.own-songs-head a').map(link => text(link))).toEqual(['Publish a song'])
    })

    it('lists the five newest, and says how many more the page has', async () => {
        harness = await startHarness()
        for (let index = 0; index < 7; index++)
            await harness.standIn.addSong({author: ANA.id, title: `Song ${index}`, file: fileOf(`Song ${index}`), publishedAt: NOW - index * DAY_MS})
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(5))
        expect(text(field('.own-songs-row'))).toContain('Song 0')
        expect(text()).toContain('2 more published songs')
    })

    it('offline, says so and keeps nothing; with no answer while online, says so with "Try again"', async () => {
        harness = await startHarness()
        await seedAna(harness)
        harness.standIn.setOffline(true)
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain('You\'re offline. Reconnect to see your song stats.'))
        expect(all('.own-songs-row')).toHaveLength(0)
        unmount(mounted ?? {})
        mounted = null
        onLine.mockReturnValue(true)
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        harness.standIn.setOffline(false)
        button('Try again').click()
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
    })

    it('a song taken down from its "⋯" leaves at once, and the card reads again; Publish update opens for that Published Song, and needs the person\'s song on this device', async () => {
        harness = await startHarness()
        const {starfall, boats} = await seedAna(harness)
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Paper Boats', library: {publishedAs: {id: boats}}})
        await songsStore.sync()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const [boatsRow, oldRow, starfallRow] = all('.own-songs-row')
        // Open, only for a public song.
        expect(all('.floating-dropdown-children button', oldRow).map(row => text(row))).not.toContain('Open')
        await vi.waitFor(() => expect(menuRow(boatsRow, 'Publish update').disabled).toBe(false))
        expect(menuRow(starfallRow, 'Publish update').disabled).toBe(true)
        expect(text(menuRow(starfallRow, 'Publish update'))).toBe('Publish update Song not on this device')
        expect(text(menuRow(starfallRow, 'Publish update').querySelector('.song-menu-reason'))).toBe('Song not on this device')
        menuRow(boatsRow, 'Publish update').click()
        // The form is told which Published Song the row is about, and checks the song still remembers it.
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/library/publish?song=${id}&as=${boats}`, {replace: false, state: {publishOpenedInApp: true}}))
        menuRow(starfallRow, 'Open').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/library/song/${starfall}/starfall-overture`))

        menuRow(starfallRow, 'Take down').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        // The read that follows is held: the row goes before it ends.
        let release = () => {}
        const real = harness.standIn.service.library.figures
        const read = vi.spyOn(harness.standIn.service.library, 'figures').mockImplementation(() => new Promise(resolve => { release = () => resolve(real()) }))
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" was taken down.'))
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(2))
        expect(text()).not.toContain('Starfall Overture')
        await vi.waitFor(() => expect(read).toHaveBeenCalled())
        release()
        read.mockRestore()
        await vi.waitFor(() => expect(all('.own-songs-row').map(row => text(row.querySelector('.own-songs-title')))).toEqual(['Paper Boats', 'Old Tune']))
    })

    it('Publish update opens from the person\'s Download of their own song where no song of theirs remembers being published as it', async () => {
        harness = await startHarness()
        const {starfall} = await seedAna(harness)
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: starfall, version: 1}}})
        await songsStore.sync()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const starfallRow = all('.own-songs-row')[2]
        await vi.waitFor(() => expect(menuRow(starfallRow, 'Publish update').disabled).toBe(false))
        menuRow(starfallRow, 'Publish update').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/library/publish?song=${id}&as=${starfall}`, {replace: false, state: {publishOpenedInApp: true}}))
    })

    it('Publish update opens the song published from this device before any Download, and a Download only for the App\'s own game', async () => {
        harness = await startHarness()
        const {starfall} = await seedAna(harness)
        const appGame = currentGame.id === 'sky' ? 'sky' : 'genshin'
        const otherGame = appGame === 'sky' ? 'genshin' : 'sky'
        const serialized = buildComposedSong().serialize()
        const add = async (library: SongLibrary) => {
            const id = await songService.addSong({...serialized, name: 'Starfall Overture', library})
            await readPublishedSongs()
            return id
        }
        const plain = await add({downloadedFrom: {id: starfall, version: 1}})
        expect(copyOf(starfall, appGame)).toBe(plain)
        expect(copyOf(starfall)).toBe(plain)
        // A new file is never published again for the other game.
        expect(copyOf(starfall, otherGame)).toBeNull()
        const ownV2 = await add({downloadedFrom: {id: starfall, version: 2}, publishedAs: {id: starfall}})
        await add({downloadedFrom: {id: starfall, version: 1}, publishedAs: {id: starfall}})
        expect(copyOf(starfall, appGame)).toBe(ownV2)
        expect(copyOf(starfall, otherGame)).toBe(ownV2)
        const here = await add({publishedAs: {id: starfall}})
        expect(copyOf(starfall, appGame)).toBe(here)
    })

    it('a hidden song\'s strip offers "Publish update" while the person\'s song it was published from is on this device, as its "⋯" does', async () => {
        harness = await startHarness()
        const {old} = await seedAna(harness)
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Old Tune', library: {publishedAs: {id: old}}})
        await songsStore.sync()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const strip = () => all('.own-songs-row')[1].querySelector('.own-songs-why') ?? target
        // Named for the song it publishes again, for a screen reader that reaches it among the rows.
        await vi.waitFor(() => expect(all('button', strip())).toHaveLength(1))
        const again = all('button', strip())[0]
        expect(text(again)).toBe('Publish update')
        expect(again.getAttribute('aria-label')).toBe('Publish an update to "Old Tune"')
        // Only the hidden song has a strip.
        expect(all('.own-songs-why')).toHaveLength(1)
        ;(again as HTMLButtonElement).click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/library/publish?song=${id}&as=${old}`, {replace: false, state: {publishOpenedInApp: true}}))
    })

    it('is on the account page while someone is signed in, before the songs in the account', async () => {
        harness = await startHarness()
        await seedAna(harness)
        openAt('/account')
        show(AccountPage)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const titles = all('h2').map(title => text(title))
        // First, as the design has it: on the left where there is room for two, above on a phone.
        expect(titles.indexOf('Songs in your account')).toBe(titles.indexOf('Your published songs 3') + 1)
        // Side by side where there is room for two: the two cards share one grid.
        expect(field('.own-songs-card')?.parentElement?.classList.contains('account-columns')).toBe(true)
        expect(field('.own-songs-card')?.nextElementSibling?.classList.contains('account-storage')).toBe(true)
    })

    it('is not on the account page while nobody is signed in, and reads nothing', async () => {
        harness = await startHarness({signedIn: false})
        const figures = vi.spyOn(harness.standIn.service.library, 'figures')
        openAt('/account')
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Sign in'))
        await vi.dynamicImportSettled()
        expect(field('.own-songs-card')).toBeNull()
        expect(figures).not.toHaveBeenCalled()
    })
})

describe('the page of one\'s figures', () => {
    it('shows how many days the charts show, every song together, then a card for each song with its Downloads, Reviews and Remixes', async () => {
        harness = await startHarness()
        const {starfall} = await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        expect(hasVisitedPage('ownSongs')).toBe(true)
        expect(text(field('.own-figures-period'))).toBe('Charts show the last 30 days')
        // Three songs are few enough to need no order.
        expect(field('.own-figures-order')).toBeNull()
        // Every song together: the Downloads of these days as a chart, then the totals.
        const summary = field('.own-figures-summary')
        if (summary === null) throw new Error('no summary')
        expect(summary.getAttribute('aria-label')).toBe('All your published songs')
        expect(text(summary.querySelector('.own-figures-total'))).toBe('1,208 downloads in the last 30 days')
        expect(summary.querySelector('.downloads-chart svg')).not.toBeNull()
        expect(text(summary.querySelector('.own-figures-strip'))).toBe('3 songs 4.0 4 reviews 1 remix 1,208 downloads in all')
        expect(all('.own-figures-title').map(title => text(title))).toEqual(['Paper Boats', 'Old Tune', 'Starfall Overture'])
        const card = all('.own-figures-song')[2]
        // When it was first published, under its title; it names no artist and is of this game.
        expect(text(card.querySelector('.own-figures-sub'))).toBe(`Published ${new Intl.DateTimeFormat('en', {dateStyle: 'medium'}).format(NOW - 20 * DAY_MS)}`)
        // One line of its totals since it was published: its Downloads, the average of its Reviews
        // with their count, and its Remixes as a link to the library showing only them.
        const facts = all('.own-figures-facts > *', card)
        expect(facts.map(fact => text(fact))).toEqual(['1,208', '4.0 (4)', '1'])
        expect(facts.map(fact => fact.getAttribute('aria-label'))).toEqual([
            '1,208 downloads',
            'Average: 4.0 out of 5 stars, from 4 reviews',
            'View remixes of "Starfall Overture"',
        ])
        expect(facts[2].getAttribute('href')).toBe(`/library?games=all&madeFrom=${starfall}`)
        // Public says nothing: only a hidden song wears a pill.
        expect(card.querySelector('.own-figures-pill')).toBeNull()
        // Its details stay closed until its small chart is pressed, which opens them under it.
        const trend = card.querySelector<HTMLButtonElement>('.own-figures-trend')
        if (trend === null) throw new Error('no small chart')
        expect(trend.getAttribute('aria-label')).toBe('Details for "Starfall Overture"')
        expect(trend.getAttribute('aria-expanded')).toBe('false')
        expect(card.querySelector('.own-figures-details')).toBeNull()
        trend.click()
        flushSync()
        expect(trend.getAttribute('aria-expanded')).toBe('true')
        const details = card.querySelector('.own-figures-details')
        if (details === null) throw new Error('no details')
        expect(details.id).toBe(trend.getAttribute('aria-controls'))
        // The Downloads of these days as one counted sentence, its number drawn big.
        expect(text(details.querySelector('.own-figures-total'))).toBe('1,208 downloads in the last 30 days')
        expect(text(details.querySelector('.own-figures-big'))).toBe('1,208')
        // Who downloaded it as small pills, each part counted in the form its number asks for; the row
        // of them wraps, a whole pill to the next line, and no dot of its own is left between them.
        const parts = all('.own-figures-split-part', details)
        expect(parts.map(part => text(part))).toEqual(['3 signed in', '1,205 not signed in'])
        const split = details.querySelector('.own-figures-split')
        if (split === null) throw new Error('no split')
        expect(getComputedStyle(split).flexWrap).toBe('wrap')
        expect(all('.own-figures-split *', details).filter(one => text(one) === '·')).toEqual([])
        // The Reviews: the average with the count, the scores with enough of their own, the spread.
        expect(text(details.querySelector('.own-figures-average'))).toBe('4.0 4 reviews')
        expect(all('.own-figures-score', details).map(score => text(score))).toEqual(['Accuracy 4.0', 'Playability 5.0'])
        expect(all('.own-figures-spread-row', details).map(row => row.getAttribute('aria-label'))).toEqual([
            'Reviews giving 5 out of 5: 1',
            'Reviews giving 4 out of 5: 2',
            'Reviews giving 3 out of 5: 1',
            'Reviews giving 2 out of 5: 0',
            'Reviews giving 1 out of 5: 0',
        ])
        trend.click()
        flushSync()
        expect(card.querySelector('.own-figures-details')).toBeNull()
        // A song with neither Downloads nor a Review still shows its flat small chart, closed at first.
        const boats = all('.own-figures-song')[0]
        expect(all('.own-figures-facts > *', boats).map(fact => text(fact))).toEqual(['0', 'No reviews yet', '0'])
        expect(all('.own-figures-facts > *', boats)[2].getAttribute('aria-label')).toBe('0 remixes')
        const boatsTrend = boats.querySelector<HTMLButtonElement>('.own-figures-trend')
        expect(boatsTrend).not.toBeNull()
        expect(boatsTrend?.getAttribute('aria-expanded')).toBe('false')
        expect(boatsTrend?.querySelectorAll('.own-figures-trend-bar')).toHaveLength(0)
        expect(boats.querySelector('.own-figures-details, .downloads-chart')).toBeNull()
    })

    it('draws the Downloads by day, and says the same to a screen reader in a table of the days', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const card = all('.own-figures-song')[2]
        openDetails(card)
        const chart = card.querySelector('.downloads-chart')
        if (chart === null) throw new Error('no chart')
        expect(chart.querySelector('.downloads-chart-plot')?.getAttribute('aria-hidden')).toBe('true')
        expect(chart.querySelector('.downloads-chart-line')?.closest('[aria-hidden="true"]')).not.toBeNull()
        const first = shownDay(day(FIGURES_DAYS - 1))
        const today = shownDay(day(0))
        const summary = `1,208 downloads over this period. Peak day was ${today} with 1,201 downloads.`
        expect(text(chart.querySelector('caption'))).toBe(`Daily downloads for "Starfall Overture" from ${first} to ${today} ${summary}`)
        expect(all('thead th', chart).map(head => text(head))).toEqual(['Day', 'Signed in', 'Not signed in', 'Total'])
        const rows = all('tbody tr', chart).map(row => all('th, td', row).map(cell => text(cell)).join(' '))
        expect(rows).toHaveLength(FIGURES_DAYS)
        expect(rows[0]).toBe(`${first} 0 0 0`)
        expect(rows[FIGURES_DAYS - 4]).toBe(`${shownDay(day(3))} 2 5 7`)
        expect(rows[FIGURES_DAYS - 1]).toBe(`${today} 1 1,200 1,201`)
        // The most of one day over the chart's top line; above it, nothing until a day is chosen.
        expect(text(chart.querySelector('.downloads-chart-most'))).toBe('1,201 a day')
        expect(chart.querySelector('.downloads-chart-mark-shown')).toBeNull()
    })

    it('draws a song with Reviews but no Downloads in these days with one quiet line in place of its chart, naming the days', async () => {
        harness = await startHarness()
        const {boats} = await seedAna(harness)
        harness.standIn.addReview(boats, 'listener-9', {overall: 3})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const card = all('.own-figures-song')[0]
        openDetails(card)
        const none = card.querySelector('.downloads-chart')
        const first = shownDay(day(FIGURES_DAYS - 1))
        const today = shownDay(day(0))
        // It names the days, as the song may have Downloads from before them.
        expect(text(none?.querySelector('.downloads-chart-none') ?? null)).toBe(`No downloads from ${first} to ${today}.`)
        expect(none?.querySelector('svg, table, .downloads-chart-toggle, .downloads-chart-line, .own-figures-total')).toBeNull()
        // A score no Review gave is not rated yet.
        expect(all('.own-figures-score', card).map(score => text(score))).toEqual(['Accuracy Not rated yet', 'Playability Not rated yet'])
    })

    it('says of a hidden song why, and that only the person can see it', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const old = all('.own-figures-song')[1]
        expect(text(old.querySelector('.own-figures-pill'))).toBe('Hidden')
        expect(text(old.querySelector('.own-figures-hidden'))).toBe(
            'Its title or description doesn\'t match the song. Only you can see it until a moderator restores it.'
        )
        expect(old.querySelector('.own-figures-title a')).toBeNull()
        expect(all('.own-figures-hidden')).toHaveLength(1)
    })

    it('with none published, says how one is published', async () => {
        harness = await startHarness()
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text()).toContain("You haven't published a song yet."))
        button('Open the Song Library').click()
        expect(goto).toHaveBeenCalledWith('/library')
    })

    it('shows placeholder cards while it reads; offline says so; no answer, or a limit, with "Try again"', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const figures = harness.standIn.service.library.figures
        let release = () => {}
        const spy = vi.spyOn(harness.standIn.service.library, 'figures').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(figures()) }))
        show(OwnSongsPage)
        expect(field('.own-figures-placeholder')?.getAttribute('aria-busy')).toBe('true')
        release()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        unmount(mounted ?? {})
        mounted = null

        aMinuteLater()
        harness.standIn.setOffline(true)
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text(field('.own-figures-state'))).toBe('You\'re offline. Reconnect to see your song stats.'))
        // The way back to the account, then the title.
        expect(text(field('.own-figures-heading h2'))).toBe('Your published songs')
        expect(all('.own-figures-heading a').map(link => [text(link), link.getAttribute('href')])).toEqual([['Your account', '/account']])
        expect(all('.own-figures button')).toHaveLength(0)
        // Back online, it reads again by itself.
        onLine.mockReturnValue(true)
        harness.standIn.setOffline(false)
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        unmount(mounted ?? {})
        mounted = null

        aMinuteLater()
        spy.mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text(field('.own-figures-state'))).toBe('Too many requests. Try again in 30 seconds.'))
        button('Try again').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
    })

    it('shows the card\'s reading of the last minute with no read of its own, unless the Published Songs changed; "Try again" always reads', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const figures = vi.spyOn(harness.standIn.service.library, 'figures')
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        expect(figures).toHaveBeenCalledTimes(1)
        unmount(mounted ?? {})
        mounted = null
        // "See all": the page opens with what the card read, and back on the account page, the card.
        show(OwnSongsPage)
        expect(all('.own-figures-song')).toHaveLength(3)
        unmount(mounted ?? {})
        mounted = null
        show(OwnSongsCard)
        expect(all('.own-songs-row')).toHaveLength(3)
        expect(figures).toHaveBeenCalledTimes(1)
        unmount(mounted ?? {})
        mounted = null
        // A Published Song changed since (here, or heard from another tab): the page reads them.
        publishedSongsChanged(ANA.id)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(figures).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        unmount(mounted ?? {})
        mounted = null
        // Over a minute later, it reads them again.
        aMinuteLater()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(figures).toHaveBeenCalledTimes(3))
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        unmount(mounted ?? {})
        mounted = null
        // A reading that did not answer serves nothing: "Try again" reads, as the page opened after it.
        aMinuteLater()
        figures.mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text(field('.own-figures-state'))).toBe('Too many requests. Try again in 30 seconds.'))
        button('Try again').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        expect(figures).toHaveBeenCalledTimes(5)
        unmount(mounted ?? {})
        mounted = null
        // Another session reads its own.
        music.session += 1
        show(OwnSongsCard)
        await vi.waitFor(() => expect(figures).toHaveBeenCalledTimes(6))
    })

    it('signed out, goes to the account page', async () => {
        harness = await startHarness({signedIn: false})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account', {replace: true}))
        expect(field('.own-figures-song')).toBeNull()
    })

    it('takes an answer only in the session it was asked in, for the newest reading, and only while it is there', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const service = harness.standIn.service
        const figures = new OwnFigures(() => true)
        await figures.read(service)
        expect(figures.shown).toMatchObject({kind: 'ready', songs: [{title: 'Paper Boats'}, {title: 'Old Tune'}, {title: 'Starfall Overture'}]})
        const real = service.library.figures
        /** Holds the next answer, as the service gave it when asked, until released. */
        const hold = () => {
            let release = () => {}
            vi.spyOn(service.library, 'figures').mockImplementationOnce(() => {
                const answer = real()
                return new Promise(resolve => { release = () => void answer.then(resolve) })
            })
            return () => release()
        }
        // Asked in Ana's session, answered once Mira is signed in: dropped, and what was shown went at once.
        let release = hold()
        let held = figures.read(service, true)
        let before = music.session
        harness.standIn.signInAs(MIRA)
        await harness.engine.refreshSignIn()
        expect(music.session).toBeGreaterThan(before)
        expect(figures.shown).toEqual({kind: 'loading'})
        release()
        await held
        expect(figures.shown).toEqual({kind: 'loading'})
        await figures.read(service)
        expect(figures.shown).toMatchObject({kind: 'ready', songs: [{title: 'Starfall (lyre)'}]})
        // The same Account signed out and in again meanwhile: another session, and the answer is dropped.
        release = hold()
        held = figures.read(service)
        before = music.session
        harness.standIn.endSignIn()
        await harness.engine.refreshSignIn()
        harness.standIn.signInAs(MIRA)
        await harness.engine.refreshSignIn()
        expect(music.session).toBe(before + 2)
        release()
        await held
        expect(figures.shown).toEqual({kind: 'loading'})
        // A newer reading wins over an older one, and none is taken once it stopped.
        await figures.read(service)
        let releaseEmpty = () => {}
        vi.spyOn(service.library, 'figures').mockImplementationOnce(() => new Promise(resolve => { releaseEmpty = () => resolve({ok: true, value: {songs: []}}) }))
        const older = figures.read(service)
        await figures.read(service, true)
        releaseEmpty()
        await older
        expect(figures.shown).toMatchObject({kind: 'ready', songs: [{title: 'Starfall (lyre)'}]})
        const later = figures.read(service)
        figures.stop()
        await later
        expect(figures.shown).toEqual({kind: 'loading'})
    })

    it('clears what it shows at once when the session changes, and never shows an answer asked for in the session before', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const real = harness.standIn.service.library.figures
        let release = () => {}
        const read = vi.spyOn(harness.standIn.service.library, 'figures').mockImplementationOnce(() => {
            const answer = real()
            return new Promise(resolve => { release = () => void answer.then(resolve) })
        })
        // A read asked in Ana's session (her songs changed), held while Mira signs in on this device.
        publishedSongsChanged(ANA.id)
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
        harness.standIn.signInAs(MIRA)
        await harness.engine.refreshSignIn()
        flushSync()
        expect(text()).not.toContain('Paper Boats')
        release()
        await vi.waitFor(() => expect(all('.own-figures-title').map(title => text(title))).toEqual(['Starfall (lyre)']))
        expect(text()).not.toContain('Paper Boats')
    })

    it('when the service says nobody is signed in, shows nothing of the figures and goes to the account page', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const refresh = vi.spyOn(accountStore, 'refresh')
        vi.spyOn(harness.standIn.service.library, 'figures').mockResolvedValueOnce({ok: false, error: {code: 'SIGNED_OUT'}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account', {replace: true}))
        expect(field('.own-figures')).toBeNull()
        expect(text()).not.toContain('Try again')
        // The account store asks who is signed in, so that the account page says it.
        expect(refresh).toHaveBeenCalled()
    })

    it('says, at its limit, that the totals are of the newest so many songs', async () => {
        harness = await startHarness()
        const songs = Array.from({length: OWN_PUBLISHED_LIST_MAX}, (_, at): SongFigures => ({
            id: `song-${String(at).padStart(16, '0')}`, title: `Song ${at}`, state: 'public', hiddenFor: null,
            downloads: {signedIn: 0, signedOut: 1}, reviews: {count: 0, overall: null, accuracy: null, playability: null},
            reviewSpread: [0, 0, 0, 0, 0], remixes: 0, downloadsByDay: [],
        }))
        const figures = vi.spyOn(harness.standIn.service.library, 'figures').mockResolvedValueOnce({ok: true, value: {songs}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-summary .own-figures-fact').map(fact => text(fact))).toEqual(['1,000 songs', 'No reviews yet', 'No remixes yet', '1,000 downloads in all']))
        expect(text(field('.own-figures-newest'))).toBe('Totals include only your 1,000 most recent songs.')
        // The totals are of all of them; the cards are drawn a page at a time.
        expect(all('.own-figures-song')).toHaveLength(20)
        expect(text(field('.own-figures-more-songs'))).toBe('Showing 20 of 1,000 songs Show more')
        unmount(mounted ?? {})
        mounted = null
        aMinuteLater()
        figures.mockResolvedValueOnce({ok: true, value: {songs: songs.slice(0, OWN_PUBLISHED_LIST_MAX - 1)}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-summary .own-figures-fact').map(fact => text(fact))[0]).toBe('999 songs'))
        expect(field('.own-figures-newest')).toBeNull()
    })

    it('draws twenty cards, then twenty more at each "Show more", taking the focus to the title of the first card added', async () => {
        harness = await startHarness()
        const songs = Array.from({length: 45}, (_, at): SongFigures => ({
            id: `song-${String(at).padStart(16, '0')}`, title: `Song ${at}`, state: 'public', hiddenFor: null,
            downloads: {signedIn: 0, signedOut: 1}, reviews: {count: 0, overall: null, accuracy: null, playability: null},
            reviewSpread: [0, 0, 0, 0, 0], remixes: 0, downloadsByDay: [],
        }))
        vi.spyOn(harness.standIn.service.library, 'figures').mockResolvedValueOnce({ok: true, value: {songs}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(20))
        expect(all('.own-figures-summary .own-figures-fact').map(fact => text(fact))[0]).toBe('45 songs')
        expect(field('.own-figures-newest')).toBeNull()
        button('Show more').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(40))
        // The title, which a screen reader reads alone; not the card, with its table of the days.
        await vi.waitFor(() => expect(document.activeElement).toBe(all('.own-figures-title')[20]))
        expect(text(all('.own-figures-title')[20])).toBe('Song 20')
        expect(focusRing(all('.own-figures-title')[20])).toBe(true)
        expect(text(field('.own-figures-more-songs'))).toBe('Showing 40 of 45 songs Show more')
        button('Show more').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(45))
        await vi.waitFor(() => expect(document.activeElement).toBe(all('.own-figures-title')[40]))
        // All are drawn: nothing more to show, and the line that said how many says that all are.
        expect(text(field('.own-figures-more-songs'))).toBe('Showing 45 of 45 songs')
        expect(field('.own-figures-more-songs [role="status"]')).not.toBeNull()
        expect(all('button').filter(one => text(one) === 'Show more')).toEqual([])
    })

    it('draws a page of cards again when the session changes', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(MIRA, 'miralune')
        const songs = Array.from({length: 45}, (_, at): SongFigures => ({
            id: `song-${String(at).padStart(16, '0')}`, title: `Song ${at}`, state: 'public', hiddenFor: null,
            downloads: {signedIn: 0, signedOut: 1}, reviews: {count: 0, overall: null, accuracy: null, playability: null},
            reviewSpread: [0, 0, 0, 0, 0], remixes: 0, downloadsByDay: [],
        }))
        vi.spyOn(harness.standIn.service.library, 'figures').mockResolvedValue({ok: true, value: {songs}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(20))
        button('Show more').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(40))
        // Mira signs in on this device: her songs start again at the first page.
        harness.standIn.signInAs(MIRA)
        await harness.engine.refreshSignIn()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(20))
        expect(text(field('.own-figures-more-songs'))).toBe('Showing 20 of 45 songs Show more')
    })

    it('with no connection, Publish update and Take down are disabled with the reason', async () => {
        harness = await startHarness()
        const {boats} = await seedAna(harness)
        await songService.addSong({...buildComposedSong().serialize(), name: 'Paper Boats', library: {publishedAs: {id: boats}}})
        await songsStore.sync()
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const row = all('.own-figures-song')[0]
        await vi.waitFor(() => expect(menuRow(row, 'Publish update').disabled).toBe(false))
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        window.dispatchEvent(new Event('offline'))
        flushSync()
        expect(menuRow(row, 'Publish update').disabled).toBe(true)
        // The reason on a quiet line of its own under the row's words, and in the row's name after them.
        expect(text(menuRow(row, 'Publish update'))).toBe('Publish update You are offline.')
        expect(text(menuRow(row, 'Publish update').querySelector('.song-menu-reason'))).toBe('You are offline.')
        expect(text(menuRow(row, 'Take down'))).toBe('Take down You are offline.')
        expect(text(menuRow(row, 'Take down').querySelector('.song-menu-reason'))).toBe('You are offline.')
    })
})

describe('the card in another session', () => {
    it('shows nothing of the figures when the service refuses the Account', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const read = vi.spyOn(harness.standIn.service.library, 'figures').mockResolvedValueOnce({ok: false, error: {code: 'ACCOUNT_REFUSED', reason: 'suspended'}})
        show(OwnSongsCard)
        await vi.waitFor(() => expect(read).toHaveBeenCalled())
        await vi.waitFor(() => expect(field('.own-songs-card')).toBeNull())
        expect(text()).toBe('')
    })

    it('clears its rows at once when the session changes', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        vi.spyOn(harness.standIn.service.library, 'figures').mockImplementation(() => new Promise(() => {}))
        harness.standIn.signInAs(MIRA)
        await harness.engine.refreshSignIn()
        flushSync()
        expect(all('.own-songs-row')).toHaveLength(0)
        expect(field('.own-songs-placeholder')).not.toBeNull()
    })
})

describe('reading again when the Published Songs change', () => {
    it('the page reads again when a song is published or taken down anywhere in the App, and not for another Account', async () => {
        harness = await startHarness()
        const {starfall} = await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        // Published from the page that publishes, which raises the signal.
        await harness.standIn.addSong({author: ANA.id, title: 'Northern Lights', file: fileOf('Northern Lights'), publishedAt: NOW})
        publishedSongsChanged(ANA.id)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(4))
        // Taken down from the song's page: taking down raises it.
        const before = changesOf(ANA.id)
        const taking = takeDown(harness.standIn.service, {id: starfall, title: 'Starfall Overture'})
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        expect(await taking).toBe('gone')
        expect(changesOf(ANA.id)).toBe(before + 1)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        expect(text()).not.toContain('Starfall Overture')
        // Another Account's change is not read for.
        const read = vi.spyOn(harness.standIn.service.library, 'figures')
        publishedSongsChanged(MIRA.id)
        flushSync()
        await vi.dynamicImportSettled()
        expect(read).not.toHaveBeenCalled()
    })

    it('the card and the page read again when another tab says so, and this tab tells the others', async () => {
        harness = await startHarness()
        await seedAna(harness)
        const told: string[] = []
        const listeners: ((account: string) => void)[] = []
        const stop = hearTabs({tell: account => void told.push(account), listen: heard => { listeners.push(heard); return () => {} }})
        try {
            show(OwnSongsCard)
            await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
            await harness.standIn.addSong({author: ANA.id, title: 'Northern Lights', file: fileOf('Northern Lights'), publishedAt: NOW})
            for (const heard of listeners) heard(ANA.id)
            await vi.waitFor(() => expect(text(field('.own-songs-row .own-songs-title'))).toBe('Northern Lights'))
            publishedSongsChanged(ANA.id)
            expect(told).toEqual([ANA.id])
        } finally {
            stop()
        }
    })

    it('the App\'s one channel between tabs carries both: sync hears only its own messages, and the signal only whose songs changed', async () => {
        const open = new Set<FakeChannel>()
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
        vi.stubGlobal('BroadcastChannel', FakeChannel)
        try {
            const shown = {visible: () => true, onChange: () => () => {}}
            const here = broadcastTabs('App-sync', shown)
            const there = broadcastTabs('App-sync', shown)
            if (here === undefined || there === undefined) throw new Error('no channel')
            expect(open.size).toBe(2)
            const synced: string[] = []
            const published: string[] = []
            there.sync.listen(() => void synced.push('changed'))
            there.published.listen(account => void published.push(account))
            here.published.tell(ANA.id)
            expect(published).toEqual([ANA.id])
            expect(synced).toEqual([])
            here.sync.tell()
            expect(synced).toEqual(['changed'])
            expect(published).toEqual([ANA.id])
        } finally {
            vi.unstubAllGlobals()
        }
    })
})

describe('the chart', () => {
    async function chartOfStarfall() {
        harness = await startHarness()
        await seedAna(harness)
        // jsdom lays nothing out: the chart is given a width, so that it draws its bars.
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
            return this.classList.contains('downloads-chart-plot') ? 300 : 0
        })
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        openDetails(all('.own-figures-song')[2])
        const chart = all('.own-figures-song')[2].querySelector('.downloads-chart')
        const svg = chart?.querySelector('.downloads-chart-svg')
        if (chart == null || svg == null) throw new Error('no chart')
        return {chart, svg}
    }

    it('a tap chooses a day, which stays chosen when the finger lifts, until the next tap; a mouse points at a day without choosing it', async () => {
        const {chart, svg} = await chartOfStarfall()
        const WIDTH = 300
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({x: 0, y: 0, left: 0, top: 0, right: WIDTH, bottom: 64, width: WIDTH, height: 64, toJSON: () => ({})})
        /** The pointer of `kind` does `type` over the day `ago` days before today, `down` pixels lower. */
        const pointer = (type: string, kind: string, ago: number, more: {down?: number, button?: number} = {}) => {
            const event = new MouseEvent(type, {bubbles: type !== 'pointerleave', button: more.button ?? 0, clientX: ((FIGURES_DAYS - 1 - ago + 0.5) / FIGURES_DAYS) * WIDTH, clientY: 20 + (more.down ?? 0)})
            Object.defineProperty(event, 'pointerType', {value: kind})
            Object.defineProperty(event, 'pointerId', {value: 1})
            svg.dispatchEvent(event)
            flushSync()
        }
        const line = () => text(chart.querySelector('.downloads-chart-mark-shown'))
        // Until a day is chosen, the mark says nothing.
        const summary = line()
        expect(summary).toBe('')
        const today = shownDay(day(0))
        // A finger going down chooses nothing yet: it may be scrolling the page.
        pointer('pointerdown', 'touch', 0)
        expect(line()).toBe(summary)
        // Scrolling: the browser cancels the press, or the finger moves; nothing is chosen.
        pointer('pointercancel', 'touch', 0)
        pointer('pointerup', 'touch', 0)
        expect(line()).toBe(summary)
        pointer('pointerdown', 'touch', 0)
        pointer('pointerup', 'touch', 0, {down: 40})
        expect(line()).toBe(summary)
        // The right mouse button chooses nothing.
        pointer('pointerdown', 'mouse', 0, {button: 2})
        pointer('pointerup', 'mouse', 0, {button: 2})
        pointer('pointerleave', 'mouse', 0)
        expect(line()).toBe(summary)
        // A tap: down and up, still.
        pointer('pointerdown', 'touch', 0)
        pointer('pointerup', 'touch', 0)
        pointer('pointerleave', 'touch', 0)
        expect(line()).toBe(`${today}: 1,201 downloads`)
        // The day chosen stands out, brighter than the others, which step back.
        const bars = all('.downloads-chart-bar', chart)
        const chosen = chart.querySelector('.downloads-chart-bar-active')
        if (chosen === null) throw new Error('no bar chosen')
        expect(bars.at(-1)).toBe(chosen)
        expect(svg.classList.contains('downloads-chart-svg-chosen')).toBe(true)
        const other = bars[0]
        expect(Number(getComputedStyle(chosen).opacity)).toBe(1)
        expect(Number(getComputedStyle(other).opacity)).toBeLessThan(1)
        expect(getComputedStyle(chosen).getPropertyValue('filter')).toMatch(/brightness\(1\.\d+\)/)
        pointer('pointerdown', 'touch', 3)
        pointer('pointerup', 'touch', 3)
        pointer('pointerleave', 'touch', 3)
        expect(line()).toBe(`${shownDay(day(3))}: 7 downloads`)
        // A mouse pointing at a day says it, and leaving goes back to the day chosen.
        pointer('pointermove', 'mouse', 10)
        expect(line()).toBe(`${shownDay(day(10))}: 0 downloads`)
        pointer('pointerleave', 'mouse', 10)
        expect(line()).toBe(`${shownDay(day(3))}: 7 downloads`)
        // A tap on the day chosen lets it go.
        pointer('pointerdown', 'touch', 3)
        pointer('pointerup', 'touch', 3)
        expect(line()).toBe(summary)
        expect(chart.querySelector('.downloads-chart-bar-active')).toBeNull()
        expect(svg.classList.contains('downloads-chart-svg-chosen')).toBe(false)
    })

    it('keeps the day chosen by its date when the figures are read again with other days', async () => {
        const {chart, svg} = await chartOfStarfall()
        const WIDTH = 300
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({x: 0, y: 0, left: 0, top: 0, right: WIDTH, bottom: 64, width: WIDTH, height: 64, toJSON: () => ({})})
        for (const type of ['pointerdown', 'pointerup']) {
            const event = new MouseEvent(type, {bubbles: true, clientX: ((FIGURES_DAYS - 1 - 3 + 0.5) / FIGURES_DAYS) * WIDTH})
            Object.defineProperty(event, 'pointerType', {value: 'touch'})
            Object.defineProperty(event, 'pointerId', {value: 1})
            svg.dispatchEvent(event)
        }
        flushSync()
        const line = () => text(chart.querySelector('.downloads-chart-mark-shown'))
        expect(line()).toBe(`${shownDay(day(3))}: 7 downloads`)
        // Read again past midnight: the days move on by one, and the oldest is gone.
        const service = harness?.standIn.service
        if (service === undefined) throw new Error('no service')
        const real = service.library.figures
        vi.spyOn(service.library, 'figures').mockImplementationOnce(async () => {
            const answer = await real()
            if (!answer.ok) return answer
            return {ok: true, value: {songs: answer.value.songs.map(song => ({
                ...song,
                downloadsByDay: [...song.downloadsByDay.slice(1), {day: day(-1), signedIn: 0, signedOut: 0}],
            }))}}
        })
        publishedSongsChanged(ANA.id)
        await vi.waitFor(() => expect(text(chart.querySelector('.downloads-chart-day:last-of-type'))).toBe(shownDay(day(-1))))
        // The same date is lit, at its new place.
        expect(line()).toBe(`${shownDay(day(3))}: 7 downloads`)
        // Of the two days with Downloads, the earlier.
        expect(chart.querySelector('.downloads-chart-bar-active')).toBe(all('.downloads-chart-bar', chart)[0])
    })

    it('"Show as a table" shows every day\'s numbers to anyone, and the keyboard reaches it', async () => {
        const {chart} = await chartOfStarfall()
        const toggle = chart.querySelector('.downloads-chart-toggle')
        const table = chart.querySelector('table')
        const box = table?.parentElement ?? null
        if (!(toggle instanceof HTMLButtonElement) || table === null || box === null) throw new Error('no toggle or table')
        expect(text(toggle)).toBe('Show as a table')
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(toggle.getAttribute('aria-controls')).toBe(box.id)
        // Hidden but for screen readers by a box that clips it, which a table itself does not.
        expect(box.classList.contains('downloads-chart-reader')).toBe(true)
        // A button of its own: in the order of the keyboard, and pressed by Enter or Space.
        expect(toggle.tabIndex).toBe(0)
        // And shows where it is: the App takes every outline away.
        expect(focusRing(toggle)).toBe(true)
        toggle.focus()
        expect(document.activeElement).toBe(toggle)
        // What the browser does with Enter on a focused button, which jsdom does not.
        toggle.click()
        flushSync()
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
        expect(text(toggle)).toBe('Hide table')
        expect(box.classList.contains('downloads-chart-reader')).toBe(false)
        expect(all('tbody tr', table)).toHaveLength(FIGURES_DAYS)
        toggle.click()
        flushSync()
        expect(box.classList.contains('downloads-chart-reader')).toBe(true)
    })
})
