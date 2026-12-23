import {APP_NAME} from "./legacyConfig";

function makePageVersion<T extends string>(id: T, version: number, changes: string[] = []) {
    return {id, version, changes} as const
}

export const PAGES_VERSIONS = {
    account: makePageVersion('account', 0),
    author: makePageVersion('author', 0),
    backup: makePageVersion('backup', 1, ["Redesigned the page"]),
    blog: makePageVersion('blog', 0),
    changelog: makePageVersion('changelog', 0),
    composer: makePageVersion('composer', 4, [
        "Added sustained notes: long press a note on the keyboard to choose how many columns it lasts",
        "The canvas now scrolls smoothly while playing, with a line marking where you are in the song",
    ]),
    deleteCache: makePageVersion('deleteCache', 0),
    donate: makePageVersion('donate', 0),
    error: makePageVersion('error', 0),
    keybinds: makePageVersion('keybinds', 1, ['Fixed bug not allowing MIDI connection']),
    // Version 1 with nothing to tell: Home marks the Song Library "New!" until it is first opened.
    library: makePageVersion('library', 1),
    librarySong: makePageVersion('librarySong', 0),
    ownSongs: makePageVersion('ownSongs', 0),
    player: makePageVersion('player', 9, [
        "Hold a note to sustain it, on the instruments that support it",
        ...(APP_NAME === "Sky"
            ? [
                "Added the Cello, Violin, Saxophone, Harmonica, Transverse Flute, Small Bell and Fortune Drum",
                "The Aurora and the Light Guitar hold their notes now, like they do in game",
            ]
            : []),
    ]),
    privacy: makePageVersion('privacy', 0),
    profile: makePageVersion('profile', 0),
    publish: makePageVersion('publish', 0),
    sheetVisualizer: makePageVersion('sheetVisualizer', 3, [
        "Sustained notes are now shown in the sheet",
        "Redesigned the page",
    ]),
    theme: makePageVersion('theme', 0),
    transfer: makePageVersion('transfer', 0),
    vsrgComposer: makePageVersion('vsrgComposer', 1, [
        "Fixed selecting hit objects and switching between the horizontal and vertical editor",
        "New layers now get a different color",
    ]),
    // Version 1 with nothing to tell, as the library's: Home marks the redesigned page "New!".
    vsrgPlayer: makePageVersion('vsrgPlayer', 1),
    zenKeyboard: makePageVersion('zenKeyboard', 1, ["Hold a note to sustain it, on the instruments that support it"]),
} as const

export type PagesVersionsKeys = keyof typeof PAGES_VERSIONS
