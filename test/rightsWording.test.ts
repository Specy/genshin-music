import {afterEach, describe, expect, it} from 'vite-plus/test'
import {existsSync, readFileSync} from 'node:fs'
import {AVAILABLE_LANGUAGES, i18n} from '../src/lib/i18n/i18n'
import {RIGHTS_WORDING, shownRights} from '../src/lib/music/library/rightsWording'

// The words a person confirms as they publish (src/lib/music/library/rightsWording.ts): the service
// keeps their version and language, so the words of a version never change, in any language.

const kept: Record<string, {help: string, confirmation: string}> = JSON.parse(
    readFileSync(`docs/legal/rights-confirmation/${RIGHTS_WORDING}.json`, 'utf8')
)

describe('what a person confirms as they publish', () => {
    afterEach(async () => {
        await i18n.changeLanguage('en')
    })

    it('has its words kept in every language', () => {
        expect(Object.keys(kept).sort()).toEqual([...AVAILABLE_LANGUAGES].sort())
    })

    it.each(AVAILABLE_LANGUAGES)('says in %s what is kept for its version; new words take a new version', language => {
        const file = `static/locales/${language}.json`
        const words = language === 'en'
            ? {help: i18n.getResource('en', 'publish', 'rights_help'), confirmation: i18n.getResource('en', 'publish', 'rights_confirmation')}
            : (({publish}) => ({help: publish.rights_help, confirmation: publish.rights_confirmation}))(JSON.parse(readFileSync(file, 'utf8')))
        expect(words).toEqual(kept[language])
    })

    it('goes with the language it is read in, and with English while that one has not loaded', async () => {
        expect(existsSync('static/locales/it.json')).toBe(true)
        expect(shownRights()).toEqual({wording: RIGHTS_WORDING, language: 'en'})
        const loaded = i18n.getResourceBundle('it', 'publish')
        i18n.removeResourceBundle('it', 'publish')
        await i18n.changeLanguage('it')
        i18n.removeResourceBundle('it', 'publish')
        expect(shownRights().language).toBe('en')
        i18n.addResourceBundle('it', 'publish', loaded ?? {rights_confirmation: kept.it.confirmation})
        expect(shownRights().language).toBe('it')
    })
})
