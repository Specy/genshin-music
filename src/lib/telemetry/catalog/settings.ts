/**
 * Settings, themes and keybinds. Each name's comment says when it fires and what its detail and
 * numbers hold.
 *
 * PLANNED, NOT EMITTED YET: `language.changed` (detail = the language's code lower-cased, `zh-hk`),
 * as the language selector's own choice is in place (LanguageSelector's defaultOnChange, the only
 * place that tells the person's choice from the App setting its language as it starts).
 */
export const SETTINGS_EVENTS = [
  /** The theme in use becomes another (one picked, made or copied); detail = default (the App's first theme), another built-in theme's id lower-cased with dashes for spaces (classic, snowy-night) or custom (one of the person's own). */
  'theme.changed',
  /** A theme of the person's own is made on the Themes page; detail = new (New theme) or copy (a built-in theme copied as its colour was changed). */
  'theme.created',
  /** A colour of the theme editor is first opened on a visit of the Themes page (each opening is also a surface: theme.color-picker). */
  'theme.editor.opened',
  /** A change to a theme of the person's own is saved from the Themes page; detail = color (a colour picked), reset (a colour put back) or name (its name, as the field is left). */
  'theme.editor.saved',
  /** A key is bound to another action on the Keybinds page; detail = keyboard (a note's key), vsrg-k4 or vsrg-k6 (a rhythm game lane) or `<page>.<shortcut>` (composer.toggle_play), the page alone when the shortcut's name is no word. */
  'keybind.changed',
  /** The person changes a page's setting, once per setting and burst of changes (a slider's drag is one); detail = `<page>.<key>` lower-cased (player.cavemode, composer.layer1), value = 1 or 0 for a checkbox's new state. Never the value of any other kind. A song's own settings (bpm, pitch, reverb in the Composer) are the song's and not counted. */
  'setting.changed',
] as const;
