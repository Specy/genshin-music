// The Composer's and the MIDI importer's usage events (ADR-0022, catalog/composer.ts and midi.ts):
// what a Composer visit counts and sends as it ends, how an importer visit ends, and the stages an
// audio export reports. Nothing here may send per note or per press.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  flush: vi.fn(),
  select: vi.fn(),
  render: vi.fn(),
  wav: vi.fn(),
  mp3: vi.fn(),
}));

vi.mock('$lib/telemetry', () => ({
  emit: mocks.emit,
  flush: mocks.flush,
  span: () => () => {},
}));
vi.mock('$stores/AsyncPromptStore.svelte', () => ({ asyncSelect: mocks.select }));
vi.mock('$stores/LoggerStore.svelte', () => ({
  logger: {
    showPill: vi.fn(),
    hidePill: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock('$core/Services/FileService', () => ({
  fileService: { downloadAudioBufferAsWav: mocks.wav, downloadAudioBufferAsMp3: mocks.mp3 },
}));
vi.mock('$lib/audio/OfflineSongRenderer', () => {
  class SongRenderCancelledError extends Error {}
  return { renderSongToAudioBuffer: mocks.render, SongRenderCancelledError };
});

import {
  BPM_SETTLE_MS,
  ComposerUsage,
  changedInstrumentNames,
  layerSwitchEvents,
} from '$cmp/pages/Composer/composerUsage';
import { MidiImportUsage } from '$cmp/pages/Composer/MidiParser/midiImportUsage';
import { exportSongAudio } from '$lib/audio/exportSongAudio';
import { SongRenderCancelledError } from '$lib/audio/OfflineSongRenderer';
import type { RecordedSong } from '$core/Songs/RecordedSong';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

function usage() {
  const send = vi.fn();
  let time = 0;
  const tracker = new ComposerUsage(send, () => time);
  return {
    tracker,
    send,
    advance: (ms: number) => (time += ms),
  };
}

describe('a Composer visit', () => {
  it('counts its inputs and sends them once, as it ends', () => {
    const { tracker, send, advance } = usage();
    tracker.start(true);
    for (let i = 0; i < 40; i++) tracker.noteAdded();
    tracker.undone();
    tracker.undone();
    tracker.rulerPressed();
    tracker.midiNote();
    tracker.midiShortcut();
    advance(90_000);
    expect(send).not.toHaveBeenCalled();
    tracker.end();
    expect(send.mock.calls).toEqual([
      ['composer.session.ended', { value: 90, value2: 40, value3: 2 }],
      ['composer.ruler.used', { value: 1 }],
      ['midi.input.used', { detail: 'composer', value: 1, value2: 1 }],
    ]);
    tracker.end();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('leaves out the summaries of what was not used', () => {
    const { tracker, send } = usage();
    tracker.start(true);
    tracker.end();
    expect(send.mock.calls).toEqual([
      ['composer.session.ended', { value: 0, value2: 0, value3: 0 }],
    ]);
  });

  it('counts only the seconds the page was visible', () => {
    const { tracker, send, advance } = usage();
    tracker.start(true);
    advance(10_000);
    tracker.setVisible(false);
    advance(600_000);
    tracker.setVisible(true);
    advance(5_000);
    tracker.end();
    expect(send).toHaveBeenCalledWith('composer.session.ended', {
      value: 15,
      value2: 0,
      value3: 0,
    });
  });

  it('counts playbacks and the time spent playing, a playback left running included', () => {
    const { tracker, send, advance } = usage();
    tracker.start(true);
    tracker.playStarted();
    advance(3_000);
    tracker.playStarted(); // a second start while playing is the same playback
    tracker.playStopped();
    tracker.playStopped();
    tracker.playStarted();
    advance(4_000);
    tracker.end();
    expect(send).toHaveBeenCalledWith('composer.session.played', { value: 2, value2: 7 });
  });

  it('counts nothing outside a visit, which is how the /theme preview sends nothing', () => {
    const { tracker, send } = usage();
    tracker.noteAdded();
    tracker.playStarted();
    tracker.bpmChanged(300);
    tracker.end();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends a run of bpm changes once, as the bpm settles or the visit ends', () => {
    vi.useFakeTimers();
    const { tracker, send } = usage();
    tracker.start(true);
    tracker.bpmChanged(225);
    tracker.bpmChanged(230);
    vi.advanceTimersByTime(BPM_SETTLE_MS - 1);
    tracker.bpmChanged(235);
    vi.advanceTimersByTime(BPM_SETTLE_MS);
    expect(send.mock.calls).toEqual([['composer.bpm.changed', { value: 235 }]]);
    tracker.bpmChanged(240);
    tracker.end();
    expect(send.mock.calls[1]).toEqual(['composer.bpm.changed', { value: 240 }]);
    vi.advanceTimersByTime(BPM_SETTLE_MS);
    expect(send.mock.calls.filter(([name]) => name === 'composer.bpm.changed')).toHaveLength(2);
  });

  it('starts again when a page restored from the back-forward cache is shown', () => {
    const tracker = new ComposerUsage(mocks.emit, () => 0);
    const stop = tracker.watch();
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.emit).toHaveBeenCalledWith('composer.session.ended', expect.anything());
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    const restored = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(restored, 'persisted', { value: true });
    window.dispatchEvent(restored);
    stop();
    expect(
      mocks.emit.mock.calls.filter(([name]) => name === 'composer.session.ended')
    ).toHaveLength(2);
  });
});

describe('the layer panel', () => {
  it('names the instruments changed since the settings opened, once each', () => {
    expect(
      changedInstrumentNames(['Lyre', 'Lyre', 'Zither'], [
        { name: 'Lyre' },
        { name: 'Vintage-Lyre' },
        { name: 'Zither' },
      ])
    ).toEqual(['Vintage-Lyre']);
  });

  it('names none when a layer was added or deleted meanwhile, or the settings never opened', () => {
    expect(changedInstrumentNames(['Lyre'], [{ name: 'Lyre' }, { name: 'Zither' }])).toEqual([]);
    expect(changedInstrumentNames(null, [{ name: 'Zither' }])).toEqual([]);
  });

  it('reports each switch a layer edit flipped, on as 1 and off as 0', () => {
    const resting = { solo: false, muted: false, visible: true };
    expect(layerSwitchEvents(resting, { ...resting, solo: true })).toEqual([
      ['composer.layer.soloed', 1],
    ]);
    expect(layerSwitchEvents({ ...resting, muted: true }, resting)).toEqual([
      ['composer.layer.muted', 0],
    ]);
    expect(layerSwitchEvents(resting, { ...resting, visible: false })).toEqual([
      ['composer.layer.hidden', 1],
    ]);
    expect(layerSwitchEvents(resting, { ...resting })).toEqual([]);
    expect(layerSwitchEvents(undefined, resting)).toEqual([]);
  });
});

describe('an importer visit', () => {
  it('finishes with the kind of the file whose song stayed in the preview', () => {
    const send = vi.fn();
    const importer = new MidiImportUsage(send);
    importer.opened();
    importer.started('audio');
    importer.failed('audio');
    importer.started('midi');
    importer.finished('midi');
    importer.closed();
    importer.closed();
    expect(send.mock.calls).toEqual([
      ['midi.import.started', { detail: 'audio' }],
      ['midi.import.failed', { detail: 'audio' }],
      ['midi.import.started', { detail: 'midi' }],
      ['midi.import.finished', { detail: 'midi', value: 2 }],
    ]);
  });

  it('is abandoned when no file was read, saying none when none was given', () => {
    const send = vi.fn();
    const importer = new MidiImportUsage(send);
    importer.opened();
    importer.closed();
    importer.opened();
    importer.started('video');
    importer.closed();
    expect(send.mock.calls).toEqual([
      ['midi.import.abandoned', { detail: 'none', value: 0 }],
      ['midi.import.started', { detail: 'video' }],
      ['midi.import.abandoned', { detail: 'video', value: 1 }],
    ]);
  });

  it('a newer file read later replaces an earlier read song', () => {
    const send = vi.fn();
    const importer = new MidiImportUsage(send);
    importer.opened();
    importer.started('midi');
    importer.finished('midi');
    importer.started('audio');
    importer.closed();
    expect(send).toHaveBeenLastCalledWith('midi.import.abandoned', { detail: 'audio', value: 2 });
  });
});

describe('the audio export reports its stages', () => {
  const song = {} as RecordedSong;

  it('started then finished, with the format picked', async () => {
    mocks.select.mockResolvedValue('mp3');
    mocks.render.mockResolvedValue({});
    const stages = vi.fn();
    await exportSongAudio(song, 'song', stages);
    expect(stages.mock.calls).toEqual([
      ['started', 'mp3'],
      ['finished', 'mp3'],
    ]);
  });

  it('cancelled when the render is stopped', async () => {
    mocks.select.mockResolvedValue('wav');
    mocks.render.mockRejectedValue(new SongRenderCancelledError());
    const stages = vi.fn();
    await exportSongAudio(song, 'song', stages);
    expect(stages.mock.calls).toEqual([
      ['started', 'wav'],
      ['cancelled', 'wav'],
    ]);
  });

  it('failed when it breaks, and nothing when the format question is dismissed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.select.mockResolvedValue('wav');
    mocks.render.mockResolvedValue({});
    mocks.wav.mockRejectedValue(new Error('disk full'));
    const stages = vi.fn();
    await exportSongAudio(song, 'song', stages);
    expect(stages.mock.calls).toEqual([
      ['started', 'wav'],
      ['failed', 'wav'],
    ]);
    stages.mockClear();
    mocks.select.mockResolvedValue(null);
    await exportSongAudio(song, 'song', stages);
    expect(stages).not.toHaveBeenCalled();
  });
});

describe('MIDI devices', () => {
  function input(id: string) {
    return {
      id,
      state: 'connected',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MIDIInput;
  }

  it('counts each input once a visit, as it first appears', async () => {
    const { MIDIListener } = await import('$lib/providers/MIDIProvider');
    const inputs = new Map<string, MIDIInput>([['a', input('a')]]);
    const access = {
      inputs,
      outputs: new Map(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MIDIAccess;
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: vi.fn().mockResolvedValue(access),
      configurable: true,
    });
    const listener = new MIDIListener();
    await listener.requestAccess();
    listener.reloadMidiAccess();
    inputs.set('b', input('b'));
    listener.reloadMidiAccess();
    const connected = mocks.emit.mock.calls.filter(([name]) => name === 'midi.device.connected');
    expect(connected).toEqual([
      ['midi.device.connected', { value: 1 }],
      ['midi.device.connected', { value: 2 }],
    ]);
    // @ts-expect-error the stub is this test's own
    delete navigator.requestMIDIAccess;
  });
});
