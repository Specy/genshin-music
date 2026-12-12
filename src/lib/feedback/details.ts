import type { ErrorEntry } from '@specy/specy-client/errors';

/** The codes of the Error Reports among the App's errors, newest first: what the form offers to quote. */
export function reportCodes(entries: readonly ErrorEntry[]): string[] {
  return [
    ...new Set(entries.flatMap((entry) => (entry.code === undefined ? [] : [entry.code]))),
  ].reverse();
}

/**
 * What the device was as the person opened the form, sent with every message without being shown:
 * what a bug needs to be reproduced. Nothing typed, stored or named by the person; the browser's own
 * description already reaches the server with every request it makes.
 */
export function deviceDetails(): Record<string, string | number | boolean> {
  const agent = navigator.userAgent.slice(0, 512);
  // Chromium's client hints, where there are any.
  const hints: unknown = Reflect.get(navigator, 'userAgentData');
  const platform =
    hints && typeof hints === 'object' && 'platform' in hints && typeof hints.platform === 'string'
      ? hints.platform.slice(0, 64)
      : '';
  const mobile =
    hints && typeof hints === 'object' && 'mobile' in hints && typeof hints.mobile === 'boolean'
      ? hints.mobile
      : undefined;
  return {
    screen: `${screen.width}x${screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    pixelRatio: Math.round(window.devicePixelRatio * 100) / 100,
    userAgent: agent,
    ...(platform ? { platform } : {}),
    ...(mobile === undefined ? {} : { mobile }),
    touch: navigator.maxTouchPoints > 0,
    installed: window.matchMedia('(display-mode: standalone)').matches,
  };
}
