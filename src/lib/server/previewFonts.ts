/**
 * The App's own two typefaces as a link preview's picture is drawn with them
 * ($lib/server/previewImage.ts): each file of src/lib/assets/font with the characters it holds, as
 * App.css's `@font-face` rules say them. The drawing reads a file only when a card has a character
 * in its range, as a browser does, so a Latin title reads two files and not thirteen.
 *
 * Copied from App.css, which a stylesheet cannot be asked for on the server; test/previewImage.test.ts
 * fails when the two differ.
 */
export interface OwnFontFile {
  readonly family: 'Vollkorn' | 'Source Sans 3';
  /** Its name in src/lib/assets/font. */
  readonly file: string;
  /** Its `unicode-range`, as App.css writes it. */
  readonly range: string;
}

export const OWN_FONT_FILES: readonly OwnFontFile[] = [
  {
    family: 'Vollkorn',
    file: 'Vollkorn-cyrillic-ext.woff2',
    range: 'U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F',
  },
  {
    family: 'Vollkorn',
    file: 'Vollkorn-cyrillic.woff2',
    range: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  },
  {
    family: 'Vollkorn',
    file: 'Vollkorn-greek.woff2',
    range: 'U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF',
  },
  {
    family: 'Vollkorn',
    file: 'Vollkorn-vietnamese.woff2',
    range:
      'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB',
  },
  {
    family: 'Vollkorn',
    file: 'Vollkorn-latin-ext.woff2',
    range:
      'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  },
  {
    family: 'Vollkorn',
    file: 'Vollkorn-latin.woff2',
    range:
      'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-cyrillic-ext.woff2',
    range: 'U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-cyrillic.woff2',
    range: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-greek-ext.woff2',
    range: 'U+1F00-1FFF',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-greek.woff2',
    range: 'U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-vietnamese.woff2',
    range:
      'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-latin-ext.woff2',
    range:
      'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  },
  {
    family: 'Source Sans 3',
    file: 'SourceSans3-latin.woff2',
    range:
      'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  },
];

/** A `unicode-range` as inclusive pairs of code points. */
export function codePointRanges(range: string): [number, number][] {
  return range.split(',').map((part) => {
    const [low, high] = part.trim().replace(/^U\+/i, '').split('-');
    return [parseInt(low, 16), parseInt(high ?? low, 16)];
  });
}
