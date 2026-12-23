import { onlyShallow } from '$lib/utils/shallowNavigation';

/**
 * What a navigation does once a newer version of the App is deployed than the one this page runs
 * (SvelteKit's `updated`): `load` the page it goes to from the server, which brings the new version
 * and none of this one's code, which a deploy took away; `offer` a reload instead, where loading
 * the page anew would lose what the navigation carries; or `stay`, as before.
 *
 * - Only a change of page: a dialog or menu opening or closing (a shallow entry), or an address
 *   that keeps its path, stays.
 * - A link, a form or Back and Forward load the page.
 * - A navigation of the App's own code (`goto`) may hand the next page something held in this page
 *   alone (the Player's handed song, in page.state): offered.
 * - A song listened to goes on across pages (the mini player), and a page loaded anew would stop
 *   it: offered.
 */
export type NewVersionWay = 'load' | 'offer' | 'stay';

export interface NewVersionNavigation {
  readonly type: string;
  readonly shallow: boolean;
  readonly willUnload: boolean;
  readonly from: { readonly url: URL } | null;
  readonly to: { readonly url: URL } | null;
}

export function newVersionWay(
  navigation: NewVersionNavigation,
  { newer, listening }: { readonly newer: boolean; readonly listening: boolean }
): NewVersionWay {
  if (!newer || navigation.willUnload || navigation.to === null) return 'stay';
  if (onlyShallow(navigation)) return 'stay';
  if (navigation.from?.url.pathname === navigation.to.url.pathname) return 'stay';
  if (navigation.type === 'goto' || listening) return 'offer';
  if (navigation.type === 'link' || navigation.type === 'popstate' || navigation.type === 'form')
    return 'load';
  return 'stay';
}
