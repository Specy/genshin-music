// The build's locale database: the one place that binds the locale cache's database
// (./Database/localeDatabase.ts) to the name the App keeps its databases under, as library.ts does
// for the songs. Apart from it so that i18n does not import the songs' library. Made on the first
// ask, so that importing it opens nothing (the server renders pages with no IndexedDB).
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
import {LocaleDatabase} from "./Database/localeDatabase"
import type {SerializedLocale} from "$i18n/i18nCache"

let made: LocaleDatabase<SerializedLocale> | null = null

/** The locale database of the build's App database, `<name>_locales`. */
export function localeDatabase(): LocaleDatabase<SerializedLocale> {
    made ??= new LocaleDatabase<SerializedLocale>(storageNameOf(APP_NAME))
    return made
}
