// @vitest-environment node
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {render} from 'svelte/server'
import {describe, expect, it, vi} from 'vite-plus/test'

// Home as it is prerendered, for newcomers and everyone else alike: with the whole welcome in it,
// which stays hidden unless <html> is marked as a first visit (src/lib/components/shell/firstVisit.ts).

vi.mock('$app/env', () => ({browser: false, dev: false, building: true}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))

import HomeContent from '../src/lib/components/shell/HomeContent.svelte'
import {FIRST_VISIT_MARK} from '../src/lib/components/shell/firstVisit'

describe('Home, as the server gives it', () => {
    it('holds the whole welcome, not yet decided for whom', () => {
        const {body} = render(HomeContent, {props: {alwaysShowTitle: true}})
        const welcome = /<section class="([^"]*\bhome-welcome\b[^"]*)">([\s\S]*?)<\/section>/.exec(body)
        expect(welcome?.[1].split(' ')).toContain('home-welcome-undecided')
        // The three lines and the button, none of them left for the App to add.
        expect(welcome?.[2].match(/<li\b/g)).toHaveLength(3)
        expect(welcome?.[2]).toContain('home-welcome-button')
    })

    it('hides it while <html> has no mark', () => {
        const source = readFileSync(join(__dirname, '..', 'src/lib/components/shell/HomeContent.svelte'), 'utf8')
        expect(source).toMatch(new RegExp(
            `:global\\(html:not\\(\\[${FIRST_VISIT_MARK}\\]\\)\\) \\.home-welcome-undecided \\{\\s*display: none;`))
    })
})
