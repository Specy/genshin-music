/**
 * `setting.changed` ($lib/telemetry/catalog/settings.ts): a page's setting the person changed, told
 * apart from what else the settings' stored blob holds by comparing what was stored with what is
 * written now. One event per setting and burst of changes, so that a slider's drag, which writes at
 * every step, is one; never the value, but a checkbox's new state as 1 or 0. A song's own settings
 * (`songSetting`: the Composer's bpm, pitch and reverb) follow the song opened or an undo as much as
 * the person, so they are the song's events and not counted here.
 */
import { emit } from '$lib/telemetry'

/** The pages whose settings are counted, as the event's detail names them. */
export type SettingsPage =
    | 'player'
    | 'composer'
    | 'zen-keyboard'
    | 'sheet-visualizer'
    | 'vsrg-composer'
    | 'vsrg-player'

/** A burst: changes of one setting closer together than this are one change. */
export const SETTING_QUIET_MS = 2000

const WORD = /^[a-z][a-z0-9]*([._-][a-z0-9]+)*$/

/** A setting's name as the detail of its event: `<page>.<key>` lower-cased, or undefined when it is no word. */
export function settingWord(page: SettingsPage, key: string): string | undefined {
    const word = `${page}.${key}`.toLowerCase()
    return word.length <= 48 && WORD.test(word) ? word : undefined
}

type Setting = { readonly value?: unknown; readonly type?: unknown; readonly songSetting?: unknown }

function isSetting(value: unknown): value is Setting {
    return typeof value === 'object' && value !== null
}

/** What of a setting the person changes: its value, a layer's volume, an instrument's own settings. */
function shapeOf(setting: Setting): string {
    const { value, volume, settings } = setting as Setting & { volume?: unknown; settings?: unknown }
    return JSON.stringify([value, volume, settings])
}

/**
 * The settings of `after` that differ from `before` (the data stored until now, or the defaults),
 * with a checkbox's new state as `value`. A song's own settings, and one `before` does not have,
 * are left out.
 */
export function changedSettings(before: unknown, after: object): { key: string; value?: number }[] {
    const old = isSetting(before) ? (before as Record<string, unknown>) : {}
    const changed: { key: string; value?: number }[] = []
    for (const [key, setting] of Object.entries(after)) {
        if (!isSetting(setting) || setting.songSetting === true) continue
        const was = old[key]
        if (!isSetting(was) || shapeOf(was) === shapeOf(setting)) continue
        changed.push(
            setting.type === 'checkbox' && typeof setting.value === 'boolean'
                ? { key, value: setting.value ? 1 : 0 }
                : { key }
        )
    }
    return changed
}

/** Counts the settings a write changed, once per setting and burst (SETTING_QUIET_MS). */
export class SettingChanges {
    readonly #last = new Map<string, number>()
    readonly #now: () => number

    constructor(now: () => number = () => Date.now()) {
        this.#now = now
    }

    /** The page's settings data is written as `after`, where `before` was stored. */
    written(page: SettingsPage, before: unknown, after: object): void {
        try {
            const at = this.#now()
            for (const { key, value } of changedSettings(before, after)) {
                const detail = settingWord(page, key)
                if (detail === undefined) continue
                const last = this.#last.get(detail)
                this.#last.set(detail, at)
                if (last !== undefined && at - last < SETTING_QUIET_MS) continue
                emit('setting.changed', value === undefined ? { detail } : { detail, value })
            }
        } catch {
            // Telemetry never breaks saving a setting.
        }
    }
}
