import ts from 'typescript'
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, posix} from 'node:path'
import {describe, expect, it} from 'vite-plus/test'

// The storage's boundary (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// rules R4 and R7, task 1.7), read off the sources: ESLint skips `.ts` files and Oxlint skips
// src/lib/core/, so no lint rule would see a break of it.
//  - Only src/lib/core/Services/Database/ reaches the database itself: dexie, zangodb, and the two
//    modules that wrap zangodb (Database.ts, Collection.ts). Everything else goes through the
//    storage interface, so that what is underneath can change behind it.
//  - Nothing in that folder knows which game the build is for: the game and the database's name are
//    passed in (library.ts). Database.ts and Collection.ts, the zangodb wrapping, and
//    zangoStorage.ts, which wraps them, are the exceptions until phase 5 deletes them.
// Direct imports only: songStorage.ts reaches Database.ts through zangoStorage.ts until phase 2, and
// that is allowed. Every spelling of a module counts (a relative path, an alias, `import type`,
// `import()`, a re-export); comments and strings do not.

const root = join(__dirname, '..')
const DATABASE = 'src/lib/core/Services/Database'
const DATABASE_MODULES = [`${DATABASE}/Database`, `${DATABASE}/Collection`]
const DATABASE_PACKAGES = ['dexie', '@insertish/zangodb']

/**
 * Database modules a file outside the folder may still import, by name, each with the task that ends it.
 * The locale cache keeps its store in the App's database until task 2.2 gives it a database of its
 * own; Collection.ts is only the type of that store.
 */
const ALLOWED_OUTSIDE: Record<string, readonly string[]> = {
    'src/lib/i18n/i18nCache.ts': [`${DATABASE}/Database`, `${DATABASE}/Collection`],
}
/** The files of the folder that may know the game: the zangodb wrapping, deleted in phase 5. */
const KNOWS_THE_GAME = ['Database.ts', 'Collection.ts', 'zangoStorage.ts'].map(name => `${DATABASE}/${name}`)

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
    const inside = file.startsWith(`${DATABASE}/`)
    if (!inside) {
        const reaches = DATABASE_PACKAGES.some(name => isPackage(module, name)) || DATABASE_MODULES.includes(module)
        if (reaches && !(ALLOWED_OUTSIDE[file] ?? []).includes(module)) return 'the database is reached only from the storage'
        return null
    }
    if (KNOWS_THE_GAME.includes(file)) return null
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
        ]
        expect(breaksIn([...appSources(), ...strays])).toEqual([
            "src/lib/stores/SongsStore.svelte.ts imports '$core/Services/Database/Database': the database is reached only from the storage",
            "src/routes/backup/+page.svelte imports 'dexie': the database is reached only from the storage",
            "src/lib/music/library/download.ts imports '../../core/Services/Database/Collection': the database is reached only from the storage",
            "src/lib/sync/engine.ts imports '@insertish/zangodb': the database is reached only from the storage",
            `${DATABASE}/songRecords.ts imports '../../legacyConfig': the storage is told the game, it does not import it`,
            `${DATABASE}/songStorage.ts imports '$game': the storage is told the game, it does not import it`,
            `${DATABASE}/installedVersion.ts imports '$lib/music/demoChoice': the storage is told the game, it does not import it`,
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

    it('lets the locale cache keep Database.ts and Collection.ts until task 2.2, and nothing else', () => {
        const cache = 'src/lib/i18n/i18nCache.ts'
        expect(boundaryBreak(cache, '$core/Services/Database/Database')).toBeNull()
        expect(boundaryBreak(cache, '$core/Services/Database/Collection')).toBeNull()
        expect(boundaryBreak(cache, 'dexie')).not.toBeNull()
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

    it('lets the zangodb wrapping alone know the game', () => {
        for (const name of ['Database.ts', 'Collection.ts', 'zangoStorage.ts'])
            expect(boundaryBreak(`${DATABASE}/${name}`, '$core/legacyConfig')).toBeNull()
        expect(boundaryBreak(`${DATABASE}/songStorage.ts`, '$core/legacyConfig')).not.toBeNull()
        expect(boundaryBreak(`${DATABASE}/songStorage.ts`, './Database')).toBeNull()
    })
})
