import {APP_NAME, APP_VERSION} from "./legacyConfig"
import {UPDATE_URL} from "./sharedConfig"
import {logger} from "$stores/LoggerStore.svelte"
import {t} from "$i18n/binding.svelte"
import semverLt from 'semver/functions/lt'
import semverCoerce from 'semver/functions/coerce'
import {delay} from "./utils/Utilities"

type AppUpdateSchema = {
    version: string,
    urgentMessage?: string,
    message?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

/** The update notice of one App in the file, or null when the file holds none in the right shape. */
function appUpdateOf(file: unknown, app: string): AppUpdateSchema | null {
    if (!isRecord(file)) return null
    const entry = file[app]
    if (!isRecord(entry) || typeof entry.version !== 'string') return null
    return {
        version: entry.version,
        ...(typeof entry.message === 'string' && {message: entry.message}),
        ...(typeof entry.urgentMessage === 'string' && {urgentMessage: entry.urgentMessage}),
    }
}

/**
 * This App's update notice from updates.json, or null when there is none to read: no answer, an
 * answer that is not the file (a 404 page, say) or a file of another shape. A notice that cannot be
 * read is no fault of the person's, so nothing is said or logged about it.
 */
export async function fetchAppUpdate(
    app: string = APP_NAME,
    load: typeof fetch = fetch
): Promise<AppUpdateSchema | null> {
    try {
        const response = await load(UPDATE_URL)
        if (!response.ok) return null
        return appUpdateOf(JSON.parse(await response.text()), app)
    } catch {
        return null
    }
}

export async function checkIfneedsUpdate() {
    await delay(2000)
    const appUpdate = await fetchAppUpdate()
    if (appUpdate === null) return
    const currentVersion = semverCoerce(APP_VERSION)
    const latestVersion = semverCoerce(appUpdate.version)
    if (currentVersion && latestVersion && semverLt(currentVersion, latestVersion)) {
        const {message, urgentMessage} = appUpdate
        if (message) {
            // old blob branched here on `!IS_TAURI` (always true - the desktop/Tauri build is
            // out of scope for this migration, spec §8) to pick between this web-close-tabs
            // copy and an empty string; the branch collapses to always-this-copy.
            logger.warn(t('toast:update_available'), 
                `A New version of the app is available.
                    Please close the app and restart it to update. On the web you need to close all tabs with the app open.
                ${message ? `\nUpdate Message: "${message}"` : ""}
                `.trim()
                )
        }
        if (urgentMessage) {
            logger.error(t('toast:important_update'), urgentMessage)
        }
    }
}
