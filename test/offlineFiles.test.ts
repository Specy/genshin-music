import {describe, expect, it} from 'vite-plus/test'
import {asksToKeepForOffline, offlineFilesOf} from '../src/lib/offlineFiles'

const at = (...paths: string[]) => paths.map((path) => ({path}))

describe('offlineFilesOf', () => {
    const files = offlineFilesOf({
        prerendered: at('', 'composer', 'library/shell', 'blog', 'blog/posts/how-to-use-composer', 'sitemap.xml'),
        immutable: at(
            '_app/immutable/entry/start.A1.js',
            '_app/immutable/assets/Composer.B2.css',
            '_app/immutable/assets/Vollkorn-latin.C3.woff2',
            '_app/immutable/assets/composer.D4.jpg',
            '_app/immutable/assets/Snow_Theme.E5.gif',
            '_app/immutable/assets/takumi_wasm_bg.F6.wasm',
        ),
        assets: at(
            'favicon.ico',
            'assets/icons/addCell.svg',
            'assets/audio/Lyre/0.mp3',
            'assets/blog/composer.webp',
            'locales/es.json',
            'assets/group1-shard1of1.bin',
        ),
    })
    const paths = files.map((file) => file.path)

    it('keeps the pages, the blog list among them, and not the posts or other files', () => {
        expect(files.filter((file) => file.page).map((file) => file.path)).toEqual([
            '',
            'composer',
            'library/shell',
            'blog',
        ])
    })

    it('keeps code, styles, fonts and pictures', () => {
        expect(paths).toContain('_app/immutable/entry/start.A1.js')
        expect(paths).toContain('_app/immutable/assets/Composer.B2.css')
        expect(paths).toContain('_app/immutable/assets/Vollkorn-latin.C3.woff2')
        expect(paths).toContain('_app/immutable/assets/composer.D4.jpg')
        expect(paths).toContain('favicon.ico')
        expect(paths).toContain('assets/icons/addCell.svg')
    })

    it('keeps no sound, no blog picture, no GIF, no WebAssembly and no data', () => {
        for (const left of [
            'assets/audio/Lyre/0.mp3',
            'assets/blog/composer.webp',
            '_app/immutable/assets/Snow_Theme.E5.gif',
            '_app/immutable/assets/takumi_wasm_bg.F6.wasm',
            'locales/es.json',
            'assets/group1-shard1of1.bin',
            'sitemap.xml',
        ])
            expect(paths).not.toContain(left)
    })
})

describe('offlineFilesOf with files the build leaves out', () => {
    it('keeps none of them, and the rest as before', () => {
        const files = offlineFilesOf(
            {
                prerendered: at(''),
                immutable: at('_app/immutable/chunks/Tfjs.A1.js', '_app/immutable/chunks/Own.B2.js'),
                assets: at(),
            },
            ['_app/immutable/chunks/Tfjs.A1.js'],
        )
        expect(files.map((file) => file.path)).toEqual(['', '_app/immutable/chunks/Own.B2.js'])
    })
})

describe('asksToKeepForOffline', () => {
    it('asks online, with Data Saver off or unknown', () => {
        expect(asksToKeepForOffline({onLine: true})).toBe(true)
        expect(asksToKeepForOffline({onLine: true, connection: {saveData: false}})).toBe(true)
        expect(asksToKeepForOffline({onLine: true, connection: {}})).toBe(true)
    })

    it('does not ask with Data Saver on or with no connection', () => {
        expect(asksToKeepForOffline({onLine: true, connection: {saveData: true}})).toBe(false)
        expect(asksToKeepForOffline({onLine: false})).toBe(false)
    })
})
