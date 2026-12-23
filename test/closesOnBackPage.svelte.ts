// `.svelte.ts` so that SvelteKit's `page.state` is reactive here, as it is in the App. Its own file:
// the `$app/state` mock loads it, and closesOnBack loads `$app/state`. Not collected as a suite.
export const testPage = $state<{state: App.PageState}>({state: {}})
