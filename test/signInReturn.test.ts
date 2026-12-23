// The App's reader of the return of a sign-in (src/lib/music/signInReturn.ts), held to the
// Contract's package: its own tests (specy-services, packages/specy-client/test/sign-in/sign-in.test.ts,
// at the server's commit 9beb217), run against the App's reader under the package's names and shapes,
// so that the package can take its place by its import alone.
import {describe, expect, it} from 'vite-plus/test'
import {readSignInReturn} from '../src/lib/music/signInReturn'
import {
    SIGN_IN_FAILURES,
    SIGN_IN_REFUSALS,
    SIGN_IN_RETURN_PARAMS,
    UNREADABLE_RETURN,
    type SignInReturn,
} from '../src/lib/music/contract'

const APP = 'https://sky-music.specy.app/composer?song=abc#top'

/** The App's address as the App Service sends the browser back to it, with these parameters. */
function cameBackTo(params: Readonly<Record<string, string>>): string {
    const url = new URL(APP)
    for (const [name, value] of Object.entries(params)) url.searchParams.append(name, value)
    return url.href
}

const { result: RESULT, reason: REASON, retryAfter: RETRY_AFTER } = SIGN_IN_RETURN_PARAMS
const UNREADABLE: SignInReturn = { kind: 'failed', reason: UNREADABLE_RETURN }

describe('reading the return of a sign-in', () => {
    it('reads every result the App Service writes, and gives the address back without it', () => {
        const written: [Record<string, string>, SignInReturn][] = [
            [{ [RESULT]: 'signed-in' }, { kind: 'signed-in' }],
            ...SIGN_IN_REFUSALS.map((reason): [Record<string, string>, SignInReturn] => [
                { [RESULT]: 'refused', [REASON]: reason },
                { kind: 'refused', reason }
            ]),
            ...SIGN_IN_FAILURES.map((reason): [Record<string, string>, SignInReturn] =>
                reason === 'rate_limited'
                    ? [
                          { [RESULT]: 'failed', [REASON]: reason, [RETRY_AFTER]: '60' },
                          { kind: 'failed', reason, retryAfterSeconds: 60 }
                      ]
                    : [
                          { [RESULT]: 'failed', [REASON]: reason },
                          { kind: 'failed', reason }
                      ]
            )
        ]
        expect(written).toHaveLength(1 + 3 + 10)
        for (const [params, expected] of written) {
            expect(readSignInReturn(cameBackTo(params))).toEqual({ result: expected, address: APP })
            expect(readSignInReturn(new URL(cameBackTo(params))).result).toEqual(expected)
        }
    })

    it('reads none, and leaves the address as it is, when the address carries no result', () => {
        for (const address of [APP, 'https://sky-music.specy.app/?reason=mine&retry_after=3', 'not an address']) {
            expect(readSignInReturn(address)).toEqual({ result: null, address })
        }
    })

    it('reads a result it does not know as a failure it names, and takes it out of the address too', () => {
        const unknown: Record<string, string>[] = [
            { [RESULT]: 'maybe' },
            { [RESULT]: '' },
            { [RESULT]: 'failed' },
            { [RESULT]: 'failed', [REASON]: 'because' },
            { [RESULT]: 'refused' },
            { [RESULT]: 'refused', [REASON]: 'expired' },
            { [RESULT]: 'failed', [REASON]: 'closed' },
            { [RESULT]: 'signed-in', [REASON]: 'expired' },
            { [RESULT]: 'signed-in', [RETRY_AFTER]: '5' },
            { [RESULT]: 'failed', [REASON]: 'expired', [RETRY_AFTER]: '5' },
            { [RESULT]: 'refused', [REASON]: 'closed', [RETRY_AFTER]: '5' },
            { [RESULT]: 'failed', [REASON]: 'rate_limited' },
            ...['0', '-1', '1.5', '1e3', ' 5', 'soon', '9'.repeat(20)].map((seconds) => ({
                [RESULT]: 'failed',
                [REASON]: 'rate_limited',
                [RETRY_AFTER]: seconds
            }))
        ]
        for (const params of unknown) {
            expect(readSignInReturn(cameBackTo(params))).toEqual({ result: UNREADABLE, address: APP })
        }
        const twice = new URL(APP)
        twice.searchParams.append(RESULT, 'signed-in')
        twice.searchParams.append(RESULT, 'signed-in')
        expect(readSignInReturn(twice)).toEqual({ result: UNREADABLE, address: APP })
        const twoReasons = new URL(cameBackTo({ [RESULT]: 'failed', [REASON]: 'expired' }))
        twoReasons.searchParams.append(REASON, 'cancelled')
        expect(readSignInReturn(twoReasons)).toEqual({ result: UNREADABLE, address: APP })
    })

    it("keeps the rest of the App's address, and leaves no empty query", () => {
        expect(readSignInReturn('https://genshin-music.specy.app/?signin=signed-in').address).toBe(
            'https://genshin-music.specy.app/'
        )
        expect(
            readSignInReturn('https://genshin-music.specy.app/a/b?x=1&signin=failed&reason=expired&y=2#h').address
        ).toBe('https://genshin-music.specy.app/a/b?x=1&y=2#h')
    })
})
