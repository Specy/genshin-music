// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {APP_VERSION} from '$core/sharedConfig'
import {buildNumber} from '$lib/telemetry/config'
// @ts-expect-error -- a script of the repository, in plain JavaScript with no types
import {immutablePath, mapsIn, parseFrame, readStack, sourcePath} from '../scripts/stackFrames.js'
// @ts-expect-error -- a script of the repository, in plain JavaScript with no types
import {appBuildNumber, appVersion, moveMaps} from '../scripts/buildMaps.js'

// scripts/readStack.js reads an Error Report's stack back to the source by the build's source maps,
// which scripts/buildMaps.js keeps beside the build number the App reports.

const folders: string[] = []
function folder(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'read-stack-'))
    folders.push(dir)
    return dir
}
function write(file: string, text: string) {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, text)
}
afterEach(() => {
    for (const dir of folders.splice(0)) fs.rmSync(dir, {recursive: true, force: true})
})

// The built file chunks/abc.js, one line: `function x(){y()}function y(){throw Error()}`, of
//
//   1 export function loadSong(text) {
//   2   parseSong(text);
//   3 }
//   4
//   5 function parseSong(text) {
//   6   throw new Error('bad song');
//   7 }
//
// Segments: [built column, source, source line, source column, name], counted from 0.
const MAP = {
    version: 3,
    file: 'abc.js',
    sources: ['../../../../../src/lib/Songs/load.ts'],
    names: ['parseSong', 'loadSong'],
    mappings: [[[0, 0, 0, 0, 1], [13, 0, 1, 2, 0], [17, 0, 4, 0, 0], [30, 0, 5, 2]]],
}
const ORIGIN = 'https://genshin-music.specy.app'

function mapsFolder(): string {
    const dir = folder()
    write(path.join(dir, '_app/immutable/chunks/abc.js.map'), JSON.stringify(MAP))
    return dir
}

describe('a frame of a stack', () => {
    it("reads Chromium's frames, named or not", () => {
        expect(parseFrame(`    at y (${ORIGIN}/_app/immutable/chunks/abc.js:1:31)`)).toEqual({
            indent: '    ', at: true, name: 'y', address: `${ORIGIN}/_app/immutable/chunks/abc.js`, line: 1, column: 31,
        })
        expect(parseFrame(`    at async Object.load (${ORIGIN}/a.js:2:3)`)?.name).toBe('async Object.load')
        expect(parseFrame(`    at ${ORIGIN}/a.js:2:3`)).toMatchObject({name: '', address: `${ORIGIN}/a.js`, line: 2, column: 3})
    })

    it("reads WebKit's and Firefox's frames", () => {
        expect(parseFrame(`y@${ORIGIN}/_app/immutable/chunks/abc.js:1:31`)).toEqual({
            indent: '', at: false, name: 'y', address: `${ORIGIN}/_app/immutable/chunks/abc.js`, line: 1, column: 31,
        })
        expect(parseFrame(`@${ORIGIN}/a.js:4:5`)).toMatchObject({name: '', line: 4, column: 5})
        expect(parseFrame(`async*load/<@${ORIGIN}/a.js:4:5`)?.name).toBe('async*load/<')
    })

    it('takes no other line for a frame', () => {
        expect(parseFrame('Error: bad song')).toBeNull()
        expect(parseFrame('    at Array.forEach (<anonymous>)')).toBeNull()
        expect(parseFrame('    at async Promise.all (index 0)')).toBeNull()
        expect(parseFrame('global code')).toBeNull()
    })

    it('finds its file under _app/immutable, at the root or under a base path', () => {
        expect(immutablePath(`${ORIGIN}/_app/immutable/chunks/abc.js`)).toBe('chunks/abc.js')
        expect(immutablePath('https://beta.specy.app/genshinMusic/_app/immutable/nodes/0.Ab1.js?v=1')).toBe('nodes/0.Ab1.js')
        expect(immutablePath(`${ORIGIN}/service-worker.js`)).toBeNull()
    })
})

describe("a map's source", () => {
    it('is named from the repository', () => {
        expect(sourcePath('../../../../../src/lib/a.ts')).toBe('src/lib/a.ts')
        expect(sourcePath('../../../../../../src/lib/a.ts')).toBe('src/lib/a.ts')
        expect(sourcePath('../../../../generated/build/client-optimized/app.js'))
            .toBe('.svelte-kit/generated/build/client-optimized/app.js')
        expect(sourcePath('../../../../../__vite-browser-external')).toBe('__vite-browser-external')
    })

    it("is named from its package, and a web worker's from the root", () => {
        expect(sourcePath('../../../../../node_modules/.pnpm/svelte@5.60.0/node_modules/svelte/src/a.js'))
            .toBe('node_modules/svelte/src/a.js')
        expect(sourcePath('../../../../output/src/lib/sync/songFile.ts')).toBe('src/lib/sync/songFile.ts')
    })
})

describe('reading a stack', () => {
    it("maps Chromium's frames, each named as its caller calls it, and leaves the rest", () => {
        const maps = mapsIn(mapsFolder())
        const stack = [
            'Error: bad song',
            `    at y (${ORIGIN}/_app/immutable/chunks/abc.js:1:31)`,
            `    at x (${ORIGIN}/_app/immutable/chunks/abc.js:1:14)`,
            `    at ${ORIGIN}/_app/immutable/chunks/other.js:1:5`,
            '    at Array.forEach (<anonymous>)',
        ].join('\n')
        expect(readStack(stack, (file: string) => maps.find(file))).toBe([
            'Error: bad song',
            '    at parseSong (src/lib/Songs/load.ts:6:3)',
            '    at x (src/lib/Songs/load.ts:2:3)',
            `    at ${ORIGIN}/_app/immutable/chunks/other.js:1:5`,
            '    at Array.forEach (<anonymous>)',
        ].join('\n'))
    })

    it("maps WebKit's and Firefox's frames, under a base path too", () => {
        const maps = mapsIn(mapsFolder())
        const base = 'https://beta.specy.app/genshinMusic/_app/immutable/chunks/abc.js'
        const stack = `y@${base}:1:31\n@${base}:1:14\nglobal code@https://beta.specy.app/genshinMusic/:1:1`
        expect(readStack(stack, (file: string) => maps.find(file))).toBe(
            'parseSong (src/lib/Songs/load.ts:6:3)\nsrc/lib/Songs/load.ts:2:3\nglobal code@https://beta.specy.app/genshinMusic/:1:1'
        )
    })

    it("takes the browser's map of a file over the Worker's copy", () => {
        const dir = mapsFolder()
        write(path.join(dir, 'worker/output/server/_app/immutable/chunks/abc.js.map'), JSON.stringify({...MAP, sources: ['elsewhere.ts']}))
        const maps = mapsIn(dir)
        const read = readStack(`    at y (${ORIGIN}/_app/immutable/chunks/abc.js:1:31)`, (file: string) => maps.find(file))
        expect(read).toBe('    at y (src/lib/Songs/load.ts:6:3)')
    })
})

describe("a build's maps", () => {
    it('are named with the build number the App reports', () => {
        expect(appVersion()).toBe(APP_VERSION)
        for (const stamp of ['2026-12-12_0-55', 'comment-only-check', '', 'x'.repeat(30)])
            expect(appBuildNumber(stamp)).toBe(buildNumber(APP_VERSION, stamp))
    })

    it("move out of the game's build and the Worker's, with the build and the App beside them", () => {
        const root = folder()
        write(path.join(root, 'build/genshinMusic/_app/immutable/chunks/abc.js'), 'code')
        write(path.join(root, 'build/genshinMusic/_app/immutable/chunks/abc.js.map'), '{}')
        write(path.join(root, 'build/genshinMusic/index.html'), '<html>')
        write(path.join(root, 'build/workers/genshinMusic/output/server/index.js.map'), '{}')
        expect(moveMaps('genshinMusic', {app: 'genshin-music', build: '5.0.0+2026-12-12_0-55'}, root)).toBe(2)
        const maps = path.join(root, 'build/maps/genshinMusic')
        expect(fs.existsSync(path.join(maps, '_app/immutable/chunks/abc.js.map'))).toBe(true)
        expect(fs.existsSync(path.join(maps, 'worker/output/server/index.js.map'))).toBe(true)
        expect(fs.readFileSync(path.join(maps, 'BUILD'), 'utf8')).toBe('5.0.0+2026-12-12_0-55')
        expect(fs.readFileSync(path.join(maps, 'APP'), 'utf8')).toBe('genshin-music')
        expect(fs.existsSync(path.join(root, 'build/genshinMusic/_app/immutable/chunks/abc.js.map'))).toBe(false)
        expect(fs.existsSync(path.join(root, 'build/genshinMusic/_app/immutable/chunks/abc.js'))).toBe(true)
        expect(fs.existsSync(path.join(root, 'build/workers/genshinMusic/output/server/index.js.map'))).toBe(false)
    })
})
