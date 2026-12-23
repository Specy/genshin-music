import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasVisitedPage, setPageVisited } from '$stores/PageVisitStore.svelte';

describe('the pages a person has visited', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('starts a first visit with nothing new', () => {
    expect(hasVisitedPage('player')).toBe(true);
  });

  it('answers and goes on when storage is full', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(hasVisitedPage('player')).toBe(true);
    expect(() => setPageVisited('player')).not.toThrow();
    expect(write).toHaveBeenCalled();
  });
});
