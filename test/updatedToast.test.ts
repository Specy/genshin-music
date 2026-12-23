/** The one notice a returning person gets after an update: its words, their language, its way on. */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readFileSync} from 'node:fs'

const goto = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('$app/navigation', () => ({goto, beforeNavigate: vi.fn(), afterNavigate: vi.fn(), onNavigate: vi.fn()}))

import {sayUpdated} from '../src/lib/components/shell/updateNotice'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {CHANGELOG} from '../src/lib/core/changelog'
import {i18n} from '../src/lib/i18n/i18n'

const spanish = JSON.parse(readFileSync('static/locales/es.json', 'utf8'))

beforeEach(() => {
    logger.clearToasts()
    goto.mockClear()
})
afterEach(async () => {
    await i18n.changeLanguage('en')
})

describe('the notice of an update', () => {
    it('tells the first changes of the version, and opens the changelog', () => {
        const [latest] = CHANGELOG
        sayUpdated(latest.version)
        const [toast] = logger.toasts
        expect(toast.heading).toBe(`Updated to version ${latest.version}`)
        expect(toast.text).toBe(latest.changes.slice(0, 3).map(change => `- ${change}`).join('\n'))
        expect(toast.actions.map(action => action.text)).toEqual(['Changelog'])
        logger.act(toast.id, toast.actions[0])
        expect(goto).toHaveBeenCalledWith('/changelog')
    })

    it('says them in the language the App is in', async () => {
        for (const key of Object.keys(spanish)) i18n.addResourceBundle('es', key, spanish[key])
        await i18n.changeLanguage('es')
        sayUpdated('6.0.0')
        const changes = spanish.versions['6-0-0']
        expect(logger.toasts[0].text).toBe([1, 2, 3].map(at => `- ${changes[`change-${at}`]}`).join('\n'))
    })

    it('has every change of the latest version in the words the changelog page reads, and no others', () => {
        const [latest] = CHANGELOG
        const words: unknown = i18n.getResourceBundle('en', 'versions')[latest.version.replaceAll('.', '-')]
        expect(words).toEqual({
            title: latest.title,
            ...Object.fromEntries(latest.changes.map((change, at) => [`change-${at + 1}`, change])),
        })
    })
})
