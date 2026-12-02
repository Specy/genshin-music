import type { HandleClientError } from '@sveltejs/kit';
import { codeNotFetched } from '$lib/pageNotLoaded';

// Logs as SvelteKit's own handler does, and gives the same message; only a page whose code could not
// be fetched with no connection is marked (notLoaded), for the root error page to say so
// (src/routes/+error.svelte): the mark also tells it that the failure was offline, for it to load
// again if the connection is back before it mounts.
export const handleError: HandleClientError = ({ error, message }) => {
  console.error(error);
  return codeNotFetched(error, navigator.onLine) ? { message, notLoaded: true } : { message };
};
