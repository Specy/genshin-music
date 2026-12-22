import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// A save made on a connection that does not answer (a train, a lift): what it would load neither
// comes nor fails. The person's song is written all the same, by every editor and by the recorder,
// which all write what savedForm or stampSaved made of it (src/lib/music/lastEditor.ts).

const {arrived, formatArrives} = vi.hoisted(() => {
    let arrives = () => {}
    const arrived = new Promise<void>(resolve => { arrives = resolve })
    return {arrived, formatArrives: () => arrives()}
})
vi.mock('@specy/song-format', async importOriginal => {
    await arrived
    return importOriginal()
})
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/composer'), state: {}, status: 200}}))

import {savedForm} from '../src/lib/music/lastEditor'
import {FORMAT_WAIT_MS} from '../src/lib/music/receipts'
import {buildComposedSong, buildRecordedSong} from './builders'

afterEach(() => {
    vi.useRealTimers()
})

describe('a save while the code that reads the notes does not come', () => {
    it('is written as it is after a moment, the next ones at once, and says who edited it once the code is there', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const recording = buildRecordedSong()
        const expected = recording.serialize()
        let written: unknown = null
        const saving = savedForm(recording).then(saved => { written = saved })
        await vi.advanceTimersByTimeAsync(FORMAT_WAIT_MS - 1)
        expect(written).toBeNull()
        await vi.advanceTimersByTimeAsync(1)
        await saving
        expect(written).toEqual(expected)

        // The load goes on, and no save waits for it a second time.
        const song = buildComposedSong()
        expect(await savedForm(song)).toEqual(song.serialize())
        expect(song.updatedAt).toBeUndefined()

        formatArrives()
        vi.useRealTimers()
        await vi.waitFor(async () => {
            expect((await savedForm(song, 1_765_500_000_000)).updatedAt).toBe(1_765_500_000_000)
        })
    })
})
