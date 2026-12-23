import { afterNavigate } from '$app/navigation';
import { onlyShallow } from '$lib/utils/shallowNavigation';

/**
 * Whether the page was reached from another page of the App, so the rail's back button has an App
 * page to go back to: false on a cold load and on a page reached by Back (HomePage.svelte says
 * why). Called while a page's component is created.
 */
export function cameFromApp(): { readonly value: boolean } {
  const state = $state({ value: false });
  afterNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    state.value = navigation.from !== null && navigation.type !== 'popstate';
  });
  return state;
}
