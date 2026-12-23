// `.svelte.ts` so that the page's address is reactive, as SvelteKit's `page` is: the Song Library's
// page reads its view from it, and a navigation the page asks for (goto) puts a new address in it.
// Not collected as a suite (vitest's include is `test/**/*.test.ts`).

export const testPage = $state<{url: URL; state: App.PageState; params: Record<string, string>}>({
    url: new URL('http://localhost/library'),
    state: {},
    params: {},
})

/** The route's parameters SvelteKit reads from a song's or an author's page address: its ID and slug. */
export function paramsOf(url: URL): Record<string, string> {
    const found = /^\/library\/(?:song|author)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname)
    if (found === null) return {}
    const [, id, slug] = found
    return slug === undefined ? {library: 'library', id: decodeURIComponent(id)} : {library: 'library', id: decodeURIComponent(id), slug: decodeURIComponent(slug)}
}

/** Every address the page went to, in order, as goto was given it. */
export const visits: string[] = []

/** Raised by each address opened from outside: a navigation asked for before it never lands. */
let opened = 0

/**
 * What goto does here: as a navigation does, the address changes a moment later, not at once, and
 * the promise settles after it, so that a page cannot count on an address it asked for being in
 * place. A navigation overtaken by an address opened from outside never lands.
 */
export async function goTo(to: string | URL, options: {state?: App.PageState; shallow?: boolean} = {}): Promise<void> {
    // A shallow one (SvelteKit 3's goto(..., {shallow: true})) only gives the entry its state: the
    // page drawn, and so its address, stay as they are.
    if (options.shallow === true) {
        await new Promise(resolve => setTimeout(resolve, 0))
        testPage.state = options.state ?? {}
        return
    }
    visits.push(String(to))
    const asked = opened
    await new Promise(resolve => setTimeout(resolve, 0))
    if (asked !== opened) return
    testPage.url = new URL(String(to), 'http://localhost')
    testPage.params = paramsOf(testPage.url)
    testPage.state = options.state ?? {}
}

/** Opens `path` from outside the page, as Back or a link does. */
export function openAt(path: string): void {
    opened += 1
    visits.length = 0
    testPage.url = new URL(path, 'http://localhost')
    testPage.params = paramsOf(testPage.url)
    testPage.state = {}
}

/** A page's props that change as SvelteKit's do, as a route's load answers again on the same page. */
export function liveProps<T extends Record<string, unknown>>(props: T): T {
    const live = $state(props)
    return live
}
