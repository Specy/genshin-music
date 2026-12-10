import type {SerializedTheme} from "./ThemeProvider.svelte"

import {BASE_THEME_CONFIG} from "$core/legacyConfig"

// The backgrounds are Vite asset imports, made in ./themeImages.ts, which also maps their older
// addresses to them: Vite emits hashed URLs for them and rewrites them relative to `base`, so they
// are served under the `/genshinMusic` sub-path build too.
//
// ENCODING. Each WebP in src/lib/assets/images/themes/ is a re-encode of the jpg/png it replaced
// (those originals are in git history), made with Pillow as
// `image.save(out, "WEBP", quality=q, method=6)`:
//   Liyue_Theme.webp       Liyue_Theme.jpg (2160x1440) resized to 1920 wide, LANCZOS, q80
//   Rainy_Theme.webp       Rainy_Theme.png, converted to RGB, q80
//   Desert_Theme.webp      Desert_Theme.jpg, q80
//   Legacy_Bg_Theme.webp   Legacy_Bg_Theme.png (a palette image), converted to RGB, q80
//   Snow_Theme_Still.webp  Snow_Theme.gif's first frame, converted to RGB, q80
//   previews/<Stem>.webp   <the original; Snow's first frame> resized to 640 wide, aspect kept,
//                          LANCZOS, q72 (uncropped, so a card crops it as it cropped the original)
// Snow_Theme.gif is the original, kept animated. To regenerate, run the same calls on the originals
// and compare each result with its original side by side at full size; raise q for an image whose
// gradients band.
import {Desert_Theme, Legacy_Bg_Theme, Liyue_Theme, Rainy_Theme, Snow_Theme} from "./themeImages"
import Color from "color"
import {game} from "$game"

/**
 * A flat theme (no background image) from its ten colours. Each colour's text is the light or dark
 * text by the colour's lightness, as Theme.set() picks it. The notes take one of two colours: a
 * game whose notes have a frame draws them light, like the frame's own cream, and one whose notes
 * have none draws them in a tone of the page.
 */
interface FlatThemeColors {
    background: string
    primary: string
    secondary: string
    accent: string
    composerAccent: string
    icon: string
    menu: string
    notesFramed: string
    notesPlain: string
    mainLayer: string
    secondaryLayer: string
}

function flatTheme(id: string, name: string, colors: FlatThemeColors): SerializedTheme {
    const prop = <K extends string>(key: K, css: string, value: string) => ({
        name: key,
        css,
        value,
        text: Color(value).isDark() ? BASE_THEME_CONFIG.text.light : BASE_THEME_CONFIG.text.dark
    })
    return {
        id,
        type: 'theme',
        editable: false,
        other: {
            backgroundImageMain: "",
            backgroundImageComposer: "",
            name,
        },
        data: {
            background: prop("background", "background", colors.background),
            primary: prop("primary", "primary", colors.primary),
            secondary: prop("secondary", "secondary", colors.secondary),
            accent: prop("accent", "accent", colors.accent),
            composer_accent: prop("composer_accent", "composer-accent", colors.composerAccent),
            icon_color: prop("icon_color", "icon-color", colors.icon),
            menu_background: prop("menu_background", "menu-background", colors.menu),
            note_background: prop(
                "note_background",
                "note-background",
                game.features.hasNoteFrame ? colors.notesFramed : colors.notesPlain
            ),
            composer_main_layer: prop("composer_main_layer", "composer-main-layer", colors.mainLayer),
            composer_secondary_layer: prop("composer_secondary_layer", "composer-secondary-layer", colors.secondaryLayer),
        }
    }
}

/** The flat themes. */
const flatThemes: SerializedTheme[] = [
    flatTheme("Dusk", "Dusk", {
        background: "#2b313c",
        primary: "#3a4352",
        secondary: "#b59a74",
        accent: "#5fb3a8",
        composerAccent: "#2f8f86",
        icon: "#e0c48f",
        menu: "#f1e9db",
        notesFramed: "#fdf8ee",
        notesPlain: "#46526a",
        mainLayer: "#e0c48f",
        secondaryLayer: "#e07a55",
    }),
    flatTheme("Sakura_Night", "Sakura Night", {
        background: "#2a2230",
        primary: "#3b2f44",
        secondary: "#c98da5",
        accent: "#d2628f",
        composerAccent: "#a8496f",
        icon: "#f2c4d4",
        menu: "#f6e8ee",
        notesFramed: "#fff7f9",
        notesPlain: "#4a3a55",
        mainLayer: "#f2c4d4",
        secondaryLayer: "#8fd3c6",
    }),
    flatTheme("Forest_Glade", "Forest Glade", {
        background: "#1f2a25",
        primary: "#2c3a33",
        secondary: "#8fa67e",
        accent: "#3f9a6c",
        composerAccent: "#2f7d55",
        icon: "#e6c77f",
        menu: "#ece8d6",
        notesFramed: "#fbf8ec",
        notesPlain: "#354a40",
        mainLayer: "#e6c77f",
        secondaryLayer: "#d9774f",
    }),
    flatTheme("Deep_Ocean", "Deep Ocean", {
        background: "#102229",
        primary: "#17323c",
        secondary: "#3f8e9e",
        accent: "#2397ab",
        composerAccent: "#1b7b8c",
        icon: "#8fdde6",
        menu: "#e3f0f0",
        notesFramed: "#f1f9f8",
        notesPlain: "#1f4552",
        mainLayer: "#8fdde6",
        secondaryLayer: "#f0a46a",
    }),
    flatTheme("Ember", "Ember", {
        background: "#221d1b",
        primary: "#322a27",
        secondary: "#b0704a",
        accent: "#d8743d",
        composerAccent: "#b0582a",
        icon: "#f0b984",
        menu: "#f3e7dc",
        notesFramed: "#fff6ee",
        notesPlain: "#44372f",
        mainLayer: "#f0b984",
        secondaryLayer: "#6fb3c4",
    }),
    flatTheme("Amethyst", "Amethyst", {
        background: "#1e1a2e",
        primary: "#2b2542",
        secondary: "#8a76c4",
        accent: "#a68cf0",
        composerAccent: "#6b4fc0",
        icon: "#d7c8ff",
        menu: "#ece7f8",
        notesFramed: "#faf7ff",
        notesPlain: "#3a3258",
        mainLayer: "#d7c8ff",
        secondaryLayer: "#f0b45a",
    }),
    flatTheme("Graphite", "Graphite", {
        background: "#1c1d21",
        primary: "#2a2c32",
        secondary: "#6b707c",
        accent: "#5b8def",
        composerAccent: "#3f6cc0",
        icon: "#c9ccd3",
        menu: "#e8e9ec",
        notesFramed: "#f6f6f4",
        notesPlain: "#34373e",
        mainLayer: "#c9ccd3",
        secondaryLayer: "#f28b82",
    }),
]

/**
 * The App's default theme before Midnight Gold (ThemeSettings in $core/BaseSettings) took its
 * place, kept as it was so that a person who liked it can pick it again.
 */
const T = BASE_THEME_CONFIG.text
const classicTheme: SerializedTheme = {
    id: "Classic",
    type: 'theme',
    editable: false,
    other: {
        backgroundImageMain: "",
        backgroundImageComposer: "",
        name: "Classic",
    },
    data: {
        background: {name: "background", css: "background", value: "#394248", text: T.light},
        primary: {name: "primary", css: "primary", value: "#495466", text: T.light},
        secondary: {name: "secondary", css: "secondary", value: "#8c7063", text: T.light},
        accent: {name: "accent", css: "accent", value: "#63aea7", text: T.dark},
        composer_accent: {name: "composer_accent", css: "composer-accent", value: "#2A8C84", text: T.dark},
        icon_color: {name: "icon_color", css: "icon-color", value: "#d3bd8e", text: T.dark},
        menu_background: {name: "menu_background", css: "menu-background", value: "rgba(237, 229, 216, 0.95)", text: T.dark},
        note_background: {name: "note_background", css: "note-background", value: game.themes.defaultNoteBackground, text: T.note},
        composer_main_layer: {name: "composer_main_layer", css: "composer-main-layer", value: "#d3bd8e", text: T.dark},
        composer_secondary_layer: {name: "composer_secondary_layer", css: "composer-secondary-layer", value: "#de6b45", text: T.dark},
    }
}

const baseThemes: SerializedTheme[] = [
    classicTheme,
    ...flatThemes,
    {
        id: "Pink",
        type: 'theme',
        editable: false,
        other: {
            backgroundImageMain: "",
            backgroundImageComposer: "",
            name: "Pink",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "rgb(48, 49, 64)",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "rgb(23, 14, 46)",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(212, 171, 171)",
                text: "#151414"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "#DC45B4",
                text: "#eae8e6"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "rgb(132, 28, 104)",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "#FBDDFF",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "rgb(212, 173, 194)",
                text: "#151414"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "rgb(13, 6, 33)",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }
        }
    }, {
        editable: false,
        id: "Blue",
        type: 'theme',
        other: {
            backgroundImageMain: "",
            backgroundImageComposer: "",
            name: "Blue",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "rgb(48, 49, 64)",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "rgb(14, 32, 46)",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(171, 212, 206)",
                text: "#151414"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "rgb(56, 94, 201)",
                text: "#eae8e6"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "rgb(56, 94, 201)",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "rgb(135, 179, 255)",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "#c4cfd4",
                text: "#151414"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "rgb(14, 32, 46)",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }

        }
    },

    {
        editable: false,
        id: "Rainy_Lullaby",
        type: 'theme',
        other: {
            backgroundImageMain: Rainy_Theme,
            backgroundImageComposer: Rainy_Theme,
            name: "Rainy Lullaby",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "#394248",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "#1a212a",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "#113244",
                text: "#eae8e6"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "#88a8a4",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "#6D8582",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "#5e7775",
                text: "#eae8e6"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "rgba(237, 229, 216, 0.95)",
                text: "#151414"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "#203141",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }

        }
    },

    {
        editable: false,
        id: "Liyue",
        type: 'theme',
        other: {
            backgroundImageMain: Liyue_Theme,
            backgroundImageComposer: Liyue_Theme,
            name: "Liyue",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "#3B5A62",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "#486D78",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(228, 183, 119)",
                text: "#151414"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "#54928C",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "#54928C",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "rgb(155, 220, 230)",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "#E4D6C8",
                text: "#151414"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "rgb(255, 229, 209)",
                text: "#151414"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }

        }
    },

    {
        editable: false,
        id: "Hacker_Theme",
        type: 'theme',
        other: {
            backgroundImageMain: "",
            backgroundImageComposer: "",
            name: "Hacker",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "#070707",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "#141a14",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "#00ff00",
                text: "#151414"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "#00ff00",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "#005700",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "#00ff00",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "#202820",
                text: "#eae8e6"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "#141a14",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }

        }
    },
    {
        editable: false,
        id: "Snowy Night",
        type: 'theme',
        other: {
            backgroundImageMain: Snow_Theme,
            backgroundImageComposer: Snow_Theme,
            name: "Snowy Night",
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "rgb(0, 0, 0)",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "#141414",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(255, 255, 255)",
                text: "#151414"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "rgb(255, 255, 255)",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "rgb(255, 255, 255)",
                text: "#858585"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "rgb(255, 255, 255)",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "rgb(21, 21, 21)",
                text: "#eae8e6"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "rgb(0, 0, 0)",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }

        }
    },
    {
        editable: false,
        id: "Eons of time",
        type: "theme",
        other: {
            backgroundImageMain: Desert_Theme,
            backgroundImageComposer: Desert_Theme,
            name: "Eons of times"
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "rgb(124, 101, 76)",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "#453427d9",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(105, 80, 54)",
                text: "#eae8e6"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "rgb(251, 155, 110)",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "rgb(110, 57, 40)",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "rgb(187, 154, 119)",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "rgba(130, 108, 84, 0.8392156862745098)",
                text: "#eae8e6"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "#453427d9",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "#d3bd8e",
                text: BASE_THEME_CONFIG.text.dark
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "#de6b45",
                text: BASE_THEME_CONFIG.text.dark
            }
        }
    },
    {
        editable: false,
        id: "Sky Music",
        type: "theme",
        other: {
            backgroundImageMain: Legacy_Bg_Theme,
            backgroundImageComposer: Legacy_Bg_Theme,
            name: "Sky Music"
        },
        data: {
            background: {
                name: "background",
                css: "background",
                value: "rgb(49 49 49)",
                text: "#eae8e6"
            },
            primary: {
                name: "primary",
                css: "primary",
                value: "rgba(23, 23, 23, 0.72)",
                text: "#eae8e6"
            },
            secondary: {
                name: "secondary",
                css: "secondary",
                value: "rgb(65, 65, 65)",
                text: "#eae8e6"
            },
            accent: {
                name: "accent",
                css: "accent",
                value: "rgb(211, 189, 142)",
                text: "#151414"
            },
            composer_accent: {
                name: "composer_accent",
                css: "composer-accent",
                value: "rgb(42, 140, 132)",
                text: "#eae8e6"
            },
            icon_color: {
                name: "icon_color",
                css: "icon-color",
                value: "rgb(211, 189, 142)",
                text: "#151414"
            },
            menu_background: {
                name: "menu_background",
                css: "menu-background",
                value: "rgba(34, 34, 34, 0.72)",
                text: "#eae8e6"
            },
            note_background: {
                name: "note_background",
                css: "note-background",
                value: "rgba(33, 33, 33, 0.65)",
                text: "#eae8e6"
            },
            composer_main_layer: {
                name: "composer_main_layer",
                css: "composer-main-layer",
                value: "rgb(211, 189, 142)",
                text: "#151414"
            },
            composer_secondary_layer: {
                name: "composer_secondary_layer",
                css: "composer-secondary-layer",
                value: "rgb(222, 107, 69)",
                text: "#151414"
            }
        }
    }
]


export {
    baseThemes
}


