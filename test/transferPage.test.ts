import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/transfer'), state: {}, status: 200}}))

import Transfer from '../src/routes/transfer/+page.svelte'
import {fileService} from '../src/lib/core/Services/FileService'
import {game} from '$game'
import {logger} from '../src/lib/stores/LoggerStore.svelte'

// The page that says how to bring songs from the address where the App used to live: a backup
// downloaded there, and imported here.

let page: ReturnType<typeof mount>

beforeEach(() => {
    page = mount(Transfer, {target: document.body})
    flushSync()
})

afterEach(async () => {
    await unmount(page)
    vi.restoreAllMocks()
})

function pick(content: string) {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (input === null) throw new Error('no file picker')
    Object.defineProperty(input, 'files', {value: [new File([content], 'all.genshinbackup')], configurable: true})
    input.dispatchEvent(new Event('change', {bubbles: true}))
}

describe('the transfer page', () => {
    it("opens the old site's backup page in a tab of its own, and names its button", () => {
        const link = document.querySelector<HTMLAnchorElement>(`a[href="${game.display.oldAddress}/backup"]`)
        expect(link?.target).toBe('_blank')
        expect(game.display.oldAddress).toMatch(/^https:\/\/specy\.github\.io\/(genshin|sky)Music$/)
        expect(document.body.textContent).toContain('Download all backup')
        expect(document.body.textContent).not.toContain('{{')
    })

    it('imports the backup picked', async () => {
        const imported = vi.spyOn(fileService, 'importAndLog').mockImplementation(async () => {})
        pick('[{"name": "Moonlit Path"}]')
        await vi.waitFor(() => expect(imported).toHaveBeenCalledWith([{name: 'Moonlit Path'}]))
    })

    it('says so when the file cannot be read', async () => {
        const said = vi.spyOn(logger, 'error').mockImplementation(() => {})
        pick('not a backup')
        await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1))
    })
})
