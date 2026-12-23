import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Home's welcome is in the page before the App starts, hidden, and app.html's script marks a first
// visit before the first paint, which shows it: nothing on Home moves once the App has started
// (src/lib/components/shell/firstVisit.ts). What the server gives is in homeFirstVisitServer.test.ts.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import HomeContent from '../src/lib/components/shell/HomeContent.svelte'
import {FIRST_VISIT_MARK, firstVisitKeys, isFirstVisit} from '../src/lib/components/shell/firstVisit'
import {APP_NAME} from '$core/legacyConfig'

const root = document.documentElement
const keys = firstVisitKeys(APP_NAME)
let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

/** app.html's script that marks a first visit, with the App's name put in as the server does. */
function markFirstVisit() {
    const html = readFileSync(join(__dirname, '..', 'src', 'app.html'), 'utf8')
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, script]) => script)
    const found = scripts.filter((script) => script.includes('%app.name%'))
    expect(found).toHaveLength(1)
    new Function(found[0].replace('%app.name%', APP_NAME))()
}

beforeEach(() => {
    window.matchMedia = (query: string) => Object.assign(new EventTarget(),
        {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    localStorage.clear()
    root.removeAttribute(FIRST_VISIT_MARK)
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(async () => {
    if (mounted !== null) await unmount(mounted)
    mounted = null
    target.remove()
    vi.restoreAllMocks()
})

describe('the mark app.html sets before the first paint', () => {
    it('is set for exactly those Home gives its welcome', () => {
        for (const stored of [{}, {[keys.visited]: 'true'}, {[keys.notice]: 'true'}, {[keys.visited]: 'false'}]) {
            localStorage.clear()
            root.removeAttribute(FIRST_VISIT_MARK)
            for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value)
            markFirstVisit()
            expect(root.hasAttribute(FIRST_VISIT_MARK)).toBe(isFirstVisit(localStorage, APP_NAME))
        }
        localStorage.clear()
        expect(isFirstVisit(localStorage, APP_NAME)).toBe(true)
        localStorage.setItem(keys.visited, 'true')
        expect(isFirstVisit(localStorage, APP_NAME)).toBe(false)
    })

    it('stops nothing where the browser refuses its storage', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {throw new Error('refused')})
        expect(markFirstVisit).not.toThrow()
        expect(root.hasAttribute(FIRST_VISIT_MARK)).toBe(false)
    })
})

describe('Home once the App has started', () => {
    it('shows a newcomer the welcome whether marked or not, and takes the mark away at Continue', () => {
        markFirstVisit()
        mounted = mount(HomeContent, {target, props: {}})
        flushSync()
        const welcome = target.querySelector('.home-welcome')
        expect(welcome).not.toBeNull()
        expect(welcome?.classList.contains('home-welcome-undecided')).toBe(false)
        target.querySelector<HTMLButtonElement>('.home-welcome-button')?.click()
        flushSync()
        expect(target.querySelector('.home-welcome')).toBeNull()
        expect(root.hasAttribute(FIRST_VISIT_MARK)).toBe(false)
    })
})
