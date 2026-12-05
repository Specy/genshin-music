import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { setAnalyticsConsent, setAnalyticsSink, track } from '$lib/analytics';
import type { AnalyticsEvents } from '$lib/analytics/events';
import { googleAnalytics } from '$lib/analytics/googleAnalytics';

type TestEvent = {
  [K in keyof AnalyticsEvents]: {
    input: [K, AnalyticsEvents[K]];
    output: [string, Record<string, string>];
  };
}[keyof AnalyticsEvents];

const events = [
  { input: ['page_view', { path: '/player?x=y' }], output: ['page_view', { page_title: '/player?x=y' }] },
  { input: ['app_version', { version: '1.2.3' }], output: ['UI_version', { version: '1.2.3' }] },
  { input: ['song_created', { source: 'composer' }], output: ['song_event', { type: 'create' }] },
  { input: ['song_created', { source: 'midi' }], output: ['song_event', { type: 'create_MIDI' }] },
  { input: ['song_recorded', { page: 'player' }], output: ['songs_record', { page: 'player' }] },
  { input: ['song_deleted', { page: 'player' }], output: ['songs_delete', { page: 'player' }] },
  { input: ['song_deleted', { page: 'composer' }], output: ['songs_delete', { page: 'composer' }] },
  { input: ['song_downloaded', { page: 'player' }], output: ['songs_download', { page: 'player' }] },
  { input: ['song_downloaded', { page: 'composer' }], output: ['songs_download', { page: 'composer' }] },
  { input: ['song_played', { mode: 'play' }], output: ['song_event', { type: 'play' }] },
  { input: ['song_played', { mode: 'practice' }], output: ['song_event', { type: 'practice' }] },
  { input: ['song_played', { mode: 'approaching' }], output: ['song_event', { type: 'approaching' }] },
  { input: ['sheet_visualized', {}], output: ['song_event', { type: 'visualize' }] },
  { input: ['song_searched', {}], output: ['song_search', {}] },
] satisfies TestEvent[];

const tagId = 'G-SCRIPT';
const configId = 'G-CONFIG';
const scriptUrl = `https://www.googletagmanager.com/gtag/js?id=${tagId}`;
const scriptSelector = `script[src="${scriptUrl}"]`;

afterEach(() => {
  setAnalyticsSink(null);
  setAnalyticsConsent('unknown');
  document.querySelectorAll(scriptSelector).forEach((script) => script.remove());
  delete window.gtag;
  delete window.dataLayer;
  delete window[`ga-disable-${tagId}`];
  delete window[`ga-disable-${configId}`];
});

describe('analytics', () => {
  it('discards events without a sink', () => {
    const send = vi.fn();
    setAnalyticsConsent('granted');
    expect(track('song_searched', {})).toBeUndefined();
    setAnalyticsSink({ start: vi.fn(), send });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(events)('forwards $input to the installed sink', ({ input: [name, params] }) => {
    const start = vi.fn();
    const send = vi.fn();
    setAnalyticsSink({ start, send });
    setAnalyticsConsent('granted');
    track(name, params);
    expect(start).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(name, params);
  });

  it('drops events until consent is granted and after it is revoked', () => {
    const start = vi.fn();
    const stop = vi.fn();
    const send = vi.fn();
    setAnalyticsSink({ start, stop, send });
    track('song_searched', {});
    setAnalyticsConsent('denied');
    track('song_searched', {});
    expect(start).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    setAnalyticsConsent('granted');
    track('app_version', { version: '2' });
    setAnalyticsConsent('denied');
    track('song_searched', {});
    expect(send).toHaveBeenCalledExactlyOnceWith('app_version', { version: '2' });
    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not throw when a sink fails', () => {
    const fail = () => {
      throw new Error('analytics unavailable');
    };
    setAnalyticsConsent('granted');
    expect(() => setAnalyticsSink({ start: fail, send: vi.fn() })).not.toThrow();
    setAnalyticsSink({ start: vi.fn(), send: fail });
    expect(() => track('song_searched', {})).not.toThrow();
  });
});

describe('Google Analytics adapter', () => {
  it.each(events)('maps $input to $output', ({ input: [name, params], output }) => {
    setAnalyticsSink(googleAnalytics({ tagId, configId }));
    setAnalyticsConsent('granted');
    track(name, params);

    const command = window.dataLayer?.at(-1);
    expect(Object.prototype.toString.call(command)).toBe('[object Arguments]');
    expect(command && Array.from(command)).toEqual(['event', ...output]);
  });

  it('loads one script after consent, configures the correct property and disables on revocation', () => {
    setAnalyticsSink(googleAnalytics({ tagId, configId }));
    expect(document.querySelector(scriptSelector)).toBeNull();
    setAnalyticsConsent('denied');
    expect(document.querySelector(scriptSelector)).toBeNull();

    setAnalyticsConsent('granted');
    expect(document.querySelectorAll(scriptSelector)).toHaveLength(1);
    expect(window.dataLayer?.map((command) => Array.from(command))).toEqual([
      ['js', expect.any(Date)],
      ['config', configId, { send_page_view: false, anonymize_ip: true }],
    ]);

    setAnalyticsConsent('denied');
    expect(window[`ga-disable-${tagId}`]).toBe(true);
    expect(window[`ga-disable-${configId}`]).toBe(true);
    setAnalyticsConsent('granted');
    expect(window[`ga-disable-${tagId}`]).toBe(false);
    expect(window[`ga-disable-${configId}`]).toBe(false);
    expect(document.querySelectorAll(scriptSelector)).toHaveLength(1);
    expect(window.dataLayer).toHaveLength(2);
  });
});

it('keeps Google Analytics browser globals in the adapter', () => {
  const mentionsGoogleGlobals = readdirSync('src', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?|svelte|html)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => file !== join('src', 'lib', 'analytics', 'googleAnalytics.ts'))
    .filter((file) => /\b(?:gtag|dataLayer)\b/.test(readFileSync(file, 'utf8')));

  expect(mentionsGoogleGlobals).toEqual([]);
});
