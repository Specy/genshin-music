// The type a stored song is read as when it says none: the rule of Song.getSongType, pure, so
// that code which must not load the song classes (the move from the v4 stores, under
// Services/Database/) reads a song exactly as the App does. Song.getSongType calls it.
import type {SongType} from "./Song.svelte"

/**
 * The song's own `type` when it has one; otherwise `composed` or `recorded` from the legacy
 * `data.isComposedVersion`; otherwise null (the oldest format, with no `data`, says neither).
 */
export function storedSongType(song: {type?: unknown, data?: unknown}): SongType | null {
    if (song.type) return song.type as SongType
    const data = song.data as {isComposedVersion?: unknown} | null | undefined
    if (data?.isComposedVersion === true) return "composed"
    if (data?.isComposedVersion === false) return "recorded"
    return null
}
