import type { HandleClientError } from '@sveltejs/kit/hooks';
import { codeNotFetched } from '$lib/pageNotLoaded';

// Logs an unexpected error as SvelteKit's own handler does, and keeps its message; only a page whose
// code could not be fetched with no connection is marked (notLoaded), for the root error page to say
// so (src/routes/+error.svelte): the mark also tells it that the failure was offline, for it to load
// again if the connection is back before it mounts. SvelteKit 3 hands this every error, the pages'
// own error(...) and its "not found" too; those are expected, so neither logged nor marked.
export const handleError: HandleClientError = ({ kind, error }) => {
  if (kind !== 'unknown') return;
  console.error(error);
  if (codeNotFetched(error, navigator.onLine)) return { notLoaded: true };
};
