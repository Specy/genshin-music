import {describe, expect, it} from 'vite-plus/test'
import {hubOriginFor} from '../src/lib/legal'

describe('the Hub address for legal links', () => {
    it('matches production, beta and localhost environments', () => {
        expect(hubOriginFor({musicServiceOrigin: 'https://nightchime-api.specy.app'})).toBe('https://specy.app')
        expect(hubOriginFor({isBeta: true})).toBe('https://beta.specy.app')
        expect(hubOriginFor({musicServiceOrigin: 'https://beta.nightchime-api.specy.app', isLocalDev: true})).toBe(
            'https://beta.specy.app'
        )
        expect(hubOriginFor({musicServiceOrigin: 'http://nightchime-api.specy.localhost:8601'})).toBe(
            'http://specy.localhost:3000'
        )
        expect(hubOriginFor({isLocalDev: true})).toBe('http://specy.localhost:3000')
    })

    it('honours an explicit override and defaults to production when unset', () => {
        expect(hubOriginFor({override: 'http://localhost:3005/', isBeta: true})).toBe('http://localhost:3005')
        expect(hubOriginFor()).toBe('https://specy.app')
    })
})
