import {afterEach, describe, expect, it} from 'vite-plus/test'
import {
    allowanceShare,
    appNamesOf,
    daysLeft,
    inDays,
    localSongCount,
    musicGameOf,
    noticeText,
    shownName,
} from '../src/lib/music/accountView'
import type {Notice, OwnProfile} from '../src/lib/music/contract'
import {i18n} from '../src/lib/i18n/i18n'

// What the account's pages show, worked out apart from them (src/lib/music/accountView.ts).

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}
const OWN: OwnProfile = {
    id: ANA.id,
    handle: 'ana_plays',
    name: 'Ana the Bard',
    accountName: 'Ana',
    picture: null,
    description: null,
    links: [],
    public: true,
    hiddenFor: null,
    handleChangeAfter: null,
}
const DAY = 24 * 60 * 60 * 1000

afterEach(async () => {
    await i18n.changeLanguage('en')
})

describe('accountView', () => {
    it('names the person by their profile, else their Account, and no one when signed out', () => {
        const signedIn = {kind: 'signed-in', profile: ANA} as const
        expect(shownName(signedIn, OWN)).toBe('Ana the Bard')
        expect(shownName(signedIn, {...OWN, name: null})).toBe('Ana')
        expect(shownName(signedIn, null)).toBe('Ana')
        // A profile read for someone else is not theirs.
        expect(shownName(signedIn, {...OWN, id: 'profile-ben-00000001'})).toBe('Ana')
        expect(shownName({kind: 'refused', profile: ANA, reason: 'suspended'}, OWN)).toBe('Ana the Bard')
        expect(shownName({kind: 'signed-out', ended: true}, OWN)).toBeNull()
    })

    it('counts the songs only on this device, and how full the account is', () => {
        const synced = new Map([['a', {}], ['b', {}]])
        expect(localSongCount([{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: null}], synced)).toBe(2)
        expect(allowanceShare({used: 12, allowed: 50})).toBeCloseTo(0.24)
        expect(allowanceShare({used: 60, allowed: 50})).toBe(1)
        expect(allowanceShare({used: 0, allowed: 0})).toBe(1)
    })

    it('says the days a deleted song is kept, rounded up and never below zero, in the language', () => {
        const now = Date.UTC(2026, 11, 1, 12)
        expect(daysLeft(new Date(now + 12 * DAY - 1000), now)).toBe(12)
        expect(daysLeft(new Date(now + 1), now)).toBe(1)
        expect(daysLeft(new Date(now - DAY), now)).toBe(0)
        expect(inDays(12, 'en')).toBe('in 12 days')
        expect(inDays(1, 'en')).toBe('tomorrow')
        expect(inDays(12, 'ru')).toBe('через 12 дней')
    })

    it('knows the two Apps by the names they give themselves', () => {
        expect(musicGameOf('genshin')).toBe('genshin')
        expect(musicGameOf('other')).toBeNull()
        expect(appNamesOf('sky')).toEqual({app: 'Sky Music', otherApp: 'Genshin Music'})
        expect(appNamesOf('genshin')).toEqual({app: 'Genshin Music', otherApp: 'Sky Music'})
    })

    it('words every kind of notice with its reason', () => {
        const base = {id: 'n1', at: new Date(), read: false}
        const song = {id: 's1', title: 'Old Tune'}
        const notices: Notice[] = [
            {...base, kind: 'song-hidden', song, reason: 'misleading'},
            {...base, kind: 'song-restored', song, reason: 'mistake'},
            {...base, kind: 'profile-hidden', reason: 'spam-links'},
            {...base, kind: 'profile-restored', reason: 'reviewed'},
        ]
        expect(notices.map(noticeText)).toEqual([
            'Your song "Old Tune" was hidden from the Song Library. Its title or description does not match the song.',
            'Your song "Old Tune" is in the Song Library again. It was hidden by mistake.',
            'Your profile was hidden from the Song Library. Its links are spam.',
            'Your profile is shown in the Song Library again. It was looked at again, and it follows the rules.',
        ])
    })
})
