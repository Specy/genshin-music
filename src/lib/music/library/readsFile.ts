/**
 * Marks a button whose press may read a Published Song's file (Listen, Play, Download): a page that
 * asks for the Reader Pass only once a read is near (ReaderCheck's `onIntent`, ./readerPass.ts) asks
 * as a pointer, a finger or the keyboard comes onto one. On its own, so that a button marked loads
 * nothing of the Reader Pass where no pass is asked for (a Share Link's page).
 */
export const READS_FILE = 'data-reads-library-file';

/** READS_FILE as a button's attributes take it: `{...READS_FILE_MARK}`. */
export const READS_FILE_MARK: Readonly<Record<string, string>> = { [READS_FILE]: '' };
