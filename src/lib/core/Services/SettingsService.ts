import {APP_NAME} from "$core/legacyConfig"
import {
    type BaseSettings,
    ComposerSettings,
    type ComposerSettingsDataType,
    MIDISettings, type MidiSettingsType,
    PlayerSettings,
    type PlayerSettingsDataType,
    VsrgComposerSettings,
    type VsrgComposerSettingsDataType,
    VsrgPlayerSettings,
    type VsrgPlayerSettingsDataType,
    SheetVisualizerSettings,
    type SheetVisualizerSettingsDataType,
    ZenKeyboardSettings,
    type ZenKeyboardSettingsDataType
} from "$core/BaseSettings"
import {MIDIShortcut} from "$core/utils/Utilities"
import {reconcileSettings} from "./reconcileSettings"
import {SettingChanges, type SettingsPage} from "./settingChanges"
import {VSRG_BASE_APPROACH_MS} from "$core/sharedConfig"

/**
 * The VSRG Player's stored settings with the speed the notes fall at (`scrollSpeed`) made from the
 * approach time that a build from before that setting kept in its place: the option nearest to it.
 * Settings that have a speed already, or no approach time, are as they were.
 */
function withScrollSpeed(stored: unknown): unknown {
    if (typeof stored !== 'object' || stored === null || 'scrollSpeed' in stored) return stored
    if (!('approachTime' in stored) || typeof stored.approachTime !== 'object' || stored.approachTime === null) return stored
    if (!('value' in stored.approachTime)) return stored
    const {value: approachMs} = stored.approachTime
    if (typeof approachMs !== 'number' || !(approachMs > 0)) return stored
    const {scrollSpeed} = VsrgPlayerSettings.data
    const speed = VSRG_BASE_APPROACH_MS / approachMs
    const nearest = scrollSpeed.options.reduce((best, option) => Math.abs(option - speed) < Math.abs(best - speed) ? option : best)
    return {...stored, scrollSpeed: {...scrollSpeed, value: nearest}}
}


class SettingsService {
    /** Counts the settings the person changes (`setting.changed`): only the update* writes, never a load's. */
    private readonly changes = new SettingChanges()

    /** Writes a page's settings, as a load reconciled them: nothing counted. */
    private write(keyName: string, other: object, data: object) {
        localStorage.setItem(keyName, JSON.stringify({other, data}))
    }

    /** Writes a page's settings as the page changed them, counting what changed from what was stored. */
    private writeChanged(page: SettingsPage, keyName: string, base: BaseSettings<object>, data: object) {
        let before: unknown = null
        try {
            before = (JSON.parse(localStorage.getItem(keyName) || 'null') as {data?: unknown} | null)?.data ?? null
        } catch {
            before = null
        }
        // Nothing stored yet is the defaults, which the page started from.
        this.changes.written(page, before ?? base.data, data)
        this.write(keyName, base.other, data)
    }

    public setLastBackupWarningTime(time: number) {
        localStorage.setItem(APP_NAME + "_LastBackupWarningTime", time.toString())
    }

    public setLastStateEdit(time: number) {
        localStorage.setItem(APP_NAME + "_LastStateEdit", time.toString())
    }

    public getLastBackupWarningTime() {
        const time = localStorage.getItem(APP_NAME + "_LastBackupWarningTime")
        if (time) {
            return parseInt(time)
        }
        this.setLastBackupWarningTime(Date.now())
        return -1
    }

    public getLastStateEdit() {
        const time = localStorage.getItem(APP_NAME + "_LastStateEdit")
        if (time) {
            return parseInt(time)
        }
        this.setLastStateEdit(Date.now())
        return -1
    }

    //2 weeks
    public shouldShowBackupWarning(elapsedTime = 1000 * 60 * 60 * 24 * 14) {
        const time = this.getLastBackupWarningTime()
        const lastEdit = this.getLastStateEdit()
        if (time === -1 || lastEdit === -1) return false
        const timeSinceLastEdit = Date.now() - lastEdit
        const timeSinceLastBackup = Date.now() - time
        return timeSinceLastEdit > elapsedTime && timeSinceLastBackup > elapsedTime
    }

    /**
     * The stored blob reconciled against the code's definitions, setting by setting (ADR-0019):
     * what still fits is kept, the rest is the default. `hadUpdate` asks the caller to write the
     * result back - whenever it differs from what was stored, or the version moved - so the next
     * load reads it as-is. Nothing stored (or unreadable) is the defaults, with nothing to write.
     * `carry` makes a setting's value from one the code no longer has, before that one is dropped.
     */
    private getLatestSettings<T extends object>(baseSettings: BaseSettings<T>, keyName: string, carry = (stored: unknown) => stored) {
        let stored: unknown = null
        try {
            stored = JSON.parse(localStorage?.getItem(keyName) || 'null')
        } catch (e) {
            console.warn(e)
        }
        if (typeof stored !== 'object' || stored === null) {
            return {data: reconcileSettings(baseSettings.data, undefined), hadUpdate: false}
        }
        const {data: storedData, other} = stored as Partial<BaseSettings<unknown>>
        const data = reconcileSettings(baseSettings.data, carry(storedData))
        const hadUpdate = other?.settingVersion !== baseSettings.other.settingVersion
            || JSON.stringify(data) !== JSON.stringify(storedData)
        return {data, hadUpdate}
    }

    getComposerSettings(): ComposerSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings(ComposerSettings, APP_NAME + "_Composer_Settings")
        if (hadUpdate) {
            this.write(APP_NAME + "_Composer_Settings", ComposerSettings.other, data)
        }
        return data
    }

    getDefaultComposerSettings(): ComposerSettingsDataType {
        return ComposerSettings.data
    }

    getZenKeyboardSettings(): ZenKeyboardSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings<ZenKeyboardSettingsDataType>(ZenKeyboardSettings, APP_NAME + "_ZenKeyboard_Settings")
        if (hadUpdate) {
            this.write(APP_NAME + "_ZenKeyboard_Settings", ZenKeyboardSettings.other, data)
        }
        return data
    }

    getDefaultZenKeyboardSettings() {
        return ZenKeyboardSettings.data
    }

    getSheetVisualizerSettings(): SheetVisualizerSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings(SheetVisualizerSettings, APP_NAME + "_SheetVisualizer_Settings")
        if (hadUpdate) {
            this.write(APP_NAME + "_SheetVisualizer_Settings", SheetVisualizerSettings.other, data)
        }
        return data
    }

    getDefaultSheetVisualizerSettings(): SheetVisualizerSettingsDataType {
        return SheetVisualizerSettings.data
    }

    getVsrgComposerSettings(): VsrgComposerSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings(VsrgComposerSettings, APP_NAME + "_VsrgComposer_Settings")
        if (hadUpdate) {
            this.write(APP_NAME + "_VsrgComposer_Settings", VsrgComposerSettings.other, data)
        }
        return data
    }

    getDefaultVsrgComposerSettings(): VsrgComposerSettingsDataType {
        return VsrgComposerSettings.data
    }

    getVsrgPlayerSettings(): VsrgPlayerSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings(VsrgPlayerSettings, APP_NAME + "_VsrgPlayer_Settings", withScrollSpeed)
        if (hadUpdate) {
            this.write(APP_NAME + "_VsrgPlayer_Settings", VsrgPlayerSettings.other, data)
        }
        return data
    }

    getDefaultVsrgPlayerSettings(): VsrgPlayerSettingsDataType {
        return VsrgPlayerSettings.data
    }

    getPlayerSettings(): PlayerSettingsDataType {
        const {data, hadUpdate} = this.getLatestSettings(PlayerSettings, APP_NAME + "_Player_Settings")
        if (hadUpdate) {
            this.write(APP_NAME + "_Player_Settings", PlayerSettings.other, data)
        }
        return data
    }

    getDefaultPlayerSettings(): PlayerSettingsDataType {
        return PlayerSettings.data
    }

    getMIDISettings() {
        try {
            const settings = JSON.parse(localStorage?.getItem(`${APP_NAME}_MIDI_Settings`) || 'null') as any
            if (settings !== null && settings.settingVersion === MIDISettings.settingVersion) {
                return this.withCurrentMIDIShortcuts(settings)
            } else {
                return MIDISettings
            }
        } catch (e) {
            console.warn(e)
            return MIDISettings
        }
    }

    /**
     * A stored blob only ever holds the shortcut list as it stood when it was written, and the setup
     * grid draws THAT array - so a shortcut added later (ADR-0013's undo/redo) would be unbindable
     * for everyone who already has one. Reconciled against the current list here instead of bumping
     * settingVersion: a version change discards the whole blob, taking every preset and every
     * already-bound key with it, which is far too much for a longer list.
     *
     * The CURRENT list decides membership and order; a stored row keeps its bound key, a new one
     * arrives unbound (-1), and a row whose name no longer exists is dropped.
     */
    private withCurrentMIDIShortcuts(settings: any) {
        const stored: any[] = Array.isArray(settings.shortcuts) ? settings.shortcuts : []
        settings.shortcuts = MIDISettings.shortcuts.map(shortcut =>
            stored.find(existing => existing?.type === shortcut.type) ?? new MIDIShortcut(shortcut.type, -1)
        )
        return settings
    }

    getDefaultMIDISettings() {
        return {...MIDISettings} as MidiSettingsType
    }

    updateVsrgComposerSettings(settings: VsrgComposerSettingsDataType) {
        this.writeChanged('vsrg-composer', APP_NAME + "_VsrgComposer_Settings", VsrgComposerSettings, settings)
    }

    updateZenKeyboardSettings(settings: ZenKeyboardSettingsDataType) {
        this.writeChanged('zen-keyboard', APP_NAME + "_ZenKeyboard_Settings", ZenKeyboardSettings, settings)
    }

    updateSheetVisualizerSettings(settings: SheetVisualizerSettingsDataType) {
        this.writeChanged('sheet-visualizer', APP_NAME + "_SheetVisualizer_Settings", SheetVisualizerSettings, settings)
    }

    updatePlayerSettings(settings: PlayerSettingsDataType) {
        this.writeChanged('player', APP_NAME + "_Player_Settings", PlayerSettings, settings)
    }

    updateComposerSettings(settings: ComposerSettingsDataType) {
        this.writeChanged('composer', APP_NAME + "_Composer_Settings", ComposerSettings, settings)
    }

    updateVsrgPlayerSettings(settings: VsrgPlayerSettingsDataType) {
        this.writeChanged('vsrg-player', APP_NAME + "_VsrgPlayer_Settings", VsrgPlayerSettings, settings)
    }

    updateMIDISettings(settings: MidiSettingsType) {
        localStorage.setItem(`${APP_NAME}_MIDI_Settings`, JSON.stringify(settings))
    }

    /**
     * Every page's settings back to their defaults (the error page's Reset settings): each page
     * finds nothing stored and starts from its defaults the next time it loads. MIDI's settings
     * stay, with the presets the person mapped to their own keyboard.
     */
    resetPageSettings() {
        for (const page of ["Composer", "Player", "ZenKeyboard", "SheetVisualizer", "VsrgComposer", "VsrgPlayer"]) {
            localStorage.removeItem(`${APP_NAME}_${page}_Settings`)
        }
    }
}


const _settingsService = new SettingsService()
export {
    _settingsService as settingsService
}