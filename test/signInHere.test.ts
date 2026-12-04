import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// A local run of the App against Beta's music service (pnpm run dev:* --music=beta): Beta takes
// from a local address only the public reads of the Song Library, and its sign-in cookie is never
// sent from another site. The run tells the App (PUBLIC_MUSIC_SIGN_IN=off, scripts/musicService.js),
// which then says so in the place of signing in, and asks the service nothing about who is signed in.

vi.mock('$lib/sync/config', async importOriginal => ({
    ...(await importOriginal<typeof import('../src/lib/sync/config')>()),
    MUSIC_SIGN_IN_HERE: false,
}))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))

import {signIn} from '../src/lib/music/account'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {openClientService, withoutSignIn} from '../src/lib/music/clientService'
// @ts-expect-error -- a script of the repository, in plain JavaScript with no types
import {BETA_FROM_LOCAL_NOTE, MUSIC_SERVICES, musicEnv} from '../scripts/musicService.js'

afterEach(() => {
    vi.restoreAllMocks()
    logger.clearToasts()
})

describe('a local run against Beta', () => {
    it('tells the App that signing in does not work there, and says so as it starts', () => {
        expect(musicEnv('beta', {})).toEqual({MUSIC_SERVICE: 'beta', PUBLIC_MUSIC_SERVICE_ORIGIN: MUSIC_SERVICES.beta.origin, PUBLIC_MUSIC_SIGN_IN: 'off'})
        expect(musicEnv('local', {}).PUBLIC_MUSIC_SIGN_IN).toBe('on')
        expect(musicEnv('none', {}).PUBLIC_MUSIC_SIGN_IN).toBe('on')
        // An address given as it is decides it, whatever the choice.
        expect(musicEnv('beta', {PUBLIC_MUSIC_SERVICE_ORIGIN: MUSIC_SERVICES.local.origin}).PUBLIC_MUSIC_SIGN_IN).toBe('on')
        // A build for people names no choice: nothing is set.
        expect(musicEnv(null, {})).toEqual({})
        expect(BETA_FROM_LOCAL_NOTE).toContain('only public reading works')
        expect(BETA_FROM_LOCAL_NOTE).toContain('--music=local')
    })

    it('says in the place of signing in that it needs the local service, and starts nothing', async () => {
        const start = vi.spyOn(accountStore, 'signIn')
        expect(await signIn()).toBe(false)
        expect(start).not.toHaveBeenCalled()
        expect(logger.toasts.map(toast => toast.text)).toEqual(["You can't sign in here. This copy of the app runs on this computer with Beta's music service, which only lets it read the Song Library. To sign in, run it with the local music service."])
        expect(logger.pillState.visible).toBe(false)
    })

    it('is never signed in, and the service is asked nothing about it', async () => {
        const asked: string[] = []
        const service = withoutSignIn(openClientService('https://beta.music.example', async url => {
            asked.push(url)
            return new Response('', {status: 403})
        }))
        expect(await service.signIn.current()).toEqual({ok: true, value: {signedIn: false}})
        expect(await service.signIn.end()).toEqual({ok: true, value: {ended: false}})
        expect(asked).toEqual([])
    })
})
