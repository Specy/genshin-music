import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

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
    resolve: (path: string, params: Record<string, string> = {}) => path.replace(/\[(\w+)=\w+\]/g, (_found, key: string) => params[key] ?? ''),
    base: '',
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
import {barPath, barsOf, chartOf, dayWords, OwnFigures, totalsOf} from '../src/lib/music/library/figures.svelte'
import {changesOf, hearTabs, publishedSongsChanged} from '../src/lib/music/library/publishedChanges.svelte'
import {takeDown} from '../src/lib/music/library/publish.svelte'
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
const toasts = () => logger.toasts.map(toast => toast.text)
const fileOf = (name: string) => new File([encodeSongFile({...buildComposedSong().serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
const day = (ago: number) => new Date(NOW - ago * DAY_MS).toISOString().slice(0, 10)
/** A day as the page writes it in English, its spaces as text() reads them. */
const shownDay = (of: string) => dayWords(of, 'en').replace(/\s+/g, ' ')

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
    openAt('/account/songs')
})

afterEach(async () => {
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
        expect(text(field('h2'))).toBe('Your songs in the Song Library')
        expect(field('.own-songs-placeholder')?.getAttribute('aria-busy')).toBe('true')
        release()
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        expect(all('.own-songs-row').map(row => `${text(row.querySelector('.own-songs-main'))} ${text(row.querySelector('.own-songs-figures'))}`)).toEqual([
            'Paper Boats Public ★ – 0',
            'Old Tune Hidden. Its title or description does not match the song. ★ – 0',
            'Starfall Overture Public ★ 4.0 1.2K',
        ])
        const starfall = all('.own-songs-row')[2]
        expect(all('[role="img"]', starfall).map(figure => figure.getAttribute('aria-label'))).toEqual([
            'Average: 4.0 out of 5 stars, from 4 reviews',
            '1.2K downloads',
        ])
        // A hidden song has no page to open.
        expect(starfall.querySelector('a')?.getAttribute('href')).toMatch(/^\/library\/song\?id=/)
        expect(all('.own-songs-row')[1].querySelector('a')).toBeNull()
        button('See your songs and their figures').click()
        expect(goto).toHaveBeenCalledWith('/account/songs')
    })

    it('with no song published, says how one is published, and offers no page of figures', async () => {
        harness = await startHarness()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain('You have not published a song yet.'))
        expect(text()).toContain('To publish one, open the "⋯" menu of one of your songs in the Player or the Composer and choose "Publish to the Song Library".')
        expect(all('button')).toHaveLength(0)
    })

    it('lists the five newest, and says how many more the page has', async () => {
        harness = await startHarness()
        for (let index = 0; index < 7; index++)
            await harness.standIn.addSong({author: ANA.id, title: `Song ${index}`, file: fileOf(`Song ${index}`), publishedAt: NOW - index * DAY_MS})
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(5))
        expect(text(field('.own-songs-row'))).toContain('Song 0')
        expect(text()).toContain('2 more songs on the page of your figures')
    })

    it('offline, says so and keeps nothing; with no answer while online, says so with "Try again"', async () => {
        harness = await startHarness()
        await seedAna(harness)
        harness.standIn.setOffline(true)
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain('You are offline. The figures of your songs need a connection.'))
        expect(all('.own-songs-row')).toHaveLength(0)
        unmount(mounted ?? {})
        mounted = null
        onLine.mockReturnValue(true)
        show(OwnSongsCard)
        await vi.waitFor(() => expect(text()).toContain('The Song Library did not answer.'))
        harness.standIn.setOffline(false)
        button('Try again').click()
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
    })

    it('a song taken down from its "⋯" leaves at once, and the card reads again; Publish again opens for that Published Song, and needs the person\'s song on this device', async () => {
        harness = await startHarness()
        const {starfall, boats} = await seedAna(harness)
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Paper Boats', library: {publishedAs: {id: boats}}})
        await songsStore.sync()
        show(OwnSongsCard)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const [boatsRow, oldRow, starfallRow] = all('.own-songs-row')
        // Open, only for a public song.
        expect(all('.floating-dropdown-children button', oldRow).map(row => text(row))).not.toContain('Open')
        await vi.waitFor(() => expect(menuRow(boatsRow, 'Publish again').disabled).toBe(false))
        expect(menuRow(starfallRow, 'Publish again').disabled).toBe(true)
        expect(text(menuRow(starfallRow, 'Publish again'))).toBe('Publish again · Not among your songs on this device')
        menuRow(boatsRow, 'Publish again').click()
        // The form is told which Published Song the row is about, and checks the song still remembers it.
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/library/publish?song=${id}&as=${boats}`, {replaceState: false, state: {publishOpenedInApp: true}}))
        menuRow(starfallRow, 'Open').click()
        expect(goto).toHaveBeenCalledWith(`/library/song?id=${starfall}`)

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

    it('is on the account page while someone is signed in, between the songs in the account and the notices', async () => {
        harness = await startHarness()
        await seedAna(harness)
        openAt('/account')
        show(AccountPage)
        await vi.waitFor(() => expect(all('.own-songs-row')).toHaveLength(3))
        const titles = all('h2').map(title => text(title))
        expect(titles.indexOf('Your songs in the Song Library')).toBe(titles.indexOf('Songs in your account') + 1)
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
    it('shows the totals, then a card for each song with its Downloads, Reviews and Remixes', async () => {
        harness = await startHarness()
        const {starfall} = await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        expect(hasVisitedPage('ownSongs')).toBe(true)
        expect(all('.own-figures-tile').map(tile => text(tile))).toEqual(['3 Songs', '1,208 Downloads', '4 Reviews', '1 Remix'])
        expect(all('.own-figures-title').map(title => text(title))).toEqual(['Paper Boats', 'Old Tune', 'Starfall Overture'])
        const card = all('.own-figures-song')[2]
        expect(text(card.querySelector('.own-figures-big'))).toBe('1,208')
        expect(text(card.querySelector('.own-figures-split'))).toBe('3 downloads with a sign-in 1,205 downloads without a sign-in')
        // The Reviews: the average with the count, the scores with enough of their own, the spread.
        expect(text(card.querySelector('.own-figures-average'))).toBe('★ 4.0 4 reviews')
        expect(all('.own-figures-score', card).map(score => text(score))).toEqual(['Accuracy 4.0', 'Playability 5.0'])
        expect(all('.own-figures-spread-row', card).map(row => row.getAttribute('aria-label'))).toEqual([
            'Reviews giving 5 out of 5: 1',
            'Reviews giving 4 out of 5: 2',
            'Reviews giving 3 out of 5: 1',
            'Reviews giving 2 out of 5: 0',
            'Reviews giving 1 out of 5: 0',
        ])
        // The Remixes, as a link to the library showing only them.
        expect(text(card.querySelector('.own-figures-remixes'))).toBe('Remixes 1 song made from this one Show them')
        const remixes = card.querySelector('.own-figures-remixes a')
        expect(remixes?.getAttribute('href')).toBe(`/library?games=all&madeFrom=${starfall}`)
        expect(remixes?.getAttribute('aria-label')).toBe('Show the songs made from "Starfall Overture"')
        // A song with nothing yet says so.
        const boats = all('.own-figures-song')[0]
        expect(text(boats.querySelector('.own-figures-reviews'))).toBe('Reviews No reviews yet')
        expect(text(boats.querySelector('.own-figures-remixes'))).toBe('Remixes No one has made a song from this one yet.')
    })

    it('draws the Downloads by day, and says the same to a screen reader in a table of the days', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const card = all('.own-figures-song')[2]
        const chart = card.querySelector('.downloads-chart')
        if (chart === null) throw new Error('no chart')
        expect(chart.querySelector('.downloads-chart-plot')?.getAttribute('aria-hidden')).toBe('true')
        expect(chart.querySelector('.downloads-chart-line')?.getAttribute('aria-hidden')).toBe('true')
        const first = shownDay(day(FIGURES_DAYS - 1))
        const today = shownDay(day(0))
        const summary = `1,208 downloads in these days. On ${today}, the most in one day: 1,201 downloads.`
        expect(text(chart.querySelector('caption'))).toBe(`From ${first} to ${today}, the downloads of "Starfall Overture" by day. ${summary}`)
        expect(all('thead th', chart).map(head => text(head))).toEqual(['Day', 'Signed in', 'Not signed in', 'In all'])
        const rows = all('tbody tr', chart).map(row => all('th, td', row).map(cell => text(cell)).join(' '))
        expect(rows).toHaveLength(FIGURES_DAYS)
        expect(rows[0]).toBe(`${first} 0 0 0`)
        expect(rows[FIGURES_DAYS - 4]).toBe(`${shownDay(day(3))} 2 5 7`)
        expect(rows[FIGURES_DAYS - 1]).toBe(`${today} 1 1,200 1,201`)
        expect(text(chart.querySelector('.downloads-chart-line'))).toBe(summary)
        // A song with none in these days.
        expect(text(all('.own-figures-song')[0].querySelector('caption'))).toContain('No downloads in these days.')
    })

    it('says of a hidden song why, and what the person can do', async () => {
        harness = await startHarness()
        await seedAna(harness)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const old = all('.own-figures-song')[1]
        expect(text(old.querySelector('.own-figures-pill'))).toBe('Hidden')
        expect(text(old.querySelector('.own-figures-hidden'))).toBe(
            'Its title or description does not match the song. Only you can see it now. You can change it and publish it again, or take it down. It stays hidden until the people who look after the Song Library show it again.'
        )
        expect(old.querySelector('.own-figures-title a')).toBeNull()
        expect(all('.own-figures-hidden')).toHaveLength(1)
    })

    it('with none published, says how one is published', async () => {
        harness = await startHarness()
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text()).toContain('You have not published a song yet.'))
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

        harness.standIn.setOffline(true)
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text(field('.own-figures-state'))).toBe('You are offline. The figures of your songs need a connection.'))
        expect(text(field('.own-figures-heading'))).toBe('Your published songs')
        expect(all('.own-figures button')).toHaveLength(0)
        // Back online, it reads again by itself.
        onLine.mockReturnValue(true)
        harness.standIn.setOffline(false)
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        unmount(mounted ?? {})
        mounted = null

        spy.mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(text(field('.own-figures-state'))).toBe('Too many requests in a short time. Try again in 30 seconds.'))
        button('Try again').click()
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
    })

    it('signed out, goes to the account page', async () => {
        harness = await startHarness({signedIn: false})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account', {replaceState: true}))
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
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account', {replaceState: true}))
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
        await vi.waitFor(() => expect(all('.own-figures-tile').map(tile => text(tile))).toEqual(['1,000 Songs', '1,000 Downloads', '0 Reviews', '0 Remixes']))
        expect(text(field('.own-figures-newest'))).toBe('These totals are of your newest 1,000 songs.')
        unmount(mounted ?? {})
        mounted = null
        figures.mockResolvedValueOnce({ok: true, value: {songs: songs.slice(0, OWN_PUBLISHED_LIST_MAX - 1)}})
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-tile').map(tile => text(tile))[0]).toBe('999 Songs'))
        expect(field('.own-figures-newest')).toBeNull()
    }, 30000)

    it('with no connection, Publish again and Take down are disabled with the reason', async () => {
        harness = await startHarness()
        const {boats} = await seedAna(harness)
        await songService.addSong({...buildComposedSong().serialize(), name: 'Paper Boats', library: {publishedAs: {id: boats}}})
        await songsStore.sync()
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const row = all('.own-figures-song')[0]
        await vi.waitFor(() => expect(menuRow(row, 'Publish again').disabled).toBe(false))
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        window.dispatchEvent(new Event('offline'))
        flushSync()
        expect(menuRow(row, 'Publish again').disabled).toBe(true)
        expect(text(menuRow(row, 'Publish again'))).toBe('Publish again · You are offline.')
        expect(text(menuRow(row, 'Take down'))).toBe('Take down · You are offline.')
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
            const here = broadcastTabs('App-sync')
            const there = broadcastTabs('App-sync')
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
        show(OwnSongsPage)
        await vi.waitFor(() => expect(all('.own-figures-song')).toHaveLength(3))
        const chart = all('.own-figures-song')[2].querySelector('.downloads-chart')
        const svg = chart?.querySelector('.downloads-chart-svg')
        if (chart == null || svg == null) throw new Error('no chart')
        return {chart, svg}
    }

    it('a tap chooses a day, which stays chosen when the finger lifts, until the next tap; a mouse points at a day without choosing it', async () => {
        const {chart, svg} = await chartOfStarfall()
        const WIDTH = 300
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({x: 0, y: 0, left: 0, top: 0, right: WIDTH, bottom: 64, width: WIDTH, height: 64, toJSON: () => ({})})
        /** The pointer of `kind` does `type` over the day `ago` days before today. */
        const pointer = (type: string, kind: string, ago: number) => {
            const event = new MouseEvent(type, {bubbles: type !== 'pointerleave', clientX: ((FIGURES_DAYS - 1 - ago + 0.5) / FIGURES_DAYS) * WIDTH})
            Object.defineProperty(event, 'pointerType', {value: kind})
            svg.dispatchEvent(event)
            flushSync()
        }
        const line = () => text(chart.querySelector('.downloads-chart-line'))
        const summary = line()
        const today = shownDay(day(0))
        pointer('pointerdown', 'touch', 0)
        pointer('pointerup', 'touch', 0)
        pointer('pointerleave', 'touch', 0)
        expect(line()).toBe(`${today}: 1,201 downloads`)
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
        expect(line()).toBe(summary)
    })

    it('"Show as a table" shows every day\'s numbers to anyone, and the keyboard reaches it', async () => {
        const {chart} = await chartOfStarfall()
        const toggle = chart.querySelector('.downloads-chart-toggle')
        const table = chart.querySelector('table')
        if (!(toggle instanceof HTMLButtonElement) || table === null) throw new Error('no toggle or table')
        expect(text(toggle)).toBe('Show as a table')
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(toggle.getAttribute('aria-controls')).toBe(table.id)
        expect(table.classList.contains('downloads-chart-reader')).toBe(true)
        // A button of its own: in the order of the keyboard, and pressed by Enter or Space.
        expect(toggle.tabIndex).toBe(0)
        toggle.focus()
        expect(document.activeElement).toBe(toggle)
        // What the browser does with Enter on a focused button, which jsdom does not.
        toggle.click()
        flushSync()
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
        expect(text(toggle)).toBe('Hide the table')
        expect(table.classList.contains('downloads-chart-reader')).toBe(false)
        expect(all('tbody tr', table)).toHaveLength(FIGURES_DAYS)
        toggle.click()
        flushSync()
        expect(table.classList.contains('downloads-chart-reader')).toBe(true)
    })
})
