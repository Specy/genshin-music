import {APP_NAME} from "$core/legacyConfig"
import {type SerializedTheme, ThemeProvider} from "../theme/ThemeProvider.svelte"
import {currentThemeImage} from "../theme/themeImages"
import {library} from "./library"

/**
 * Themes stored before 2022-08-25 keep their id under `other.id` and have no `type`; a stored theme
 * may also have no `other` at all, and is read all the same.
 */
function readLegacyShape(theme: SerializedTheme) {
    const legacyId = (theme.other as {id?: string} | undefined)?.id
    theme.type = 'theme'
    theme.id = (theme.id || legacyId) ?? null
}

class ThemeService {
    private readonly storage = library.themes

    async getTheme(id: string): Promise<SerializedTheme | null> {
        const theme = await this.storage.get(id)
        if (theme === null) return null
        readLegacyShape(theme)
        if (theme.other) {
            // getThemes() maps a replaced background's address in ThemeProvider.sanitize; this theme
            // is not sanitized, so it is mapped here.
            theme.other.backgroundImageMain = currentThemeImage(theme.other.backgroundImageMain)
            theme.other.backgroundImageComposer = currentThemeImage(theme.other.backgroundImageComposer)
        }
        return theme
    }

    async getThemes(): Promise<SerializedTheme[]> {
        const themes = await this.storage.all()
        return themes.map(theme => {
            readLegacyShape(theme)
            // sanitize reads every field of `other`; one with none takes the base theme's.
            return ThemeProvider.sanitize(theme.other ? theme : {...theme, other: {}})
        })
    }

    async addTheme(theme: SerializedTheme) {
        const id = await this.storage.add(theme)
        // Callers read the new id off the theme they handed in.
        theme.id = id
        return id
    }

    /**
     * Writes `data` over the theme stored under the id `id`, a field of the stored theme that `data`
     * does not have staying as it is. Nothing is written when no theme is stored under that id,
     * which includes a theme in the legacy shape, whose id is only under `other.id`: its changes are
     * not kept, and adding a second copy of it would be worse. Not one transaction: a theme removed
     * between the read and the write is written again.
     */
    async updateTheme(id: string, data: SerializedTheme) {
        data.id = id
        const stored = await this.storage.get(id)
        if (stored === null) return
        await this.storage.put({...stored, ...data})
    }

    // A person's own deletion: the copy of the v4 stores keeps the theme (plan D2).
    removeThemeById(id: string) {
        return this.storage.remove(id)
    }

    getCurrentThemeId() {
        return localStorage.getItem(APP_NAME + '_Theme')
    }

    setCurrentThemeId(id: string | null) {
        localStorage.setItem(APP_NAME + '_Theme', id ?? '')
    }

    /** "Delete all": every theme, and what the copy of the v4 stores holds of them too (plan D2). */
    _clearAll() {
        return this.storage.clear({copyToo: true})
    }
}

export const _themeService = new ThemeService()
