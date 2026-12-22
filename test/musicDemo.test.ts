import {describe, expect, it, vi} from 'vite-plus/test'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {buildComposedSong} from './builders'

// The demo of accounts and sync (src/lib/music/demoService.ts) runs on a library of its own
// (src/lib/music/demoChoice.ts): nothing a developer has in their real library is removed or
// changed by using it, across reloads and sign-outs. Each page load below is a fresh set of the
// App's modules over the same browser storage, as a reload is.

async function pageLoad(address: string) {
    vi.resetModules()
    window.history.replaceState(null, '', address)
    const {startMusic, stopMusic, music} = await import('../src/lib/music/switch.svelte')
    const {songService} = await import('../src/lib/core/Services/SongService')
    const {syncStore} = await import('../src/lib/stores/SyncStore.svelte')
    const {accountStore} = await import('../src/lib/stores/AccountStore.svelte')
    return {startMusic, stopMusic, music, songService, syncStore, accountStore}
}

const databases = async () => (await indexedDB.databases()).flatMap(database => database.name ?? [])

describe('the demo', () => {
    it('leaves the real library as it was, across reloads and a sign-out', async () => {
        window.localStorage.clear()
        const real = await pageLoad('/')
        const realId = await real.songService.addSong({...buildComposedSong().serialize(), name: 'My real song', folderId: null})
        const realSongs = await real.songService.getSongs()
        expect(await real.startMusic()).toBe(false)

        // The demo is chosen, and the developer signs in to it.
        const first = await pageLoad('/?music-demo')
        expect(await first.startMusic()).toBe(true)
        expect(await first.songService.getSongs()).toEqual([])
        const service = first.music.service
        if (service === null) throw new Error('no demo')
        expect((await service.signIn.start({returnTo: window.location.href})).ok).toBe(true)
        first.stopMusic()

        // Back from the faked trip, signed in: a song of the demo's library is kept in its Account,
        // and the developer tries the same with their real song.
        const signedIn = await pageLoad('/?signin=signed-in')
        expect(await signedIn.startMusic()).toBe(true)
        const engine = signedIn.syncStore.engine
        if (engine === null) throw new Error('no sync')
        expect(engine.state.session.kind).toBe('signed-in')
        const demoId = await signedIn.songService.addSong({...buildComposedSong().serialize(), name: 'A demo song', folderId: null})
        const {session} = engine.state
        await engine.songAdded(demoId, {place: 'account', account: session.kind === 'signed-in' ? session.profile.id : null})
        await engine.moveToAccount([realId])
        await engine.syncNow()
        expect(engine.state.songs.get(demoId)?.status).toBe('up-to-date')
        signedIn.stopMusic()

        // A reload: the demo forgot what its Account held, as a service put back to an earlier time
        // does. Its song, which the Account no longer names, stays in the demo's library as a song
        // only on this device, and a sign-out leaves it there.
        const reloaded = await pageLoad('/')
        expect(await reloaded.startMusic()).toBe(true)
        expect(await reloaded.accountStore.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect((await reloaded.songService.getSongs()).map(song => song.id)).toEqual([demoId])
        reloaded.stopMusic()

        // The demo turned off: the real library is as it was, and real sync never ran.
        const back = await pageLoad('/?music-demo=off')
        expect(await back.startMusic()).toBe(false)
        expect(await back.songService.getSongs()).toEqual(realSongs)
        expect(await databases()).not.toContain(`${APP_NAME}_sync`)
        expect(await databases()).toEqual(expect.arrayContaining([`${APP_NAME}_music-demo`, `${APP_NAME}_music-demo_sync`]))
        window.localStorage.clear()
        // Five page loads, each the App's modules read anew: about two seconds alone, and past the
        // default five with the whole suite running beside it.
    }, 30000)
})
