import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// The root layout's load in the browser, as it takes over a page the server rendered in another
// language than English (src/routes/+layout.ts): with that language's strings it is taken over in
// it; with none to be had, in English, and the page says English.

const loaded = vi.hoisted(() => ({answer: true, asked: [] as string[]}))
vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))
vi.mock('$i18n/i18n', async importOriginal => ({
    ...(await importOriginal<typeof import('../src/lib/i18n/i18n')>()),
    i18n: {language: 'en'},
    setI18nLanguage: async (_i18n: unknown, lang: string) => {
        loaded.asked.push(lang)
        return loaded.answer
    },
}))

import {load} from '../src/routes/+layout'

const run: (...args: never[]) => unknown = load

afterEach(() => {
    document.documentElement.lang = ''
    loaded.asked.length = 0
})

describe('a page the server rendered in Italian, taken over', () => {
    it('loads Italian first, and keeps <html lang>', async () => {
        loaded.answer = true
        document.documentElement.lang = 'it'
        await run()
        expect(loaded.asked).toEqual(['it'])
        expect(document.documentElement.lang).toBe('it')
    })

    it('with no Italian to be had, is English and says so', async () => {
        loaded.answer = false
        document.documentElement.lang = 'it'
        await run()
        expect(loaded.asked).toEqual(['it'])
        expect(document.documentElement.lang).toBe('en')
    })
})
