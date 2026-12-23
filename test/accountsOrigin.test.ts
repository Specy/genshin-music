import {describe, expect, it} from 'vite-plus/test'
import {accountsOriginBeside} from '../src/lib/sync/config'

// The Account's settings open on the Platform of the environment the App talks to, never on
// production's from a Beta or local build (src/lib/sync/config.ts, ACCOUNTS_ORIGIN).
describe('the accounts site beside the music service', () => {
    it('is the Platform of the same environment', () => {
        expect(accountsOriginBeside('https://nightchime-api.specy.app')).toBe('https://accounts.specy.app')
        expect(accountsOriginBeside('https://beta.nightchime-api.specy.app')).toBe('https://beta.accounts.specy.app')
        expect(accountsOriginBeside('http://nightchime-api.specy.localhost:8601')).toBe('http://accounts.specy.localhost:8801')
        expect(accountsOriginBeside('http://nightchime-api.specy.localhost:8611')).toBe('http://accounts.specy.localhost:8811')
    })

    it('is production where no music service is set, or its address is unknown', () => {
        expect(accountsOriginBeside('')).toBe('https://accounts.specy.app')
        expect(accountsOriginBeside('https://specy-nightchime-experiment.example.workers.dev')).toBe('https://accounts.specy.app')
    })
})
