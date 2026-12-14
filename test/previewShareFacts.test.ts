import {describe, expect, it} from 'vite-plus/test'
import {gzipSync, strToU8} from 'fflate'
import {factsOfSongFile} from '../src/lib/server/previewShareFacts'
import {sharedFacts} from '../src/lib/music/sharedSong'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {SONG_FILE_MAX_UNPACKED_BYTES} from '../src/lib/music/contract'
import {CARD_INSTRUMENTS} from '../src/lib/music/library/previewCard'
import {buildComposedSong} from './builders'

// What a Share Link's picture shows of its song, worked out from the song's file as the endpoint
// draws (src/lib/server/previewShareFacts.ts): the link's read gives none of it.

const stored = () => ({...buildComposedSong().serialize(), name: 'Starfall Overture'})

describe('the facts of a shared song\'s file', () => {
    it('are the instruments, the length and the Complexity the page works out from the same file', async () => {
        const song = stored()
        const facts = await factsOfSongFile(encodeSongFile(song))
        const onThePage = await sharedFacts(song)
        if (facts === null || onThePage === null) throw new Error('no facts')
        const instruments = [...new Set(onThePage.instruments)]
        expect(instruments.length).toBeGreaterThan(0)
        expect(facts.instruments).toEqual(instruments.slice(0, CARD_INSTRUMENTS))
        expect(facts.moreInstruments).toBe(Math.max(0, instruments.length - CARD_INSTRUMENTS))
        expect(facts.complexity).toBe(onThePage.complexity)
        expect(Number.isInteger(facts.lengthS) && facts.lengthS >= 0).toBe(true)
    })

    it('are none for a file that is no song: not gzip, not JSON, not an object, or not what the format reads', async () => {
        expect(await factsOfSongFile(new Uint8Array())).toBeNull()
        expect(await factsOfSongFile(strToU8('{"name":"x"}'))).toBeNull()
        expect(await factsOfSongFile(gzipSync(strToU8('not json')))).toBeNull()
        expect(await factsOfSongFile(gzipSync(strToU8('[1,2,3]')))).toBeNull()
        expect(await factsOfSongFile(gzipSync(strToU8('{"name":"x"}')))).toBeNull()
    })

    it('are none for a file that says it unpacks past what the service takes, which is never unpacked', async () => {
        const file = encodeSongFile(stored())
        const lying = Uint8Array.from(file)
        new DataView(lying.buffer).setUint32(lying.length - 4, SONG_FILE_MAX_UNPACKED_BYTES + 1, true)
        expect(await factsOfSongFile(lying)).toBeNull()
        expect(await factsOfSongFile(file)).not.toBeNull()
    })
})
