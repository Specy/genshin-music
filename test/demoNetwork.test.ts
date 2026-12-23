import {describe, expect, it, vi} from 'vite-plus/test'
import {ReaderPassKeeper, type ListeningRefusal} from '../src/lib/music/library/readerPass'
import {standInCheck} from '../src/lib/music/library/readerCheck'

// The demo's moving network (`?music-demo-network=moving`, src/lib/music/demoService.ts): the reader
// moves once, before the second read of a file, to an address whose no-pass allowance is used up,
// so that the pass it holds is refused with PASS_NEEDED, and the App gets a new pass and reads once
// more, once.

describe("the demo's moving network", () => {
    it('refuses the pass once, after the first read, and the keeper renews it and reads again', async () => {
        window.history.replaceState(null, '', '/?music-demo&music-demo-network=moving')
        const {openDemoService} = await import('../src/lib/music/demoService')
        const service = await openDemoService()
        const listed = await service.public.songs.list({game: 'genshin'})
        const sky = await service.public.songs.list({game: 'sky'})
        const songs = [...(listed.ok ? listed.value.songs : []), ...(sky.ok ? sky.value.songs : [])].slice(0, 3)
        expect(songs).toHaveLength(3)
        const answers: string[] = []
        const file = service.public.songs.file
        vi.spyOn(service.public.songs, 'file').mockImplementation(async input => {
            const answer = await file(input)
            answers.push(answer.ok ? 'ok' : answer.error.code)
            return answer
        })
        const passes = vi.spyOn(service.library, 'readerPass')
        const said: ListeningRefusal[] = []
        const keeper = new ReaderPassKeeper({now: () => Date.now(), session: () => 0, check: () => standInCheck('passed'), say: refusal => said.push(refusal)})
        for (const song of songs) expect((await keeper.readFile(service, song)).ok).toBe(true)
        expect(answers).toEqual(['ok', 'PASS_NEEDED', 'ok', 'ok'])
        // The first pass (asked with no check, then with it), and one more after the refusal.
        expect(passes.mock.calls.filter(([input]) => input.check !== undefined)).toHaveLength(2)
        expect(said).toEqual([])
        window.history.replaceState(null, '', '/')
    })
})
