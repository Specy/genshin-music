// The zangodb build's handle on the App's database (version 4, the four v4 stores), as
// src/lib/core/Services/Database/Database.ts was until task 2.11 of the plan
// (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md) switched the App to Dexie.
// Kept under test/ for the tests that compare with the zangodb build; deleted in phase 5. It opens
// the App's own database name: a test that uses it gives each test an IndexedDB of its own.
import ZangoDb from "@insertish/zangodb"
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
import {type Collection, ZangoCollection} from "./Collection"
import {newId} from "$core/Services/Database/songRecords"
import type {SerializedSong} from "$core/Songs/Song.svelte"
import type {SerializedTheme} from "$core/theme/ThemeProvider.svelte"
import type {SerializedFolder} from "$core/Folder"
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