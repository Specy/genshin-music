import ZangoDb from "@insertish/zangodb"
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
import {type Collection, ZangoCollection} from "./Collection"
import {newId} from "./songRecords"
import type {SerializedSong} from "../../Songs/Song.svelte"
import type {SerializedTheme} from "../../theme/ThemeProvider.svelte"
import type {SerializedFolder} from "../../Folder"
import type {AppLanguage, AppI18N} from "$i18n/i18n"

// The locales the zangodb build kept (the shape of $i18n/i18nCache's SerializedLocale). The locale
// cache no longer reads them here: since task 2.2 it keeps its own database (localeDatabase.ts),
// and the Dexie library copies these once after the move (copyV4Locales). The store stays declared
// so that zangodb keeps it. AppLanguage/AppI18N come straight from $i18n/i18n, type-only.
type SerializedLocale = {
    id: AppLanguage,
    version: number,
    locale: AppI18N
}

class DB {
    private instance: ZangoDb.Db
    collections: {
        songs: Collection<SerializedSong>,
        themes: Collection<SerializedTheme>,
        folders: Collection<SerializedFolder>,
        translation: Collection<SerializedLocale>
    }

    constructor() {
        //@ts-ignore
        // The demo of accounts and sync keeps a database of its own, in development only.
        this.instance = new ZangoDb.Db(storageNameOf(APP_NAME), 4, {
            songs: [],
            themes: [],
            folders: [],
            translation: []
        })
        this.collections = {
            songs: new ZangoCollection<SerializedSong>(this.instance.collection("songs")),
            themes: new ZangoCollection<SerializedTheme>(this.instance.collection("themes")),
            folders: new ZangoCollection<SerializedFolder>(this.instance.collection("folders")),
            translation: new ZangoCollection<SerializedLocale>(this.instance.collection("translation"))
        }
    }

    generateId() {
        return newId()
    }
}

const DbInstance = new DB()
export {
    DB,
    DbInstance
}