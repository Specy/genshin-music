import { Instrument } from '$lib/audio/Instrument.svelte';
import type { NoteNameType, Pitch } from '$lib/games/types';

/**
 * What the keys read in each naming mode, for the Note name type setting's options: the first
 * three keys of the default instrument, labelled as the keyboard labels them (getNoteText, so a
 * game's own Label Sets and Shapes decide, and Note name follows the pitch). The instrument is
 * made once, for its labels only: nothing of its sound is loaded.
 */
let sample: Instrument | null = null;

export function noteNamePreview(type: NoteNameType, pitch: Pitch): string[] {
  sample ??= new Instrument();
  const labels = sample;
  return [0, 1, 2].map((button) => labels.getNoteText(button, type, pitch));
}
