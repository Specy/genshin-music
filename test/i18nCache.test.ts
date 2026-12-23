import {describe, expect, it, vi} from 'vite-plus/test'
import {I18nCache, I18N_VERSIONS, type SerializedLocale} from '../src/lib/i18n/i18nCache'
import type {AppI18N} from '../src/lib/i18n/i18n'
import {i18n_en} from '../src/lib/i18n/locales/en'

// The locales of the App's other languages, kept in its database (src/lib/i18n/i18nCache.ts): a page
// the server rendered in Italian is taken over in Italian even where the database fails, as in a
// private window, since the locale fetched is the answer whether or not it could be kept.

const en: AppI18N = i18n_en
const ITALIAN: AppI18N = {...en, common: {...en.common, cancel: 'Annulla'}}

const answering = (locale: AppI18N) => vi.fn(async (_address: string) => new Response(JSON.stringify(locale), {status: 200}))

function failingStore() {
    const broken = async () => { throw new Error('IndexedDB is not available') }
    return {findOne: vi.fn(broken), insert: vi.fn(broken), update: vi.fn(broken)}
}

function memoryStore(kept: SerializedLocale | null) {
    let held = kept
    return {
        findOne: vi.fn(async () => held),
        insert: vi.fn(async (locale: SerializedLocale) => { held = locale }),
        update: vi.fn(async (_query: unknown, locale: SerializedLocale) => { held = locale }),
        held: () => held,
    }
}

describe('a locale', () => {
    it('fetched is the answer when the database cannot be read or written', async () => {
        const store = failingStore()
        const fetch = answering(ITALIAN)
        const cache = new I18nCache(() => store, fetch)
        expect((await cache.getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(fetch).toHaveBeenCalledWith('/locales/it.json')
        expect(store.insert).toHaveBeenCalled()
    })

    it('kept at its version is the answer with no fetch; an older one is replaced by the one fetched', async () => {
        const current = memoryStore({id: 'it', version: I18N_VERSIONS.it, locale: ITALIAN})
        const fetch = answering(en)
        expect((await new I18nCache(() => current, fetch).getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(fetch).not.toHaveBeenCalled()
        const older = memoryStore({id: 'it', version: I18N_VERSIONS.it - 1, locale: en})
        expect((await new I18nCache(() => older, answering(ITALIAN)).getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(older.update).toHaveBeenCalled()
        expect(older.held()?.version).toBe(I18N_VERSIONS.it)
    })

    it('kept at an older version is still the answer when none can be fetched; with none kept and none fetched, there is none', async () => {
        const older = memoryStore({id: 'it', version: I18N_VERSIONS.it - 1, locale: ITALIAN})
        const offline = vi.fn(async () => { throw new TypeError('Failed to fetch') })
        expect((await new I18nCache(() => older, offline).getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(await new I18nCache(() => memoryStore(null), offline).getLocale('it')).toBeNull()
        const notFound = vi.fn(async () => new Response('<html>', {status: 404}))
        expect(await new I18nCache(() => failingStore(), notFound).getLocale('it')).toBeNull()
    })
})
