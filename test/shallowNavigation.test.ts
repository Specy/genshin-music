import {describe, expect, it} from 'vitest'
import {onlyShallow} from '../src/lib/utils/shallowNavigation'

const at = (address: string) => ({url: new URL(address, 'https://app.test')})

describe('a navigation that leaves the page drawn where it is', () => {
    it('is a shallow goto, which gives the page drawn a new entry', () => {
        expect(onlyShallow({shallow: true, type: 'goto', from: at('/composer'), to: at('/composer')})).toBe(true)
        expect(onlyShallow({shallow: false, type: 'goto', from: at('/composer'), to: at('/player')})).toBe(false)
    })

    it('is Back between two entries of one address, as after a reload with a menu open', () => {
        expect(onlyShallow({shallow: true, type: 'popstate', from: at('/composer'), to: at('/composer')})).toBe(true)
        expect(
            onlyShallow({shallow: false, type: 'popstate', from: at('/composer?songId=a'), to: at('/composer?songId=a')})
        ).toBe(true)
    })

    it('is not Back to another address, or to the same page with another song, even to an entry made shallow', () => {
        expect(onlyShallow({shallow: true, type: 'popstate', from: at('/player'), to: at('/composer')})).toBe(false)
        expect(
            onlyShallow({shallow: false, type: 'popstate', from: at('/composer?songId=a'), to: at('/composer?songId=b')})
        ).toBe(false)
        expect(onlyShallow({shallow: false, type: 'popstate', from: null, to: at('/composer')})).toBe(false)
        expect(onlyShallow({shallow: false, type: 'link', from: at('/composer'), to: at('/composer')})).toBe(false)
    })
})
