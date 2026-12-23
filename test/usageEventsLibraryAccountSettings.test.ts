import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The usage events ($lib/telemetry/catalog, ADR-0022) of the Song Library, accounts and sync, the
// Selection, the settings, themes and keybinds, and the App's start, where emitting them takes
// more than a call: what counts, what does not, and what each detail and number holds.

const mocks = vi.hoisted(() => ({emit: vi.fn()}))
vi.mock('$lib/telemetry', async (importOriginal) => ({
    ...(await importOriginal<typeof import('$lib/telemetry')>()),
    emit: mocks.emit,
}))

import {countFilterChange, filterChanges, SearchCount} from '../src/lib/music/library/libraryEvents'
import {EMPTY_VIEW} from '../src/lib/music/library/view'
import {changedSettings, SETTING_QUIET_MS, SettingChanges, settingWord} from '../src/lib/core/Services/settingChanges'
import {settingsService} from '../src/lib/core/Services/SettingsService'
import {keyBinds, keybindWord} from '../src/lib/stores/KeybindsStore.svelte'
import {themeStore, themeWord} from '../src/lib/stores/ThemeStore.svelte'
import {countSignInReturn} from '../src/lib/music/signInReturn'
import {SongSelection} from '../src/lib/components/songSelection.svelte'
import {appStartKind, followRestores} from '../src/lib/appStart'
import {AccountStore} from '../src/lib/stores/AccountStore.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SyncEngine, type SyncClock, type SyncState} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {inTabLock} from '../src/lib/sync/tabs'
import {game as currentGame} from '$game'
import {APP_NAME} from '$core/legacyConfig'

const emitted = () => mocks.emit.mock.calls.map(([name, extra]) => (extra === undefined ? [name] : [name, extra]))

beforeEach(() => {
    mocks.emit.mockClear()
    localStorage.clear()
})

describe('the Song Library', () => {
    it('names each group of the order and filters a change touched, the search not', () => {
        expect(filterChanges(EMPTY_VIEW, {...EMPTY_VIEW, search: 'lyre'})).toEqual([])
        expect(filterChanges(EMPTY_VIEW, {...EMPTY_VIEW, order: 'newest', kinds: ['composed']})).toEqual(['order', 'kinds'])
        expect(filterChanges({...EMPTY_VIEW, complexity: [1, 4]}, {...EMPTY_VIEW, complexity: [4, 1]})).toEqual([])
        expect(filterChanges({...EMPTY_VIEW, allGames: true, madeFrom: 'x', instruments: ['Lyre']}, EMPTY_VIEW))
            .toEqual(['games', 'instruments', 'made-from'])
    })

    it('counts a change of the filters as one event per group, none for nothing changed', () => {
        countFilterChange(EMPTY_VIEW, {...EMPTY_VIEW, lengths: ['under-1-min'], categories: ['anime']})
        countFilterChange(EMPTY_VIEW, EMPTY_VIEW)
        expect(emitted()).toEqual([
            ['library.filter.changed', {detail: 'lengths'}],
            ['library.filter.changed', {detail: 'categories'}],
        ])
    })

    it('counts a search once per new text, with how many songs it found and never the text', () => {
        const searches = new SearchCount()
        searches.answered('', 20)
        searches.answered('moon', 3)
        searches.answered('moon', 3) // a "Try again", a filter changed under it
        searches.answered('moon light', 0)
        searches.answered('', 20)
        searches.answered('moon', 4) // searched again after the search was cleared
        expect(emitted()).toEqual([
            ['library.search', {value: 3}],
            ['library.search', {value: 0}],
            ['library.search', {value: 4}],
        ])
    })
})

describe('setting.changed', () => {
    const checkbox = (value: boolean, songSetting = false) => ({type: 'checkbox', value, songSetting})
    const slider = (value: number) => ({type: 'slider', value, songSetting: false})

    it('names a setting as its page and key lower-cased, nothing for a key that is no word', () => {
        expect(settingWord('player', 'caveMode')).toBe('player.cavemode')
        expect(settingWord('vsrg-composer', 'layer1')).toBe('vsrg-composer.layer1')
        expect(settingWord('player', 'not a word')).toBeUndefined()
    })

    it('finds the settings that changed, a checkbox with its new state, a song\'s own and new ones left out', () => {
        const before = {caveMode: checkbox(false), volume: slider(50), bpm: {type: 'number', value: 220, songSetting: true}}
        const after = {
            caveMode: checkbox(true),
            volume: slider(50),
            bpm: {type: 'number', value: 120, songSetting: true},
            brandNew: checkbox(true),
        }
        expect(changedSettings(before, after)).toEqual([{key: 'caveMode', value: 1}])
        expect(changedSettings(before, {...before, volume: slider(80)})).toEqual([{key: 'volume'}])
        expect(changedSettings(null, after)).toEqual([])
    })

    it('counts a burst of changes of one setting once: a slider\'s drag is one change', () => {
        let now = 0
        const changes = new SettingChanges(() => now)
        for (let step = 0; step < 10; step++) {
            changes.written('player', {volume: slider(step)}, {volume: slider(step + 1)})
            now += 100
        }
        now += SETTING_QUIET_MS
        changes.written('player', {volume: slider(11)}, {volume: slider(12)})
        expect(emitted()).toEqual([
            ['setting.changed', {detail: 'player.volume'}],
            ['setting.changed', {detail: 'player.volume'}],
        ])
    })

    it('counts what the page writes, never what a load reconciled and wrote back', () => {
        const stored = settingsService.getZenKeyboardSettings()
        // An old blob, written back reconciled as it is read: not the person's change.
        localStorage.setItem(`${APP_NAME}_ZenKeyboard_Settings`, JSON.stringify({other: {settingVersion: 'old'}, data: stored}))
        settingsService.getZenKeyboardSettings()
        expect(JSON.parse(localStorage.getItem(`${APP_NAME}_ZenKeyboard_Settings`)!).other.settingVersion).not.toBe('old')
        expect(emitted()).toEqual([])
        const key = Object.keys(stored).find(name => (stored as Record<string, {type: string}>)[name].type === 'checkbox')
        expect(key).toBeDefined()
        const setting = (stored as Record<string, {value: boolean}>)[key!]
        settingsService.updateZenKeyboardSettings({...stored, [key!]: {...setting, value: !setting.value}})
        expect(emitted()).toEqual([
            ['setting.changed', {detail: `zen-keyboard.${key!.toLowerCase()}`, value: setting.value ? 0 : 1}],
        ])
    })

    it('counts a first change against the defaults when nothing was stored', () => {
        const defaults = settingsService.getDefaultPlayerSettings()
        expect(localStorage.getItem(`${APP_NAME}_Player_Settings`)).toBeNull()
        const {noteAnimation} = defaults
        settingsService.updatePlayerSettings({...defaults, noteAnimation: {...noteAnimation, value: !noteAnimation.value}})
        expect(emitted()).toEqual([['setting.changed', {detail: 'player.noteanimation', value: noteAnimation.value ? 0 : 1}]])
    })
})

describe('keybind.changed', () => {
    it('names a shortcut by its page and name, a note by its page alone', () => {
        expect(keybindWord('composer', 'toggle_play')).toBe('composer.toggle_play')
        expect(keybindWord('keyboard', 'C4')).toBe('keyboard')
        expect(keybindWord('player', 'no word')).toBe('player')
    })

    it('counts a key bound by the person, not one refused, and not the rebinds a load restores', () => {
        const before = keyBinds.getKeyOfShortcut('composer', 'toggle_play')
        expect(before).toBeDefined()
        keyBinds.setShortcut('composer', before!, 'KeyP')
        expect(emitted()).toEqual([['keybind.changed', {detail: 'composer.toggle_play'}]])
        // KeyA is another shortcut's: nothing moves, nothing is counted.
        mocks.emit.mockClear()
        expect(keyBinds.setShortcut('composer', 'KeyP', 'KeyA')).toBeDefined()
        expect(emitted()).toEqual([])
        // What was saved is restored on load, with no event.
        keyBinds.load()
        expect(emitted()).toEqual([])
        keyBinds.setShortcut('composer', 'KeyP', before!)
    })

    it('counts a rhythm game lane by its key count', () => {
        const lanes = [...keyBinds.getVsrgKeybinds(4)]
        keyBinds.setVsrgKeybind(4, 0, 'Q')
        keyBinds.setVsrgKeybind(4, 0, lanes[0])
        expect(emitted()).toEqual([
            ['keybind.changed', {detail: 'vsrg-k4'}],
            ['keybind.changed', {detail: 'vsrg-k4'}],
        ])
    })
})

describe('theme.changed', () => {
    const builtIn = [{id: 'Classic'}, {id: 'Snowy Night'}]

    it('names the first theme default, another built-in by its id, and the person\'s own custom', () => {
        expect(themeWord(null, builtIn)).toBe('default')
        expect(themeWord('', builtIn)).toBe('default')
        expect(themeWord('Snowy Night', builtIn)).toBe('snowy-night')
        expect(themeWord('Classic', builtIn)).toBe('classic')
        expect(themeWord('abc123', builtIn)).toBe('custom')
    })

    it('counts the theme in use only when it becomes another', () => {
        themeStore.setCurrentThemeId('my-theme-id')
        themeStore.setCurrentThemeId('my-theme-id') // a colour saved: the same theme
        themeStore.setCurrentThemeId(null)
        expect(emitted()).toEqual([
            ['theme.changed', {detail: 'custom'}],
            ['theme.changed', {detail: 'default'}],
        ])
    })
})

describe('signing in', () => {
    it('counts the return of a sign-in: finished, first or not, or failed with its reason', () => {
        countSignInReturn({kind: 'signed-in'})
        countSignInReturn({kind: 'signed-in', first: true})
        countSignInReturn({kind: 'failed', reason: 'cancelled'})
        countSignInReturn({kind: 'failed', reason: 'rate_limited', retryAfterSeconds: 30})
        countSignInReturn({kind: 'refused', reason: 'suspended'})
        expect(emitted()).toEqual([
            ['account.sign-in.finished'],
            ['account.sign-in.finished', {value: 1}],
            ['account.sign-in.failed', {detail: 'cancelled'}],
            ['account.sign-in.failed', {detail: 'rate_limited'}],
            ['account.sign-in.failed', {detail: 'suspended'}],
        ])
    })

    async function signedInStore(signedIn: boolean) {
        const clock: SyncClock = {now: () => Date.UTC(2026, 11, 1, 12), after: () => () => {}}
        const standIn = musicAppStandIn({clock, game: currentGame.id === 'sky' ? 'sky' : 'genshin'})
        if (signedIn) standIn.signInAs({id: 'profile-ana-00000001', displayName: 'Ana'})
        const engine = new SyncEngine({service: standIn.service, memory: inMemorySyncMemory(), device: inMemoryDevice(), lock: inTabLock(), clock})
        const sync: {state: SyncState, engine: SyncEngine} = {state: engine.state, engine}
        engine.subscribe(state => { sync.state = state })
        const store = new AccountStore(sync, () => {})
        store.start(standIn.service, null)
        await engine.start()
        return store
    }

    it('counts a sign-in that leaves for the accounts site, and one that could not start', async () => {
        const store = await signedInStore(false)
        expect(await store.signIn('https://app.example/player')).toBeNull()
        store.stop()
        expect(await store.signIn('https://app.example/player')).toEqual({code: 'NO_ANSWER'})
        expect(emitted()).toEqual([
            ['account.sign-in.started'],
            ['account.sign-in.failed', {detail: 'no_answer', value: 1}],
        ])
    })

    it('counts a sign-out that ends signed out', async () => {
        const store = await signedInStore(true)
        expect((await store.signOut()).kind).toBe('signed-out')
        expect(emitted()).toEqual([['account.signed-out', {detail: 'direct'}]])
    })
})

describe('selection.started', () => {
    it('counts each Selection opened with how it was', () => {
        const selection = new SongSelection()
        selection.start(['a'], 'long-press')
        selection.start(['a', 'b'], 'folder')
        expect(emitted()).toEqual([
            ['selection.started', {detail: 'long-press'}],
            ['selection.started', {detail: 'folder'}],
        ])
    })
})

describe('app.started', () => {
    afterEach(() => vi.restoreAllMocks())

    it('is warm when a service worker serves the page, cold otherwise', () => {
        expect(appStartKind({controller: {} as ServiceWorker})).toBe('warm')
        expect(appStartKind({controller: null})).toBe('cold')
        expect(appStartKind(undefined)).toBe('cold')
    })

    it('counts a page brought back from the back-forward cache as a warm start, until stopped', () => {
        const target = new EventTarget() as unknown as Window
        const stop = followRestores(target)
        const show = (persisted: boolean) => {
            const event = new Event('pageshow') as PageTransitionEvent
            Object.defineProperty(event, 'persisted', {value: persisted})
            target.dispatchEvent(event)
        }
        show(false)
        show(true)
        stop()
        show(true)
        expect(emitted()).toEqual([['app.started', {detail: 'warm'}]])
    })
})
