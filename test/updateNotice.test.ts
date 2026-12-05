import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vite-plus/test';
import { fetchAppUpdate } from '$core/needsUpdate';
import { PUBLISHED_UPDATE_URL } from '$core/sharedConfig';

// The update notice every App page reads two seconds after it opens (AppInit's checkIfneedsUpdate).

function answer(body: string, status = 200): typeof fetch {
  return vi.fn(async () => new Response(body, { status }));
}

describe('the update notice', () => {
  it('is read from where the file is on the branch the App ships from', () => {
    expect(PUBLISHED_UPDATE_URL).toBe(
      'https://raw.githubusercontent.com/Specy/genshin-music/main/static/updates.json'
    );
    // The repository's root: static/ is what the App's address above names on main.
    expect(existsSync('static/updates.json')).toBe(true);
  });

  it("gives the App's own notice from the file", async () => {
    const file = JSON.stringify({
      Sky: { version: '3.1', message: 'For Sky', urgentMessage: '' },
      Genshin: { version: '3.2', message: 'For Genshin' },
    });
    expect(await fetchAppUpdate('Genshin', answer(file))).toEqual({
      version: '3.2',
      message: 'For Genshin',
    });
    expect(await fetchAppUpdate('Sky', answer(file))).toEqual({
      version: '3.1',
      message: 'For Sky',
      urgentMessage: '',
    });
  });

  it('is left unread, quietly, when the answer is not the file', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // What raw.githubusercontent.com answers for a file that is not there.
      expect(await fetchAppUpdate('Sky', answer('404: Not Found', 404))).toBeNull();
      // A page that is not JSON, answered as found.
      expect(await fetchAppUpdate('Sky', answer('404: Not Found'))).toBeNull();
      expect(await fetchAppUpdate('Sky', answer('<!doctype html><p>Offline</p>'))).toBeNull();
      // JSON of another shape.
      expect(await fetchAppUpdate('Sky', answer('[]'))).toBeNull();
      expect(await fetchAppUpdate('Sky', answer('{"Genshin":{"version":"3.1"}}'))).toBeNull();
      expect(await fetchAppUpdate('Sky', answer('{"Sky":{"version":3}}'))).toBeNull();
      // No answer at all.
      const offline: typeof fetch = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      expect(await fetchAppUpdate('Sky', offline)).toBeNull();
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
