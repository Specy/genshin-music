/**
 * TRACK COLOUR (CONTEXT.md, ADR-0031): the number a Track stores to say which colour of the Track
 * Palette its Note icon is drawn in while it is not the current track. A number and never a colour:
 * the colours are worked out from the theme in use ($core/theme/trackPalette).
 *
 * TWO FORMS of the number, and the difference matters:
 *  - the STORED one, which is what a song file holds and what InstrumentData keeps. It is kept as it
 *    was read, so that a file written by a later version with a larger palette is not rewritten
 *    into this version's six by being opened and saved here;
 *  - the DRAWN one, 1 to TRACK_COLOR_COUNT, which is what every surface asks the palette for.
 */

/** How many colours the Track Palette has. More go in between these, never in place of them. */
export const TRACK_COLOR_COUNT = 6

/**
 * Colour 1: the theme's `composer_secondary_layer` colour itself. A Track that stores none is this
 * one, which is every Track of every song written before Track Colours existed.
 */
export const DEFAULT_TRACK_COLOR = 1

/**
 * The largest number a song file may store (the song format's own limit, `LIMITS.maxTrackColor`).
 * Restated rather than imported: this module is read by every song class, and the package's index
 * would bring zod and its schemas along. test/songFormatDrift.test.ts holds the two equal.
 */
export const TRACK_COLOR_STORED_MAX = 64

/** The stored form of whatever a file or a caller holds: a whole number in range, else colour 1. */
export function normalizeTrackColor(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_TRACK_COLOR
    if (value < 1 || value > TRACK_COLOR_STORED_MAX) return DEFAULT_TRACK_COLOR
    return value
}

/** The colour of this version's palette a stored number is drawn in: it wraps past the last one. */
export function drawnTrackColor(color: number): number {
    return ((normalizeTrackColor(color) - 1) % TRACK_COLOR_COUNT) + 1
}
