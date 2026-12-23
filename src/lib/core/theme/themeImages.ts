// The default themes' background images, and the addresses of their older files.
//
// A theme copied from a default theme stores its background's address, and that address is the
// built file's, hashed: `<base>/_app/immutable/assets/Liyue_Theme.<hash>.jpg` (or the dev server's
// `/src/lib/assets/images/themes/...`, or the old Next.js build's `/_next/static/media/...`).
// Re-encoding a background removes the file at that address, so a stored address of one of the
// replaced files is mapped to today's file when a theme is read.
//
// Imported at startup with the theme code: the theme page's previews are in ./themePreviews.ts.
// `?no-inline` so that no background is inlined as a data: URL, which a copied theme and the first
// paint's copy of the theme would then store whole.
import Liyue_Theme from "$lib/assets/images/themes/Liyue_Theme.webp?no-inline"
import Rainy_Theme from "$lib/assets/images/themes/Rainy_Theme.webp?no-inline"
import Desert_Theme from "$lib/assets/images/themes/Desert_Theme.webp?no-inline"
import Legacy_Bg_Theme from "$lib/assets/images/themes/Legacy_Bg_Theme.webp?no-inline"
import Snow_Theme from "$lib/assets/images/themes/Snow_Theme.gif"
import Snow_Theme_Still from "$lib/assets/images/themes/Snow_Theme_Still.webp?no-inline"

export {Liyue_Theme, Rainy_Theme, Desert_Theme, Legacy_Bg_Theme, Snow_Theme, Snow_Theme_Still}

/** Today's file of each background whose jpg/png was replaced, by the stem of its file name. */
const replaced = new Map([
    ["Liyue_Theme", Liyue_Theme],
    ["Rainy_Theme", Rainy_Theme],
    ["Desert_Theme", Desert_Theme],
    ["Legacy_Bg_Theme", Legacy_Bg_Theme],
])

/**
 * A built or served theme image's address up to its file name: any origin and base path, then one
 * of the folders the image was served from. The hash in the file name is the bundler's, which may
 * hold `-` and `_`.
 */
const SERVED_FROM = String.raw`^(?:[^?#]*\/)?(?:_app\/immutable\/assets|src\/lib\/assets\/images\/themes|_next\/static\/media)\/`
const HASH = String.raw`(?:\.[\w-]+)?`
const STALE_BACKGROUND = new RegExp(`${SERVED_FROM}(${[...replaced.keys()].join("|")})${HASH}\\.(?:jpg|png)$`)
const SNOW_GIF = new RegExp(`${SERVED_FROM}Snow_Theme${HASH}\\.gif$`)

/**
 * Today's file for the address of a replaced default background (its old jpg/png); any other
 * address, a person's own image, a data: URL or none, as it is.
 */
export function currentThemeImage(url: string): string {
    const stem = STALE_BACKGROUND.exec(url)?.[1]
    if (stem === undefined) return url
    return replaced.get(stem) ?? url
}

/**
 * The Snow background's still in place of its GIF, today's or an older build's, when the OS asks for
 * less motion; any other address as it is.
 */
export function motionSafeThemeImage(url: string, reduced: boolean): string {
    if (reduced && (url === Snow_Theme || SNOW_GIF.test(url))) return Snow_Theme_Still
    return url
}
