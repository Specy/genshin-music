/**
 * Whether a navigation only gives the history a new entry for the page drawn, SvelteKit 3's
 * `goto(..., { shallow: true })`: the Player taking its handed song off its entry, the Composer's
 * address naming the song a save moved to. SvelteKit 3 runs the navigation hooks for those too;
 * the App's hooks are about pages, and pass them by. Back to such an entry runs no hook at all,
 * except after a reload, when it is a page's navigation like any other: `shallow` marks that one
 * too, with the type popstate, so it is not passed by.
 */
export function onlyShallow(navigation: {
  readonly shallow: boolean;
  readonly type: string;
}): boolean {
  return navigation.shallow && navigation.type === 'goto';
}
