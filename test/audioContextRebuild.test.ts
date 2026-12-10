// The rebuild rung of AudioProvider's iOS recovery ladder (see that file's header): replacing the
// shared AudioContext outright and re-homing every engine onto it.
//
// jsdom has no Web Audio at all, so every context here is a stand-in - which is the same reason
// test/audioModels.test.ts never calls `.load()`. What is under test is the ORDER and the
// BOOKKEEPING of the rebuild (teardown before close, buffers re-decoded, routing carried across
// by owner rather than by node), none of which needs a real renderer to be wrong.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { AudioProviderClass } from '../src/lib/providers/AudioProvider';
import AudioRecorder from '../src/lib/audio/AudioRecorder';
import { Instrument } from '../src/lib/audio/Instrument.svelte';
import { masterBusOf } from '../src/lib/audio/MasterBus';
import { INSTRUMENTS } from './imports';

const FAST = { callTimeoutMs: 50, interruptionWaitMs: 20, statePollMs: 2, clockProbeMs: 2 };

type FakeState = 'suspended' | 'running' | 'interrupted' | 'closed';

function fakeNode(context?: unknown) {
  return { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 }, context };
}

function fakeContext(initial: FakeState = 'suspended', options: { clockFrozen?: boolean } = {}) {
  const listeners = new Set<() => void>();
  let time = 0;
  const context = {
    state: initial as FakeState,
    sampleRate: 44100,
    destination: fakeNode(),
    // Set after construction - a node's `context` is the object being built here.
    closed: false,
    get currentTime() {
      if (!options.clockFrozen) time += 0.01;
      return time;
    },
    resume: vi.fn(async () => context.setState('running')),
    suspend: vi.fn(async () => {
      context.setState('suspended');
    }),
    close: vi.fn(async () => {
      context.closed = true;
      context.setState('closed');
    }),
    createGain: vi.fn(() => fakeNode(context)),
    createStereoPanner: vi.fn(() => ({
      ...fakeNode(context),
      pan: { value: 0, setTargetAtTime: vi.fn() },
    })),
    createConvolver: vi.fn(() => ({ ...fakeNode(context), buffer: null })),
    createDynamicsCompressor: vi.fn(() => ({
      ...fakeNode(context),
      threshold: { value: -24 },
      knee: { value: 30 },
      ratio: { value: 12 },
      attack: { value: 0.003 },
      release: { value: 0.25 },
    })),
    createWaveShaper: vi.fn(() => ({ ...fakeNode(context), curve: null })),
    createMediaStreamDestination: vi.fn(() => {
      const tracks = [{ stop: vi.fn() }];
      return { ...fakeNode(context), stream: { getTracks: () => tracks } };
    }),
    createBuffer: vi.fn((channels: number) => ({
      numberOfChannels: channels,
      sampleRate: 44100,
      getChannelData: () => new Float32Array(128),
    })),
    decodeAudioData: vi.fn((_buffer: ArrayBuffer, success?: (b: unknown) => void) => {
      const decoded = { numberOfChannels: 2, sampleRate: 44100, getChannelData: () => new Float32Array(128) };
      success?.(decoded);
      return Promise.resolve(decoded);
    }),
    addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    setState(next: FakeState) {
      context.state = next;
      listeners.forEach((fn) => fn());
    },
  };
  return context;
}

type FakeContext = ReturnType<typeof fakeContext>;

/** Contexts the provider builds for itself, newest last. */
let built: FakeContext[] = [];
let mediaRecorders: Array<{
  state: RecordingState;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}> = [];

beforeEach(() => {
  built = [];
  mediaRecorders = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }))
  );
  // AudioRecorder reaches for one of these in its constructor; without a stand-in it takes the
  // polyfill branch and throws before the rebuild under test gets anywhere.
  vi.stubGlobal(
    'MediaRecorder',
    class {
      state: RecordingState = 'inactive';
      start = vi.fn(() => {
        this.state = 'recording';
      });
      stop = vi.fn(() => {
        this.state = 'inactive';
      });
      addEventListener() {}

      constructor() {
        mediaRecorders.push(this);
      }
    }
  );
  vi.stubGlobal(
    'AudioContext',
    function AudioContextStub() {
      const context = fakeContext('suspended');
      built.push(context);
      return context;
    }
  );
  window.AudioContext = globalThis.AudioContext;
});

afterEach(() => {
  Instrument.clearPool();
  vi.unstubAllGlobals();
});

async function loadedInstrument(context: FakeContext) {
  const instrument = new Instrument(INSTRUMENTS[0]);
  await instrument.load(context as unknown as BaseAudioContext);
  return instrument;
}

describe('Instrument live registry', () => {
  it('registers an engine loaded against a live context and drops it on dispose', async () => {
    const instrument = await loadedInstrument(fakeContext('running'));
    expect(Instrument.liveInstruments()).toContain(instrument);
    instrument.dispose();
    expect(Instrument.liveInstruments()).not.toContain(instrument);
  });

  it('never registers an offline render engine', async () => {
    // An export renders on a throwaway OfflineAudioContext and finishes long before anything
    // could rebuild it; re-homing one mid-render would corrupt the render.
    const offline = { ...fakeContext('running'), startRendering: vi.fn() };
    const instrument = await loadedInstrument(offline as unknown as FakeContext);
    expect(Instrument.liveInstruments()).not.toContain(instrument);
    instrument.dispose();
  });

  it('carries the engine volume across a re-home', async () => {
    // load() always resets a fresh gain node to its 0.8 default, and a rebuild has no roster to
    // re-apply volumes from - so a muted layer would come back audible.
    const instrument = await loadedInstrument(fakeContext('running'));
    instrument.changeVolume(20);
    const before = instrument.volumeNode!.gain.value;

    const replacement = fakeContext('running');
    await instrument.rehome(replacement as unknown as BaseAudioContext);

    expect(instrument.endNode).not.toBe(null);
    expect(instrument.volumeNode!.gain.value).toBe(before);
    expect(instrument.isDeleted).toBe(false);
    expect(Instrument.liveInstruments()).toContain(instrument);
    instrument.dispose();
  });

  it('carries the volume even when the detach happened in an earlier pass', async () => {
    // The sequence rebuildContext actually runs: every engine is detached up front, while the
    // outgoing context can still be torn down safely, and re-homed only once the replacement
    // exists. Reading the level at re-home time finds no node and silently restores the 0.8
    // default - which is what a rehome()-only test does not notice.
    const instrument = await loadedInstrument(fakeContext('running'));
    instrument.changeVolume(20);
    const before = instrument.volumeNode!.gain.value;

    instrument.detachFromContext();
    expect(instrument.endNode).toBe(null);
    await instrument.rehome(fakeContext('running') as unknown as BaseAudioContext);

    expect(instrument.volumeNode!.gain.value).toBe(before);
    instrument.dispose();
  });

  it('allocates no panner for centered instruments, including after context recovery', async () => {
    const original = fakeContext('running');
    const instrument = await loadedInstrument(original);
    expect(original.createStereoPanner).not.toHaveBeenCalled();
    expect(instrument.panNode).toBeNull();
    expect(instrument.endNode).toBe(instrument.volumeNode);
    instrument.changePan(0);
    expect(original.createStereoPanner).not.toHaveBeenCalled();

    const replacement = fakeContext('running');
    await instrument.rehome(replacement as unknown as BaseAudioContext);
    expect(replacement.createStereoPanner).not.toHaveBeenCalled();
    expect(instrument.panNode).toBeNull();
    instrument.dispose();
  });

  it('adds and removes the panner while keeping its output identity and all destinations', async () => {
    const context = fakeContext('running');
    const instrument = await loadedInstrument(context);
    const endNode = instrument.endNode;
    const recorder = fakeNode(context) as unknown as AudioNode;
    instrument.connect(context.destination as unknown as AudioNode);
    instrument.connect(recorder);
    instrument.changePan(-0.75);
    const panner = instrument.panNode!;
    expect(context.createStereoPanner).toHaveBeenCalledOnce();
    expect(instrument.endNode).toBe(endNode);
    expect(panner.channelCount).toBe(2);
    expect(panner.channelCountMode).toBe('explicit');
    expect(instrument.volumeNode!.connect).toHaveBeenLastCalledWith(panner);
    expect(panner.connect).toHaveBeenCalledWith(context.destination);
    expect(panner.connect).toHaveBeenCalledWith(recorder);

    instrument.changePan(0.5);
    expect(context.createStereoPanner).toHaveBeenCalledOnce();
    expect(panner.pan.setTargetAtTime).toHaveBeenCalledWith(0.5, expect.any(Number), 0.01);
    instrument.disconnect(recorder);
    vi.mocked(instrument.volumeNode!.connect).mockClear();
    instrument.changePan(0);
    expect(instrument.panNode).toBeNull();
    expect(panner.disconnect).toHaveBeenCalled();
    expect(instrument.volumeNode!.disconnect).toHaveBeenCalledWith(panner);
    expect(instrument.volumeNode!.connect).toHaveBeenCalledWith(context.destination);
    expect(instrument.volumeNode!.connect).not.toHaveBeenCalledWith(recorder);
    expect(instrument.endNode).toBe(endNode);

    instrument.changePan(0);
    expect(context.createStereoPanner).toHaveBeenCalledOnce();
    instrument.changePan(1);
    expect(context.createStereoPanner).toHaveBeenCalledTimes(2);
    expect(instrument.panNode).not.toBe(panner);
    instrument.dispose();
  });

  it('preserves a non-centered pan across context recovery', async () => {
    const original = fakeContext('running');
    const instrument = await loadedInstrument(original);
    instrument.changePan(-0.75);
    const panner = instrument.panNode!;
    expect(instrument.volumeNode!.connect).toHaveBeenCalledWith(panner);
    expect(instrument.endNode).toBe(instrument.volumeNode);
    expect(panner.pan.value).toBe(-0.75);

    instrument.detachFromContext();
    expect(panner.disconnect).toHaveBeenCalled();
    expect(instrument.endNode).toBeNull();
    await instrument.rehome(fakeContext('running') as unknown as BaseAudioContext);
    expect(instrument.panNode).not.toBe(panner);
    expect(instrument.panNode!.pan.value).toBe(-0.75);
    instrument.dispose();
    expect(instrument.panNode).toBeNull();
  });

  it('applies offline pan immediately so the beginning of an export is already panned', async () => {
    const offline = { ...fakeContext('running'), startRendering: vi.fn() };
    const instrument = await loadedInstrument(offline as unknown as FakeContext);
    instrument.changePan(1);
    expect(instrument.panNode!.pan.value).toBe(1);
    expect(instrument.panNode!.pan.setTargetAtTime).not.toHaveBeenCalled();
    instrument.changePan(-0.5);
    expect(instrument.panNode!.pan.value).toBe(-0.5);
    expect(instrument.panNode!.pan.setTargetAtTime).not.toHaveBeenCalled();
    instrument.dispose();
  });
});

describe('AudioProvider routing with an optional panner', () => {
  it('preserves reverb routes without registering a different node at each center crossing', async () => {
    const context = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = context as unknown as AudioContext;
    provider.reverbNode = context.createConvolver() as unknown as ConvolverNode;
    const instrument = await loadedInstrument(context);
    const endNode = instrument.endNode;
    provider.connect(endNode, true);
    expect(provider.nodes[0].instrument).toBe(instrument);

    const master = masterBusOf(context as unknown as BaseAudioContext).input;
    instrument.changePan(-1);
    expect(instrument.panNode!.connect).toHaveBeenCalledWith(provider.reverbNode);
    provider.setReverbOfNode(endNode, false);
    expect(instrument.panNode!.connect).toHaveBeenLastCalledWith(master);
    expect(instrument.volumeNode!.connect).not.toHaveBeenCalledWith(master);

    instrument.changePan(0);
    expect(instrument.panNode).toBeNull();
    expect(instrument.volumeNode!.connect).toHaveBeenLastCalledWith(master);
    provider.setReverbOfNode(endNode, true);
    expect(instrument.volumeNode!.connect).toHaveBeenLastCalledWith(provider.reverbNode);
    expect(provider.nodes).toHaveLength(1);
    expect(provider.nodes[0].node).toBe(endNode);

    instrument.changePan(1);
    const panner = instrument.panNode!;
    provider.disconnect(endNode);
    expect(panner.disconnect).toHaveBeenCalled();
    vi.mocked(instrument.volumeNode!.connect).mockClear();
    instrument.changePan(0);
    expect(instrument.volumeNode!.connect).not.toHaveBeenCalled();
    expect(provider.nodes).toHaveLength(0);
    instrument.dispose();
  });

  it('records the master bus output, so pan and routing changes never touch the tap', async () => {
    const context = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = context as unknown as AudioContext;
    const recorderNode = fakeNode(context) as unknown as AudioNode;
    provider.recorder = {
      node: recorderNode,
      start: vi.fn(),
      stop: vi.fn(async () => ({ data: new Blob(), toUrl: () => '' })),
    } as unknown as AudioRecorder;
    const bus = masterBusOf(context as unknown as BaseAudioContext);
    const instrument = await loadedInstrument(context);
    provider.connect(instrument.endNode, false);
    provider.startRecording();
    expect(bus.output.connect).toHaveBeenCalledWith(recorderNode);

    instrument.changePan(1);
    provider.setReverbOfNode(instrument.endNode, false);
    expect(instrument.panNode!.connect).toHaveBeenLastCalledWith(bus.input);
    instrument.changePan(0);
    expect(instrument.volumeNode!.connect).toHaveBeenLastCalledWith(bus.input);
    expect(instrument.volumeNode!.connect).not.toHaveBeenCalledWith(recorderNode);

    await provider.stopRecording();
    expect(bus.output.disconnect).toHaveBeenCalledWith(recorderNode);
    expect(provider.isRecording).toBe(false);
    instrument.dispose();
  });
});

describe('AudioProvider.rebuildContext', () => {
  it('replaces the context, re-homes engines and restores their routing', async () => {
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    const instrument = await loadedInstrument(original);
    instrument.changeVolume(20);
    const quietened = instrument.volumeNode!.gain.value;
    const originalNode = instrument.endNode;
    // Routed dry while the default is wet: the rebuild must carry the per-node override, not
    // just reconnect everything to the current default.
    provider.setReverb(true);
    provider.connect(originalNode, false);

    const rebuilt = await provider.rebuildContext();

    expect(rebuilt).not.toBe(null);
    expect(rebuilt).toBe(built.at(-1));
    expect(original.close).toHaveBeenCalled();
    // A new gain node on the new context - the old one belonged to a context now closed.
    expect(instrument.endNode).not.toBe(originalNode);
    expect(instrument.isLoaded).toBe(true);
    const entry = provider.nodes.find((n) => n.node === instrument.endNode);
    expect(entry?.to).toBe('end');
    // End to end through the real two-pass sequence, not rehome() in isolation.
    expect(instrument.volumeNode!.gain.value).toBe(quietened);
    instrument.dispose();
  });

  it('tears subscribers down before the close and rebuilds them after', async () => {
    // Stopping a committed beat throws on a closed context, so the metronome's teardown has to
    // land while the outgoing context is still open.
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    const order: string[] = [];
    provider.onContextTeardown(() => order.push(original.closed ? 'teardown-after-close' : 'teardown'));
    provider.onContextRebuilt(() => order.push(original.closed ? 'rebuilt' : 'rebuilt-before-close'));

    await provider.rebuildContext();

    expect(order).toEqual(['teardown', 'rebuilt']);
  });

  it('re-decodes pooled buffers, which belonged to the closed context', async () => {
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    const instrument = await loadedInstrument(original);
    provider.connect(instrument.endNode, null);
    const decodedBefore = original.decodeAudioData.mock.calls.length;

    await provider.rebuildContext();

    const replacement = built.at(-1)!;
    // Not served from the pool: an AudioBuffer belongs to the context that decoded it.
    expect(replacement.decodeAudioData.mock.calls.length).toBeGreaterThan(0);
    expect(decodedBefore).toBeGreaterThan(0);
    expect(instrument.buffers.length).toBeGreaterThan(0);
    instrument.dispose();
  });

  it('refuses a second rebuild inside the cooldown', async () => {
    // A replacement born broken means the fault is environmental; a third context will not help,
    // and each attempt re-decodes every sample in the app.
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = fakeContext('running') as unknown as AudioContext;

    expect(await provider.rebuildContext()).not.toBe(null);
    expect(await provider.rebuildContext()).toBe(null);
    expect(built.length).toBe(1);
  });

  it('does nothing when there is no context to replace', async () => {
    const provider = new AudioProviderClass(FAST);
    expect(await provider.rebuildContext()).toBe(null);
  });

  it('publishes the replacement before waiting for a stuck old close', async () => {
    // Player teardown causes reactive instrument restoration. On WebKit that work can run during
    // the three-second close timeout, so getAudioContext() must already return the replacement;
    // otherwise this late engine is absent from the snapshot but loads against the retired epoch.
    const original = fakeContext('running');
    let finishClose!: () => void;
    original.close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClose = () => {
            original.closed = true;
            original.setState('closed');
            resolve();
          };
        })
    );
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;

    const rebuilding = provider.rebuildContext();
    const replacement = built.at(-1)!;
    expect(provider.getAudioContext()).toBe(replacement);

    const late = new Instrument(INSTRUMENTS[1]);
    await expect(late.load(provider.getAudioContext())).resolves.toBe(true);
    provider.connect(late.endNode, null);
    expect(late.endNode?.context).toBe(replacement);
    expect(provider.nodes.some((entry) => entry.node === late.endNode)).toBe(true);

    finishClose();
    await rebuilding;
    expect(late.isLoaded).toBe(true);
    late.dispose();
  });

  it('leaves the original graph intact and permits retry when acquisition fails', async () => {
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    const instrument = await loadedInstrument(original);
    provider.connect(instrument.endNode, null);
    const originalNode = instrument.endNode;
    const workingConstructor = window.AudioContext;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.AudioContext = function FailingAudioContext() {
      throw new Error('hardware still owned');
    } as unknown as typeof AudioContext;

    await expect(provider.rebuildContext()).resolves.toBe(null);
    expect(original.close).not.toHaveBeenCalled();
    expect(instrument.endNode).toBe(originalNode);
    expect(provider.nodes.some((entry) => entry.node === originalNode)).toBe(true);

    // A failed acquisition did not spend the success cooldown, so the next attempt can repair it.
    window.AudioContext = workingConstructor;
    await expect(provider.rebuildContext()).resolves.not.toBe(null);
    expect(instrument.endNode?.context).toBe(built.at(-1));
    instrument.dispose();
    warn.mockRestore();
  });

  it('stops an active recorder and its stream track before dropping it', async () => {
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    provider.recorder = new AudioRecorder(original as unknown as AudioContext);
    const outgoing = provider.recorder;
    const track = outgoing.node!.stream.getTracks()[0];
    outgoing.start();
    const nativeRecorder = mediaRecorders.at(-1)!;

    await provider.rebuildContext();

    expect(nativeRecorder.stop).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(outgoing.node).toBe(null);
    expect(provider.recorder).not.toBe(outgoing);
  });
});

describe('the ladder escalating to a rebuild', () => {
  it('rebuilds when a renderer restart leaves the clock frozen', async () => {
    // The residue WebKit 263627's suspend()/resume() workaround cannot reach: commonly a sample
    // rate that changed under us while the page was away.
    const original = fakeContext('running', { clockFrozen: true });
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    provider.observeContext(provider.audioContext);
    original.setState('interrupted');
    original.setState('running');

    const live = await provider.ensureRunning();

    expect(original.suspend).toHaveBeenCalled();
    expect(original.close).toHaveBeenCalled();
    expect(live).toBe(built.at(-1));
    expect(live.state).toBe('running');
  });

  it('leaves a healthy context alone', async () => {
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    provider.observeContext(provider.audioContext);
    original.setState('interrupted');
    original.setState('running');

    await expect(provider.ensureRunning()).resolves.toBe(original);
    expect(original.close).not.toHaveBeenCalled();
    expect(built.length).toBe(0);
  });
});

describe('AudioProvider.connect cross-context guard', () => {
  it('refuses a node left over from a retired context', async () => {
    // The backstop behind Instrument's epoch token: connecting across contexts throws, and a
    // dead node filed in the registry would be re-wired by every setAudioDestinations after.
    const original = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;
    const stale = original.createGain();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await provider.rebuildContext();
    provider.connect(stale as unknown as AudioNode, null);

    expect(provider.nodes.some((n) => n.node === (stale as unknown as AudioNode))).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('still accepts a node belonging to the current context', async () => {
    const context = fakeContext('running');
    const provider = new AudioProviderClass(FAST);
    provider.audioContext = context as unknown as AudioContext;
    const node = context.createGain();

    provider.connect(node as unknown as AudioNode, null);

    expect(provider.nodes).toHaveLength(1);
  });
});

describe('Instrument load epoch', () => {
  it('discards a load that was decoding when its context was retired', async () => {
    // ComposerInstrumentSynchronizer deliberately runs loads concurrently, so a load in flight
    // across a rebuild is reachable. Landing it would pool buffers decoded by a closed context.
    const original = fakeContext('running');
    const instrument = new Instrument(INSTRUMENTS[0]);
    const pending = instrument.load(original as unknown as BaseAudioContext);
    // Registered before the await, so a rebuild starting right now can still see it.
    expect(Instrument.liveInstruments()).toContain(instrument);

    Instrument.beginContextEpoch();
    await expect(pending).resolves.toBe(false);
    expect(instrument.isLoaded).toBe(false);
    instrument.dispose();
  });

  it('lets a load against the current epoch through', async () => {
    const instrument = await loadedInstrument(fakeContext('running'));
    expect(instrument.isLoaded).toBe(true);
    expect(instrument.buffers.length).toBeGreaterThan(0);
    instrument.dispose();
  });

  it('pools nothing from a shared decode whose context was retired', async () => {
    // Every engine that was waiting drops it through its own guard, and the replacement's engines
    // decode their own rather than inherit buffers from the retired context.
    const original = fakeContext('running');
    const first = new Instrument(INSTRUMENTS[0]);
    const second = new Instrument(INSTRUMENTS[0]);
    const pending = [
      first.load(original as unknown as BaseAudioContext),
      second.load(original as unknown as BaseAudioContext),
    ];

    Instrument.beginContextEpoch();
    await expect(Promise.all(pending)).resolves.toEqual([false, false]);
    expect(first.isLoaded || second.isLoaded).toBe(false);
    expect(original.decodeAudioData).toHaveBeenCalledTimes(first.notes.length);

    const replacement = fakeContext('running');
    const rehomed = new Instrument(INSTRUMENTS[0]);
    await expect(rehomed.load(replacement as unknown as BaseAudioContext)).resolves.toBe(true);
    expect(replacement.decodeAudioData).toHaveBeenCalledTimes(rehomed.notes.length);
    [first, second, rehomed].forEach((instrument) => instrument.dispose());
  });
});

describe('Instrument loads shared on one context', () => {
  // The composer, the Player, AudioPlayer and an export each load a song's tracks side by side, so
  // two tracks on one instrument start loading before either has pooled its samples.
  it('fetches and decodes each note once for two engines of one identity, and pools the result', async () => {
    const context = fakeContext('running');
    const first = new Instrument(INSTRUMENTS[0]);
    const second = new Instrument(INSTRUMENTS[0]);
    expect(first.notes.length).toBeGreaterThan(0);

    const loads = [
      first.load(context as unknown as BaseAudioContext),
      second.load(context as unknown as BaseAudioContext),
    ];
    await expect(Promise.all(loads)).resolves.toEqual([true, true]);

    expect(fetch).toHaveBeenCalledTimes(first.notes.length);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(first.notes.length);
    expect(first.isLoaded && second.isLoaded).toBe(true);
    expect(first.buffers).toHaveLength(first.notes.length);
    expect(second.buffers).toBe(first.buffers);
    // The pool holds that very array: a later load, even onto another context, decodes nothing.
    const elsewhere = fakeContext('running');
    const later = new Instrument(INSTRUMENTS[0]);
    await expect(later.load(elsewhere as unknown as BaseAudioContext)).resolves.toBe(true);
    expect(elsewhere.decodeAudioData).not.toHaveBeenCalled();
    expect(later.buffers).toBe(first.buffers);
    [first, second, later].forEach((instrument) => instrument.dispose());
  });

  it('decodes separately for an offline engine and a live one of the same identity', async () => {
    // An export renders on a context of its own, so it never waits on, or inherits the failure of,
    // a decode running for live playing.
    const live = fakeContext('running');
    const offline = { ...fakeContext('running'), startRendering: vi.fn() };
    const onLive = new Instrument(INSTRUMENTS[0]);
    const onOffline = new Instrument(INSTRUMENTS[0]);

    const loads = [
      onLive.load(live as unknown as BaseAudioContext),
      onOffline.load(offline as unknown as BaseAudioContext),
    ];
    await expect(Promise.all(loads)).resolves.toEqual([true, true]);

    expect(live.decodeAudioData).toHaveBeenCalledTimes(onLive.notes.length);
    expect(offline.decodeAudioData).toHaveBeenCalledTimes(onOffline.notes.length);
    expect(onOffline.buffers).not.toBe(onLive.buffers);
    onLive.dispose();
    onOffline.dispose();
  });

  it('keeps decoding for a joiner when the engine that started the load is disposed', async () => {
    const context = fakeContext('running');
    const starter = new Instrument(INSTRUMENTS[0]);
    const joiner = new Instrument(INSTRUMENTS[0]);
    const starting = starter.load(context as unknown as BaseAudioContext);
    const joining = joiner.load(context as unknown as BaseAudioContext);

    starter.dispose();

    await expect(starting).resolves.toBe(false);
    await expect(joining).resolves.toBe(true);
    expect(starter.isLoaded).toBe(false);
    expect(starter.buffers).toEqual([]);
    expect(joiner.isLoaded).toBe(true);
    expect(joiner.buffers).toHaveLength(joiner.notes.length);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(joiner.notes.length);
    joiner.dispose();
  });

  it('pools nothing after a failed note, and gives every engine that shared the load the fallback', async () => {
    const context = fakeContext('running');
    const first = new Instrument(INSTRUMENTS[0]);
    const second = new Instrument(INSTRUMENTS[0]);
    const failing = first.notes[0].url;
    const fetched = first.notes.filter((note) => note.url !== failing).length;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === failing) throw new TypeError('Failed to fetch');
        return { arrayBuffer: async () => new ArrayBuffer(8) };
      })
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const loads = [
      first.load(context as unknown as BaseAudioContext),
      second.load(context as unknown as BaseAudioContext),
    ];
    await expect(Promise.all(loads)).resolves.toEqual([false, false]);

    // Loaded all the same: the failed note plays the silent fallback, made once for the shared load.
    expect(first.isLoaded && second.isLoaded).toBe(true);
    expect(context.createBuffer).toHaveBeenCalledOnce();
    expect(first.buffers[0]).toBe(context.createBuffer.mock.results[0].value);
    expect(second.buffers).toBe(first.buffers);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(fetched);

    // Nothing pooled, and the failed load is no longer in flight: the next load fetches again.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }))
    );
    const retry = new Instrument(INSTRUMENTS[0]);
    await expect(retry.load(context as unknown as BaseAudioContext)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(retry.notes.length);
    expect(retry.buffers).not.toBe(first.buffers);
    [first, second, retry].forEach((instrument) => instrument.dispose());
    error.mockRestore();
  });
});

describe('reverb decoding on the engines the callback form exists for', () => {
  it('loads the impulse response when decodeAudioData returns undefined', async () => {
    // Older WebKit implements only the callback overload and returns undefined rather than a
    // promise. Chaining onto that return value is how the impulse response silently comes back
    // undefined - a reverb bus wired to nothing - on the one platform this file exists for.
    const original = fakeContext('running');
    const replacement = fakeContext('running');
    const decoded = { numberOfChannels: 2, sampleRate: 44100, getChannelData: () => new Float32Array(128) };
    // ASYNCHRONOUSLY, as the real API calls back. Called synchronously the callback would win a
    // race it does not win in a browser, and a decode chained onto the undefined return would
    // look fine here while failing on a device.
    replacement.decodeAudioData = vi.fn((_buffer: ArrayBuffer, success?: (b: unknown) => void) => {
      queueMicrotask(() => success?.(decoded));
      return undefined as unknown as Promise<AudioBuffer>;
    });
    vi.stubGlobal('AudioContext', function AudioContextStub() {
      built.push(replacement);
      return replacement;
    });
    window.AudioContext = globalThis.AudioContext;

    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;

    await provider.rebuildContext();

    expect(replacement.decodeAudioData).toHaveBeenCalled();
    expect(provider.reverbNode).not.toBe(null);
    expect(provider.reverbNode?.buffer).toBe(decoded);
  });

  it('still resolves when the decode fails through the error callback', async () => {
    const original = fakeContext('running');
    const replacement = fakeContext('running');
    replacement.decodeAudioData = vi.fn(
      (_buffer: ArrayBuffer, _success?: (b: unknown) => void, failure?: (e: unknown) => void) => {
        queueMicrotask(() => failure?.(new Error('corrupt impulse response')));
        return undefined as unknown as Promise<AudioBuffer>;
      }
    );
    vi.stubGlobal('AudioContext', function AudioContextStub() {
      built.push(replacement);
      return replacement;
    });
    window.AudioContext = globalThis.AudioContext;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const provider = new AudioProviderClass(FAST);
    provider.audioContext = original as unknown as AudioContext;

    // A reverb that cannot decode must not hang the rebuild - the dry path still works.
    await expect(provider.rebuildContext()).resolves.not.toBe(null);
    expect(provider.reverbNode).toBe(null);
    error.mockRestore();
  });
});
