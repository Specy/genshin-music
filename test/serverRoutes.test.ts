import {readdirSync, readFileSync} from 'node:fs'
import {join, relative, sep} from 'node:path'
import {describe, expect, it} from 'vitest'
import {musicPagesBuilt} from '../src/params/account'
import {match as libraryMatch} from '../src/params/library'

// Every page is prerendered and served as a static asset, save the Song Library's three pages, which
// the Worker renders on the server (wrangler.jsonc). Those three are under [library=library], which
// matches nothing in a build with no music service: such a build renders nothing on the server, and
// its Worker answers only addresses that match no asset, with the App's "page not found".

const ROUTES = join(__dirname, '..', 'src', 'routes')

function files(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        return entry.isDirectory() ? files(path) : [path]
    })
}

const routeOf = (path: string) => relative(ROUTES, path).split(sep).slice(0, -1).join('/')
const loads = files(ROUTES).filter(path => /\+(page|layout)(\.server)?\.ts$/.test(path))

describe('the routes rendered on the server', () => {
    it('are the Song Library\'s three pages, and every other page is prerendered as the root layout says', () => {
        expect(readFileSync(join(ROUTES, '+layout.ts'), 'utf8')).toMatch(/export const prerender = true;/)
        const notPrerendered = loads.filter(path => /export const prerender = false/.test(readFileSync(path, 'utf8'))).map(routeOf).sort()
        expect(notPrerendered).toEqual(['[library=library]', '[library=library]/author/[id]/[[slug]]', '[library=library]/song/[id]/[[slug]]'])
        // None turns server rendering off. The pages' data comes from universal loads; the one load on
        // the server only is the root layout's, which hands on the language the page is rendered in.
        for (const path of loads) expect(readFileSync(path, 'utf8')).not.toMatch(/export const ssr = false/)
        expect(loads.filter(path => path.includes('.server.')).map(routeOf)).toEqual([''])
        expect(readFileSync(join(ROUTES, '+layout.server.ts'), 'utf8')).toMatch(/\(\{ locals \}\) => \(\{ lang: locals\.lang \}\)/)
    })

    it('exist in no build with no music service: their address matches nothing there', () => {
        expect(musicPagesBuilt('', false)).toBe(false)
        expect(musicPagesBuilt('https://music.example', false)).toBe(true)
        // The tests run as the development server does, where the demo can turn the switch on.
        expect(libraryMatch('library')).toBe(true)
        expect(libraryMatch('libraries')).toBe(false)
    })
})
