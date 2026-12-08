// Google Analytics never sees a Share Link's ID: it alone opens someone's private song [0047].
import { describe, expect, it } from 'vite-plus/test';
import { shownPath, toGoogle } from '$lib/telemetry/googleAnalytics';

const LINK = 'AbCdEfGhIjKlMnOpQrStUv';

describe('the path Google Analytics sees', () => {
  it('is a Share Link page as /shared alone, with or without its slug or a base path', () => {
    expect(shownPath(`/shared/${LINK}`)).toBe('/shared');
    expect(shownPath(`/shared/${LINK}/liyue-theme`)).toBe('/shared');
    expect(shownPath(`/genshinMusic/shared/${LINK}/liyue-theme?x=1#y`)).toBe(
      '/genshinMusic/shared'
    );
  });

  it('leaves every other path as it was, without its query or fragment', () => {
    expect(shownPath('/library/song/abc/title?from=share')).toBe('/library/song/abc/title');
    expect(shownPath('/player')).toBe('/player');
    expect(shownPath('')).toBe('/');
  });

  it('sends a page view of a Share Link page without its ID', () => {
    const google = toGoogle(
      { name: 'screen.view' },
      '1',
      () => `/shared/${LINK}/liyue-theme`
    );
    expect(google).toEqual(['page_view', { page_title: '/shared' }]);
    expect(JSON.stringify(google)).not.toContain(LINK);
  });
});
