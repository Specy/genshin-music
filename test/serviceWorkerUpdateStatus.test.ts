// Which windows the service worker counts as other tabs of the App when it answers
// GET_UPDATE_STATUS (src/service-worker.ts, $lib/serviceWorkerClients). The update prompt reads
// it, and the storage's version change will wait on it (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, F21, tasks 1.8 and 2.1).
import {describe, expect, it} from 'vite-plus/test'
import {hasOtherAppWindows, isAppAddress} from '../src/lib/serviceWorkerClients'

const BETA_SCOPE = 'https://beta.example.com/genshinMusic/'
const ROOT_SCOPE = 'https://genshin.example.com/'

const asker = {id: 'asker', url: `${BETA_SCOPE}composer`}

describe('isAppAddress', () => {
    it('counts every page under the scope', () => {
        expect(isAppAddress(BETA_SCOPE, BETA_SCOPE)).toBe(true)
        expect(isAppAddress(`${BETA_SCOPE}player?song=1#top`, BETA_SCOPE)).toBe(true)
        expect(isAppAddress('https://genshin.example.com/composer', ROOT_SCOPE)).toBe(true)
    })

    it('counts the scope without its trailing slash: the single-domain Beta\'s home page', () => {
        expect(isAppAddress('https://beta.example.com/genshinMusic', BETA_SCOPE)).toBe(true)
        expect(isAppAddress('https://beta.example.com/genshinMusic?from=pwa', BETA_SCOPE)).toBe(true)
        expect(isAppAddress('https://beta.example.com/genshinMusic#songs', BETA_SCOPE)).toBe(true)
    })

    it('does not count another app whose name starts the same', () => {
        expect(isAppAddress('https://beta.example.com/genshinMusicOther', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://beta.example.com/genshinMusicOther/', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://beta.example.com/genshinMusic-old/player', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://beta.example.com/skyMusic/', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://beta.example.com/', BETA_SCOPE)).toBe(false)
    })

    it('does not count another origin', () => {
        expect(isAppAddress('https://other.example.com/genshinMusic/', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://other.example.com/genshinMusic', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('http://beta.example.com/genshinMusic/', BETA_SCOPE)).toBe(false)
        expect(isAppAddress('https://genshin.example.com.evil.test/', ROOT_SCOPE)).toBe(false)
    })
})

describe('hasOtherAppWindows', () => {
    it('is false for the asker alone', () => {
        expect(hasOtherAppWindows(BETA_SCOPE, [asker], 'asker')).toBe(false)
    })

    it('excludes the asker, also when it is on the home page without the slash', () => {
        const home = {id: 'home', url: 'https://beta.example.com/genshinMusic'}
        expect(hasOtherAppWindows(BETA_SCOPE, [home], 'home')).toBe(false)
        expect(hasOtherAppWindows(BETA_SCOPE, [home, asker], 'home')).toBe(true)
    })

    it('counts a second tab on the single-domain Beta\'s home page', () => {
        const home = {id: 'home', url: 'https://beta.example.com/genshinMusic'}
        expect(hasOtherAppWindows(BETA_SCOPE, [asker, home], 'asker')).toBe(true)
    })

    it('counts a tab under the scope', () => {
        const player = {id: 'player', url: `${BETA_SCOPE}player`}
        expect(hasOtherAppWindows(BETA_SCOPE, [asker, player], 'asker')).toBe(true)
    })

    it('counts an uncontrolled tab (a hard reload): the list it is given includes them', () => {
        //the worker asks for `includeUncontrolled: true`; a Client does not say whether it is controlled
        const hardReloaded = {id: 'hard', url: `${BETA_SCOPE}composer`}
        expect(hasOtherAppWindows(BETA_SCOPE, [asker, hardReloaded], 'asker')).toBe(true)
    })

    it('does not count windows of another app under a similar prefix, or of another origin', () => {
        const windows = [
            asker,
            {id: 'a', url: 'https://beta.example.com/genshinMusicOther'},
            {id: 'b', url: 'https://beta.example.com/genshinMusicOther/composer'},
            {id: 'c', url: 'https://beta.example.com/skyMusic/'},
            {id: 'd', url: 'https://other.example.com/genshinMusic/'},
        ]
        expect(hasOtherAppWindows(BETA_SCOPE, windows, 'asker')).toBe(false)
    })

    it('answers false when it cannot tell which window asked', () => {
        const others = [asker, {id: 'player', url: `${BETA_SCOPE}player`}]
        //no id on the message's source
        expect(hasOtherAppWindows(BETA_SCOPE, others, null)).toBe(false)
        //an id that is none of the windows (a worker of a page, say)
        expect(hasOtherAppWindows(BETA_SCOPE, others, 'dedicated-worker')).toBe(false)
    })

    it('works on a scope at the origin\'s root', () => {
        const here = {id: 'here', url: `${ROOT_SCOPE}composer`}
        const there = {id: 'there', url: ROOT_SCOPE}
        expect(hasOtherAppWindows(ROOT_SCOPE, [here], 'here')).toBe(false)
        expect(hasOtherAppWindows(ROOT_SCOPE, [here, there], 'here')).toBe(true)
    })
})
