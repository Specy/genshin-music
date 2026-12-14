import {describe, expect, it} from 'vitest'
import {newVersionWay} from '../src/lib/newVersionWay'

const at = (address: string) => ({url: new URL(address, 'https://app.test')})
const go = (type: string, from: string | null, to: string | null, more: {shallow?: boolean, willUnload?: boolean} = {}) => ({
    type,
    shallow: more.shallow ?? false,
    willUnload: more.willUnload ?? false,
    from: from === null ? null : at(from),
    to: to === null ? null : at(to),
})
const newer = {newer: true, listening: false}

describe('a navigation once a newer version of the App is out', () => {
    it('changes nothing while this version is the newest', () => {
        expect(newVersionWay(go('link', '/', '/composer'), {newer: false, listening: false})).toBe('stay')
        expect(newVersionWay(go('goto', '/', '/player'), {newer: false, listening: true})).toBe('stay')
    })

    it('loads the page it goes to for a link, a form, Back or Forward to another page', () => {
        expect(newVersionWay(go('link', '/', '/composer'), newer)).toBe('load')
        expect(newVersionWay(go('form', '/library', '/library/search'), newer)).toBe('load')
        expect(newVersionWay(go('popstate', '/player', '/composer'), newer)).toBe('load')
    })

    it('offers a reload for a navigation of the App\'s own, which may hand the page over something, or while a song is listened to', () => {
        expect(newVersionWay(go('goto', '/library', '/player'), newer)).toBe('offer')
        expect(newVersionWay(go('link', '/library', '/player'), {newer: true, listening: true})).toBe('offer')
    })

    it('stays for what keeps the page: a dialog\'s entry, the same path, a page closing, no target', () => {
        expect(newVersionWay(go('goto', '/composer', '/composer', {shallow: true}), newer)).toBe('stay')
        expect(newVersionWay(go('popstate', '/composer', '/composer'), newer)).toBe('stay')
        expect(newVersionWay(go('link', '/library?q=a', '/library?q=b'), newer)).toBe('stay')
        expect(newVersionWay(go('link', '/', '/composer', {willUnload: true}), newer)).toBe('stay')
        expect(newVersionWay(go('link', '/', null), newer)).toBe('stay')
    })
})
