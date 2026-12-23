/**
 * The App's own instruments as a listen plays through them (./playback.ts): the shared audio
 * context and its reverb (AudioProvider), and the instruments loaded as the VSRG pages load theirs
 * (AudioPlayer). One AudioPlayer is kept from one listen to the next, so that the instruments two
 * songs share are loaded once and those the next song does not use are let go.
 */
import { InstrumentData } from '$core/Songs/SongClasses';
import { getPitchChanger } from '$core/utils/Utilities';
import { AudioPlayer } from '$lib/audio/AudioPlayer';
import { Instrument } from '$lib/audio/Instrument.svelte';
import type { PlannedTrack } from '$lib/audio/OfflineSongRenderer';
import { instrumentIdentityKey } from '$lib/games/instrumentSettings';
import { AudioProvider } from '$lib/providers/AudioProvider';
import type { ListenAudio } from './playback';

/** How long what sounds takes to fade at a pause, a seek or a stop: a stop, and no click. */
const FADE_S = 0.05;

/**
 * A hit on an instrument that does not hold its notes, sounding or still to come. Its sample rings
 * to its end unless stopped, and the instrument fades only held voices, so each hit goes through a
 * gain of its own that a pause, a seek or the next listen fades.
 */
interface Hit {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /** When it starts on the audio clock. */
  readonly at: number;
}

export function appListenAudio(): ListenAudio {
  let player: AudioPlayer | null = null;
  /** Where each audible track's instrument is in the player's list. */
  let places = new Map<number, number>();
  /** Counts the times the instruments were let go: a load begun before the last changes nothing. */
  let released = 0;
  /**
   * The loads, and the letting go of a player, one after another: two loads side by side would
   * each change the player under the other, and a player let go while a load still changes it
   * would be made whole again by that load.
   */
  let queue: Promise<unknown> = Promise.resolve();
  const hits = new Set<Hit>();
  const instrumentOf = (trackIndex: number) => {
    const place = places.get(trackIndex);
    return place === undefined ? undefined : player?.audioInstruments[place];
  };

  /** Fades the hits that have started and drops those still to come (the instrument stops them). */
  function fadeHits(now: number) {
    for (const hit of hits) {
      if (hit.at > now) {
        hit.gain.disconnect();
        continue;
      }
      hit.gain.gain.setValueAtTime(hit.gain.gain.value, now);
      hit.gain.gain.linearRampToValueAtTime(0, now + FADE_S);
      hit.source.stop(now + FADE_S);
    }
    hits.clear();
  }

  function silenceAll(instruments: readonly Instrument[]) {
    const now = AudioProvider.now();
    fadeHits(now);
    instruments.forEach((instrument) => {
      instrument.cancelScheduledAfter(now);
      instrument.releaseAllNotes();
    });
  }

  async function loadNow(tracks: readonly PlannedTrack[], wanted: () => boolean) {
    const asked = released;
    const current = () => wanted() && asked === released;
    if (!current()) return false;
    const audible = tracks.filter((track) => track.audible);
    const context = AudioProvider.getAudioContext();
    await AudioProvider.waitReverb();
    // Each instrument's samples are decoded here, before the player is touched: a listen stopped
    // or replaced while they decode leaves the player as it was, and the answer can say whether
    // every sample loaded, which the player's own load does not report. An instrument whose
    // samples all loaded is then in the samples' pool (Instrument.load), and the engines the
    // player makes take it from there. This step is not what keeps two tracks of one instrument
    // to one decode: Instrument.load shares the loads of one identity that run together on one
    // context.
    const identities = audible.map((track) =>
      instrumentIdentityKey(track.instrument, track.settings)
    );
    const firsts = audible.filter((_track, at) => identities.indexOf(identities[at]) === at);
    const decoded = await Promise.all(
      firsts.map(async (track) => {
        const instrument = new Instrument(track.instrument, track.settings);
        try {
          return await instrument.load(context);
        } finally {
          instrument.dispose();
        }
      })
    );
    // Not wanted any more: the player is left as it is, for the next listen or to be let go.
    if (!current()) return false;
    player ??= new AudioPlayer('C');
    const mine = player;
    const loaded = await mine.syncInstruments(
      audible.map(
        (track) =>
          new InstrumentData({
            name: track.instrument,
            settings: track.settings,
            volume: track.volume,
            pan: track.pan,
            pitch: track.pitch,
            // The song's reverb, track by track, never the Player's setting of the moment.
            reverbOverride: track.destination === 'reverb',
          })
      )
    );
    // The player now holds this song's instruments: a later load keeps what it shares of them and
    // lets the rest go, and a stop lets the whole player go once this load is done.
    if (!current() || player !== mine) {
      places = new Map();
      return false;
    }
    places = new Map(audible.map((track, place) => [track.trackIndex, place]));
    return decoded.every(Boolean) && loaded.every((instrument) => instrument.isLoaded);
  }

  return {
    now: () => AudioProvider.getAudioContext().currentTime,
    async start() {
      await AudioProvider.ensureRunning();
    },
    load(tracks, wanted) {
      const loading = queue.then(() => loadNow(tracks, wanted));
      queue = loading.catch(() => {});
      return loading;
    },
    lengthS(event, track) {
      const instrument = instrumentOf(event.trackIndex);
      if (instrument === undefined) return 0;
      const button = instrument.getButtonOfNumber(event.id, track.pitch);
      const sustain = instrument.sustainConfig;
      if (sustain === null) {
        const buffer = button === -1 ? undefined : instrument.buffers[button];
        // A Basepoint above C plays the sample faster, and so shorter.
        return buffer === undefined ? 0 : buffer.duration / getPitchChanger(track.pitch);
      }
      const minimumS = instrument.instrumentData.notes[button]?.minLength ?? sustain.minLength ?? 0;
      return Math.max((event.durationMs ?? 0) / 1000, minimumS) + sustain.release;
    },
    sound(event, track, at, skipMs) {
      const instrument = instrumentOf(event.trackIndex);
      if (instrument === undefined) return;
      if (event.kind === 'press') {
        instrument.pressNote(event.id, track.pitch, {
          at,
          durationMs: event.durationMs,
          skipMs,
        });
        return;
      }
      const context = instrument.audioContext;
      const volume = instrument.volumeNode;
      // An instrument that holds its notes plays a hit as a short voice, which it fades itself.
      if (instrument.supportsSustain || context === null || volume === null) {
        instrument.play(event.id, track.pitch, at);
        return;
      }
      const gain = context.createGain();
      gain.connect(volume);
      const source = instrument.play(event.id, track.pitch, at, gain);
      if (source === null) {
        gain.disconnect();
        return;
      }
      const hit: Hit = { source, gain, at };
      hits.add(hit);
      source.addEventListener(
        'ended',
        () => {
          hits.delete(hit);
          gain.disconnect();
        },
        { once: true }
      );
    },
    silence() {
      silenceAll(player?.audioInstruments ?? []);
    },
    retract(from) {
      // As the instrument takes back its own (cancelScheduledAfter): only what is still to come.
      const now = AudioProvider.now();
      for (const hit of hits) {
        if (hit.at <= now || hit.at < from) continue;
        hit.gain.disconnect();
        hits.delete(hit);
      }
      player?.audioInstruments.forEach((instrument) => instrument.cancelScheduledAfter(from));
    },
    release() {
      released += 1;
      const old = player;
      player = null;
      places = new Map();
      silenceAll(old?.audioInstruments ?? []);
      if (old === null) return;
      // Let go once what sounded has faded, and after any load that is still changing it.
      queue = queue
        .then(() => new Promise((resolve) => setTimeout(resolve, FADE_S * 1000)))
        .then(() => old.destroy());
    },
    onTeardown: (handler) => AudioProvider.onContextTeardown(handler),
  };
}
