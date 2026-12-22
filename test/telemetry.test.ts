// Usage telemetry (ADR-0022): the Collector's device ID follows its own switch, and screens count
// only visible time.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import RememberDeviceSwitch from '../src/routes/privacy/RememberDeviceSwitch.svelte';
import UsageCountsSwitch from '../src/routes/privacy/UsageCountsSwitch.svelte';
import {
  emit,
  mark,
  setConsent,
  setSinks,
  setUsageCounts,
  span,
  type TelemetrySink,
} from '$lib/telemetry';
import { answerExpiresAt, CONSENT_KEY, telemetryConsent } from '$lib/telemetry/consent.svelte';
import { USAGE_COUNTS_KEY, usageCounts } from '$lib/telemetry/usageCounts.svelte';
import { ScreenFollower } from '$lib/telemetry/screen';
import { devSink } from '$lib/telemetry/devSink';
import { collectorSink } from '$lib/telemetry/collectorSink';
import { buildNumber } from '$lib/telemetry/config';
import type { EventExtra } from '$lib/telemetry/sink';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function recorder(): TelemetrySink & { sent: unknown[]; answers: string[] } {
  const sent: unknown[] = [];
  const answers: string[] = [];
  return {
    sent,
    answers,
    send: (event) => sent.push(event),
    consent: (answer) => answers.push(answer),
  };
}

beforeEach(() => {
  localStorage.clear();
  telemetryConsent.load();
  usageCounts.set(true);
});

afterEach(() => {
  setSinks([]);
  localStorage.clear();
  telemetryConsent.load();
});

describe('emit and span', () => {
  it('hands each event to every sink', () => {
    const one = recorder();
    const two = recorder();
    setSinks([one, two]);
    emit('player.song.played', { detail: 'practice' });
    expect(one.sent).toEqual([{ name: 'player.song.played', detail: 'practice' }]);
    expect(two.sent).toEqual(one.sent);
  });

  it('does nothing and throws nothing with no sink', () => {
    expect(() => emit('app.started')).not.toThrow();
  });

  it('never throws when a sink fails, and the other sinks still get the event', () => {
    const fail = () => {
      throw new Error('sink down');
    };
    const after = recorder();
    setSinks([{ send: fail, consent: fail, flush: fail, stop: fail }, after]);
    expect(() => emit('app.started')).not.toThrow();
    expect(() => setConsent('denied')).not.toThrow();
    expect(() => setSinks([])).not.toThrow();
    expect(after.sent).toEqual([{ name: 'app.started' }]);
  });

  it('times a span once, in whole ms, with its detail', () => {
    vi.useFakeTimers();
    try {
      const sink = recorder();
      setSinks([sink]);
      const end = span('timing.instrument.load');
      vi.advanceTimersByTime(250);
      end('lyre');
      end('lyre');
      expect(sink.sent).toEqual([{ name: 'timing.instrument.load', detail: 'lyre', value: 250 }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('consent and the device ID', () => {
  it('starts unknown, with nothing kept and no device', () => {
    expect(telemetryConsent.state).toBe('unknown');
    expect(telemetryConsent.device()).toBeNull();
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
  });

  it('makes a device ID on a yes, kept with the date of agreement, and keeps it on a second yes', () => {
    setConsent('granted');
    const device = telemetryConsent.device();
    expect(device).toMatch(UUID);
    const stored = JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null');
    expect(stored).toEqual({ state: 'granted', device, at: expect.any(Number) });
    setConsent('granted');
    expect(telemetryConsent.device()).toBe(device);
    expect(telemetryConsent.load()).toBe('granted');
    expect(telemetryConsent.device()).toBe(device);
  });

  it('deletes the device ID at once on a no, and on going back to unknown', () => {
    setConsent('granted');
    setConsent('denied');
    expect(telemetryConsent.device()).toBeNull();
    expect(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null')).toEqual({
      state: 'denied',
      at: expect.any(Number),
    });
    expect(telemetryConsent.load()).toBe('denied');
    setConsent('granted');
    setConsent('unknown');
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
    expect(telemetryConsent.device()).toBeNull();
  });

  it('makes a new device ID with a new date when the switch is turned on again after off', () => {
    const first = new Date(2026, 0, 15, 12).getTime();
    const later = new Date(2026, 5, 1, 9).getTime();
    telemetryConsent.set('granted', first);
    const old = telemetryConsent.device(first);
    telemetryConsent.set('denied', later);
    telemetryConsent.set('granted', later);
    const fresh = telemetryConsent.device(later);
    expect(fresh).toMatch(UUID);
    expect(fresh).not.toBe(old);
    expect(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null')).toEqual({
      state: 'granted',
      device: fresh,
      at: later,
    });
  });

  it('deletes the device ID 13 months after the agreement and asks again', () => {
    const agreed = new Date(2026, 0, 15, 12).getTime();
    telemetryConsent.set('granted', agreed);
    const expires = answerExpiresAt(agreed);
    expect(new Date(expires)).toEqual(new Date(2027, 1, 15, 12));
    expect(telemetryConsent.device(expires - 1)).toMatch(UUID);
    expect(telemetryConsent.device(expires)).toBeNull();
    expect(telemetryConsent.state).toBe('unknown');
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
  });

  it('forgets an old or malformed answer as it loads', () => {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ state: 'denied', at: 0 }));
    expect(telemetryConsent.load()).toBe('unknown');
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ state: 'granted', device: 'x', at: 1 }));
    expect(telemetryConsent.load(2)).toBe('unknown');
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
  });

  it('follows changes and clearing in another tab, even after a restore, until stopped', () => {
    const stop = telemetryConsent.watch();
    const granted = JSON.stringify({ state: 'granted', device: crypto.randomUUID(), at: Date.now() });
    try {
      localStorage.setItem(CONSENT_KEY, granted);
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY }));
      expect(telemetryConsent.state).toBe('granted');
      localStorage.setItem(CONSENT_KEY, JSON.stringify({ state: 'denied', at: Date.now() }));
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY, newValue: granted }));
      expect(telemetryConsent.state).toBe('denied');
      localStorage.setItem(CONSENT_KEY, granted);
      window.dispatchEvent(new Event('pageshow'));
      expect(telemetryConsent.state).toBe('granted');
      localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      expect(telemetryConsent.state).toBe('unknown');
    } finally {
      stop();
    }
    localStorage.setItem(CONSENT_KEY, granted);
    window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY }));
    expect(telemetryConsent.state).toBe('unknown');
  });

  it('omits the device if permission cannot be read or a withdrawal cannot be saved', () => {
    setConsent('granted');
    expect(telemetryConsent.device()).toMatch(UUID);
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error(); });
    try {
      expect(telemetryConsent.device()).toBeNull();
    } finally {
      read.mockRestore();
    }
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error(); });
    try {
      setConsent('denied');
      expect(telemetryConsent.device()).toBeNull();
      expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
    } finally {
      write.mockRestore();
      setConsent('unknown');
    }
  });

  it('respects a later grant after clearing a previous ID when saving the denial failed', () => {
    setConsent('granted');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error(); });
    try {
      setConsent('denied');
    } finally {
      write.mockRestore();
    }
    const device = crypto.randomUUID();
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ state: 'granted', device, at: Date.now() }));
    expect(telemetryConsent.device()).toBe(device);
  });

  it('tells every sink the answer as it is added and as it changes', () => {
    const sink = recorder();
    setSinks([sink]);
    setConsent('granted');
    setConsent('denied');
    expect(sink.answers).toEqual(['unknown', 'granted', 'denied']);
  });
});

describe('the Remember this device switch', () => {
  it('is off until turned on; on makes the device ID with the date, off deletes it at once', () => {
    const target = document.body.appendChild(document.createElement('div'));
    const row = mount(RememberDeviceSwitch, { target });
    try {
      flushSync();
      const button = target.querySelector<HTMLInputElement>('#remember-device');
      if (button === null) throw new Error('no switch');
      expect(button.checked).toBe(false);

      button.click();
      flushSync();
      expect(telemetryConsent.state).toBe('granted');
      const device = telemetryConsent.device();
      expect(device).toMatch(UUID);
      expect(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null')).toEqual({
        state: 'granted',
        device,
        at: expect.any(Number),
      });
      expect(button.checked).toBe(true);

      button.click();
      flushSync();
      expect(telemetryConsent.device()).toBeNull();
      expect(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null')).toEqual({
        state: 'denied',
        at: expect.any(Number),
      });
      expect(button.checked).toBe(false);
    } finally {
      unmount(row);
      target.remove();
    }
  });

  it('turns itself off when the agreement is 13 months old', () => {
    const agreed = new Date(2026, 0, 15, 12).getTime();
    telemetryConsent.set('granted', agreed);
    const target = document.body.appendChild(document.createElement('div'));
    const row = mount(RememberDeviceSwitch, { target });
    try {
      flushSync();
      const button = target.querySelector<HTMLInputElement>('#remember-device');
      expect(button?.checked).toBe(true);
      telemetryConsent.device(answerExpiresAt(agreed));
      flushSync();
      expect(button?.checked).toBe(false);
    } finally {
      unmount(row);
      target.remove();
    }
  });
});

describe('the Send usage counts switch', () => {
  it('is on until turned off, and off again at the next visit', () => {
    const target = document.body.appendChild(document.createElement('div'));
    const row = mount(UsageCountsSwitch, { target });
    try {
      flushSync();
      const button = target.querySelector<HTMLInputElement>('#usage-counts');
      if (button === null) throw new Error('no switch');
      expect(button.checked).toBe(true);
      button.click();
      flushSync();
      expect(button.checked).toBe(false);
      expect(usageCounts.load()).toBe(false);
      button.click();
      flushSync();
      expect(button.checked).toBe(true);
      expect(usageCounts.load()).toBe(true);
      expect(localStorage.getItem(USAGE_COUNTS_KEY)).toBeNull();
    } finally {
      unmount(row);
      target.remove();
    }
  });

  it('turned off, deletes the device ID and leaves Remember this device off and out of use', () => {
    setConsent('granted');
    const target = document.body.appendChild(document.createElement('div'));
    const row = mount(RememberDeviceSwitch, { target });
    try {
      flushSync();
      const button = target.querySelector<HTMLInputElement>('#remember-device');
      expect(button?.checked).toBe(true);
      setUsageCounts(false);
      flushSync();
      expect(telemetryConsent.device()).toBeNull();
      expect(button?.checked).toBe(false);
      expect(button?.disabled).toBe(true);
      // A new ID needs a new yes.
      setUsageCounts(true);
      flushSync();
      expect(button?.checked).toBe(false);
      expect(button?.disabled).toBe(false);
    } finally {
      unmount(row);
      target.remove();
    }
  });

  it('gives no answer about the device for a person who gave none', () => {
    setUsageCounts(false);
    expect(telemetryConsent.state).toBe('unknown');
  });

  it('follows the choice made in another tab', () => {
    const heard: boolean[] = [];
    const stop = usageCounts.watch((on) => heard.push(on));
    try {
      localStorage.setItem(USAGE_COUNTS_KEY, 'off');
      window.dispatchEvent(new StorageEvent('storage', { key: USAGE_COUNTS_KEY }));
      expect(usageCounts.on).toBe(false);
      expect(heard).toEqual([true, false]);
    } finally {
      stop();
    }
  });

  it('counts nothing where the browser keeps nothing, unless turned on for the page', () => {
    const refuse = () => {
      throw new Error('refused');
    };
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((name) =>
      vi.spyOn(Storage.prototype, name).mockImplementation(refuse)
    );
    try {
      expect(usageCounts.load()).toBe(false);
      usageCounts.set(true);
      expect(usageCounts.allowed()).toBe(true);
      expect(usageCounts.unsaved).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('holds for the page, and says it could not be kept, when only saving fails', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    try {
      setUsageCounts(false);
      expect(usageCounts.allowed()).toBe(false);
      expect(usageCounts.load()).toBe(false);
      expect(usageCounts.unsaved).toBe(true);
    } finally {
      write.mockRestore();
    }
    setUsageCounts(false);
    expect(usageCounts.unsaved).toBe(false);
  });
});

it('contains no Google Analytics browser globals anywhere in src', () => {
  const mentionsGoogleGlobals = readdirSync('src', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?|svelte|html)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => /\b(?:gtag|dataLayer)\b/.test(readFileSync(file, 'utf8')));

  expect(mentionsGoogleGlobals).toEqual([]);
});

describe('screens', () => {
  function follower() {
    let clock = 0;
    const sent: [string, EventExtra | undefined][] = [];
    const screens = new ScreenFollower(
      (name, extra) => sent.push([name, extra]),
      () => clock
    );
    return {
      screens,
      sent,
      at: (ms: number) => {
        clock = ms;
      },
    };
  }

  it('views a screen, and leaves it with the ms it was visible as the next one is viewed', () => {
    const { screens, sent, at } = follower();
    screens.navigated('/composer', '/composer', true);
    at(1500);
    screens.navigated('/[library=library]/song/[id]/[[slug]]', '/library/song/abc', true);
    expect(sent).toEqual([
      ['screen.view', { detail: 'composer' }],
      ['screen.leave', { detail: 'composer', value: 1500 }],
      ['screen.view', { detail: 'library.song' }],
    ]);
  });

  it('keeps a navigation that only changes the query on the same screen', () => {
    const { screens, sent } = follower();
    screens.navigated('/[library=library]', '/library', true);
    screens.navigated('/[library=library]', '/library', true);
    expect(sent).toHaveLength(1);
  });

  it('leaves the screen as the page hides and views it again as it shows, never counting hidden time', () => {
    const { screens, sent, at } = follower();
    screens.navigated('/player', '/player', true);
    at(1000);
    screens.hidden();
    screens.hidden();
    at(60_000);
    screens.shown();
    at(60_500);
    screens.navigated('/', '/', true);
    expect(sent).toEqual([
      ['screen.view', { detail: 'player' }],
      ['screen.leave', { detail: 'player', value: 1000, value2: 1 }],
      ['screen.view', { detail: 'player', value: 1 }],
      ['screen.leave', { detail: 'player', value: 500 }],
      ['screen.view', { detail: 'home' }],
    ]);
    screens.reset();
  });

  it('counts nothing for a page that opened hidden until it shows', () => {
    const { screens, sent, at } = follower();
    screens.navigated('/zen-keyboard', '/zen-keyboard', false);
    at(5000);
    screens.shown();
    at(5200);
    screens.navigated('/', '/', true);
    expect(sent).toEqual([
      ['screen.view', { detail: 'zen-keyboard' }],
      ['screen.leave', { detail: 'zen-keyboard', value: 200 }],
      ['screen.view', { detail: 'home' }],
    ]);
    screens.reset();
  });
});

describe('the development sink', () => {
  afterEach(() => {
    delete window.__telemetry;
    vi.restoreAllMocks();
  });

  it('keeps each event in window.__telemetry and groups it in the console', () => {
    const group = vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {});
    setSinks([devSink()]);
    emit('player.song.played', { detail: 'play' });
    expect(window.__telemetry).toEqual([
      { name: 'player.song.played', detail: 'play', screen: null, at: expect.any(Number) },
    ]);
    expect(group).toHaveBeenCalledOnce();
    expect(group.mock.calls[0][0]).toContain('player.song.played play');
  });
});

describe('the Collector sink', () => {
  function collector(device: () => string | null) {
    const posts: { url: string; body: Record<string, unknown> }[] = [];
    const { sink, reporter } = collectorSink({
      collector: 'https://collector.test',
      build: '5.0.0+test',
      screen: () => 'player',
      context: () => ({ game: 'genshin', language: 'zh-hk', plan: 'free', signedIn: false }),
      device,
      counting: () => usageCounts.allowed(),
      testing: {
        fetch: async (url, init) => {
          posts.push({ url, body: JSON.parse(String(init.body)) });
          return { status: 200 };
        },
        whenPageHides: () => {},
        whenPageShows: () => {},
        whenNetworkChanges: () => {},
        shown: () => true,
        online: () => true,
      },
    });
    return { sink, posts, reporter };
  }

  it('sends the events with the visit, the screen and the context, and no device without consent', () => {
    const { sink, posts } = collector(() => null);
    setSinks([sink]);
    emit('player.song.played', { detail: 'practice' });
    emit('player.recording.saved', { value: 4 });
    sink.flush?.();
    expect(posts).toHaveLength(1);
    const [{ url, body }] = posts;
    expect(url).toBe('https://collector.test/events');
    expect(body).toEqual({
      build: '5.0.0+test',
      visit: expect.stringMatching(UUID),
      context: { game: 'genshin', language: 'zh-hk', plan: 'free', signedIn: false },
      events: [
        { name: 'player.song.played', detail: 'practice', seq: 0, at: expect.any(Number), screen: 'player' },
        { name: 'player.recording.saved', value: 4, seq: 1, at: expect.any(Number), screen: 'player' },
      ],
    });
  });

  it('keeps a mark for the trail of a report, with its detail and how long before, and sends nothing for it', () => {
    const { sink, posts, reporter } = collector(() => null);
    setSinks([sink]);
    emit('player.song.played');
    mark('call.failed', 'no_answer');
    mark('sync.start.slow');
    // What a report would carry now, without sending it: what the App's error log keeps.
    expect(reporter.snapshot().steps.map((step) => step.name)).toEqual([
      'player.song.played',
      'call.failed',
      'sync.start.slow',
    ]);
    sink.flush?.();
    // The batch holds the event alone: a mark is counted nowhere.
    expect(posts).toHaveLength(1);
    expect((posts[0].body.events as { name: string }[]).map((event) => event.name)).toEqual([
      'player.song.played',
    ]);
    expect(reporter.report(new Error('boom'))).toEqual(expect.any(String));
    const sent = posts.find(({ url }) => url === 'https://collector.test/reports');
    expect(sent?.body.steps).toEqual([
      { name: 'player.song.played', ago: 'now' },
      { name: 'call.failed', detail: 'no_answer', ago: 'now' },
      { name: 'sync.start.slow', ago: 'now' },
    ]);
    // The page's state, from the context the batches carry and what the page says of itself.
    expect(sent?.body.state).toEqual({ signedIn: false, shown: true, online: true, age: 'now' });
    expect(sent?.body.trail).toBeUndefined();
  });

  it('drops the ID from queued events before another tab’s storage event arrives', () => {
    setConsent('granted');
    const { sink, posts } = collector(() => telemetryConsent.device());
    setSinks([sink]);
    emit('app.started');
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ state: 'denied', at: Date.now() }));
    sink.flush?.();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).not.toHaveProperty('device');
    expect(telemetryConsent.state).toBe('denied');
  });

  it('sends no event once the usage counts are off, not even one that waited, and still sends reports', () => {
    const { sink, posts, reporter } = collector(() => null);
    setSinks([sink]);
    emit('player.song.played');
    setUsageCounts(false);
    emit('player.recording.saved', { value: 4 });
    sink.flush?.();
    expect(posts).toEqual([]);
    expect(reporter.report(new Error('boom'))).toEqual(expect.any(String));
    expect(posts.map(({ url }) => url)).toEqual(['https://collector.test/reports']);
    expect((posts[0].body.steps as { name: string }[]).map((step) => step.name)).toEqual([
      'player.song.played',
      'player.recording.saved',
    ]);
    // Turned on again, only what happens from then on is sent.
    setUsageCounts(true);
    emit('app.started');
    sink.flush?.();
    expect(posts).toHaveLength(2);
    expect((posts[1].body.events as { name: string }[]).map((event) => event.name)).toEqual([
      'app.started',
    ]);
  });

  it('drops queued events before another tab’s storage event arrives', () => {
    const { sink, posts } = collector(() => null);
    setSinks([sink]);
    emit('app.started');
    localStorage.setItem(USAGE_COUNTS_KEY, 'off');
    sink.flush?.();
    expect(posts).toEqual([]);
  });

  it('adds the device ID only when the person agreed', () => {
    setConsent('granted');
    const { sink, posts } = collector(() => telemetryConsent.device());
    setSinks([sink]);
    emit('app.started');
    sink.flush?.();
    expect(posts[0].body.device).toBe(telemetryConsent.device());
  });
});

it('makes a build number of the version and the build stamp, or the version alone', () => {
  expect(buildNumber('5.0.0', '2026-12-6_14-5')).toBe('5.0.0+2026-12-6_14-5');
  expect(buildNumber('5.0.0', undefined)).toBe('5.0.0');
  expect(buildNumber('5.0.0', '')).toBe('5.0.0');
  expect(buildNumber('5.0.0', 'a stamp with spaces')).toBe('5.0.0');
  expect(buildNumber('5.0.0', 'x'.repeat(30))).toBe('5.0.0');
});
