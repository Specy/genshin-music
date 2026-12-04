import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readFileSync} from 'node:fs'

// Choosing where a person's song is kept (the interface study, 3.3): the question that asks a new
// song's name, with the choice of the place under it, from each place in the App that asks one; the
// offer at the first sign-in on a device that has songs; the list for choosing songs, with its
// counter and its limit; and the account page's "Move songs to your account". Each against the
// stand-in of the music App Service (test/musicHarness.svelte.ts), or a sync state of the test's
// own, and the question also signed out, where it is as it was before accounts. With the switch
// off: songPlacesSwitchOff.test.ts.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})
// The App's dialogs in their turn, at once: the question is the App's own select dialog, which the
// test answers as a person would. Their timing is noticeDialogs.test.ts'.
vi.mock('../src/lib/music/noticeDialogs.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/noticeDialogs.svelte')>()
    class AtOnce extends real.NoticeDialogs {
        constructor() {
            super({
                ...real.BROWSER_DIALOGS,
                sinceOpen: () => real.SETTLE_MS,
                sleep: async () => {},
                welcomed: () => true,
                questionOpen: () => false,
            })
        }
    }
    return {...real, NoticeDialogs: AtOnce}
})

import {ANA, startHarness, testSync, type Harness} from './musicHarness.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, type MoveChoice, type SyncState} from '../src/lib/sync/engine'
import {listenToLibrary, syncHooks} from '../src/lib/sync/hooks'
import {inMemoryTabs} from '../src/lib/sync/tabs'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {askSongName, sayNotKept} from '../src/lib/music/songPlaces.svelte'
import {chooseSongs, moveList} from '../src/lib/music/moveSongs.svelte'
import {chooseOne, firstChosen, unchooseOne} from '../src/lib/music/songChoice'
import {i18n} from '../src/lib/i18n/i18n'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {Folder} from '../src/lib/core/Folder'
import type {SongStorable} from '../src/lib/core/Songs/Song.svelte'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import MusicShell from '../src/lib/components/music/MusicShell.svelte'
import MoveSongsList from '../src/lib/components/music/MoveSongsList.svelte'
import AccountPage from '../src/lib/components/music/AccountPage.svelte'
import {buildComposedSong} from './builders'
import {VsrgSong} from './imports'
import {t} from '../src/lib/i18n/binding.svelte'
import {game as currentGame} from '$game'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []
let harness: Harness | null = null

function show(...components: Component[]) {
    for (const component of components) mounted.push(mount(component, {target}))
    flushSync()
}

function hide() {
    for (const one of mounted) unmount(one)
    mounted = []
    target.innerHTML = ''
}

const text = (of: Element = target) => of.textContent?.replace(/\s+/g, ' ').trim() ?? ''
/**
 * The markup, without the empty comments Svelte leaves where a block shows nothing, and with the ids
 * the dialog frame makes for each mount written alike.
 */
const markup = () => target.innerHTML.replace(/<!--[^>]*-->/g, '').replace(/ (id|aria-labelledby|aria-describedby)="[^"]*"/g, ' $1=""')
const toasts = () => logger.toasts.map(toast => toast.text)
/** The choice of the place in the prompt that is open now (an answered one stays drawn as it fades). */
const choice = () => asyncPromptStore.promptState.deferred === null ? null : target.querySelector<HTMLElement>('.place-choice')
const option = (value: string) => choice()?.querySelector<HTMLButtonElement>(`button[data-value="${value}"]`) ?? null
const chosenPlace = () => choice()?.querySelector('button[aria-pressed="true"]')?.getAttribute('data-value')
const promptInput = () => {
    const input = target.querySelector<HTMLInputElement>('.prompt-input')
    if (input === null) throw new Error('no prompt is open')
    return input
}
function button(name: string, within: Element = target): HTMLButtonElement {
    const found = [...within.querySelectorAll('button')].find(candidate => candidate.textContent?.trim() === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text(within)}`)
    return found
}

/** Writes `name` in the open prompt and presses OK. */
function answerName(name: string) {
    const input = promptInput()
    input.value = name
    input.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
    button('Ok').click()
}

/** The option of the App's select dialog that reads `name`, above its second line if it has one. */
function selectOption(name: string): HTMLButtonElement {
    const found = [...target.querySelectorAll<HTMLButtonElement>('.prompt-select-option')].find(candidate => candidate.querySelector('span')?.textContent?.trim() === name)
    if (found === undefined) throw new Error(`no option "${name}" in: ${text()}`)
    return found
}

/** The switch on, with no engine: the sync state is the test's own. */
function switchOn(state: SyncState) {
    music.service = musicAppStandIn({clock: Date, game: currentGame.id === 'sky' ? 'sky' : 'genshin'}).service
    music.ready = true
    testSync.engine = null
    testSync.state = state
}

function switchOff() {
    music.service = null
    music.ready = false
    testSync.engine = null
    testSync.state = SIGNED_OUT_STATE
}

function signedIn(more: Partial<SyncState> = {}): SyncState {
    return {...SIGNED_OUT_STATE, session: {kind: 'signed-in', profile: ANA}, allowance: {allowed: 50, used: 12}, ...more}
}

function storable(id: string, name: string, type: SongStorable['type'] = 'composed', folderId: string | null = null): SongStorable {
    return {id, folderId, name, type, _thisIsNotASerializedSong: null}
}

async function onDevice(h: Harness, id: string, name: string) {
    await h.device.writeSong({...buildComposedSong().serialize(), id, name})
    songsStore.songs.push(storable(id, name))
}

/** Another device of the same Account saves a song, and this one reads it: a place fewer is left. */
async function savedElsewhere(h: Harness, id = 'elsewhere') {
    const song = {...buildComposedSong().serialize(), id, name: 'From another device', folderId: null}
    const answer = await h.standIn.service.songs.put({id, startedFrom: 0, file: new File([encodeSongFile(song)], `${id}.json.gz`)})
    if (!answer.ok) throw new Error(answer.error.code)
    await h.engine.syncNow()
}

/** A promise's state, without waiting for it. */
function watch<T>(promise: Promise<T>): {readonly settled: boolean} {
    const state = {settled: false}
    void promise.then(() => { state.settled = true })
    return state
}

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    songsStore.songs.splice(0, songsStore.songs.length)
    folderStore.folders.splice(0, folderStore.folders.length)
    localStorage.clear()
    switchOff()
})

afterEach(() => {
    hide()
    target.remove()
    moveList.open?.close(null)
    harness?.stop()
    harness = null
    switchOff()
    asyncPromptStore.clearAll()
    localStorage.clear()
    vi.restoreAllMocks()
})

/** Every place in the App that asks a new song's name, with the words it asks with. */
const ASKING = [
    {file: 'src/lib/components/pages/Composer/Composer.svelte', fn: 'updateSong', key: 'question:ask_song_name_cancellable', what: "the Composer's first save of a new song"},
    {file: 'src/lib/components/pages/Composer/Composer.svelte', fn: 'updateSong', key: 'composer:ask_song_name_for_composed_song_version', what: 'the Composer saving a composed version of a recording'},
    {file: 'src/lib/components/pages/Composer/Composer.svelte', fn: 'createNewSong', key: 'question:ask_song_name_cancellable', what: "the Composer's new song"},
    {file: 'src/lib/components/pages/Player/Player.svelte', fn: 'toggleRecord', key: 'question:ask_song_name_cancellable', what: "the Player's recording"},
    {file: 'src/routes/vsrg-composer/+page.svelte', fn: 'createNewSong', key: 'question:enter_song_name', what: "the VSRG Composer's new chart"},
    {file: 'src/routes/vsrg-composer/+page.svelte', fn: 'saveSong', key: 'question:enter_song_name', what: "the VSRG Composer's first save"},
] as const

/** The body of the function `name` in the script of a Svelte file. */
function functionBody(file: string, name: string): string {
    const source = readFileSync(file, 'utf8')
    const start = source.indexOf(`function ${name}(`)
    if (start === -1) throw new Error(`${file} has no function ${name}`)
    const next = source.indexOf('\n  }\n', start)
    return source.slice(start, next)
}

describe('the places that ask a new song\'s name', () => {
    for (const place of ASKING)
        it(`${place.what} asks through the question with the place, and adds the song there`, () => {
            const body = functionBody(place.file, place.fn)
            expect(body).toContain(`askSongName(t('${place.key}'))`)
            expect(body).toMatch(/addSong\([^)]*answer\.place\)/)
        })

    it('no other place asks a new song\'s name with the plain prompt', () => {
        for (const file of new Set(ASKING.map(place => place.file))) {
            const source = readFileSync(file, 'utf8')
            for (const key of new Set(ASKING.map(place => place.key)))
                expect(source, `${file} ${key}`).not.toContain(`asyncPrompt(t('${key}'))`)
        }
    })
})

describe('the question of a new song\'s name', () => {
    beforeEach(() => show(AsyncPrompt))

    for (const place of ASKING) {
        const question = () => t(place.key)

        it(`from ${place.what}: with room, "In my account" is chosen and the line counts the songs`, async () => {
            switchOn(signedIn())
            const answer = askSongName(question())
            await vi.waitFor(() => expect(choice()).not.toBeNull())
            expect(text()).toContain(question())
            expect(chosenPlace()).toBe('account')
            expect(option('account')?.disabled).toBe(false)
            expect(option('account')?.textContent?.trim()).toBe('In my account')
            expect(option('device')?.textContent?.trim()).toBe('On this device')
            expect(choice()?.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Where to keep the song')
            expect(text(choice() ?? target)).toContain('Songs in your account: 12 of 50')
            // Under the input, above the buttons.
            const input = promptInput()
            expect(input.compareDocumentPosition(choice() ?? input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
            // Cancel and Ok both on the right, Ok last and in the accent colour.
            const row = button('Ok').closest('.prompt-row')
            expect(row?.classList.contains('prompt-row-end')).toBe(true)
            expect([...(row?.querySelectorAll('button') ?? [])].map(one => one.textContent?.trim())).toEqual(['Cancel', 'Ok'])
            expect(button('Ok').style.backgroundColor).toBe('var(--accent)')
            answerName('Starfall Overture')
            // Given for the Account it was asked for.
            expect(await answer).toEqual({name: 'Starfall Overture', place: {place: 'account', account: ANA.id}})
        })

        it(`from ${place.what}: "On this device" can be chosen instead`, async () => {
            switchOn(signedIn())
            const answer = askSongName(question())
            await vi.waitFor(() => expect(choice()).not.toBeNull())
            option('device')?.click()
            flushSync()
            expect(chosenPlace()).toBe('device')
            answerName('Moonlit Path')
            expect(await answer).toEqual({name: 'Moonlit Path', place: {place: 'device', account: ANA.id}})
        })

        it(`from ${place.what}: with the account full, "In my account" cannot be chosen and the line says why`, async () => {
            switchOn(signedIn({allowance: {allowed: 50, used: 50}}))
            const answer = askSongName(question())
            await vi.waitFor(() => expect(choice()).not.toBeNull())
            expect(option('account')?.disabled).toBe(true)
            expect(chosenPlace()).toBe('device')
            const line = choice()?.querySelector('.place-choice-line')
            expect(text(line ?? target)).toBe('Your account is full (50 of 50). Move or delete a song to make room.')
            // A screen reader reads the line with the choice.
            expect(line?.id).toBeTruthy()
            expect(choice()?.querySelector('[role="group"]')?.getAttribute('aria-describedby')).toBe(line?.id)
            option('account')?.click()
            flushSync()
            answerName('Windward Waltz')
            expect(await answer).toEqual({name: 'Windward Waltz', place: {place: 'device', account: ANA.id}})
        })

        it(`from ${place.what}: signed out, and with the switch off, the question is as it was`, async () => {
            const asked = asyncPromptStore.prompt(question())
            flushSync()
            const before = markup()
            asyncPromptStore.answerPrompt(null)
            expect(await asked).toBeNull()

            for (const state of ['off', 'signed out'] as const) {
                // A dialog of its own, as the App opens it: an answered one keeps its attributes in
                // the order they last changed.
                hide()
                show(AsyncPrompt)
                if (state === 'signed out') switchOn(SIGNED_OUT_STATE)
                const answer = askSongName(question())
                await vi.waitFor(() => expect(asyncPromptStore.promptState.deferred).not.toBeNull())
                flushSync()
                expect(choice(), state).toBeNull()
                expect(markup(), state).toBe(before)
                answerName('Lantern Rite')
                // Asked for nobody: a song saved after someone signs in elsewhere stays here.
                expect(await answer, state).toEqual({name: 'Lantern Rite', place: state === 'off' ? undefined : {place: 'device', account: null}})
            }
        })
    }

    it('the account filling while the question is open moves the choice to this device', async () => {
        switchOn(signedIn({allowance: {allowed: 50, used: 49}}))
        const answer = askSongName('Write the song name')
        await vi.waitFor(() => expect(chosenPlace()).toBe('account'))
        testSync.state = signedIn({allowance: {allowed: 50, used: 50}})
        flushSync()
        expect(chosenPlace()).toBe('device')
        answerName('Embers')
        expect(await answer).toEqual({name: 'Embers', place: {place: 'device', account: ANA.id}})
    })

    it('numbers are written in the language of the page', async () => {
        switchOn(signedIn({allowance: {allowed: 5000, used: 1200}}))
        void askSongName('Write the song name')
        await vi.waitFor(() => expect(choice()).not.toBeNull())
        expect(text(choice() ?? target)).toContain(`Songs in your account: ${(1200).toLocaleString('en')} of ${(5000).toLocaleString('en')}`)
    })

    it('cancelled, it answers nothing', async () => {
        switchOn(signedIn())
        const answer = askSongName('Write the song name')
        await vi.waitFor(() => expect(choice()).not.toBeNull())
        button('Cancel').click()
        expect(await answer).toBeNull()
    })

    it('Enter or Space on a place chooses that place and answers nothing; Enter in the name answers', async () => {
        switchOn(signedIn())
        const answer = askSongName('Write the song name')
        const state = watch(answer)
        await vi.waitFor(() => expect(choice()).not.toBeNull())
        const input = promptInput()
        input.value = 'Night Market'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        for (const [key, place] of [['Enter', 'device'], [' ', 'account']] as const) {
            const on = option(place)
            if (on === null) throw new Error('no place')
            on.focus()
            on.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
            // What the browser does with Enter or Space on a focused button, which jsdom does not.
            on.click()
            flushSync()
            await Promise.resolve()
            expect(state.settled, key).toBe(false)
            expect(asyncPromptStore.promptState.deferred, key).not.toBeNull()
            expect(chosenPlace(), key).toBe(place)
        }
        option('device')?.click()
        flushSync()
        input.focus()
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        expect(await answer).toEqual({name: 'Night Market', place: {place: 'device', account: ANA.id}})
    })

    it('the place chosen is where sync keeps the song added with it', async () => {
        harness = await startHarness()
        const stop = listenToLibrary(harness.engine)
        try {
            for (const [id, place] of [['song-1', 'device'], ['song-2', 'account']] as const) {
                await harness.device.writeSong({...buildComposedSong().serialize(), id, name: id})
                syncHooks.songAdded(id, {place, account: ANA.id})
                expect(await syncHooks.placeOf(id)).toBe(place)
            }
            expect(testSync.state.songs.has('song-1')).toBe(false)
            expect(testSync.state.songs.has('song-2')).toBe(true)
        } finally {
            stop()
        }
    })

    it('"In my account" chosen for one Account keeps the song on this device once another is signed in, and says so', async () => {
        harness = await startHarness({before: standIn => standIn.addAuthor(BEN, 'ben_plays', {})})
        const h = harness
        const stop = listenToLibrary(h.engine)
        try {
            const answer = askSongName('Write the song name')
            await vi.waitFor(() => expect(chosenPlace()).toBe('account'))
            // Ana signs out and Ben signs in, in another tab, while the question is open.
            h.standIn.signInAs(BEN)
            await h.engine.refreshSignIn()
            answerName('Moonlit Path')
            const named = await answer
            expect(named?.place).toEqual({place: 'account', account: ANA.id})
            const id = await songsStore.addSong(buildComposedSong(), named?.place)
            await vi.waitFor(() => expect(toasts()).toContain('The new song was saved on this device only, because the account signed in changed while you were naming it.'))
            expect(testSync.state.songs.has(id)).toBe(false)
            expect(h.standIn.song(id)).toBeNull()
        } finally {
            stop()
        }
    })

    it('"In my account" for a new chart that needs room for its song too keeps both on this device, and says why', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(1)})
        const h = harness
        await h.engine.syncNow()
        await onDevice(h, 'tune', 'Moonlit Path')
        const chart = new VsrgSong('Moonlit Chart')
        chart.audioSongId = 'tune'
        await h.device.writeSong({...chart.serialize(), id: 'chart', folderId: null})
        const stop = listenToLibrary(h.engine)
        try {
            // Room for one song: the question offers the account, as one song fits.
            const answer = askSongName('Write the song name')
            await vi.waitFor(() => expect(chosenPlace()).toBe('account'))
            answerName('Moonlit Chart')
            const named = await answer
            sayNotKept(syncHooks.songAdded('chart', named?.place))
            await vi.waitFor(() => expect(toasts()).toContain('The new song was saved on this device only.\nNot enough room in your account. Songs to move: 2. Room left: 1.'))
            expect(testSync.state.songs.size).toBe(0)
        } finally {
            stop()
        }
    })

    it('the store that adds a song passes the place on to sync', async () => {
        const told = vi.spyOn(syncHooks, 'songAdded')
        const id = await songsStore.addSong(buildComposedSong(), {place: 'device', account: ANA.id})
        expect(told).toHaveBeenCalledWith(id, {place: 'device', account: ANA.id})
    })
})

describe('the offer at the first sign-in on a device with songs', () => {
    /** A device with \`names\`' songs, the oldest first, and Ana signed in on it for the first time. */
    async function firstSignIn(names: string[], allowed?: number, tabs?: ReturnType<ReturnType<typeof inMemoryTabs>['channel']>) {
        harness = await startHarness({signedIn: false, tabs, before: standIn => { if (allowed !== undefined) standIn.setAllowed(allowed) }})
        for (const [index, name] of names.entries()) await onDevice(harness, `song-${index + 1}`, name)
        harness.standIn.signInAs(ANA)
        await harness.engine.refreshSignIn()
        await harness.engine.syncNow()
        return harness
    }

    const question = () => asyncPromptStore.selectState
    const options = () => question().options.map(one => ({text: one.text, description: one.description, disabled: one.disabled ?? false}))
    const asking = () => vi.waitFor(() => expect(question().deferred).not.toBeNull())

    it('asks once: "Move all" when they fit, and not again once answered', async () => {
        const h = await firstSignIn(['Starfall Overture', 'Moonlit Path', 'Windward Waltz'])
        expect(testSync.state.firstSignInOffer?.allFit).toBe(true)
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(question().question).toBe('Songs on this device: 3\n\nKeep them in your account too? They stay on this device as well.')
        expect(question().cancellable).toBe(false)
        expect(options()).toEqual([
            {text: 'Move all (3)', description: undefined, disabled: false},
            {text: 'Choose songs…', description: undefined, disabled: false},
            {text: 'Not now', description: 'You can move them later from your account page.', disabled: false},
        ])
        // "Move all" is the main answer, in the accent colour; "Not now" the quiet one, an outline.
        expect(selectOption('Move all (3)').style.backgroundColor).toBe('var(--accent)')
        expect(selectOption('Not now').classList.contains('prompt-select-quiet')).toBe(true)
        expect(selectOption('Choose songs…').classList.contains('prompt-select-quiet')).toBe(false)
        selectOption('Move all (3)').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs moved to your account: 3'))
        expect([...testSync.state.songs.keys()].sort()).toEqual(['song-1', 'song-2', 'song-3'])
        expect(testSync.state.firstSignInOffer).toBeNull()

        // Opened again, the App does not ask again.
        hide()
        await onDevice(h, 'song-4', 'Lantern Rite')
        await h.engine.syncNow()
        show(AsyncPrompt, MusicShell)
        expect(testSync.state.firstSignInOffer).toBeNull()
        expect(question().deferred).toBeNull()
    })

    it('says one song as one, in English and in the languages whose words change with the number', async () => {
        await firstSignIn(['Starfall Overture'])
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(question().question).toBe('Songs on this device: 1\n\nKeep it in your account too? It stays on this device as well.')
        expect(options().map(one => one.text)).toEqual(['Move the song', 'Choose songs…', 'Not now'])
        expect(options()[2].description).toBe('You can move it later from your account page.')

        const say = (lng: string, count: number) => i18n.t('places:offer_question', {lng, count, number: String(count)})
        for (const lng of ['it', 'ru', 'ja', 'pt']) {
            const locale: Record<string, Record<string, string>> = JSON.parse(readFileSync(`static/locales/${lng}.json`, 'utf8'))
            for (const [namespace, values] of Object.entries(locale)) i18n.addResourceBundle(lng, namespace, values, true, true)
        }
        expect(say('it', 1)).toContain('Vuoi tenerlo anche nel tuo account? Resterà')
        expect(say('it', 7)).toContain('Vuoi tenerli anche nel tuo account? Resteranno')
        expect(i18n.t('places:offer_move_all', {lng: 'it', count: 1, number: '1'})).toBe('Sposta il brano')
        expect(i18n.t('places:offer_move_all', {lng: 'it', count: 7, number: '7'})).toBe('Sposta tutti (7)')
        expect(say('pt', 1)).toContain('Guardá-la')
        expect(say('pt', 7)).toContain('Guardá-las')
        expect(say('ru', 1)).toContain('На этом устройстве 1 мелодия.')
        expect(say('ru', 3)).toContain('На этом устройстве 3 мелодии.')
        expect(say('ru', 7)).toContain('На этом устройстве 7 мелодий.')
        expect(say('ru', 21)).toContain('На этом устройстве 21 мелодия.')
        expect(say('ja', 1)).toBe(say('ja', 7).replace('7', '1'))
    })

    it('with seven songs, says them as many', async () => {
        await firstSignIn(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'])
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(question().question).toBe('Songs on this device: 7\n\nKeep them in your account too? They stay on this device as well.')
        expect(options()[0].text).toBe('Move all (7)')
    })

    it('"Not now" moves nothing, and is not asked again', async () => {
        const h = await firstSignIn(['Starfall Overture'])
        show(AsyncPrompt, MusicShell)
        await asking()
        selectOption('Not now').click()
        await vi.waitFor(() => expect(testSync.state.firstSignInOffer).toBeNull())
        expect(testSync.state.songs.size).toBe(0)
        expect(toasts()).toEqual([])
        hide()
        show(AsyncPrompt, MusicShell)
        expect(question().deferred).toBeNull()
        expect(h.device.songsById.has('song-1')).toBe(true)
    })

    it('with more songs than room, "Move all" cannot be chosen and says how much room there is', async () => {
        const h = await firstSignIn(['Starfall Overture', 'Moonlit Path', 'Windward Waltz'], 2)
        expect(testSync.state.firstSignInOffer?.allFit).toBe(false)
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(options()[0]).toEqual({text: 'Move all (3)', description: 'Not enough room. Room left in your account: 2', disabled: true})
        expect(selectOption('Move all (3)').disabled).toBe(true)
        // The answer that can be given is the main one, in the accent colour: "Choose songs…".
        expect(selectOption('Choose songs…').style.backgroundColor).toBe('var(--accent)')
        expect(selectOption('Move all (3)').style.backgroundColor).not.toBe('var(--accent)')

        // "Choose songs…" opens the list with as many as fit chosen, newest first.
        selectOption('Choose songs…').click()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
        const boxes = () => [...target.querySelectorAll<HTMLInputElement>('.move-songs input[type="checkbox"]')]
        const row = (name: string) => boxes().find(box => box.closest('label')?.textContent?.includes(name))
        expect(row('Windward Waltz')?.checked).toBe(true)
        expect(row('Moonlit Path')?.checked).toBe(true)
        expect(row('Starfall Overture')?.checked).toBe(false)
        expect(row('Starfall Overture')?.disabled).toBe(true)
        expect(text(target.querySelector('.move-songs-counter') ?? target)).toBe('Chosen: 2 of 2')

        // Closing the list goes back to the question.
        button('Cancel', target.querySelector('.move-songs') ?? target).click()
        await asking()
        expect(testSync.state.firstSignInOffer).not.toBeNull()
        selectOption('Choose songs…').click()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
        row('Moonlit Path')?.click()
        flushSync()
        row('Starfall Overture')?.click()
        flushSync()
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs moved to your account: 2'))
        await h.engine.syncNow()
        expect([...testSync.state.songs.keys()].sort()).toEqual(['song-1', 'song-3'])
        expect(testSync.state.firstSignInOffer).toBeNull()
        expect(target.querySelector('.move-songs')).toBeNull()
    })

    it('"Move all" once the room has shrunk moves nothing, says why, and asks again as things are now', async () => {
        const h = await firstSignIn(['Starfall Overture', 'Moonlit Path', 'Windward Waltz'], 3)
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(options()[0]).toMatchObject({text: 'Move all (3)', disabled: false})
        // Another device saves a song while the person reads the question.
        await savedElsewhere(h)
        selectOption('Move all (3)').click()
        await vi.waitFor(() => expect(toasts()).toContain('Not enough room in your account. Songs to move: 3. Room left: 2.'))
        await vi.waitFor(() => expect(options()[0]).toEqual({text: 'Move all (3)', description: 'Not enough room. Room left in your account: 2', disabled: true}))
        expect([...testSync.state.songs.keys()]).toEqual(['elsewhere'])
        expect(testSync.state.firstSignInOffer).not.toBeNull()
    })

    it('leaves the screen in this tab when another tab answers it, and moves nothing here', async () => {
        const tabs = inMemoryTabs()
        const h = await firstSignIn(['Starfall Overture', 'Moonlit Path'], undefined, tabs.channel())
        const other = h.anotherTab(tabs.channel())
        await other.start()
        show(AsyncPrompt, MusicShell)
        await asking()
        expect(await other.answerFirstSignInOffer([], {account: ANA.id})).toEqual({kind: 'later'})
        await vi.waitFor(() => expect(question().deferred).toBeNull())
        expect(testSync.state.firstSignInOffer).toBeNull()

        // The list, opened from it, closes as well.
        hide()
        songsStore.songs.splice(0, songsStore.songs.length)
        const second = await firstSignIn(['Starfall Overture', 'Moonlit Path'], undefined, tabs.channel())
        const third = second.anotherTab(tabs.channel())
        await third.start()
        show(AsyncPrompt, MusicShell)
        await asking()
        selectOption('Choose songs…').click()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
        await third.answerFirstSignInOffer(['song-1'], {account: ANA.id})
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).toBeNull())
        expect(question().deferred).toBeNull()
        expect(toasts()).toEqual([])
    })

    it('is not made on a device with no songs', async () => {
        await firstSignIn([])
        show(AsyncPrompt, MusicShell)
        expect(testSync.state.firstSignInOffer).toBeNull()
        expect(question().deferred).toBeNull()
    })
})

describe('the list for choosing songs', () => {
    beforeEach(() => show(MoveSongsList))

    const boxes = () => [...target.querySelectorAll<HTMLInputElement>('.move-songs input[type="checkbox"]')]
    const box = (name: string) => {
        const found = boxes().find(candidate => candidate.closest('label')?.textContent?.trim() === name)
        if (found === undefined) throw new Error(`no song "${name}" in: ${text()}`)
        return found
    }
    const counter = () => text(target.querySelector('.move-songs-counter') ?? target)
    const tick = (name: string) => {
        box(name).click()
        flushSync()
    }
    const dialog = () => target.querySelector<HTMLElement>('.move-songs')

    /** The songs the list reads each time it looks: the test changes them as another tab would. */
    let songs: MoveChoice = {songs: [], together: new Map(), room: null}

    function open(room: number | null, together: [string, string[]][] = []) {
        switchOn(signedIn())
        if (songsStore.songs.length === 0) songsStore.songs.push(
            storable('song-1', 'Starfall Overture'),
            storable('song-2', 'Moonlit Path', 'recorded'),
            storable('song-3', 'Windward Waltz', 'composed', 'folder-1'),
            storable('song-4', 'Lantern Rite'),
            storable('chart-1', 'Lantern Chart', 'vsrg'),
        )
        if (folderStore.folders.length === 0) folderStore.folders.push(new Folder('Festival', 'folder-1'))
        songs = {songs: ['chart-1', 'song-4', 'song-3', 'song-2', 'song-1'], together: new Map(together), room}
        const answer = chooseSongs(songs, [], {read: async () => songs, gone: () => false})
        flushSync()
        return answer
    }

    it('shows the folders and songs as the Songs panels do, each with a checkbox, and Move on the right', async () => {
        void open(3)
        const folders = [...target.querySelectorAll('.folder-name')].map(name => name.textContent?.trim())
        expect(folders).toEqual(['Composed', 'Recorded', 'VSRG', 'Festival'])
        expect(boxes()).toHaveLength(5)
        // Named by its title, which the frame ties to it.
        expect(text(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? '') ?? target)).toBe('Move songs to your account')
        // The App's dialog frame: the counter in the footer's line, Cancel and Move on the right.
        const footer = dialog()?.querySelector('.prompt-row-end')
        const buttons = [...(footer?.querySelectorAll('button') ?? [])].map(one => one.textContent?.trim())
        expect(buttons).toEqual(['Cancel', 'Move'])
        expect(footer?.querySelector('.prompt-footer .move-songs-counter')).not.toBeNull()
        expect(dialog()?.getAttribute('role')).toBe('dialog')
        expect(dialog()?.getAttribute('aria-modal')).toBe('true')
    })

    it('counts what is chosen out of the room, and never lets more be chosen', async () => {
        const answer = open(2)
        expect(counter()).toBe('Chosen: 0 of 2')
        expect(button('Move').disabled).toBe(true)
        tick('Starfall Overture')
        expect(counter()).toBe('Chosen: 1 of 2')
        tick('Moonlit Path')
        expect(counter()).toBe('Chosen: 2 of 2')
        for (const name of ['Windward Waltz', 'Lantern Rite', 'Lantern Chart']) expect(box(name).disabled, name).toBe(true)
        // A press on one that does not fit chooses nothing.
        box('Lantern Rite').dispatchEvent(new Event('change', {bubbles: true}))
        flushSync()
        expect(counter()).toBe('Chosen: 2 of 2')
        tick('Starfall Overture')
        expect(box('Windward Waltz').disabled).toBe(false)
        tick('Windward Waltz')
        button('Move').click()
        expect((await answer)?.sort()).toEqual(['song-2', 'song-3'])
        flushSync()
        expect(dialog()).toBeNull()
    })

    it('a chart takes its song with it, and counts it', async () => {
        void open(2, [['chart-1', ['song-4']]])
        tick('Lantern Chart')
        expect(box('Lantern Rite').checked).toBe(true)
        expect(counter()).toBe('Chosen: 2 of 2')
        // Without its song, the chart cannot move either.
        tick('Lantern Rite')
        expect(box('Lantern Chart').checked).toBe(false)
        expect(counter()).toBe('Chosen: 0 of 2')
        tick('Starfall Overture')
        expect(box('Lantern Chart').disabled).toBe(true)
    })

    it('with no room, nothing can be chosen and it says why', async () => {
        void open(0)
        switchOn(signedIn({allowance: {allowed: 50, used: 50}}))
        flushSync()
        expect(boxes().every(one => one.disabled)).toBe(true)
        expect(counter()).toBe('Chosen: 0 of 0')
        expect(text()).toContain('Your account is full (50 of 50). Move or delete a song to make room.')
    })

    it('before the account is counted, any number can be chosen', async () => {
        void open(null)
        for (const name of ['Starfall Overture', 'Moonlit Path', 'Windward Waltz', 'Lantern Rite', 'Lantern Chart']) tick(name)
        expect(counter()).toBe('Chosen: 5')
    })

    it('follows the songs while open: a song deleted meanwhile leaves it and is not sent', async () => {
        const answer = open(3)
        tick('Starfall Overture')
        tick('Moonlit Path')
        expect(counter()).toBe('Chosen: 2 of 3')
        // Deleted in another tab: the songs change, and the list reads them again.
        songs = {...songs, songs: songs.songs.filter(id => id !== 'song-1')}
        songsStore.songs.splice(songsStore.songs.findIndex(song => song.id === 'song-1'), 1)
        await vi.waitFor(() => expect(counter()).toBe('Chosen: 1 of 3'))
        expect(text(dialog() ?? target)).not.toContain('Starfall Overture')
        button('Move').click()
        expect(await answer).toEqual(['song-2'])
    })

    it('follows the room while open: the counter and the rows say less room, and Move waits for fewer songs', async () => {
        const answer = open(3)
        tick('Starfall Overture')
        tick('Moonlit Path')
        tick('Lantern Rite')
        expect(counter()).toBe('Chosen: 3 of 3')
        // Another device saved a song: sync's state changes, and the list reads the room again.
        songs = {...songs, room: 2}
        testSync.state = signedIn({allowance: {allowed: 50, used: 48}})
        await vi.waitFor(() => expect(counter()).toBe('Chosen: 3 of 2'))
        expect(text(dialog() ?? target)).toContain('Your account has less room now than the songs chosen need. Choose fewer songs.')
        expect(button('Move').disabled).toBe(true)
        expect(box('Windward Waltz').disabled).toBe(true)
        tick('Lantern Rite')
        expect(counter()).toBe('Chosen: 2 of 2')
        expect(text(dialog() ?? target)).not.toContain('less room now')
        // The room shrinks once more just as Move is pressed: what is sent is read again first.
        songs = {...songs, room: 1}
        button('Move').click()
        await vi.waitFor(() => expect(counter()).toBe('Chosen: 2 of 1'))
        expect(watch(answer).settled).toBe(false)
        tick('Moonlit Path')
        button('Move').click()
        expect(await answer).toEqual(['song-1'])
    })

    it('Cancel and Escape close it, answering nothing', async () => {
        const cancelled = open(2)
        button('Cancel').click()
        expect(await cancelled).toBeNull()
        const escaped = open(2)
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
        expect(await escaped).toBeNull()
        flushSync()
        expect(dialog()).toBeNull()
    })

    it('keeps the App\'s keys from the Player or the Composer behind it', async () => {
        const heard = vi.fn()
        document.addEventListener('keydown', heard)
        try {
            const answer = open(2)
            // A note's key aimed at the page, and one pressed inside the list.
            document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'q', bubbles: true}))
            boxes()[0]?.dispatchEvent(new KeyboardEvent('keydown', {key: 'q', bubbles: true}))
            expect(heard).not.toHaveBeenCalled()
            button('Cancel').click()
            expect(await answer).toBeNull()
        } finally {
            document.removeEventListener('keydown', heard)
        }
    })

    it('is modal: Tab stays in it, focus goes back as it closes, and Escape closes only the topmost', async () => {
        show(AsyncPrompt)
        const opener = document.createElement('button')
        opener.textContent = 'Move songs to your account'
        document.body.append(opener)
        try {
            opener.focus()
            const answer = open(2)
            expect(document.activeElement).toBe(dialog())
            const tab = (shiftKey = false) => {
                const event = new KeyboardEvent('keydown', {key: 'Tab', shiftKey, bubbles: true, cancelable: true})
                ;(document.activeElement ?? document.body).dispatchEvent(event)
                return event.defaultPrevented
            }
            // From the dialog itself, Tab goes to its first stop; from the last, back to the first.
            expect(tab()).toBe(true)
            const first = document.activeElement
            expect(dialog()?.contains(first ?? null)).toBe(true)
            button('Move', dialog() ?? target)
            const stops = [...(dialog()?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])]
            stops.at(-1)?.focus()
            expect(tab()).toBe(true)
            expect(document.activeElement).toBe(first)
            expect(tab(true)).toBe(true)
            expect(document.activeElement).toBe(stops.at(-1))
            // Focus that reaches the App behind it comes back.
            opener.focus()
            expect(document.activeElement).toBe(dialog())

            // A question over the list takes Escape; the list stays.
            const asked = asyncPromptStore.confirm('Delete the folder?')
            flushSync()
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
            expect(await asked).toBeNull()
            flushSync()
            expect(dialog()).not.toBeNull()
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
            expect(await answer).toBeNull()
            flushSync()
            expect(dialog()).toBeNull()
            expect(document.activeElement).toBe(opener)
        } finally {
            opener.remove()
        }
    })

    it('"Select all" chooses every song, and "None" none', () => {
        void open(null)
        expect(button('None').disabled).toBe(true)
        button('Select all').click()
        flushSync()
        expect(counter()).toBe('Chosen: 5')
        expect(boxes().every(one => one.checked)).toBe(true)
        expect(button('Select all').disabled).toBe(true)
        button('None').click()
        flushSync()
        expect(counter()).toBe('Chosen: 0')
        expect(boxes().some(one => one.checked)).toBe(false)
    })

    it('with less room than songs, "Select as many as fit" keeps those chosen and adds the others from the top while they fit', () => {
        void open(3, [['chart-1', ['song-4']]])
        expect([...target.querySelectorAll('.move-songs button')].map(one => one.textContent?.trim())).not.toContain('Select all')
        tick('Moonlit Path')
        button('Select as many as fit').click()
        flushSync()
        // Listed folder by folder, newest first: Lantern Rite and Starfall Overture are the first two
        // in Composed; the chart would need its song and a third place, which is gone.
        expect(counter()).toBe('Chosen: 3 of 3')
        expect(boxes().filter(one => one.checked).map(one => one.closest('label')?.textContent?.trim()).sort()).toEqual(['Lantern Rite', 'Moonlit Path', 'Starfall Overture'])
        expect(button('Select as many as fit').disabled).toBe(true)
        button('None').click()
        flushSync()
        expect(counter()).toBe('Chosen: 0 of 3')
    })

    it('chooses as many of those preselected as fit, in order', () => {
        const songs = {songs: ['a', 'b', 'c', 'chart'], together: new Map([['chart', ['c']]]), room: 2}
        expect([...firstChosen(songs, ['chart', 'a', 'b'])]).toEqual(['chart', 'c'])
        expect([...firstChosen(songs, ['a', 'chart', 'b'])]).toEqual(['a', 'b'])
        expect(chooseOne(new Set(['a', 'b']), 'c', songs)).toBeNull()
        expect([...unchooseOne(new Set(['chart', 'c']), 'c', songs)]).toEqual([])
    })
})

describe('"Move songs to your account" on the account page', () => {
    const moveButton = () => target.querySelector<HTMLButtonElement>('.move-songs-button')
    const counter = () => text(target.querySelector('.move-songs-counter') ?? target)
    const boxes = () => [...target.querySelectorAll<HTMLInputElement>('.move-songs input')]
    const row = (name: string) => {
        const found = boxes().find(box => box.closest('label')?.textContent?.includes(name))
        if (found === undefined) throw new Error(`no song "${name}" in: ${text()}`)
        return found
    }
    const tick = (name: string) => {
        row(name).click()
        flushSync()
    }

    async function openList() {
        show(AccountPage, MoveSongsList)
        await vi.waitFor(() => expect(moveButton()).not.toBeNull())
        moveButton()?.click()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
    }

    it('opens the list with none chosen, and moves the songs chosen', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await onDevice(harness, 'song-2', 'Moonlit Path')
        show(AccountPage, MoveSongsList)
        await vi.waitFor(() => expect(moveButton()).not.toBeNull())
        expect(moveButton()?.textContent?.trim()).toBe('Move songs to your account')
        // Beside the line that counts the songs only on this device.
        expect(text(moveButton()?.closest('.account-line') ?? target)).toContain('Songs only on this device: 2')
        moveButton()?.click()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
        expect(boxes().every(box => !box.checked)).toBe(true)
        expect(counter()).toBe('Chosen: 0 of 100')
        expect(moveButton()?.disabled).toBe(true)
        boxes()[0]?.click()
        flushSync()
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs moved to your account: 1'))
        expect(testSync.state.songs.get('song-2')?.status).toBe('up-to-date')
        expect(harness.standIn.song('song-2')?.state).toBe('synced')
    })

    it('follows the Allowance while open: room taken by another device shows, and never more is moved', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(2)})
        const h = harness
        await h.engine.syncNow()
        await onDevice(h, 'song-1', 'Starfall Overture')
        await onDevice(h, 'song-2', 'Moonlit Path')
        await onDevice(h, 'song-3', 'Windward Waltz')
        await openList()
        tick('Starfall Overture')
        tick('Moonlit Path')
        expect(counter()).toBe('Chosen: 2 of 2')
        await savedElsewhere(h)
        await vi.waitFor(() => expect(counter()).toBe('Chosen: 2 of 1'))
        expect(text()).toContain('Your account has less room now than the songs chosen need. Choose fewer songs.')
        expect(button('Move').disabled).toBe(true)
        expect(row('Windward Waltz').disabled).toBe(true)
        tick('Starfall Overture')
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs moved to your account: 1'))
        expect(h.standIn.song('song-2')?.state).toBe('synced')
        expect(h.standIn.song('song-1')).toBeNull()
        expect(h.standIn.allowance()).toEqual({allowed: 2, used: 2})
    })

    it('a song deleted in another tab while the list is open leaves it, and is not sent', async () => {
        const tabs = inMemoryTabs()
        harness = await startHarness({tabs: tabs.channel()})
        const h = harness
        const other = h.anotherTab(tabs.channel())
        await other.start()
        await onDevice(h, 'song-1', 'Starfall Overture')
        await onDevice(h, 'song-2', 'Moonlit Path')
        await openList()
        tick('Starfall Overture')
        tick('Moonlit Path')
        expect(counter()).toBe('Chosen: 2 of 100')
        await h.device.removeSong('song-1')
        await other.songRemoved('song-1')
        await vi.waitFor(() => expect(counter()).toBe('Chosen: 1 of 100'))
        expect(text(target.querySelector('.move-songs') ?? target)).not.toContain('Starfall Overture')
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs moved to your account: 1'))
        expect(h.standIn.song('song-1')).toBeNull()
    })

    it('opens one list at a time, from the first press', async () => {
        harness = await startHarness()
        const h = harness
        await onDevice(h, 'song-1', 'Starfall Overture')
        show(AccountPage, MoveSongsList)
        await vi.waitFor(() => expect(moveButton()).not.toBeNull())
        const real = h.engine.songsToMove.bind(h.engine)
        let release = () => {}
        const read = vi.spyOn(h.engine, 'songsToMove').mockImplementationOnce(() => new Promise(resolve => { release = () => void real().then(resolve) }))
        moveButton()?.click()
        moveButton()?.click()
        expect(read).toHaveBeenCalledTimes(1)
        release()
        await vi.waitFor(() => expect(target.querySelector('.move-songs')).not.toBeNull())
        expect(target.querySelectorAll('.move-songs')).toHaveLength(1)
    })

    it('says how many moved, how many wait and how many could not be moved, in one message', async () => {
        harness = await startHarness()
        const h = harness
        for (const [id, name] of [['song-1', 'One'], ['song-2', 'Two'], ['song-3', 'Three'], ['song-4', 'Four']]) await onDevice(h, id, name)
        vi.spyOn(h.engine, 'moveToAccount').mockResolvedValue({
            kind: 'moved',
            songs: ['song-1', 'song-2', 'song-3', 'song-4'],
            done: ['song-1'],
            waiting: ['song-2', 'song-3'],
            refused: [{id: 'song-4', refusal: {code: 'FILE_TOO_LARGE', edit: 1}}],
        })
        const error = vi.spyOn(logger, 'error')
        await openList()
        for (const name of ['One', 'Two', 'Three', 'Four']) tick(name)
        button('Move').click()
        const said = 'Songs moved to your account: 1\nSongs waiting to be saved to your account: 2\nSongs that could not be moved, kept on this device: 1'
        await vi.waitFor(() => expect(toasts()).toContain(said))
        expect(error).toHaveBeenCalledWith(said, 8000)

        // Only what is not none is said.
        hide()
        vi.spyOn(h.engine, 'moveToAccount').mockResolvedValue({kind: 'moved', songs: ['song-1', 'song-2'], done: [], waiting: ['song-1', 'song-2'], refused: []})
        await openList()
        tick('One')
        tick('Two')
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Songs waiting to be saved to your account: 2'))
    })

    it('an error on the way says that the songs were not moved', async () => {
        harness = await startHarness()
        const h = harness
        await onDevice(h, 'song-1', 'Starfall Overture')
        vi.spyOn(h.engine, 'moveToAccount').mockRejectedValue(new Error('the database is gone'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await openList()
        tick('Starfall Overture')
        button('Move').click()
        await vi.waitFor(() => expect(toasts()).toContain('Something went wrong, and the songs were not moved. Try again.'))
        expect(moveList.busy).toBe(false)
        expect(moveButton()?.disabled).toBe(false)
    })

    it('is not there while no song is only on this device', async () => {
        harness = await startHarness()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Songs in your account'))
        // A count of none is not said, and nothing offers to move what is not there.
        expect(text()).not.toContain('Songs only on this device')
        expect(moveButton()).toBeNull()
    })

    it('a chart and its song count together on the account page too', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(1)})
        await harness.engine.syncNow()
        await onDevice(harness, 'song-1', 'Moonlit Path')
        const chart = new VsrgSong('Moonlit Chart')
        chart.audioSongId = 'song-1'
        await harness.device.writeSong({...chart.serialize(), id: 'chart-1', folderId: null})
        songsStore.songs.push(storable('chart-1', 'Moonlit Chart', 'vsrg'))
        await openList()
        expect(row('Moonlit Chart').disabled).toBe(true)
    })
})
