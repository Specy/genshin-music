import { isTWA } from '$core/utils/Utilities';

/** Whether a media query matches here; false where there is no window or it throws. */
export function matchesMedia(query: string): boolean {
  try {
    return globalThis.matchMedia?.(query).matches ?? false;
  } catch {
    return false;
  }
}

/** Whether the App runs installed: as a PWA (standalone or fullscreen), from the iOS home screen, or in the Android app (TWA). */
export function runsInstalled(): boolean {
  return (
    matchesMedia('(display-mode: standalone)') ||
    matchesMedia('(display-mode: fullscreen)') ||
    (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone ===
      true ||
    inTWA()
  );
}

function inTWA(): boolean {
  try {
    return isTWA() === true;
  } catch {
    return false;
  }
}
