import {describe, expect, it} from 'vite-plus/test'
import {shareCase, shareable, type ShareFacts} from '../src/lib/music/shareCase'
import {takeKeptShare, keepShare, hasKeptShare} from '../src/lib/music/shareKept'
import type {SignInReturn} from '../src/lib/music/contract'

// The Share case table of the share-links design, as a pure function of the song, where it is
// kept, who is signed in and whether it is a Download as it was Downloaded.

const SONG: ShareFacts = {
    type: 'composed',
    downloadedFrom: null,
    unedited: false,
    session: 'signed-in',
    inAccount: true,
}

describe('the Share case table', () => {
    it('offers nothing for a chart', () => {
        expect(shareable('vsrg')).toBe(false)
        expect(shareCase({...SONG, type: 'vsrg'})).toEqual({kind: 'none'})
        expect(shareCase({...SONG, type: 'vsrg', downloadedFrom: 'p1', unedited: true})).toEqual({kind: 'none'})
    })

    it('shares an unedited Download by its Library page, whoever is signed in and wherever it is', () => {
        for (const session of ['signed-in', 'signed-out', 'ended', 'refused'] as const)
            for (const inAccount of [true, false])
                expect(shareCase({...SONG, downloadedFrom: 'p1', unedited: true, session, inAccount}))
                    .toEqual({kind: 'library', publishedId: 'p1'})
    })

    it('asks first whether a Download is unedited while that is not known', () => {
        expect(shareCase({...SONG, downloadedFrom: 'p1', unedited: undefined})).toEqual({kind: 'ask-unedited'})
    })

    it('needs no answer about edits for a song that is no Download', () => {
        expect(shareCase({...SONG, unedited: undefined})).toEqual({kind: 'link'})
    })

    it('shares an edited Download as any other song', () => {
        expect(shareCase({...SONG, downloadedFrom: 'p1', unedited: false})).toEqual({kind: 'link'})
        expect(shareCase({...SONG, downloadedFrom: 'p1', unedited: false, inAccount: false})).toEqual({kind: 'move-first'})
    })

    it('shares a song in the account by its link, and moves one only on this device first', () => {
        expect(shareCase(SONG)).toEqual({kind: 'link'})
        expect(shareCase({...SONG, type: 'recorded'})).toEqual({kind: 'link'})
        expect(shareCase({...SONG, inAccount: false})).toEqual({kind: 'move-first'})
    })

    it('asks a person signed out, or whose sign-in ended, to sign in', () => {
        expect(shareCase({...SONG, session: 'signed-out', inAccount: false})).toEqual({kind: 'sign-in'})
        expect(shareCase({...SONG, session: 'ended'})).toEqual({kind: 'sign-in'})
    })

    it('says the refusal of a refused Account', () => {
        expect(shareCase({...SONG, session: 'refused'})).toEqual({kind: 'refused'})
    })
})

describe('the song kept through a sign-in for Share', () => {
    const signedIn: SignInReturn = {kind: 'signed-in', first: false} as SignInReturn

    it('is taken once, on the return of its own sign-in, when it signed in', () => {
        keepShare({songId: 's1', mark: 'mark-one-abcdef', at: 1000})
        expect(hasKeptShare()).toBe(true)
        expect(takeKeptShare(mark => mark === 'mark-one-abcdef' ? signedIn : null, 2000)).toBe('s1')
        expect(hasKeptShare()).toBe(false)
        expect(takeKeptShare(() => signedIn, 2000)).toBeNull()
    })

    it('is dropped after another sign-in, one that failed, or once it is old', () => {
        keepShare({songId: 's1', mark: 'mark-one-abcdef', at: 1000})
        expect(takeKeptShare(mark => mark === 'another-mark-xyz' ? signedIn : null, 2000)).toBeNull()
        expect(hasKeptShare()).toBe(false)
        keepShare({songId: 's1', mark: 'mark-one-abcdef', at: 1000})
        expect(takeKeptShare(() => ({kind: 'failed', reason: 'cancelled'}) as SignInReturn, 2000)).toBeNull()
        keepShare({songId: 's1', mark: 'mark-one-abcdef', at: 1000})
        expect(takeKeptShare(() => signedIn, 1000 + 31 * 60 * 1000)).toBeNull()
    })
})
