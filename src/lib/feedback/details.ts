import { REPORT_CODE_PATTERN } from '@specy/specy-client/events';
import type { Log } from '$stores/LogsStore.svelte';

export function reportCodes(logs: readonly Log[]): string[] {
  return [
    ...new Set(
      logs.flatMap((entry) =>
        typeof entry?.code === 'string' && REPORT_CODE_PATTERN.test(entry.code) ? [entry.code] : []
      )
    ),
  ].reverse();
}

/**
 * The App's recent errors, sent as `errors.log` with every message without being shown. Even an
 * error message or a stack frame can hold a private link, a file name or song data, so each line is
 * built from known fields only: when, where it was caught, the error's kind, how many times, and
 * the page's first path segment, which names the page and never a song or a link.
 */
export function logSummary(logs: readonly Log[]): string {
  const lines: string[] = [];
  for (const log of logs) {
    if (!log || !['console', 'uncaught', 'rejection', 'toast', 'sync'].includes(log.source))
      continue;
    if (!Number.isSafeInteger(log.count) || log.count < 1 || !Number.isSafeInteger(log.time))
      continue;
    const date = new Date(log.time);
    if (!Number.isFinite(date.getTime())) continue;
    const kind =
      /^(TypeError|RangeError|SyntaxError|ReferenceError|AbortError|NetworkError|QuotaExceededError|NotAllowedError|InvalidStateError|Error):/.exec(
        log.message
      )?.[1];
    const page = typeof log.page === 'string' ? /^\/[a-z0-9-]*/i.exec(log.page)?.[0] : undefined;
    lines.push(
      [date.toISOString(), log.source, page, kind, `x${log.count}`].filter(Boolean).join(' ')
    );
  }
  return lines.join('\n');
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
