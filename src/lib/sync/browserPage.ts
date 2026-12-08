/**
 * Whether the App's page is shown, for the sync engine (ADR-0025): the document's visibility. A tab
 * being closed, a phone switching to another app and a window minimised all hide it first.
 */
import type { PageVisibility } from './engine';

export function browserPage(): PageVisibility {
  return {
    visible: () => document.visibilityState !== 'hidden',
    onChange(changed) {
      const listener = () => void changed();
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
  };
}
