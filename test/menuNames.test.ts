import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {accessibleName} from './accessibleName'

// The App's floating "⋯" menus, as a screen reader names them: a row by the words it shows, the list
// in a row that shows only an icon and a list by its name in the person's language (the row itself
// is no control there, so Tab stops once, on the list), and the menu's toggle by what its tooltip
// says ("More options"), with whether it is open as aria-expanded. Never the English "Floating
// Dropdown Button", "Open" or "Close" in the place of what the row says.

vi.mock('$core/Services/SongService', () => ({songService: {getOneSerializedFromStorable: vi.fn()}}))
vi.mock('$stores/SongsStore.svelte', () => ({songsStore: {addSong: vi.fn(), addSongToFolder: vi.fn()}}))

import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import SongFolder from '../src/lib/components/SongFolder.svelte'
import PitchSelect from '../src/lib/components/inputs/PitchSelect.svelte'
import InstrumentSelect from '../src/lib/components/inputs/InstrumentSelect.svelte'
import HelpTooltip from '../src/lib/components/utility/HelpTooltip.svelte'
import {Folder} from '../src/lib/core/Folder'
import {INSTRUMENTS} from './imports'
import IconPiano from '~icons/material-symbols/piano'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
})

function toggle(): HTMLButtonElement {
    const found = target.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')
    if (found === null) throw new Error('no menu toggle')
    return found
}

/** The names of the open menu's controls, in the order Tab reaches them. */
function controlNames(): string[] {
    return [...target.querySelectorAll('.floating-dropdown-children :is(button, select)')].map(accessibleName)
}

/** The list inside a row that holds only an icon and the list: named, and inside no button. */
function listRow(name: string): void {
    const list = target.querySelector('.floating-dropdown-children [role="combobox"]')
    if (list === null) throw new Error('no list')
    expect(accessibleName(list)).toBe(name)
    expect(list.parentElement?.closest('button')).toBeNull()
    expect(list.parentElement?.getAttribute('aria-label')).toBeNull()
    expect(list.parentElement?.getAttribute('role')).toBeNull()
}

describe("the rows of the App's own menus", () => {
    it("a song's row in the Composer: the toggle, the rows with words and the row of the folder's list", () => {
        mounted = mount(ComposerSongRow, {
            target,
            props: {
                data: {id: 'song-1', name: 'Focus song', type: 'composed', folderId: null},
                folders: [],
                currentSongId: null,
                functions: {removeSong: vi.fn(), renameSong: vi.fn(), toggleMenu: vi.fn(), loadSong: vi.fn(), downloadSong: vi.fn()},
            },
        })
        flushSync()
        expect(accessibleName(toggle())).toBe('More options')
        expect(toggle().getAttribute('aria-expanded')).toBe('false')
        toggle().click()
        flushSync()
        // Open, it keeps its name and says that it is open.
        expect(accessibleName(toggle())).toBe('More options')
        expect(toggle().getAttribute('aria-expanded')).toBe('true')
        expect(controlNames()).toEqual(['Rename', 'Folder', 'Edit song', 'Download', 'Download MIDI', 'Export as audio', 'Clone song', 'Delete'])
        listRow('Folder')
        expect(target.querySelector('[aria-label="Floating Dropdown Button"]')).toBeNull()
    })

    it("a folder: a toggle with no tooltip is named all the same, and the row of the order's list", () => {
        mounted = mount(SongFolder, {target, props: {data: new Folder('Ballads'), backgroundColor: 'black', headerColor: 'black', color: 'white'}})
        flushSync()
        expect(accessibleName(toggle())).toBe('More options')
        toggle().click()
        flushSync()
        expect(controlNames()).toEqual(['Rename', 'Sort songs', 'Download', 'Delete'])
        listRow('Sort songs')
    })

    it("the Zen Keyboard's pickers, round selects that show only an icon or the pitch, and the help's \"?\" are named in the person's language", () => {
        /** The round select's trigger, the one control it draws until it is opened. */
        const picker = () => {
            const found = target.querySelector('button[role="combobox"]')
            if (found === null) throw new Error('no picker')
            return found
        }
        mounted = mount(PitchSelect, {
            target,
            props: {selected: 'C', label: 'Pitch', variant: 'round', surface: 'zen-keyboard.pitch', onChange: vi.fn()},
        })
        flushSync()
        expect(accessibleName(picker())).toBe('Pitch')
        unmount(mounted)
        mounted = mount(InstrumentSelect, {
            target,
            props: {
                selected: INSTRUMENTS[0],
                label: 'Instrument',
                glyph: IconPiano,
                variant: 'round',
                surface: 'zen-keyboard.instrument',
                onChange: vi.fn(),
            },
        })
        flushSync()
        expect(accessibleName(picker())).toBe('Instrument')
        unmount(mounted)
        mounted = mount(HelpTooltip, {target, props: {children: createRawSnippet(() => ({render: () => '<span>How it works</span>'}))}})
        flushSync()
        expect(target.querySelector('.help-tooltip-button')?.getAttribute('aria-label')).toBe('Help')
    })
})
