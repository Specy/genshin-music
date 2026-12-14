import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

// The phone, the install and the browser's fullscreen are all faked: jsdom has no fullscreen and
// no screen orientation, and the module reads both as it is built, so each test imports it anew.
const device = { mobile: true, installed: false };
vi.mock('is-mobile', () => ({ default: () => device.mobile }));
vi.mock('$lib/utils/runsInstalled', () => ({ runsInstalled: () => device.installed }));

let fullscreenElement: Element | null = null;
const requestFullscreen = vi.fn();
const exitFullscreen = vi.fn();
const orientation = { type: 'portrait-primary', lock: vi.fn(), unlock: vi.fn() };

function setFullscreen(element: Element | null) {
  fullscreenElement = element;
  document.dispatchEvent(new Event('fullscreenchange'));
}

async function load() {
  vi.resetModules();
  return (await import('$lib/components/shell/browserFullscreen.svelte')).browserFullscreen;
}

beforeEach(() => {
  device.mobile = true;
  device.installed = false;
  fullscreenElement = null;
  orientation.type = 'portrait-primary';
  requestFullscreen.mockReset().mockImplementation(async () => {
    setFullscreen(document.documentElement);
  });
  exitFullscreen.mockReset().mockImplementation(async () => setFullscreen(null));
  orientation.lock.mockReset().mockResolvedValue(undefined);
  orientation.unlock.mockReset();
  Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
  Object.defineProperty(document, 'fullscreenElement', {
    get: () => fullscreenElement,
    configurable: true,
  });
  Object.defineProperty(document, 'exitFullscreen', { value: exitFullscreen, configurable: true });
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    value: requestFullscreen,
    configurable: true,
  });
  Object.defineProperty(screen, 'orientation', { value: orientation, configurable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('browserFullscreen', () => {
  it('is offered on a phone in a browser tab', async () => {
    const fullscreen = await load();
    expect(fullscreen.available()).toBe(true);
  });

  it('is not offered where the browser has no fullscreen for a page (an iPhone)', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
    const fullscreen = await load();
    expect(fullscreen.available()).toBe(false);
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    expect(requestFullscreen).not.toHaveBeenCalled();
    expect(orientation.lock).not.toHaveBeenCalled();
  });

  it('is not offered on a computer', async () => {
    device.mobile = false;
    const fullscreen = await load();
    expect(fullscreen.available()).toBe(false);
  });

  it('is not offered where the App runs installed, but still is once the page is fullscreen', async () => {
    const fullscreen = await load();
    await fullscreen.enter();
    // a fullscreen page may answer `display-mode: fullscreen`, as an installed App does
    device.installed = true;
    expect(fullscreen.available()).toBe(true);
    fullscreen.exit();
    await Promise.resolve();
    expect(fullscreen.available()).toBe(false);
  });

  it('goes fullscreen with the browser bar hidden, and locks the orientation asked for', async () => {
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    expect(requestFullscreen).toHaveBeenCalledWith({ navigationUI: 'hide' });
    expect(fullscreen.active).toBe(true);
    expect(orientation.lock).toHaveBeenCalledWith('landscape');
  });

  it("locks 'current' to the way the phone is held", async () => {
    orientation.type = 'landscape-secondary';
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'current', owner: 'vsrg-run' });
    expect(orientation.lock).toHaveBeenCalledWith('landscape');
  });

  it('does not ask again when the page is fullscreen already', async () => {
    const fullscreen = await load();
    await fullscreen.enter();
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(orientation.lock).toHaveBeenCalledTimes(1);
  });

  it('lets go of the lock only for the one that holds it', async () => {
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'current', owner: 'vsrg-run' });
    fullscreen.release('landscape-pages');
    expect(orientation.unlock).not.toHaveBeenCalled();
    fullscreen.release('vsrg-run');
    expect(orientation.unlock).toHaveBeenCalledTimes(1);
    fullscreen.release('vsrg-run');
    expect(orientation.unlock).toHaveBeenCalledTimes(1);
  });

  it('stays fullscreen when the phone refuses the lock, and holds no lock to let go of', async () => {
    orientation.lock.mockRejectedValue(new Error('NotSupportedError'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    expect(fullscreen.active).toBe(true);
    fullscreen.release('landscape-pages');
    expect(orientation.unlock).not.toHaveBeenCalled();
  });

  it('does not lock when fullscreen is refused (no tap)', async () => {
    requestFullscreen.mockRejectedValue(new TypeError('Permissions check failed'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    expect(fullscreen.active).toBe(false);
    expect(orientation.lock).not.toHaveBeenCalled();
  });

  it('follows the browser leaving fullscreen (the back gesture), the lock going with it', async () => {
    const fullscreen = await load();
    await fullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' });
    setFullscreen(null);
    expect(fullscreen.active).toBe(false);
    fullscreen.release('landscape-pages');
    expect(orientation.unlock).not.toHaveBeenCalled();
  });
});
