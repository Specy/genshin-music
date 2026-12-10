// The theme page's previews of the default backgrounds: 640x360 crops, a fraction of the full
// image's bytes, for cards a few hundred pixels wide. Apart from ./themeImages.ts, which the theme
// code loads at startup, so that the previews load with the page that draws them. Encoding: see
// ./defaultThemes.ts.
import Liyue_Preview from "$lib/assets/images/themes/previews/Liyue_Theme.webp?no-inline"
import Rainy_Preview from "$lib/assets/images/themes/previews/Rainy_Theme.webp?no-inline"
import Desert_Preview from "$lib/assets/images/themes/previews/Desert_Theme.webp?no-inline"
import Legacy_Bg_Preview from "$lib/assets/images/themes/previews/Legacy_Bg_Theme.webp?no-inline"
import Snow_Preview from "$lib/assets/images/themes/previews/Snow_Theme.webp?no-inline"
import {
    currentThemeImage,
    Desert_Theme,
    Legacy_Bg_Theme,
    Liyue_Theme,
    motionSafeThemeImage,
    Rainy_Theme,
    Snow_Theme_Still
} from "./themeImages"

/** Each preview by today's file of its background; the Snow GIF's by its still. */
const previews = new Map([
    [Liyue_Theme, Liyue_Preview],
    [Rainy_Theme, Rainy_Preview],
    [Desert_Theme, Desert_Preview],
    [Legacy_Bg_Theme, Legacy_Bg_Preview],
    [Snow_Theme_Still, Snow_Preview],
])

/**
 * The preview of a default background, from today's address or an older build's; the Snow GIF's is
 * a still. Any other address as it is.
 */
export function themePreviewImage(url: string): string {
    return previews.get(motionSafeThemeImage(currentThemeImage(url), true)) ?? url
}
