// People bring their songs from the old address, where the Apps used to live, into a production or
// Beta App: the transfer page opens the old address's App in a hidden frame and asks it for its
// data. That old address serves builds of this codebase, so the rule for who answers lives here.
// A production or Beta App answers nobody and does not even listen: a page that embedded one
// could otherwise read, or write into, the person's whole library. Nothing writes in from outside.
import { APP_NAME, APP_VERSION, IS_DEV } from '$core/legacyConfig';
import type { UnknownFile } from '$core/Services/FileService';
import { _folderService } from '$core/Services/FolderService';
import { songService } from '$core/Services/SongService';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { _themeService } from '$core/Services/ThemeService';
import { game } from '$game';
import { type Ask, WindowProtocol } from './WindowProtocol';

// Both sides of a transfer in development, so that the feature can be tried on one machine.
const DEVELOPMENT_ORIGIN = 'http://localhost:3000';

type Protocol = {
  ping: Ask<undefined, string>;
  getAppData: Ask<undefined, UnknownFile>;
  getAppVersion: Ask<undefined, { version: string; name: string }>;
};

/** Where an App runs: read from the page, given by tests. */
export type Whereabouts = { origin: string; development: boolean };

/** The addresses the transfer page offers to bring songs from. */
export function transferSources(development: boolean): string[] {
  return [...game.display.transferOrigins, ...(development ? [DEVELOPMENT_ORIGIN] : [])];
}

/**
 * The origins whose requests an App at `where` answers: none, unless it runs at an address people
 * transfer from, and there only this game's production and Beta Apps.
 */
export function answeredOrigins(where: Whereabouts): string[] {
  const sources = transferSources(where.development).map((address) => new URL(address).origin);
  if (!sources.includes(where.origin)) return [];
  return [...game.display.appOrigins, ...(where.development ? [DEVELOPMENT_ORIGIN] : [])];
}

let answering: WindowProtocol<Protocol> | null = null;

function stopAnswering() {
  answering?.dispose();
  answering = null;
}

/** Answers the transfer page of another address, where the rule above allows it. */
export async function setupProtocol(
  where: Whereabouts = { origin: window.location.origin, development: IS_DEV }
): Promise<() => void> {
  if (answering) return stopAnswering;
  const origins = answeredOrigins(where);
  if (origins.length === 0) return stopAnswering;
  const protocol = new WindowProtocol<Protocol>(origins);
  protocol.registerAskHandler('ping', async () => 'pong');
  protocol.registerAskHandler('getAppData', async () => {
    const folders = await _folderService.getFolders();
    const songs: SerializedSong[] = [];
    const { damaged } = await songService.eachSong((song) => {
      songs.push(song);
    });
    // The answer is a list of items that Apps already out there read, so the songs left out cannot
    // be named in it. Phase 2 of the storage plan (task 2.7) decides how a transfer says so.
    if (damaged.length > 0)
      console.warn('transfer: songs that could not be read are left out', damaged);
    const themes = await _themeService.getThemes();
    return [...folders, ...songs, ...themes];
  });
  protocol.registerAskHandler('getAppVersion', async () => {
    return {
      version: APP_VERSION,
      name: APP_NAME,
    };
  });
  answering = protocol;
  await protocol.init();
  return stopAnswering;
}

/**
 * Asks the App in `frame`, which the transfer page loaded from `address`, for everything it
 * holds. Listens only while it asks, answers nothing itself, and takes an answer only from that
 * frame at that address's origin.
 */
export async function askForAppData(frame: Window, address: string): Promise<UnknownFile> {
  const origin = new URL(address).origin;
  const asking = new WindowProtocol<Protocol>([origin]);
  await asking.init();
  try {
    await asking.connect(frame, origin);
    return await asking.ask('getAppData', undefined);
  } finally {
    asking.dispose();
  }
}
