/**
 * A chart made on the spot from a library song, for the VSRG Player: any song can be played, not
 * only the ones someone charted in the VSRG Composer. It is the composer's Generate (vsrgGenerate.ts,
 * ADR-0016) with what the player has no screen for taken as the generator proposes it: the parts it
 * charts (`selection: null`, the most prominent one it can cover at the level), and the grid
 * (no snap point). The chart is laid over the song itself (`audioSong`), so the parts it performs
 * are muted in the backing exactly as in a generated chart that was saved.
 *
 * ONE FIXED SEED: the same song, level and lane count always make the same chart, which is what lets
 * a personal best of it mean something (VsrgBestsStore names it by those three). The composer rolls
 * a fresh seed each time because there a new roll is the point; here it would make every play a
 * different chart.
 *
 * Nothing is saved: the chart lives as long as the run. The generator is loaded only as a chart is
 * made, so the page does not carry it for people who only play saved charts.
 */
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import type { SongStorable } from '$core/Songs/Song.svelte';
import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import type { VsrgSongKeys } from '$core/types';
import type { ChartLevel } from '$core/Songs/vsrgRating';
import { songService } from '$core/Services/SongService';
import { storedSongSum } from './chartFacts.svelte';

export const MADE_CHART_SEED = 1;

/**
 * The chart, and the fingerprint its best is kept against: the sum of the song as stored, the same
 * one its row reads (chartFacts), so a best shows on the row without the chart being made there.
 */
export async function makeChart(
  from: SongStorable,
  level: ChartLevel,
  keys: VsrgSongKeys
): Promise<{ chart: VsrgSong; fingerprint: string }> {
  const stored = from.id === null ? null : await songService.getSongById(from.id);
  if (stored === null) throw new Error('The song to make a chart from is not stored');
  const parsed = songService.parseSong(stored);
  if (!(parsed instanceof ComposedSong) && !(parsed instanceof RecordedSong)) {
    throw new Error('Only a composed or recorded song can be made into a chart');
  }
  const source = parsed instanceof ComposedSong ? parsed.toRecordedSong(0) : parsed;
  const { generateChart } = await import('$core/Songs/vsrgGenerate');
  const result = generateChart({
    source,
    audioSong: parsed,
    sourceInstruments: parsed.instruments,
    sourceBpm: source.bpm,
    sourcePitch: source.pitch,
    keys,
    level,
    seed: MADE_CHART_SEED,
    selection: null,
  });
  return { chart: result.song, fingerprint: storedSongSum(stored) };
}
