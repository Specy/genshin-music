// Why the account did not take a song, in the person's words (src/lib/music/refusals.ts): each
// refusal the sync engine keeps comes to what the person can do about it, and the Error logs page
// gets the cause beside the words.
import {describe, expect, it} from 'vite-plus/test'
import {refusalCause, refusalKindOf, songRefusalText} from '../src/lib/music/refusals'
import type {SongRefusal} from '../src/lib/sync/memory'

const ALLOWANCE = {allowed: 50, used: 50}

describe('refusalKindOf', () => {
    it('tells each refusal apart by what the person can do', () => {
        const cases: [SongRefusal, string][] = [
            [{code: 'NOT_A_SONG', reason: 'old-version', edit: 1}, 'app-outdated'],
            [{code: 'NOT_A_SONG', reason: 'newer-version', edit: 1}, 'newer-song'],
            [{code: 'NOT_A_SONG', reason: 'invalid', edit: 1}, 'unreadable'],
            [{code: 'NOT_A_SONG', reason: 'not-a-song', edit: 1}, 'unreadable'],
            [{code: 'NOT_A_SONG', reason: 'not-json', edit: 1}, 'unreadable'],
            [{code: 'NOT_A_SONG', reason: 'not-compressed', edit: 1}, 'unreadable'],
            [{code: 'NOT_A_SONG', reason: 'too-large-unpacked', edit: 1}, 'too-large'],
            [{code: 'FILE_TOO_LARGE', edit: 1}, 'too-large'],
            [{code: 'INPUT_REFUSED', edit: 1, tries: 1, until: 5}, 'retried'],
            [{code: 'VERSION_NOT_READ', version: 2, tries: 1, until: 5}, 'newer-elsewhere'],
            [{code: 'ID_NOT_TAKEN'}, 'other'],
        ]
        for (const [refusal, kind] of cases) expect(refusalKindOf(refusal, ALLOWANCE), JSON.stringify(refusal)).toBe(kind)
        expect(refusalKindOf({code: 'ALLOWANCE_FULL'}, ALLOWANCE)).toBe('full')
        expect(refusalKindOf({code: 'ALLOWANCE_FULL'}, null)).toBe('other')
    })
})

describe('songRefusalText', () => {
    it('says why, and what to do', () => {
        const text = (refusal: SongRefusal) => songRefusalText(refusal, 'Scream', null)
        expect(text({code: 'NOT_A_SONG', reason: 'old-version', edit: 1})).toBe(
            'Couldn\'t save "Scream" to your account because this version of the app is out of date. Reload the app to update it. The song stays on this device.')
        expect(text({code: 'NOT_A_SONG', reason: 'newer-version', edit: 1})).toBe(
            'Couldn\'t save "Scream" to your account because a newer version of the app saved it. Reload the app to update it. The song stays on this device.')
        expect(text({code: 'NOT_A_SONG', reason: 'invalid', edit: 1})).toBe(
            'Couldn\'t save "Scream" to your account because your account couldn\'t read it as a song. The song stays on this device, and the Error logs have the details.')
        expect(text({code: 'INPUT_REFUSED', edit: 1, tries: 1, until: 5})).toBe(
            'Couldn\'t save "Scream" to your account yet. The song stays on this device, and the app will try again later. If it keeps happening, update the app.')
        expect(text({code: 'VERSION_NOT_READ', version: 2, tries: 1, until: 5})).toBe(
            'A newer version of the app saved "Scream" to your account. This version can\'t open the updated song. Reload the app to update it. Your copy stays on this device.')
        expect(text({code: 'ID_NOT_TAKEN'})).toBe('Couldn\'t save "Scream" to your account. It stays on this device.')
        expect(text({code: 'ALLOWANCE_FULL'})).toBe('Couldn\'t save "Scream" to your account. It stays on this device.')
    })
})

describe('refusalCause', () => {
    it('says the cause, with the reason the service gave, and never the song', () => {
        expect(refusalCause({code: 'NOT_A_SONG', reason: 'old-version', edit: 3})).toBe('NOT_A_SONG (old-version)')
        expect(refusalCause({code: 'FILE_TOO_LARGE', edit: 1})).toBe('FILE_TOO_LARGE')
    })
})
