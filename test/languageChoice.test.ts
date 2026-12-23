import {describe, expect, it} from 'vite-plus/test'
import {
    acceptedLanguages,
    chooseLanguage,
    cookieLanguage,
    LANGUAGE_COOKIE,
    languageCookie,
    languageOfTag,
} from '../src/lib/i18n/languageChoice'
import {i18n, isLanguageLoaded, setI18nLanguage} from '../src/lib/i18n/i18n'
import {loadServerLanguage} from '../src/lib/server/serverLanguage'
import {renderInRequestLanguage, renderLanguageFrom} from '../src/lib/i18n/renderLanguage'
import type {AppLanguage} from '../src/lib/i18n/i18n'

// The language a page is rendered in, chosen on the server (src/lib/i18n/languageChoice.ts,
// src/hooks.server.ts): the cookie, else Accept-Language, else English; and the cookie the App
// writes whenever the language is set.

describe('the language a page is rendered in', () => {
    it('is the cookie\'s, when it names one of the App\'s languages', () => {
        expect(chooseLanguage('ja', 'it-IT,it;q=0.9')).toBe('ja')
        expect(chooseLanguage('zh-HK', null)).toBe('zh-HK')
        // A cookie that names none is not read: Accept-Language decides.
        expect(chooseLanguage('xx', 'it-IT,it;q=0.9')).toBe('it')
        expect(chooseLanguage('', 'ko')).toBe('ko')
    })

    it('else the first language of Accept-Language the App has, by its weight', () => {
        expect(chooseLanguage(undefined, 'de-DE,de;q=0.9,pt-BR;q=0.8,en;q=0.7')).toBe('pt')
        expect(chooseLanguage(undefined, 'en;q=0.5, es;q=0.9')).toBe('es')
        expect(chooseLanguage(undefined, 'fr;q=1, ru;q=0')).toBe('en')
        expect(chooseLanguage(undefined, 'tr-TR')).toBe('tr')
        expect(chooseLanguage(undefined, 'id')).toBe('id')
    })

    it('reads Chinese by its region or script', () => {
        expect(languageOfTag('zh-CN')).toBe('zh')
        expect(languageOfTag('zh-Hans')).toBe('zh')
        expect(languageOfTag('zh')).toBe('zh')
        expect(languageOfTag('zh-TW')).toBe('zh-TW')
        expect(languageOfTag('zh-Hant')).toBe('zh-TW')
        expect(languageOfTag('zh-Hant-HK')).toBe('zh-HK')
        expect(languageOfTag('zh-hk')).toBe('zh-HK')
        expect(languageOfTag('zh-MO')).toBe('zh-HK')
        expect(languageOfTag('de')).toBeNull()
        expect(languageOfTag('')).toBeNull()
    })

    it('else English', () => {
        expect(chooseLanguage(undefined, null)).toBe('en')
        expect(chooseLanguage(undefined, '')).toBe('en')
        expect(chooseLanguage(undefined, '*')).toBe('en')
        expect(chooseLanguage(undefined, 'de, fr;q=0.8')).toBe('en')
    })

    it('reads Accept-Language as browsers write it, the most wanted first', () => {
        expect(acceptedLanguages('it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7')).toEqual(['it-IT', 'it', 'en-US', 'en'])
        expect(acceptedLanguages(' en ; q=0.2 , ja ')).toEqual(['ja', 'en'])
        expect(acceptedLanguages('en;q=nope, ko')).toEqual(['ko'])
    })
})

describe('the cookie', () => {
    it('holds the language on the App\'s path for a year, Secure on https', () => {
        expect(languageCookie('it', '', true)).toBe(`${LANGUAGE_COOKIE}=it; Path=/; Max-Age=31536000; SameSite=Lax; Secure`)
        expect(languageCookie('zh-TW', '/skyMusic', false)).toBe(`${LANGUAGE_COOKIE}=zh-TW; Path=/skyMusic; Max-Age=31536000; SameSite=Lax`)
        expect(cookieLanguage('a=1; app_language=ko; b=2')).toBe('ko')
        expect(cookieLanguage('app_language=xx')).toBeNull()
        expect(cookieLanguage('')).toBeNull()
    })

    it('is written whenever the language is set in the browser', async () => {
        document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`
        expect(cookieLanguage(document.cookie)).toBeNull()
        expect(await setI18nLanguage(i18n, 'en')).toBe(true)
        expect(cookieLanguage(document.cookie)).toBe('en')
    })
})

describe('the strings on the server', () => {
    it('are read once for each language from the App\'s locales, and a page is rendered in it', async () => {
        const asked: string[] = []
        const fetch = async (input: RequestInfo | URL) => {
            asked.push(String(input))
            return new Response(JSON.stringify({library: {title: 'Libreria dei brani'}}), {status: 200})
        }
        expect(await loadServerLanguage(fetch, 'en')).toBe(true)
        expect(asked).toEqual([])
        expect(isLanguageLoaded('it')).toBe(false)
        expect(await loadServerLanguage(fetch, 'it')).toBe(true)
        expect(await loadServerLanguage(fetch, 'it')).toBe(true)
        expect(asked).toEqual(['/locales/it.json'])
        let request: AppLanguage = 'it'
        renderLanguageFrom(() => request)
        renderInRequestLanguage()
        expect(i18n.t('library:title')).toBe('Libreria dei brani')
        request = 'en'
        renderInRequestLanguage()
        expect(i18n.language).toBe('en')
    })

    it('that cannot be read leave the page in English, and are tried again with the next page', async () => {
        let up = false
        const fetch = async () => (up ? new Response(JSON.stringify({library: {title: '도서관'}})) : new Response('', {status: 503}))
        expect(await loadServerLanguage(fetch, 'ko')).toBe(false)
        up = true
        expect(await loadServerLanguage(fetch, 'ko')).toBe(true)
    })
})
