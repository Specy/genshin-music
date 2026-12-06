/**
 * ONE VISIT TO THE COMPOSER'S IMPORTER, for usage telemetry (ADR-0022): what was given to it and
 * how it ended (`midi.import.*` in src/lib/telemetry/catalog/midi.ts says what each event holds).
 *
 * Composer.svelte opens and closes the visit (the importer shown and taken off, or the Composer
 * unmounted with it shown); MidiParser.svelte, which is mounted afresh for every file handed over
 * while it is open, reports each file and whether it was read. One module instance for that
 * reason: the visit outlives the parser's instances.
 */
import { emit, type EventExtra, type EventName } from '$lib/telemetry';

type Send = (name: EventName, extra?: EventExtra) => void;

/** The kinds of file the importer reads, told apart by the file's extension. */
export type ImportKind = 'midi' | 'audio' | 'video';

export class MidiImportUsage {
  private open = false;
  private files = 0;
  private lastKind: ImportKind | null = null;
  /** Whether the last file given was read into the preview. */
  private read = false;

  constructor(private readonly send: Send = emit) {}

  /** The importer is shown. */
  opened(): void {
    this.open = true;
    this.files = 0;
    this.lastKind = null;
    this.read = false;
  }

  /** A file was given to the importer; it replaces whatever the preview showed. */
  started(kind: ImportKind): void {
    this.files++;
    this.lastKind = kind;
    this.read = false;
    this.send('midi.import.started', { detail: kind });
  }

  /** The file's song is in the preview. */
  finished(kind: ImportKind): void {
    if (kind === this.lastKind) this.read = true;
  }

  /** The file could not be read. */
  failed(kind: ImportKind): void {
    this.send('midi.import.failed', { detail: kind });
  }

  /** The importer is taken off (or the Composer left with it shown); does nothing when not open. */
  closed(): void {
    if (!this.open) return;
    this.open = false;
    if (this.read && this.lastKind !== null) {
      this.send('midi.import.finished', { detail: this.lastKind, value: this.files });
    } else {
      this.send('midi.import.abandoned', { detail: this.lastKind ?? 'none', value: this.files });
    }
  }
}

export const midiImportUsage = new MidiImportUsage();
