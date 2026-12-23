// The build's library: the one place that binds storage to the game the build is for. Everything
// under ./Database is told the database's name and the game, and knows neither by itself (plan R7);
// the services take their storages from here.
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
//tier-1 registry: JSON metadata for every game, DOM-free (see its header)
import {gamesMeta} from "$lib/games/registry"
import {openLibrary} from "./Database/songStorage"

/** Every game a song's `data.appName` may name, by the id its files carry. */
const knownGames: readonly string[] = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

export const library = openLibrary(storageNameOf(APP_NAME), {game: APP_NAME, knownGames})
