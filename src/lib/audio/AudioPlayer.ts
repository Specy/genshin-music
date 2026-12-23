import type { Pitch } from '$core/legacyConfig';
import { Instrument } from '$lib/audio/Instrument.svelte';
import { AudioProvider } from '../providers/AudioProvider';
import { InstrumentData } from '$core/Songs/SongClasses';
import { instrumentIdentityKey } from '$lib/games/instrumentSettings';

export class AudioPlayer {
  instruments: InstrumentData[] = [];
  audioInstruments: Instrument[] = [];
  basePitch: Pitch = 'C';

  constructor(basePitch: Pitch) {
    this.basePitch = basePitch;
  }

  setBasePitch(pitch: Pitch) {
    this.basePitch = pitch;
  }

  destroy() {
    this.audioInstruments.forEach((ins) => {
      AudioProvider.disconnect(ins.endNode);
      ins.dispose();
    });
  }

  syncInstruments(instruments: InstrumentData[]) {
    this.instruments = instruments;
    return this.loadInstruments();
  }

  async loadInstruments() {
    const { instruments, audioInstruments } = this;
    //remove excess instruments
    const extraInstruments = audioInstruments.splice(instruments.length);
    extraInstruments.forEach((ins) => {
      AudioProvider.disconnect(ins.endNode);
      ins.dispose();
    });
    const promises = instruments.map(async (ins, i) => {
      if (audioInstruments[i] === undefined) {
        //If it doesn't have the instrument, create it
        const instrument = new Instrument(ins.name, ins.settings);
        audioInstruments[i] = instrument;
        await instrument.load(AudioProvider.getAudioContext());
        AudioProvider.connect(instrument.endNode, ins.reverbOverride);
        instrument.changeVolume(ins.volume);
        instrument.changePan(ins.pan);
        return instrument;
      }
      // Same identity - the name plus the sample-choosing Instrument Settings (ADR-0017) - means
      // the same samples: a changed Variant is a new engine, never an in-place reload.
      if (audioInstruments[i].identityKey === instrumentIdentityKey(ins.name, ins.settings)) {
        //if it has the instrument and it's the same, just set the volume and reverb
        audioInstruments[i].changeVolume(ins.volume);
        audioInstruments[i].changePan(ins.pan);
        AudioProvider.setReverbOfNode(audioInstruments[i].endNode, ins.reverbOverride);
        return audioInstruments[i];
      } else {
        //if it has a instrument but it's different, delete the layer and create a new one
        const old = audioInstruments[i];
        AudioProvider.disconnect(old.endNode);
        old.dispose();
        const instrument = new Instrument(ins.name, ins.settings);
        audioInstruments[i] = instrument;
        await instrument.load(AudioProvider.getAudioContext());
        AudioProvider.connect(instrument.endNode, ins.reverbOverride);
        instrument.changeVolume(ins.volume);
        instrument.changePan(ins.pan);
        return instrument;
      }
    });
    return Promise.all(promises);
  }

  /**
   * Play a Note Number on one instrument. The effective Basepoint (the track's override, else
   * this player's base) is resolved HERE and handed to the engine, which is what makes the
   * number mean the same thing on both sides — a number the instrument cannot voice at that
   * Basepoint is stranded, and silent.
   */
  playNoteOfInstrument(instrumentIndex: number, number: number, pitch?: Pitch) {
    const instrumentData = this.instruments[instrumentIndex];
    const audioInstrument = this.audioInstruments[instrumentIndex];
    if (!audioInstrument || !instrumentData) return;
    audioInstrument.play(number, pitch ?? (instrumentData.pitch || this.basePitch));
  }

  playNotesOfInstrument(instrumentIndex: number, numbers: number[], pitch?: Pitch) {
    numbers.forEach((number) => this.playNoteOfInstrument(instrumentIndex, number, pitch));
  }

  /**
   * Like playNoteOfInstrument, but holds for `durationMs` when the instrument sustains (VSRG hold
   * notes); one-shot otherwise. `at` commits it to that time of the audio clock, where it can be
   * taken back until it starts (cancelScheduledAfter); left out, it sounds now.
   */
  pressNoteOfInstrument(
    instrumentIndex: number,
    number: number,
    durationMs?: number,
    pitch?: Pitch,
    at?: number
  ) {
    const instrumentData = this.instruments[instrumentIndex];
    const audioInstrument = this.audioInstruments[instrumentIndex];
    if (!audioInstrument || !instrumentData) return;
    const resolvedPitch = pitch ?? (instrumentData.pitch || this.basePitch);
    if (durationMs !== undefined && durationMs > 0 && audioInstrument.supportsSustain) {
      audioInstrument.pressNote(number, resolvedPitch, { at, durationMs });
    } else {
      audioInstrument.play(number, resolvedPitch, at);
    }
  }

  /** Takes back, on every instrument, what was committed to start after `at` (ADR-0006). */
  cancelScheduledAfter(at: number) {
    this.audioInstruments.forEach((instrument) => instrument.cancelScheduledAfter(at));
  }

  /** Release every held/scheduled voice on every instrument (playback stop). */
  releaseAllNotes() {
    this.audioInstruments.forEach((instrument) => instrument.releaseAllNotes());
  }
}
