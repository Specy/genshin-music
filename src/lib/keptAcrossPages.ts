/**
 * Whether something goes on across a change of page that loading the next page anew would stop: a
 * song listened to, which the listening store says once it is loaded (src/lib/newVersion.ts reads
 * it). Told from there rather than read from it, so that what reads it never loads the listening
 * code, which only the music parts behind the switch do.
 */
let keeps: () => boolean = () => false;

export function keptAcrossPages(): boolean {
  return keeps();
}

/** Says how to tell whether something is kept across pages now; one teller, the last one set. */
export function tellKeptAcrossPages(tell: () => boolean): void {
  keeps = tell;
}
