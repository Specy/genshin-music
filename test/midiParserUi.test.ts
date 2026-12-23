import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import MidiParser from '../src/lib/components/pages/Composer/MidiParser/MidiParser.svelte';
import NumericalInput from '../src/lib/components/pages/Composer/MidiParser/NumericalInput.svelte';
import TrackInfo from '../src/lib/components/pages/Composer/MidiParser/TrackInfo.svelte';
import InstrumentControls from '../src/lib/components/pages/Composer/InstrumentControls.svelte';
import type { CustomTrack } from '../src/lib/components/pages/Composer/MidiParser/midiTrackRoster';
import { InstrumentData } from './imports';
import { reactiveProps } from './signals.svelte';
import { Midi as MidiConstructor } from '../src/lib/core/Songs/midiConstructor';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  hidePill: vi.fn(),
  showPill: vi.fn(),
  success: vi.fn(),
  warn: vi.fn(),
  audioRuns: [] as Array<{
    output: (frames: number[][], onsets: number[][]) => void;
    progress: (progress: number) => void;
    resolve: () => void;
  }>,
}));

vi.mock('$stores/LoggerStore.svelte', () => ({
  logger: {
    error: mocks.error,
    hidePill: mocks.hidePill,
    log: vi.fn(),
    showPill: mocks.showPill,
    success: mocks.success,
    warn: mocks.warn,
  },
}));

vi.mock('$lib/audio/BasicPitchLoader', () => ({
  basicPitchLoader: vi.fn(async () => ({
    BasicPitch: class BasicPitch {
      async evaluateModel(
        _mono: Float32Array,
        output: (frames: number[][], onsets: number[][]) => void,
        progress: (progress: number) => void
      ) {
        await new Promise<void>((resolve) => mocks.audioRuns.push({ output, progress, resolve }));
      }
    },
    noteFramesToTime: () => [],
    outputToNotesPoly: () => [],
  })),
}));

type Mounted = ReturnType<typeof mount>;

function rawMidi(keyByte = 0, tonic = 60): ArrayBuffer {
  const track = [
    0x00, 0xff, 0x59, 0x02, keyByte & 0xff, 0x00,
    0x00, 0x90, tonic, 0x40,
    0x60, 0x80, tonic, 0x00,
    0x00, 0xff, 0x2f, 0x00,
  ];
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x00,
    0x00, 0x01,
    0x00, 0x60,
    0x4d, 0x54, 0x72, 0x6b,
    0x00, 0x00, 0x00, track.length,
    ...track,
  ]).buffer as ArrayBuffer;
}

function fileWithBytes(name: string, bytes: ArrayBuffer | Promise<ArrayBuffer>): File {
  const file = new File([], name);
  Object.defineProperty(file, 'arrayBuffer', {
    configurable: true,
    value: () => Promise.resolve(bytes),
  });
  return file;
}

function pick(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

describe('MIDI parser file ownership', () => {
  let target: HTMLDivElement;
  let component: Mounted | null;
  let loadSong: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mocks.error.mockReset();
    mocks.hidePill.mockReset();
    mocks.showPill.mockReset();
    mocks.success.mockReset();
    mocks.warn.mockReset();
    mocks.audioRuns.length = 0;
    vi.stubGlobal(
      'AudioContext',
      class AudioContext {
        decodeAudioData(_bytes: ArrayBuffer, resolve: (buffer: AudioBuffer) => void) {
          resolve({
            getChannelData: () => new Float32Array([0]),
          } as AudioBuffer);
        }
        close() {}
      }
    );
    loadSong = vi.fn();
    target = document.createElement('div');
    document.body.append(target);
    component = mount(MidiParser, {
      target,
      props: {
        data: { selectedColumn: 0, selectedLayer: 0 },
        functions: {
          changeMidiVisibility: vi.fn(),
          loadSong,
        },
      },
    });
    flushSync();
  });

  afterEach(() => {
    if (component) unmount(component);
    component = null;
    target.remove();
    vi.unstubAllGlobals();
  });

  function picker(): HTMLInputElement {
    const input = target.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('MIDI FilePicker was not rendered');
    return input;
  }

  it('imports an F-sharp tonic at its enharmonic Basepoint without flattening the note', async () => {
    pick(picker(), fileWithBytes('f-sharp.mid', rawMidi(6, 66)));
    await vi.waitFor(() => expect(loadSong).toHaveBeenCalledTimes(1));

    const preview = loadSong.mock.calls[0][0];
    expect(preview.pitch).toBe('Gb');
    expect(preview.columns.flatMap((column) => column.notes.map((note) => note.id))).toContain(66);
  });

  it('orders ownership at selection time, not at ArrayBuffer completion time', async () => {
    let finishOldRead!: (bytes: ArrayBuffer) => void;
    const oldRead = new Promise<ArrayBuffer>((resolve) => (finishOldRead = resolve));

    pick(picker(), fileWithBytes('older.mid', oldRead));
    pick(picker(), fileWithBytes('newer.mid', rawMidi(0, 60)));

    await vi.waitFor(() => expect(loadSong).toHaveBeenCalledTimes(1));
    expect(loadSong.mock.calls[0][0].pitch).toBe('C');
    finishOldRead(rawMidi(1, 67));
    await Promise.resolve();
    await Promise.resolve();

    expect(loadSong).toHaveBeenCalledTimes(1);
    // one per pick taking the pill over, and the newer file's own loading pill coming down; the
    // stale older read lowers no pill that is not its own
    expect(mocks.hidePill).toHaveBeenCalledTimes(3);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('revokes stale Basic Pitch output, progress, cleanup, and preview publication', async () => {
    pick(picker(), fileWithBytes('older.mp3', new ArrayBuffer(1)));
    await vi.waitFor(() => expect(mocks.audioRuns).toHaveLength(1));
    const staleRun = mocks.audioRuns[0];

    pick(picker(), fileWithBytes('newer.mid', rawMidi(0, 60)));
    await vi.waitFor(() => expect(loadSong).toHaveBeenCalledTimes(1));
    // the two picks taking the pill over, and the MIDI file's own loading pill coming down
    expect(mocks.hidePill).toHaveBeenCalledTimes(3);
    const showsAfterReplacement = mocks.showPill.mock.calls.length;

    staleRun.output([[1]], [[1]]);
    staleRun.progress(0.75);
    staleRun.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.showPill).toHaveBeenCalledTimes(showsAfterReplacement);
    expect(mocks.hidePill).toHaveBeenCalledTimes(3);
    expect(loadSong).toHaveBeenCalledTimes(1);
  });

  it('rejects non-MIDI, zero-track, and empty-track MIDI files without logging console.error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Non-MIDI bytes (e.g. a renamed text or JSON file).
      const notMidi = new TextEncoder().encode('not a midi file at all').buffer as ArrayBuffer;
      pick(picker(), fileWithBytes('notes.txt', notMidi));
      await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));

      // Valid SMF header declaring 0 tracks (crashes @tonejs/midi Header constructor if passed in).
      const zeroTrackMidi = new Uint8Array([
        0x4d, 0x54, 0x68, 0x64,
        0x00, 0x00, 0x00, 0x06,
        0x00, 0x00,
        0x00, 0x00,
        0x00, 0x60,
      ]).buffer as ArrayBuffer;
      pick(picker(), fileWithBytes('empty.mid', zeroTrackMidi));
      await vi.waitFor(() => expect(mocks.warn).toHaveBeenCalledTimes(1));

      // SMF header declaring 1 track with an empty MTrk chunk: splitTracks returns [],
      // triggering @tonejs/midi's `tracks[0].forEach` TypeError.
      const emptyTrackChunkMidi = new Uint8Array([
        0x4d, 0x54, 0x68, 0x64,
        0x00, 0x00, 0x00, 0x06,
        0x00, 0x00,
        0x00, 0x01,
        0x00, 0x60,
        0x4d, 0x54, 0x72, 0x6b,
        0x00, 0x00, 0x00, 0x00,
      ]).buffer as ArrayBuffer;
      pick(picker(), fileWithBytes('empty-chunk.mid', emptyTrackChunkMidi));
      await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2));

      expect(loadSong).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});

describe('MIDI track numerical controls', () => {
  let targets: HTMLDivElement[];
  let components: Mounted[];

  beforeEach(() => {
    vi.useFakeTimers();
    targets = [];
    components = [];
  });

  afterEach(() => {
    for (const component of components) unmount(component);
    for (const target of targets) target.remove();
    vi.useRealTimers();
  });

  function track(index: number): CustomTrack {
    return {
      track: {
        notes: [{ midi: 60, time: 0, duration: 0.1 }],
        instrument: { family: 'piano', name: '' },
      } as unknown as CustomTrack['track'],
      originalIndex: index,
      selected: true,
      rawName: '',
      name: `Track ${index}`,
      instrument: new InstrumentData(),
      numberOfAccidentals: 0,
      outOfRange: 0,
      localOffset: null,
      maxScaling: 0,
      outOfRangeBounds: { lower: 0, upper: 0 },
    };
  }

  it('does not replay stale text when a controlled value changes externally', () => {
    const onChange = vi.fn();
    const props = reactiveProps({ value: 7, onChange, delay: 100 });
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    components.push(mount(NumericalInput, { target, props }));
    flushSync();

    expect(onChange).not.toHaveBeenCalled();
    props.value = 9;
    flushSync();
    // If `value` is accidentally tracked by the debounce consumer, it immediately reports the
    // old debounced 7 back to the parent here, before the new display value reaches the timer.
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    flushSync();
    expect(onChange).not.toHaveBeenCalled();
    expect(target.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('9');
  });

  it('does not emit two unchanged settings for every mounted track', () => {
    const onChange = vi.fn();
    const count = 6;
    for (let index = 0; index < count; index++) {
      const target = document.createElement('div');
      document.body.append(target);
      targets.push(target);
      components.push(
        mount(TrackInfo, {
          target,
          props: { data: track(index), index, onChange },
        })
      );
    }
    flushSync();
    vi.advanceTimersByTime(1_000);
    flushSync();

    // Before the no-op gate this was exactly count * 2, each callback rebuilding every track.
    expect(onChange).not.toHaveBeenCalled();

    const localOffset = targets[0].querySelector<HTMLInputElement>('input[type="text"]');
    if (!localOffset) throw new Error('local-offset input was not rendered');
    localOffset.value = '3';
    localOffset.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    vi.advanceTimersByTime(600);
    flushSync();

    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(0, { localOffset: 3 });
  });
});

/** A MIDI with one single-note track per entry of `names`, in that order. */
function midiWithTracks(names: string[]): ArrayBuffer {
  const midi = new MidiConstructor();
  names.forEach((name, index) => {
    const track = midi.addTrack();
    track.name = name;
    track.addNote({ midi: 60 + index, time: 0, duration: 0.5 });
  });
  return midi.toArray().slice().buffer as ArrayBuffer;
}

describe("the layer the composer shows across the importer's previews", () => {
  let target: HTMLDivElement;
  let component: Mounted | null;
  let loadSong: ReturnType<typeof vi.fn>;
  let highlightLayers: ReturnType<typeof vi.fn>;
  let props: { data: { selectedColumn: number; selectedLayer: number } };

  beforeEach(() => {
    mocks.warn.mockReset();
    mocks.showPill.mockReset();
    mocks.hidePill.mockReset();
    highlightLayers = vi.fn();
    // Stands in for the composer: it installs each preview on the layer it is asked for, clamped
    // to the preview's roster, and hands that layer back to the importer through `data`.
    loadSong = vi.fn((song: { instruments: unknown[] }, options?: { selectedLayer?: number }) => {
      props.data.selectedLayer = Math.max(
        0,
        Math.min(options?.selectedLayer ?? 0, song.instruments.length - 1)
      );
    });
    props = reactiveProps({ data: { selectedColumn: 0, selectedLayer: 0 } });
    target = document.createElement('div');
    document.body.append(target);
    component = mount(MidiParser, {
      target,
      props: {
        get data() {
          return props.data;
        },
        functions: { changeMidiVisibility: vi.fn(), loadSong, highlightLayers },
      },
    });
    flushSync();
  });

  afterEach(() => {
    if (component) unmount(component);
    component = null;
    target.remove();
  });

  function picker(): HTMLInputElement {
    const input = target.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('MIDI FilePicker was not rendered');
    return input;
  }

  /** Which rows show the "Selected" badge, by row. */
  function markedRows(): boolean[] {
    return [...target.querySelectorAll('.midi-track-wrapper')].map((row) => {
      const badge = row.querySelector('.midi-track-current');
      // on every row, shown or not: that it is always there is what keeps the rows from moving
      if (!badge) throw new Error('a row has no badge');
      return !badge.classList.contains('midi-track-current-hidden');
    });
  }

  /** The row's own gear (InstrumentSelect's icons sit deeper than a direct child). */
  function toggleSettings(index: number) {
    const gear = target.querySelectorAll<SVGElement>('.midi-track-wrapper .midi-track-center > svg')[
      index
    ];
    if (!gear) throw new Error(`track ${index} has no settings button`);
    gear.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
  }

  function trackCheckbox(index: number): HTMLInputElement {
    const box = target.querySelectorAll<HTMLInputElement>(
      '.midi-track-wrapper input[type="checkbox"]'
    )[index];
    if (!box) throw new Error(`track ${index} has no checkbox`);
    return box;
  }

  function toggleTrack(index: number) {
    trackCheckbox(index).dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
  }

  function lastPreview() {
    const [song, options] = loadSong.mock.calls.at(-1)!;
    return { names: song.instruments.map((i: { alias: string }) => i.alias), options };
  }

  async function nextPreview(previews: number) {
    await vi.waitFor(() => expect(loadSong).toHaveBeenCalledTimes(previews));
    flushSync();
  }

  it('stays on the track it showed when an edit moves that track to another layer', async () => {
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);
    expect(lastPreview().options).toEqual({ preview: true, selectedLayer: 0 });

    props.data.selectedLayer = 2; // the person picks layer C in the composer
    toggleTrack(0); // and deselects A in the importer: C is now the second layer
    await nextPreview(2);
    expect(lastPreview().names).toEqual(['B', 'C']);
    expect(lastPreview().options.selectedLayer).toBe(1);

    toggleTrack(0); // A comes back above it: C is the third layer again
    await nextPreview(3);
    expect(lastPreview().names).toEqual(['A', 'B', 'C']);
    expect(lastPreview().options.selectedLayer).toBe(2);
  });

  it('keeps the same position when the track it showed is deselected', async () => {
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);

    props.data.selectedLayer = 1;
    toggleTrack(1); // B itself goes
    await nextPreview(2);
    expect(lastPreview().names).toEqual(['A', 'C']);
    expect(lastPreview().options.selectedLayer).toBe(1);
  });

  it('opens a newly picked file on its first layer', async () => {
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);
    props.data.selectedLayer = 2;

    pick(picker(), fileWithBytes('other.mid', midiWithTracks(['X', 'Y', 'Z'])));
    await nextPreview(2);
    expect(lastPreview().names).toEqual(['X', 'Y', 'Z']);
    expect(lastPreview().options.selectedLayer).toBe(0);
  });

  it('raises the loading pill before reading a file and before an edit\'s conversion', async () => {
    const lastCall = (fn: ReturnType<typeof vi.fn>) => Math.max(...fn.mock.invocationCallOrder);

    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    expect(mocks.showPill).toHaveBeenLastCalledWith(expect.any(String), { spinner: true });
    expect(loadSong).not.toHaveBeenCalled();
    await nextPreview(1);
    expect(lastCall(mocks.hidePill)).toBeGreaterThan(lastCall(loadSong));

    mocks.showPill.mockClear();
    toggleTrack(2);
    // raised by the edit itself, before the conversion that waits for the pill to be painted
    expect(mocks.showPill).toHaveBeenCalledExactlyOnceWith(expect.any(String), { spinner: true });
    expect(loadSong).toHaveBeenCalledTimes(1);
    await nextPreview(2);
    await vi.waitFor(() => expect(lastCall(mocks.hidePill)).toBeGreaterThan(lastCall(loadSong)));
  });

  it('badges the row of the track the composer shows, following it to another layer', async () => {
    expect(markedRows()).toEqual([]);
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);
    expect(markedRows()).toEqual([true, false, false]);

    props.data.selectedLayer = 2; // the person picks layer C in the composer
    flushSync();
    expect(markedRows()).toEqual([false, false, true]);

    toggleTrack(0); // C becomes the second layer, and stays the one shown
    await nextPreview(2);
    expect(markedRows()).toEqual([false, false, true]);
  });

  it('tells the composer the layers whose track has its settings open', async () => {
    const lastReport = () => highlightLayers.mock.calls.at(-1)?.[0];
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);
    expect(lastReport()).toEqual([]);

    toggleSettings(2);
    expect(lastReport()).toEqual([2]);
    toggleSettings(0);
    expect(lastReport()).toEqual([2, 0]);
    expect(props.data.selectedLayer).toBe(0); // marked, not selected

    toggleTrack(0); // A leaves the preview: no layer to mark for it, and C is the second layer now
    await nextPreview(2);
    await vi.waitFor(() => expect(lastReport()).toEqual([1]));

    toggleSettings(2);
    expect(lastReport()).toEqual([]);
    toggleSettings(1);
    expect(lastReport()).toEqual([0]);

    // a new file's rows are other tracks: none of them opens with its settings showing
    pick(picker(), fileWithBytes('other.mid', midiWithTracks(['X', 'Y', 'Z'])));
    await nextPreview(3);
    await vi.waitFor(() => expect(lastReport()).toEqual([]));
    expect(target.querySelectorAll('.midi-track-open')).toHaveLength(0);

    toggleSettings(1);
    expect(lastReport()).toEqual([1]);
    unmount(component!);
    component = null;
    expect(lastReport()).toEqual([]);
  });

  it('takes several edits made before the conversion runs as one conversion', async () => {
    pick(picker(), fileWithBytes('three.mid', midiWithTracks(['A', 'B', 'C'])));
    await nextPreview(1);

    toggleTrack(0);
    toggleTrack(1);
    await nextPreview(2);
    expect(lastPreview().names).toEqual(['C']);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loadSong).toHaveBeenCalledTimes(2);
  });
});

describe("the composer's layer list marks the importer's open tracks", () => {
  let target: HTMLDivElement;
  let component: Mounted | null = null;

  beforeEach(() => {
    // jsdom has no layout and ships no scrollIntoView; the rows call it as they are marked
    Element.prototype.scrollIntoView ??= () => {};
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(() => {
    if (component) unmount(component);
    component = null;
    target.remove();
  });

  it('frames the layers it is given, as the importer frames an open row, selecting none', () => {
    const props = reactiveProps({
      instruments: [new InstrumentData(), new InstrumentData(), new InstrumentData()],
      selected: 0,
      usedLayers: new Set<number>(),
      highlightedLayers: [] as number[],
      onLayerSelect: vi.fn(),
      onInstrumentChange: vi.fn(),
      onInstrumentDelete: vi.fn(),
      onInstrumentAdd: vi.fn(),
      onMoveLayer: vi.fn(),
      onMerge: vi.fn(),
      songPitch: 'C' as const,
      songReverb: false,
    });
    component = mount(InstrumentControls, { target, props });
    flushSync();
    const rows = () => [...target.querySelectorAll('.instrument-button')];
    const marked = () => rows().map((row) => row.classList.contains('instrument-button-framed'));
    const selected = () => rows().map((row) => row.classList.contains('instrument-button-selected'));
    expect(marked()).toEqual([false, false, false]);

    props.highlightedLayers = [2, 0];
    flushSync();
    expect(marked()).toEqual([true, false, true]);
    expect(selected()).toEqual([true, false, false]);
    expect(props.onLayerSelect).not.toHaveBeenCalled();

    props.highlightedLayers = [];
    flushSync();
    expect(marked()).toEqual([false, false, false]);
  });
});
