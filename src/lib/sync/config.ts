/**
 * The music App Service's origin, such as https://music.example: sync and the service worker both
 * read it from here. Empty until the service is ready, so that no sync runs and the service worker
 * keeps what it kept before. The service worker imports this file, so it imports nothing.
 */
export const MUSIC_SERVICE_ORIGIN: string = '';

/** Whether a request goes to the music App Service, whose answers no cache may keep. */
export function isMusicServiceAddress(url: URL, origin: string = MUSIC_SERVICE_ORIGIN): boolean {
  if (origin === '') return false;
  try {
    return url.origin === new URL(origin).origin;
  } catch {
    return false;
  }
}
