/**
 * The VSRG Player's two effect sounds, made on the audio context rather than loaded from files:
 *
 * - THE THUD: a press that hits no note. A short, low, muted knock, as a muted fret buzzes, so
 *   that a press too early or in the wrong lane is heard as one, at the moment of the press.
 * - THE COMBO BREAK: a combo of COMBO_BREAK_MIN or more has ended. A soft falling tone. It comes as
 *   the miss is judged, after the note's time, and is not on a beat; it marks the combo's end.
 *
 * Both go to the master bus dry (no reverb), through one gain of their own, kept quiet under the
 * instruments. A context replaced (AudioProvider's recovery) gets a new gain on its next use.
 */
import { AudioProvider } from '$lib/providers/AudioProvider';

/** The shortest combo whose end is sounded. */
export const COMBO_BREAK_MIN = 20;

/** The effects' own level on the master bus. */
const EFFECTS_GAIN = 0.5;

let bus: GainNode | null = null;
let noise: AudioBuffer | null = null;

/** The effects' gain on the current context, made on first use. */
function busOf(context: AudioContext): GainNode {
  if (bus !== null && bus.context === context) return bus;
  if (bus !== null) AudioProvider.disconnect(bus);
  bus = context.createGain();
  bus.gain.value = EFFECTS_GAIN;
  AudioProvider.connect(bus, false);
  noise = null;
  return bus;
}

/** A twentieth of a second of white noise, made once per context. */
function noiseOf(context: AudioContext): AudioBuffer {
  if (noise !== null && noise.sampleRate === context.sampleRate) return noise;
  const length = Math.ceil(context.sampleRate * 0.05);
  noise = context.createBuffer(1, length, context.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/** A gain that rises in 2 ms to `peak` at `at` and falls away over `lengthS`. */
function envelope(context: AudioContext, at: number, peak: number, lengthS: number): GainNode {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + lengthS);
  return gain;
}

/** The thud of a press that hit no note, now. */
export function playThud(): void {
  const context = AudioProvider.getAudioContext();
  if (context.state !== 'running') return;
  const out = busOf(context);
  const at = context.currentTime;
  // the body: a low sine falling from 150 to 60 Hz
  const body = context.createOscillator();
  body.frequency.setValueAtTime(150, at);
  body.frequency.exponentialRampToValueAtTime(60, at + 0.06);
  const bodyGain = envelope(context, at, 0.5, 0.09);
  body.connect(bodyGain).connect(out);
  body.start(at);
  body.stop(at + 0.1);
  // the knock: a muffled burst of noise
  const knock = context.createBufferSource();
  knock.buffer = noiseOf(context);
  const muffle = context.createBiquadFilter();
  muffle.type = 'lowpass';
  muffle.frequency.value = 900;
  const knockGain = envelope(context, at, 0.25, 0.03);
  knock.connect(muffle).connect(knockGain).connect(out);
  knock.start(at);
  knock.stop(at + 0.05);
}

/** The sound of a long combo ending, now. */
export function playComboBreak(): void {
  const context = AudioProvider.getAudioContext();
  if (context.state !== 'running') return;
  const out = busOf(context);
  const at = context.currentTime;
  const tone = context.createOscillator();
  tone.type = 'triangle';
  tone.frequency.setValueAtTime(520, at);
  tone.frequency.exponentialRampToValueAtTime(220, at + 0.22);
  const soften = context.createBiquadFilter();
  soften.type = 'lowpass';
  soften.frequency.value = 1800;
  const gain = envelope(context, at, 0.35, 0.3);
  tone.connect(soften).connect(gain).connect(out);
  tone.start(at);
  tone.stop(at + 0.32);
}
