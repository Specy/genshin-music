/**
 * Whether a navigation leaves the page drawn where it is, and only moves the history under it:
 *
 * - SvelteKit 3's `goto(..., { shallow: true })`, which gives the history a new entry for the page
 *   drawn: something opening over the page (closesOnBack), the Player taking its handed song off
 *   its entry, the Composer's address naming the song a save moved to. SvelteKit 3 runs the
 *   navigation hooks for those too.
 * - Back or Forward between two entries of one address. To an entry made that way SvelteKit runs
 *   no hook at all, except after a reload and before anything new was added, when it takes it as
 *   a navigation to the page drawn: the same page stays, with nothing of it left.
 *
 * The App's hooks are about pages, and pass both by. Back to such an entry from ANOTHER address
 * is a page's navigation like any other (`shallow` marks that one too, with the type popstate),
 * and is not passed by.
 */
export function onlyShallow(navigation: {
  readonly shallow: boolean;
  readonly type: string;
  readonly from: { readonly url: URL } | null;
  readonly to: { readonly url: URL } | null;
}): boolean {
  if (navigation.shallow && navigation.type === 'goto') return true;
  return (
    navigation.type === 'popstate' &&
    navigation.from !== null &&
    navigation.to !== null &&
    navigation.from.url.href === navigation.to.url.href
  );
}
