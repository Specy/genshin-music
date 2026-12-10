import ts from 'typescript'
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join, posix} from 'node:path'
import {describe, expect, it} from 'vite-plus/test'

// The storage's boundary (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// rules R4 and R7, tasks 1.7 and 2.11), read off the sources: ESLint skips `.ts` files and Oxlint
// skips src/lib/core/, so no lint rule would see a break of it.
//  - Only src/lib/core/Services/Database/ reaches the database itself, through dexie. Everything
//    else goes through the storage interface, so that what is underneath can change behind it.
//  - Nothing under src/ reaches zangodb any more (task 2.11): not the package, not the modules that
//    wrapped it (Database.ts, Collection.ts, zangoStorage.ts), which moved to test/zango/ for the
//    tests that compare with the zangodb build until phase 5 deletes them, and nothing under test/.
//  - Nothing in that folder knows which game the build is for: the game and the database's name are
//    passed in (library.ts).
// Direct imports only. Every spelling of a module counts (a relative path, an alias, `import type`,
// `import()`, a re-export); comments and strings do not.

const root = join(__dirname, '..')
const DATABASE = 'src/lib/core/Services/Database'
/** The zangodb wrapping, where it was in src/ and where it is now: refused to every file under src/. */
const ZANGO_MODULES = ['Database', 'Collection', 'zangoStorage'].flatMap(name => [`${DATABASE}/${name}`, `test/zango/${name}`])
const ZANGO_PACKAGE = '@insertish/zangodb'
/** Reached only from the folder. */
const DATABASE_PACKAGE = 'dexie'

/**
 * Database modules a file outside the folder may still import, by name, each with the task that ends it.
 * None since task 2.2 gave the locale cache a database of its own (it reaches it through
 * src/lib/core/Services/locales.ts).
 */
const ALLOWED_OUTSIDE: Record<string, readonly string[]> = {}
/** The file names of the zangodb wrapping, which must not be in the folder any more. */
const ZANGO_FILES = ['Database.ts', 'Collection.ts', 'zangoStorage.ts']

/** vite.config.ts's aliases but `$game`, which follows the build's game and is matched by its name. */
const ALIASES: Record<string, string> = {
    $lib: 'src/lib',
    $core: 'src/lib/core',
    $cmp: 'src/lib/components',
    $stores: 'src/lib/stores',
    $i18n: 'src/lib/i18n',
}

/** Every specifier `source` imports, re-exports or loads with `import()`. */
function importsOf(source: string, file: string): string[] {
    const scripts = file.endsWith('.svelte')
        ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(found => found[1])
        : [source]
    return scripts.flatMap(script => ts.preProcessFile(script, true, true).importedFiles.map(imported => imported.fileName))
}

/**
 * What `specifier`, imported by `file` (relative to the repository), names: a repository path with no
 * extension for a module of src/, the specifier itself for a package or `$game`.
 */
function moduleOf(specifier: string, file: string): string {
    let path: string | null = null
    if (specifier.startsWith('.')) path = posix.join(posix.dirname(file), specifier)
    else {
        const slash = specifier.indexOf('/')
        const alias = slash === -1 ? specifier : specifier.slice(0, slash)
        if (alias in ALIASES) path = ALIASES[alias] + (slash === -1 ? '' : specifier.slice(slash))
    }
    if (path === null) return specifier
    return posix.normalize(path).replace(/\.(ts|js)$/, '')
}

const isPackage = (module: string, name: string) => module === name || module.startsWith(`${name}/`)

/** Why `file` may not import `specifier`, or null when it may. */
function boundaryBreak(file: string, specifier: string): string | null {
    const module = moduleOf(specifier, file)
    if (isPackage(module, ZANGO_PACKAGE) || ZANGO_MODULES.includes(module)) return 'the App no longer uses zangodb'
    if (module === 'test' || module.startsWith('test/')) return 'the App does not import the tests\' files'
    const inside = file.startsWith(`${DATABASE}/`)
    if (!inside) {
        const reaches = isPackage(module, DATABASE_PACKAGE)
        if (reaches && !(ALLOWED_OUTSIDE[file] ?? []).includes(module)) return 'the database is reached only from the storage'
        return null
    }
    const knowsTheGame = isPackage(module, '$game')
        || inGameFolder(module)
        || module === 'src/lib/core/legacyConfig'
        || module.split('/').at(-1) === 'demoChoice'
    return knowsTheGame ? 'the storage is told the game, it does not import it' : null
}

/**
 * Whether `module` is in a game's folder, src/lib/games/<game>/, which `$game` names for its build:
 * the same module spelled as a path. The modules beside those folders (registry.ts, types.ts) hold
 * every game, not the build's.
 */
function inGameFolder(module: string): boolean {
    const folder = /^src\/lib\/games\/[^/]+/.exec(module)?.[0]
    if (folder === undefined) return false
    try {
        return statSync(join(root, folder)).isDirectory()
    } catch {
        return false
    }
}

function sourceFiles(directory: string): string[] {
    return readdirSync(join(root, directory), {withFileTypes: true}).flatMap(entry => {
        const path = `${directory}/${entry.name}`
        if (entry.isDirectory()) return sourceFiles(path)
        return /\.(ts|js|svelte)$/.test(entry.name) ? [path] : []
    })
}

type Source = {readonly file: string, readonly source: string}

/** Every break of the boundary in `sources`, each naming its file and the import. */
function breaksIn(sources: readonly Source[]): string[] {
    return sources.flatMap(({file, source}) =>
        importsOf(source, file).flatMap(specifier => {
            const why = boundaryBreak(file, specifier)
            return why === null ? [] : [`${file} imports '${specifier}': ${why}`]
        })
    )
}

const appSources = (): Source[] =>
    sourceFiles('src').map(file => ({file, source: readFileSync(join(root, file), 'utf8')}))

describe('the storage boundary', () => {
    it('holds in every file under src/', () => {
        const sources = appSources()
        expect(sources.length).toBeGreaterThan(100)
        expect(breaksIn(sources)).toEqual([])
    })

    it('fails, naming the file and the import, once a stray import of each kind is added to the sources', () => {
        const strays: Source[] = [
            {file: 'src/lib/stores/SongsStore.svelte.ts', source: "import {DbInstance} from '$core/Services/Database/Database'"},
            {file: 'src/routes/backup/+page.svelte', source: "<script lang=\"ts\">\n  const dexie = await import('dexie');\n</script>"},
            {file: 'src/lib/music/library/download.ts', source: "export type {Collection} from '../../core/Services/Database/Collection'"},
            {file: 'src/lib/sync/engine.ts', source: "import ZangoDb from '@insertish/zangodb'"},
            {file: `${DATABASE}/songRecords.ts`, source: "import {APP_NAME} from '../../legacyConfig'"},
            {file: `${DATABASE}/songStorage.ts`, source: "export {game} from '$game'"},
            {file: `${DATABASE}/installedVersion.ts`, source: "import {storageNameOf} from '$lib/music/demoChoice'"},
            {file: `${DATABASE}/songStorage.ts`, source: "import {openZangoLibrary} from '../../../../../test/zango/zangoStorage'"},
            {file: `${DATABASE}/dexieStorage.ts`, source: "import ZangoDb from '@insertish/zangodb'"},
            {file: 'src/lib/core/Services/library.ts', source: "import {DbInstance} from '../../../../test/zango/Database'"},
        ]
        expect(breaksIn([...appSources(), ...strays])).toEqual([
            "src/lib/stores/SongsStore.svelte.ts imports '$core/Services/Database/Database': the App no longer uses zangodb",
            "src/routes/backup/+page.svelte imports 'dexie': the database is reached only from the storage",
            "src/lib/music/library/download.ts imports '../../core/Services/Database/Collection': the App no longer uses zangodb",
            "src/lib/sync/engine.ts imports '@insertish/zangodb': the App no longer uses zangodb",
            `${DATABASE}/songRecords.ts imports '../../legacyConfig': the storage is told the game, it does not import it`,
            `${DATABASE}/songStorage.ts imports '$game': the storage is told the game, it does not import it`,
            `${DATABASE}/installedVersion.ts imports '$lib/music/demoChoice': the storage is told the game, it does not import it`,
            `${DATABASE}/songStorage.ts imports '../../../../../test/zango/zangoStorage': the App no longer uses zangodb`,
            `${DATABASE}/dexieStorage.ts imports '@insertish/zangodb': the App no longer uses zangodb`,
            "src/lib/core/Services/library.ts imports '../../../../test/zango/Database': the App no longer uses zangodb",
        ])
    })

    it('finds an import by every spelling, and none in a comment or a string', () => {
        const source = [
            "import Dexie from 'dexie'",
            "import type {Table} from 'dexie/dist/dexie'",
            'import ZangoDb from "@insertish/zangodb"',
            "import type {Collection} from './Collection'",
            "export {DbInstance} from '../Database/Database.ts'",
            "export * from '$core/Services/Database/Collection'",
            "const lazy = () => import('$lib/core/Services/Database/Database')",
            "// import Dexie from 'not-me'",
            "/* export * from 'nor-me' */",
            "const text = \"import x from 'nor-this'\"",
        ].join('\n')
        expect(importsOf(source, `${DATABASE}/songStorage.ts`)).toEqual([
            'dexie',
            'dexie/dist/dexie',
            '@insertish/zangodb',
            './Collection',
            '../Database/Database.ts',
            '$core/Services/Database/Collection',
            '$lib/core/Services/Database/Database',
        ])
        const svelte = '<script lang="ts">\n  import Dexie from \'dexie\';\n</script>\n<p>import x from \'not-script\'</p>\n<script module>\n  export {x} from \'$core/legacyConfig\';\n</script>'
        expect(importsOf(svelte, 'src/routes/x.svelte')).toEqual(['dexie', '$core/legacyConfig'])
    })

    it('outside the folder, refuses dexie, zangodb, Database.ts and Collection.ts, however spelled', () => {
        const file = 'src/lib/music/example.ts'
        const refused = [
            'dexie',
            'dexie/dist/dexie.mjs',
            '@insertish/zangodb',
            '$core/Services/Database/Database',
            '$lib/core/Services/Database/Collection',
            '../core/Services/Database/Database',
            '../core/Services/Database/Collection.ts',
            '../../lib/core/Services/Database/Database.js',
        ]
        for (const specifier of refused) expect(boundaryBreak(file, specifier), specifier).not.toBeNull()
        const allowed = [
            '$core/Services/Database/songStorage',
            '$core/Services/Database/songRecords',
            '../core/Services/library',
            '$core/Services/DatabaseHelpers',
            'dexie-helpers',
            '$core/legacyConfig',
            '$game',
        ]
        for (const specifier of allowed) expect(boundaryBreak(file, specifier), specifier).toBeNull()
    })

    it('no longer lets the locale cache reach the database: it goes through the build\'s locale database', () => {
        const cache = 'src/lib/i18n/i18nCache.ts'
        expect(boundaryBreak(cache, '$core/Services/Database/Database')).not.toBeNull()
        expect(boundaryBreak(cache, '$core/Services/Database/Collection')).not.toBeNull()
        expect(boundaryBreak(cache, 'dexie')).not.toBeNull()
        expect(boundaryBreak(cache, '$core/Services/locales')).toBeNull()
        expect(boundaryBreak('src/lib/i18n/i18n.ts', '$core/Services/Database/Database')).not.toBeNull()
    })

    it('inside the folder, refuses the game, legacyConfig and demoChoice, however spelled', () => {
        const file = `${DATABASE}/dexieStorage.ts`
        const refused = [
            '$game',
            '$game/config',
            '$core/legacyConfig',
            '$lib/core/legacyConfig',
            '../../legacyConfig',
            '../../legacyConfig.ts',
            '$lib/music/demoChoice',
            '../../../music/demoChoice',
            '../../../games/genshin',
            '../../../games/sky/game.json',
        ]
        for (const specifier of refused) expect(boundaryBreak(file, specifier), specifier).not.toBeNull()
        const allowed = ['./songRecords', './installedVersion', 'dexie', '../../Songs/Song.svelte', '$lib/games/registry', '../../../games/types']
        for (const specifier of allowed) expect(boundaryBreak(file, specifier), specifier).toBeNull()
    })

    // Task 2.11: the App's storage is Dexie, and nothing under src/ reaches zangodb, inside the
    // folder or out of it. The zangodb wrapping, which alone could know the game, is gone from it.
    it('refuses zangodb and its wrapping to every file under src/, inside the folder too, and the wrapping is gone from it', () => {
        for (const file of [`${DATABASE}/songStorage.ts`, `${DATABASE}/dexieStorage.ts`, 'src/lib/core/Services/library.ts', 'src/routes/x.svelte']) {
            for (const specifier of ['@insertish/zangodb', './Database', './Collection', './zangoStorage', '$core/Services/Database/zangoStorage', '$lib/../../test/zango/Database']) {
                const module = moduleOf(specifier, file)
                const reachesZango = module === '@insertish/zangodb' || ZANGO_MODULES.includes(module)
                if (reachesZango) expect(boundaryBreak(file, specifier), `${file}: ${specifier}`).toBe('the App no longer uses zangodb')
            }
        }
        expect(boundaryBreak(`${DATABASE}/songStorage.ts`, './Database')).not.toBeNull()
        expect(boundaryBreak(`${DATABASE}/songStorage.ts`, './zangoStorage')).not.toBeNull()
        expect(boundaryBreak('src/lib/music/example.ts', '../../../test/zango/zangoStorage')).not.toBeNull()
        expect(boundaryBreak('src/lib/music/example.ts', '../../../test/builders')).not.toBeNull()
        for (const name of ZANGO_FILES) expect(existsSync(join(root, DATABASE, name)), name).toBe(false)
        for (const name of ZANGO_FILES) expect(existsSync(join(root, 'test/zango', name)), name).toBe(true)
        // Nothing in the folder may know the game now, the files that once could included.
        for (const file of ['songStorage.ts', 'dexieStorage.ts', 'appDatabase.ts'].map(name => `${DATABASE}/${name}`))
            expect(boundaryBreak(file, '$core/legacyConfig')).not.toBeNull()
    })
})
