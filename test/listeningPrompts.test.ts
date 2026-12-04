import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// What the person is told when the Listening Limit refuses a song's file
// (src/lib/music/library/listeningPrompts.ts): the App's own question, its words for each refusal,
// "Sign in" as the main answer where signing in helps, and one question at a time.

const signIn = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../src/lib/music/account', () => ({signIn}))

import {aboutWait, listeningRefusalText, localTimeOf, sayListeningRefusal} from '../src/lib/music/library/listeningPrompts'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

const NOW = new Date('2026-12-03T10:00:00Z')

afterEach(() => {
    asyncPromptStore.clearAll()
    signIn.mockClear()
})

describe('the words of each refusal', () => {
    it('with no pass to be had, or a check that did not pass: sign in to keep listening', () => {
        for (const refusal of [{code: 'PASS_NEEDED'}, {code: 'CHECK_FAILED'}] as const)
            expect(listeningRefusalText(refusal, NOW, 'en')).toEqual({text: 'Sign in to keep listening to songs from the library.', signIn: true})
    })

    it('signed out, past a limit: sign in, or try again in about the time it says', () => {
        const said = listeningRefusalText({code: 'LISTENING_LIMIT_REACHED', signedIn: false, per: 'hour', limit: 30, retryAfterSeconds: 17 * 60}, NOW, 'en')
        expect(said).toEqual({text: "You've listened to a lot of songs from the library. Sign in to keep listening, or try again in about 20 minutes.", signIn: true})
        expect(listeningRefusalText({code: 'LISTENING_LIMIT_REACHED', signedIn: false, per: 'day', limit: 100, retryAfterSeconds: 5 * 3600 - 100}, NOW, 'en').text)
            .toBe("You've listened to a lot of songs from the library. Sign in to keep listening, or try again in about 5 hours.")
    })

    it('signed in, past the day\'s limit: how many, and from when in the person\'s own time, with no sign-in offered', () => {
        const retry = 14 * 3600
        const said = listeningRefusalText({code: 'LISTENING_LIMIT_REACHED', signedIn: true, per: 'day', limit: 300, retryAfterSeconds: retry}, NOW, 'en')
        const at = localTimeOf(new Date(NOW.getTime() + retry * 1000), NOW, 'en')
        expect(said).toEqual({text: `You've reached today's limit of 300 different songs from the library. You can open more from ${at}. Songs you've already opened today still play.`, signIn: false})
        expect(listeningRefusalText({code: 'LISTENING_LIMIT_REACHED', signedIn: true, per: 'hour', limit: 50, retryAfterSeconds: 600}, NOW, 'en'))
            .toEqual({text: "You've listened to a lot of songs from the library. Try again in about 10 minutes.", signIn: false})
    })

    it('says a wait never much sooner than the service, and a time with its day when it is another', () => {
        expect(aboutWait(30, 'en')).toBe('5 minutes')
        expect(aboutWait(21 * 60, 'en')).toBe('25 minutes')
        expect(aboutWait(55 * 60, 'en')).toBe('1 hour')
        expect(aboutWait(90 * 60, 'en')).toBe('2 hours')
        const later = new Date(NOW.getTime() + 60_000)
        expect(localTimeOf(later, NOW, 'en')).toBe(new Intl.DateTimeFormat('en', {hour: 'numeric', minute: '2-digit'}).format(later))
        const tomorrow = new Date(NOW.getTime() + 30 * 3600_000)
        expect(localTimeOf(tomorrow, NOW, 'en')).toBe(new Intl.DateTimeFormat('en', {weekday: 'long', hour: 'numeric', minute: '2-digit'}).format(tomorrow))
    })
})

describe('the question', () => {
    it('is the App\'s own, with Sign in as its main answer, which signs in', async () => {
        const asked = sayListeningRefusal({code: 'PASS_NEEDED'})
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        expect(asyncPromptStore.selectState.question).toBe('Sign in to keep listening to songs from the library.')
        expect(asyncPromptStore.selectState.options.map(option => [option.text, option.tone])).toEqual([['Sign in', 'main'], ['Not now', 'quiet']])
        expect(asyncPromptStore.selectState.focus).toBe(0)
        // A second refusal while it is open asks nothing more.
        await sayListeningRefusal({code: 'CHECK_FAILED'})
        asyncPromptStore.answerSelect('sign-in')
        await asked
        expect(signIn).toHaveBeenCalledTimes(1)
    })

    it('"Not now" closes it and signs nothing in; signed in, it offers only to close it', async () => {
        const asked = sayListeningRefusal({code: 'LISTENING_LIMIT_REACHED', signedIn: false, per: 'hour', limit: 30, retryAfterSeconds: 600})
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        asyncPromptStore.answerSelect('not-now')
        await asked
        expect(signIn).not.toHaveBeenCalled()
        const signedIn = sayListeningRefusal({code: 'LISTENING_LIMIT_REACHED', signedIn: true, per: 'day', limit: 300, retryAfterSeconds: 600})
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        expect(asyncPromptStore.selectState.options.map(option => option.text)).toEqual(['Ok'])
        asyncPromptStore.answerSelect('ok')
        await signedIn
        expect(signIn).not.toHaveBeenCalled()
    })
})
