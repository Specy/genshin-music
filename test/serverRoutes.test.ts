import {readdirSync, readFileSync} from 'node:fs'
import {join, relative, sep} from 'node:path'
import {describe, expect, it} from 'vite-plus/test'
import {musicPagesBuilt} from '../src/lib/music/musicPagesBuilt'
import {matchLibrary as libraryMatch, matchShared as sharedMatch} from '../src/lib/music/musicPagesBuilt'

// Every page is prerendered and served as a static asset, save the Song Library's three pages and a
// Share Link's page, which the Worker renders on the server (wrangler.jsonc). Those are under
// [library=library] and [shared=shared], which match nothing in a build with no music service: such a
// build renders nothing on the server, and its Worker answers only addresses that match no asset,
// with the App's "page not found".

const ROUTES = join(__dirname, '..', 'src', 'routes')

function files(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        return entry.isDirectory() ? files(path) : [path]
    })
}

type Environment = {name?: string, main?: string, assets?: unknown, services?: unknown[], r2_buckets?: {binding: string, bucket_name: string}[]}

/** wrangler.jsonc's environments: its comments and trailing commas taken out, read as JSON. */
function wranglerEnvironments(): Record<string, Environment> {
    const text = readFileSync(join(__dirname, '..', 'wrangler.jsonc'), 'utf8')
        .split('\n')
        .filter(line => !line.trim().startsWith('//'))
        .join('\n')
        .replace(/,(\s*[}\]])/g, '$1')
    const config: {env: Record<string, Environment>} = JSON.parse(text)
    return config.env
}

const routeOf = (path: string) => relative(ROUTES, path).split(sep).slice(0, -1).join('/')
const loads = files(ROUTES).filter(path => /\+(page|layout)(\.server)?\.ts$/.test(path))

describe('the routes rendered on the server', () => {
    it('are the Song Library\'s three pages and a Share Link\'s, and every other page is prerendered as the root layout says', () => {
        expect(readFileSync(join(ROUTES, '+layout.ts'), 'utf8')).toMatch(/export const prerender = true;/)
        const notPrerendered = loads.filter(path => /export const prerender = false/.test(readFileSync(path, 'utf8'))).map(routeOf).sort()
        expect(notPrerendered).toEqual(['[library=library]', '[library=library]/author/[id]/[[slug]]', '[library=library]/song/[id]/[[slug]]', '[shared=shared]/[id]/[[slug]]'])
        // The pages' data comes from universal loads, and no load runs on the server only: a page the
        // service worker answers with no connection (the library's shell) asks the server for nothing.
        expect(loads.filter(path => path.includes('.server.')).map(routeOf)).toEqual([])
    })

    it('answer one address beside the pages, never prerendered: the pictures of link previews, under the library', () => {
        const endpoints = files(ROUTES).filter(path => /\+server\.ts$/.test(path))
        const answered = endpoints.filter(path => /export const prerender = false/.test(readFileSync(path, 'utf8'))).map(routeOf)
        expect(answered).toEqual(['[library=library]/preview/[kind]/[id]/[hash].jpg'])
    })

    it('need no music Worker where there is no music service: each Worker deployed has a twin with no MUSIC binding, chosen by the build\'s own variable', () => {
        const environments = wranglerEnvironments()
        // The experiment's Workers are always built with its music service (scripts/experiment.js).
        const deployed = Object.keys(environments).filter(name => !name.includes('local') && !name.endsWith('-off') && !name.endsWith('-experiment'))
        expect(deployed.sort()).toEqual(['genshin', 'genshin-beta', 'single-domain-beta', 'sky', 'sky-beta'])
        // Production's names are not those of the Pages projects before them; Beta's Workers keep theirs.
        expect(deployed.map(name => environments[name].name)).toEqual(['genshin-music', 'beta-genshin-music-nightly', 'music-apps-beta', 'sky-music', 'beta-sky-music-nightly'])
        for (const name of deployed) {
            // The bucket of link previews' pictures goes with the music service: with none, no picture is asked for.
            const {services, r2_buckets: buckets, ...rest} = environments[name]
            expect(services, name).toEqual([expect.objectContaining({binding: 'MUSIC'})])
            expect(buckets, name).toEqual([{binding: 'PREVIEWS', bucket_name: name.includes('beta') ? 'specy-link-previews-beta' : 'specy-link-previews'}])
            expect(environments[`${name}-off`], name).toEqual(rest)
        }
        // Each workflow deploys the Worker with the binding only when the variable its build takes the
        // music service's address from is set.
        const workflows = join(__dirname, '..', '.github', 'workflows')
        for (const [file, variable] of [['Deploy.yml', 'MUSIC_SERVICE_ORIGIN'], ['deployBeta.yml', 'MUSIC_SERVICE_ORIGIN_BETA'], ['deployBetaSingleDomain.yml', 'MUSIC_SERVICE_ORIGIN_BETA']]) {
            const text = readFileSync(join(workflows, file), 'utf8')
            expect(text, file).toContain(`PUBLIC_MUSIC_SERVICE_ORIGIN: ${'$'}{{ vars.${variable} }}`)
            const commands = [...text.matchAll(/command: deploy --env (.*)/g)].map(match => match[1])
            expect(commands.length, file).toBeGreaterThan(0)
            for (const command of commands) {
                const chosen = /^\$\{\{ vars\.(\w+) != '' && '([\w-]+)' \|\| '([\w-]+)' \}\}$/.exec(command)
                expect(chosen, command).not.toBeNull()
                expect(chosen?.[1]).toBe(variable)
                expect(chosen?.[3]).toBe(`${chosen?.[2]}-off`)
                expect(deployed).toContain(chosen?.[2])
            }
        }
    })

    it('exist in no build with no music service: their address matches nothing there', () => {
        expect(musicPagesBuilt('', false)).toBe(false)
        expect(musicPagesBuilt('https://music.example', false)).toBe(true)
        // The tests run as the development server does, where the demo can turn the switch on.
        expect(libraryMatch('library')).toBe(true)
        expect(libraryMatch('libraries')).toBe(false)
        expect(sharedMatch('shared')).toBe(true)
        expect(sharedMatch('share')).toBe(false)
    })
})
