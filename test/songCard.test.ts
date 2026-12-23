import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A Published Song's card (src/lib/components/music/library/SongCard.svelte), mounted alone with
// the props a page gives it: who it names and how, its instruments and figures, the average of its
// Reviews or the "New" tag, the other game's mark, Download in each of its states, its links, the
// names of its buttons for a screen reader, and the see-through fill with and without the blur.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library'), state: {}, status: 200}}))
// The card's Listen button holds its song in the listening store; nothing is listened to here, so
// its audio is stood in for and never sounds.
vi.mock('../src/lib/stores/ListenStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/ListenStore.svelte')>()
    const listenStore = new real.ListenStore({
        audio: () => ({
            now: () => 0,
            start: async () => {},
            load: async () => true,
            lengthS: () => 0,
            sound: () => {},
            silence: () => {},
            retract: () => {},
            release: () => {},
            onTeardown: () => () => {},
        }),
        timer: {setTimeout: () => 0, clearTimeout: () => {}},
        every: () => () => {},
        after: () => () => {},
    })
    return {...real, listenStore}
})

import SongCard, {GAME_MARKS} from '../src/lib/components/music/library/SongCard.svelte'
import {REVIEW_AVERAGE_MIN, type LibrarySong} from '../src/lib/music/contract'
import {APP_NAMES} from '../src/lib/music/messages'
import {isNewSong, NEW_SONG_DAYS} from '../src/lib/music/library/newSong'
import {tInstrument} from '../src/lib/i18n/binding.svelte'
import {accessibleName} from './accessibleName'
import {game as currentGame} from '$game'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'
const OTHER = GAME === 'sky' ? 'genshin' : 'sky'
const DAY_MS = 24 * 60 * 60 * 1000

/** A song of this game by Ana, published long ago, with an average of its Reviews. */
function songOf(changes: Partial<LibrarySong> = {}): LibrarySong {
    return {
        id: 'song00000000000001',
        version: 1,
        title: 'Moonlit Path',
        artist: 'Some Artist',
        author: {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: 'Ana', picture: 'lyre'},
        facts: {game: GAME, kind: 'composed', instruments: ['Lyre'], lengthMs: 61_000, noteCount: 120, bpm: 220, complexity: 3},
        downloads: 1282,
        reviews: {count: 4, overall: 4.25, accuracy: null, playability: 3.5},
        publishedAt: new Date(Date.now() - 400 * DAY_MS),
        updatedAt: new Date(Date.now() - 400 * DAY_MS),
        ...changes,
    }
}

type Props = Parameters<typeof SongCard>[1]

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let onDownload: ReturnType<typeof vi.fn<(song: LibrarySong) => void>>
let onOpen: ReturnType<typeof vi.fn<(song: LibrarySong) => void>>

function show(song: LibrarySong, props: Partial<Props> = {}) {
    mounted = mount(SongCard as Component<Props>, {
        target,
        props: {song, game: GAME, downloaded: null, downloading: false, onDownload, onOpen, ...props},
    })
    flushSync()
}

const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const card = () => {
    const found = target.querySelector('.song-card')
    if (found === null) throw new Error('no card')
    return found
}
const download = () => {
    const found = target.querySelector<HTMLButtonElement>('button.song-card-download')
    if (found === null) throw new Error('no Download')
    return found
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    onDownload = vi.fn()
    onOpen = vi.fn()
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
})

describe('a song card', () => {
    it('is the song\'s, by its ID, and its title is the link to the song\'s page', () => {
        show(songOf())
        expect(card().getAttribute('data-library-song')).toBe('song00000000000001')
        const title = target.querySelector<HTMLAnchorElement>('a.song-card-title')
        expect(title?.getAttribute('href')).toBe('/library/song/song00000000000001/moonlit-path')
        expect(text(title)).toBe('Moonlit Path')
    })

    it('names the author by the name their profile gives, and never with the handle beside it', () => {
        show(songOf())
        expect(text(target.querySelector('.song-card-author'))).toBe('Ana')
        expect(text(card())).not.toContain('ana_plays')
    })

    it('names an author with no name on their profile by @handle', () => {
        show(songOf({author: {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: null, picture: null}}))
        expect(text(target.querySelector('.song-card-author'))).toBe('@ana_plays')
    })

    it('names no author on the author\'s own page', () => {
        show(songOf(), {withAuthor: false})
        expect(target.querySelector('.song-card-author')).toBeNull()
        expect(text(card())).not.toContain('Ana')
    })

    it('names its instruments once each, three at most, then "…"', () => {
        const names = ['Lyre', 'Zither', 'Lyre', 'Old Lyre', 'Vintage Lyre']
        show(songOf({facts: {...songOf().facts, instruments: names}}))
        const shown = ['Lyre', 'Zither', 'Old Lyre'].map(tInstrument).join(', ')
        expect(text(target.querySelector('.song-card-instruments'))).toBe(`${shown}…`)
    })

    it('names three instruments with no "…"', () => {
        show(songOf({facts: {...songOf().facts, instruments: ['Lyre', 'Zither', 'Old Lyre']}}))
        expect(text(target.querySelector('.song-card-instruments'))).toBe(['Lyre', 'Zither', 'Old Lyre'].map(tInstrument).join(', '))
    })

    it('stands its instruments together in one pill after the author, and a screen reader hears the author, then "Instruments:" and their names', () => {
        show(songOf({facts: {...songOf().facts, instruments: ['Lyre', 'Zither']}}))
        const names = ['Lyre', 'Zither'].map(tInstrument).join(', ')
        const meta = target.querySelector('.song-card-meta')
        const pills = meta?.querySelectorAll('.song-card-instruments') ?? []
        expect(pills).toHaveLength(1)
        expect(text(pills[0].querySelector('.song-card-instruments-names'))).toBe(names)
        // The author first, then the pill: the line has no "·" between them.
        expect([...(meta?.children ?? [])].map(part => part.classList.contains('song-card-author') ? 'author' : part === pills[0] ? 'pill' : 'words')).toEqual(['author', 'words', 'pill'])
        expect(text(meta)).not.toContain('·')
        expect(accessibleName(meta ?? card())).toBe(`Ana Instruments: ${names}`)
    })

    it('writes its Downloads short, and says them whole in words a screen reader agrees with', () => {
        show(songOf({downloads: 1282}))
        const downloads = target.querySelector('.song-card-downloads')
        expect(text(downloads?.querySelector('[aria-hidden="true"]') ?? null)).toBe('1.3K')
        expect(accessibleName(downloads ?? card())).toBe('1.3K downloads')
        if (mounted !== null) unmount(mounted)
        show(songOf({downloads: 1}))
        expect(accessibleName(target.querySelector('.song-card-downloads') ?? card())).toBe('1 download')
    })

    it('says its length, and its Complexity by its word', () => {
        show(songOf())
        expect(accessibleName(target.querySelector('.song-card-length') ?? card())).toBe('Length: 1:01')
        expect(text(target.querySelector('.song-card-complexity .complexity-word'))).toBe('Medium')
        expect(target.querySelectorAll('.song-card-complexity .complexity-diamond-on')).toHaveLength(3)
    })

    it('writes the Complexity\'s word before its diamonds, the last of its strip', () => {
        show(songOf())
        const strip = target.querySelector('.song-card-strip')
        expect(strip?.lastElementChild?.classList.contains('song-card-complexity')).toBe(true)
        const mark = target.querySelector('.song-card-complexity .complexity-mark')
        expect([...(mark?.children ?? [])].map(part => ['complexity-word', 'complexity-diamonds'].find(name => part.classList.contains(name)))).toEqual(['complexity-word', 'complexity-diamonds'])
        expect(accessibleName(mark ?? card())).toBe('Complexity: Medium')
    })
})

describe('the average of its Reviews, or "New"', () => {
    it('shows the average once the song has enough Reviews, and says how many', () => {
        show(songOf({reviews: {count: REVIEW_AVERAGE_MIN, overall: 4.25, accuracy: null, playability: null}}))
        const average = target.querySelector('.song-card-average')
        expect(average?.getAttribute('role')).toBe('img')
        expect(average?.getAttribute('aria-label')).toBe(`★ 4.3. Average of ${REVIEW_AVERAGE_MIN} reviews`)
        expect(target.querySelector('.song-card-new')).toBeNull()
    })

    it('a new song with too few Reviews wears "New", saying why, and shows no average', () => {
        const song = songOf({reviews: {count: REVIEW_AVERAGE_MIN - 1, overall: null, accuracy: null, playability: null}, publishedAt: new Date(Date.now() - DAY_MS)})
        expect(isNewSong(song, Date.now())).toBe(true)
        show(song)
        const tag = target.querySelector('.song-card-new')
        expect(text(tag)).toBe('New')
        expect(tag?.getAttribute('role')).toBe('note')
        expect(tag?.getAttribute('aria-label')).toBe('New. Not enough reviews yet.')
        expect(target.querySelector('.song-card-average')).toBeNull()
    })

    it('an older song with too few Reviews is called nothing: no average, no "New"', () => {
        const song = songOf({reviews: {count: 1, overall: null, accuracy: null, playability: null}, publishedAt: new Date(Date.now() - (NEW_SONG_DAYS + 1) * DAY_MS)})
        expect(isNewSong(song, Date.now())).toBe(false)
        show(song)
        expect(target.querySelector('.song-card-new')).toBeNull()
        expect(target.querySelector('.song-card-average')).toBeNull()
    })

    it('with no average, its strip keeps each other fact in its own column, as on a card with one', () => {
        const columns = () => ['.song-card-average', '.song-card-downloads', '.song-card-length', '.song-card-complexity']
            .map(fact => target.querySelector(`.song-card-strip > ${fact}`))
            .map(fact => fact === null ? null : getComputedStyle(fact).gridColumn)
        show(songOf())
        expect(columns()).toEqual(['1', '2', '3', '4'])
        if (mounted !== null) unmount(mounted)
        show(songOf({reviews: {count: 1, overall: null, accuracy: null, playability: null}}))
        // Nothing drawn in the average's place, and nothing moves into it.
        expect(columns()).toEqual([null, '2', '3', '4'])
    })

    it('in a row, the average\'s place is kept empty and silent, so that the rows\' facts stand in columns', () => {
        show(songOf({reviews: {count: 0, overall: null, accuracy: null, playability: null}, publishedAt: new Date()}), {layout: 'row'})
        const empty = target.querySelector('.song-card-average')
        expect(empty?.getAttribute('aria-hidden')).toBe('true')
        expect(text(empty)).toBe('')
        expect(target.querySelector('.song-card-new')).not.toBeNull()
    })
})

describe('the other game\'s mark', () => {
    it('is not on a song of the App\'s own game', () => {
        show(songOf())
        expect(target.querySelector('.song-card-game')).toBeNull()
    })

    it('is on a song of the other game, by that game\'s name, saying what it means', () => {
        show(songOf({facts: {...songOf().facts, game: OTHER}}))
        const mark = target.querySelector('.song-card-game')
        expect(text(mark)).toContain(GAME_MARKS[OTHER])
        expect(mark?.getAttribute('role')).toBe('note')
        expect(mark?.getAttribute('aria-label')).toBe(`Made for ${APP_NAMES[OTHER]}. The app converts it when you play or download it.`)
    })
})

describe('Download', () => {
    it('downloads the song, named for it', () => {
        show(songOf())
        expect(download().getAttribute('aria-label')).toBe('Download "Moonlit Path"')
        expect(download().getAttribute('aria-disabled')).toBeNull()
        download().click()
        expect(onDownload).toHaveBeenCalledTimes(1)
        expect(onDownload.mock.calls[0][0].id).toBe('song00000000000001')
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('while the song downloads, spins, says so, and a second press downloads nothing more', () => {
        show(songOf(), {downloading: true})
        expect(download().getAttribute('aria-label')).toBe('Downloading "Moonlit Path"…')
        expect(download().getAttribute('aria-busy')).toBe('true')
        expect(download().querySelector('.listen-spinner')).not.toBeNull()
        download().click()
        expect(onDownload).not.toHaveBeenCalled()
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('once the song is in the person\'s songs, shows a check, says so, and opens their copy in the Player', () => {
        show(songOf(), {downloaded: 'own-song-1'})
        expect(download().classList.contains('song-card-has')).toBe(true)
        expect(download().getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in Play & Practice')
        download().click()
        expect(onOpen).toHaveBeenCalledTimes(1)
        expect(onOpen.mock.calls[0][0].id).toBe('song00000000000001')
        expect(onDownload).not.toHaveBeenCalled()
    })

    it('when it cannot be pressed, says why and does nothing; a song already had still opens', () => {
        show(songOf(), {unavailable: 'No connection'})
        expect(download().getAttribute('aria-label')).toBe('Download "Moonlit Path". No connection')
        expect(download().getAttribute('aria-disabled')).toBe('true')
        download().click()
        expect(onDownload).not.toHaveBeenCalled()
        if (mounted !== null) unmount(mounted)
        show(songOf(), {unavailable: 'No connection', downloaded: 'own-song-1'})
        expect(download().getAttribute('aria-disabled')).toBeNull()
        download().click()
        expect(onOpen).toHaveBeenCalledTimes(1)
    })
})

describe('its buttons and links, for a screen reader', () => {
    it('names its two buttons of icons by what they do to this song', () => {
        show(songOf())
        const buttons = [...target.querySelectorAll('button')]
        expect(buttons.map(accessibleName)).toEqual(['Listen to "Moonlit Path"', 'Download "Moonlit Path"'])
        expect(target.querySelector('.listen-button')?.classList.contains('listen-round')).toBe(true)
    })

    it('in a card, the author is not a link', () => {
        show(songOf())
        expect(target.querySelector('.song-card-author')?.tagName).toBe('SPAN')
        expect([...target.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(['/library/song/song00000000000001/moonlit-path'])
    })

    it('in a row, the author is a link to their profile, named for their songs, and the original artist is shown', () => {
        show(songOf(), {layout: 'row'})
        const author = target.querySelector<HTMLAnchorElement>('a.song-card-author')
        expect(author?.getAttribute('href')).toBe('/library/author/profile-ana-00000001/ana-plays')
        expect(accessibleName(author ?? card())).toBe('Songs by Ana')
        expect(text(target.querySelector('.song-card-author-name'))).toBe('Ana')
        expect(text(target.querySelector('.song-card-artist'))).toBe('Some Artist')
        expect(card().classList.contains('song-card-row')).toBe(true)
    })

    it('in a row by an author with no name, the link is named for the @handle', () => {
        show(songOf({author: {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: null, picture: null}}), {layout: 'row'})
        expect(accessibleName(target.querySelector('a.song-card-author') ?? card())).toBe('Songs by @ana_plays')
    })
})

describe('its fill', () => {
    it('is see-through with the blur behind it by default, and without the blur in a long list', () => {
        show(songOf())
        expect(card().classList.contains('glass')).toBe(true)
        expect(card().classList.contains('glass-plain')).toBe(false)
        if (mounted !== null) unmount(mounted)
        show(songOf(), {blur: false})
        expect(card().classList.contains('glass-plain')).toBe(true)
        expect(card().classList.contains('glass')).toBe(false)
    })

    it('is the phone\'s tighter card when `compact` forces it, and the roomy one when it forbids it', () => {
        show(songOf(), {compact: true})
        expect(card().classList.contains('song-card-compact')).toBe(true)
        if (mounted !== null) unmount(mounted)
        show(songOf(), {compact: false})
        expect(card().classList.contains('song-card-roomy')).toBe(true)
        expect(card().classList.contains('song-card-compact')).toBe(false)
    })
})
