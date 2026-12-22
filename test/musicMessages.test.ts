import {readFileSync, readdirSync} from 'node:fs'
import {describe, expect, it} from 'vite-plus/test'
import {HANDLE_RULES_MESSAGE, messageOf, musicText, signInReturnMessage, type MusicMessage} from '../src/lib/music/messages'
import type {MusicError} from '../src/lib/music/contract'
import {i18n_en} from '../src/lib/i18n/locales/en'

// What the App says for each of the music Contract's codes (src/lib/music/messages.ts), and that
// every language says it with the same values in it.

const EVERY_CODE: readonly MusicError[] = [
    {code: 'SIGNED_OUT'},
    {code: 'ACCOUNT_REFUSED', reason: 'suspended'},
    {code: 'ACCOUNT_REFUSED', reason: 'closed'},
    {code: 'ACCOUNT_REFUSED', reason: 'removed'},
    {code: 'RETURN_NOT_ALLOWED'},
    {code: 'SONG_NOT_FOUND'},
    {code: 'VERSION_MOVED_ON', version: 3},
    {code: 'FILE_TOO_LARGE', maxBytes: 1024},
    {code: 'ALLOWANCE_FULL', allowed: 50, used: 50},
    {code: 'FOLDER_LIMIT_REACHED', max: 200},
    {code: 'RATE_LIMITED', retryAfterSeconds: 30},
    {code: 'PLACE_FORGOTTEN'},
    {code: 'NO_ANSWER'},
    {code: 'INPUT_REFUSED'},
    {code: 'APP_OUT_OF_DATE'},
    {code: 'NOT_A_SONG', reason: 'old-version'},
    {code: 'NOT_A_SONG', reason: 'newer-version'},
    {code: 'NOT_A_SONG', reason: 'not-json'},
    {code: 'FILE_REMEMBERS_LIBRARY'},
    {code: 'WRONG_GAME', game: 'sky'},
    {code: 'CHART_NOT_ACCEPTED'},
    {code: 'EMPTY_SONG', minNotes: 10, minLengthMs: 2000},
    {code: 'ALREADY_IN_LIBRARY', song: 'published-song-00001', own: false},
    {code: 'NOTES_HIDDEN_BY_OWNER'},
    {code: 'REMIX_NOT_FOUND'},
    {code: 'TEXT_REFUSED', fields: ['title']},
    {code: 'TEXT_CHECK_UNAVAILABLE'},
    {code: 'PUBLISHING_LIMIT_REACHED', limit: 10, retryAfterSeconds: 60},
    {code: 'PUBLISHED_SONG_NOT_FOUND'},
    {code: 'REMIX_OF_ITSELF'},
    {code: 'GAME_CHANGED', game: 'genshin'},
    {code: 'REVIEW_OF_OWN_SONG'},
    {code: 'AUTHOR_NOT_FOUND'},
    {code: 'NOT_A_REMIX'},
    {code: 'NOTICE_NOT_FOUND'},
    {code: 'HANDLE_TAKEN'},
    {code: 'HANDLE_RESERVED'},
    {code: 'HANDLE_CHANGED_RECENTLY', changeAfter: new Date(Date.UTC(2026, 11, 12))},
    {code: 'CURSOR_NOT_VALID'},
]

/** The codes a page shows another way than in words. */
const SHOWN_OTHERWISE = ['SONG_NOT_FOUND', 'VERSION_MOVED_ON', 'PLACE_FORGOTTEN', 'NOTICE_NOT_FOUND', 'CURSOR_NOT_VALID', 'FILE_REMEMBERS_LIBRARY']

const placeholders = (text: string) => [...new Set([...text.matchAll(/{{(\w+)}}/g)].map(match => match[1]))].sort()

const english: Record<string, string> = i18n_en.music

function expectComplete(message: MusicMessage) {
    expect(Object.keys(english)).toContain(message.key)
    expect(Object.keys(message.values ?? {}).sort()).toEqual(placeholders(english[message.key]))
}

describe('the music messages', () => {
    it('word every code of the Contract, with every value its text names, but those shown another way', () => {
        for (const error of EVERY_CODE) {
            const message = messageOf(error, {locale: 'en'})
            if (SHOWN_OTHERWISE.includes(error.code)) {
                expect(message, error.code).toBeNull()
                continue
            }
            if (message === null) throw new Error(`no message for ${error.code}`)
            expectComplete(message)
        }
    })

    it('word a refusal the way the place it was met needs', () => {
        expectComplete({key: 'file_too_large', values: {song_name: 'x'}})
        expect(messageOf({code: 'FILE_TOO_LARGE', maxBytes: 1}, {songName: 'Starfall'})).toEqual({key: 'file_too_large', values: {song_name: 'Starfall'}})
        expect(messageOf({code: 'TEXT_REFUSED', fields: ['name']}, {profile: true})).toEqual({key: 'profile_text_refused'})
        expect(messageOf({code: 'TEXT_CHECK_UNAVAILABLE'}, {profile: true})).toEqual({key: 'profile_check_unavailable'})
        expect(musicText({key: 'allowance_full', values: {used: 50, allowed: 50}}))
            .toBe('Your account is full. Songs from Genshin Music and Sky Music count toward the same limit (50 of 50). In either app, you can delete a song from your account or keep it only on this device.')
        expect(musicText(messageOf({code: 'WRONG_GAME', game: 'sky'}) ?? {key: 'no_answer'}))
            .toBe('This song is for Sky Music. Publish it from Sky Music.')
        expect(musicText(messageOf({code: 'HANDLE_CHANGED_RECENTLY', changeAfter: new Date(Date.UTC(2026, 11, 12, 12))}, {locale: 'en-GB'}) ?? {key: 'no_answer'}))
            .toBe('You can change your handle again on 12 December 2026.')
        expectComplete(HANDLE_RULES_MESSAGE)
        // A call the service could not take is never said as being offline.
        expect(musicText(messageOf({code: 'INPUT_REFUSED'}) ?? {key: 'no_answer'})).toBe(
            "Couldn't send this. Check what you entered and try again. If it keeps happening, update the app.")
    })

    it('say how long to wait as the service gives it, in seconds, minutes or hours rounded up, the way each language says a wait', () => {
        const waitIn = (error: MusicError, locale: string) => messageOf(error, {locale})?.values?.wait
        expect(waitIn({code: 'RATE_LIMITED', retryAfterSeconds: 30}, 'en')).toBe('in 30 seconds')
        expect(waitIn({code: 'RATE_LIMITED', retryAfterSeconds: 61}, 'en')).toBe('in 2 minutes')
        expect(waitIn({code: 'PUBLISHING_LIMIT_REACHED', limit: 10, retryAfterSeconds: 5 * 60 * 60 + 1}, 'en')).toBe('in 6 hours')
        expect(waitIn({code: 'PUBLISHING_LIMIT_REACHED', limit: 10, retryAfterSeconds: 23 * 60 * 60}, 'ru')).toBe('через 23 часа')
        expect(waitIn({code: 'RATE_LIMITED', retryAfterSeconds: 30}, 'ko')).toBe('30초 후')
        expect(musicText(messageOf({code: 'RATE_LIMITED', retryAfterSeconds: 30}, {locale: 'en'}) ?? {key: 'no_answer'}))
            .toBe('Too many requests. Try again in 30 seconds.')
        expect(musicText(messageOf({code: 'PUBLISHING_LIMIT_REACHED', limit: 10, retryAfterSeconds: 7200}, {locale: 'en'}) ?? {key: 'no_answer'}))
            .toBe('You\'ve reached your daily publishing limit. Publish again in 2 hours.')
    })

    it('word a return from the accounts site', () => {
        expect(signInReturnMessage({kind: 'signed-in'}, 'Ana')).toEqual({key: 'signed_in_as', values: {name: 'Ana'}})
        expect(signInReturnMessage({kind: 'signed-in'}, null)).toEqual({key: 'signed_in'})
        expect(signInReturnMessage({kind: 'refused', reason: 'removed'}, null)).toEqual({key: 'account_removed'})
        expect(signInReturnMessage({kind: 'failed', reason: 'cancelled'}, null)).toEqual({key: 'sign_in_cancelled'})
        expect(signInReturnMessage({kind: 'failed', reason: 'rate_limited', retryAfterSeconds: 60}, null, 'en')).toEqual({key: 'rate_limited', values: {wait: 'in 1 minute'}})
        expect(signInReturnMessage({kind: 'failed', reason: 'unreadable'}, null)).toEqual({key: 'sign_in_failed'})
    })

    it('are said in every language with the values the English names, and none left in English', () => {
        const languages = readdirSync('static/locales').filter(name => name.endsWith('.json') && name !== 'en.json')
        expect(languages).toHaveLength(11)
        for (const language of languages) {
            const music: Record<string, string> = JSON.parse(readFileSync(`static/locales/${language}`, 'utf8')).music
            for (const [key, text] of Object.entries(english)) {
                expect(placeholders(music[key]), `${language} ${key}`).toEqual(placeholders(text))
                // A choice of particle or ending left for the reader, such as Korean 을(를).
                expect(music[key], `${language} ${key}`).not.toMatch(/[^\s(]\((으|은|는|을|를|이|가|과|와|이)\)|\((으|은|는|을|를|이|가|과|와)\)[가-힣]/)
                if (key !== 'sign_in') expect(music[key], `${language} ${key}`).not.toBe(text)
            }
        }
    })
})
