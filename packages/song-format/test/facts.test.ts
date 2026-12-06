// The arithmetic of the facts and of Complexity, on songs small enough to work out by hand.
import { describe, expect, it } from 'vite-plus/test';
import {
  complexity,
  complexityFromRaw,
  createGridLayout,
  createLaneStripLayout,
  createPianoLayout,
  readSong,
  songFacts,
  type SongFile,
} from '../src/index.ts';
import { currentFormatFixtures } from './helpers.ts';

type TrackOpts = {
  muted?: boolean;
  solo?: boolean;
  pitch?: string;
};

const instrument = (name: string, opts: TrackOpts = {}) => ({
  name,
  volume: 100,
  pitch: opts.pitch ?? '',
  visible: true,
  icon: 'circle',
  alias: '',
  muted: opts.muted ?? false,
  solo: opts.solo ?? false,
  reverbOverride: null,
});

function read(file: unknown): SongFile {
  const result = readSong(file);
  if (!result.ok) throw new Error(`${result.code} at ${result.path.join('.')}: ${result.message}`);
  return result.song;
}

const header = { id: null, folderId: null, name: 'Test', pitch: 'C' };

function composed(
  bpm: number,
  columnTempos: number[],
  tracks: [string, number[][], TrackOpts?][],
  appName: 'Sky' | 'Genshin' = 'Sky'
): SongFile {
  return read({
    ...header,
    type: 'composed',
    version: 5,
    bpm,
    data: { isComposed: true, isComposedVersion: true, appName },
    reverb: false,
    breakpoints: [],
    columnTempos,
    tracks: tracks.map(([name, notes, opts]) => ({ instrument: instrument(name, opts), notes })),
  });
}

function recorded(
  tracks: [string, number[][], TrackOpts?][],
  appName: 'Genshin' | 'Sky' = 'Genshin',
  bpm = 220
): SongFile {
  return read({
    ...header,
    type: 'recorded',
    version: 4,
    bpm,
    data: { isComposed: false, isComposedVersion: false, appName },
    reverb: false,
    tracks: tracks.map(([name, notes, opts]) => ({ instrument: instrument(name, opts), notes })),
  });
}

/** A recorded Genshin Lyre song of `count` beats, `gapMs` apart, cycling nearby notes or chords. */
function steady(count: number, gapMs: number, keys: readonly number[] = [60]): SongFile {
  const notes = Array.from({ length: count }, (_, i) =>
    keys.map((key) => [key, i * gapMs])
  ).flat();
  return recorded([['Lyre', notes]]);
}

describe('songFacts', () => {
  it('times a composed song on its columns and tempo changers', () => {
    // bpm 60: a column of tempo 1 is 1000 ms, of 1/2 is 500 ms; four columns end at 3000 ms
    const song = composed(60, [0, 1, 1, 0], [
      ['Piano', [[0, 60], [1, 62, 3]]],
      ['Flute', []],
    ]);
    expect(songFacts(song)).toEqual({
      game: 'sky',
      kind: 'composed',
      instruments: ['Piano'],
      // the note at column 1 starts at 1000 and holds three columns, to 3000
      lengthMs: 3000,
      noteCount: 2,
      bpm: 60,
    });
  });

  it('rounds column times the way the app does, from exact sums', () => {
    // bpm 220: a column is 272.7272... ms; column 3 starts at 818.18 and so at 818
    const song = composed(220, [0, 0, 0, 0], [['Piano', [[3, 60]]]]);
    expect(songFacts(song).lengthMs).toBe(818);
  });

  it('ends a recorded song when its last note is released', () => {
    const song = recorded([
      ['Lyre', [[60, 100], [62, 500, 1000]]],
      ['Zither', [[64, 1200]]],
      ['Lyre', [[65, 1300]]],
    ]);
    expect(songFacts(song)).toEqual({
      game: 'genshin',
      kind: 'recorded',
      instruments: ['Lyre', 'Zither'],
      lengthMs: 1500,
      noteCount: 4,
      bpm: 220,
    });
  });

  it('lists instruments of non-empty tracks once each, in track order', () => {
    const song = recorded([
      ['Zither', [[60, 0]]],
      ['NightwindHorn', [[62, 10]]],
      ['Zither', [[64, 20]]],
      ['Lyre', []],
    ]);
    expect(songFacts(song).instruments).toEqual(['Zither', 'NightwindHorn']);
  });

  it('says 0 for a song with no notes', () => {
    expect(songFacts(recorded([['Lyre', []]]))).toMatchObject({
      lengthMs: 0,
      noteCount: 0,
      instruments: [],
    });
  });
});

describe('complexity', () => {
  it('returns level 1 with zero strain for an empty or fully muted song', () => {
    expect(complexity(recorded([['Lyre', []]]))).toEqual({
      level: 1,
      score: 0,
      breakdown: {
        pillars: { pace: 0, chords: 0, jumps: 0, hands: 0, rhythm: 0 },
        drivers: [],
        handStyle: 'one-hand',
        fingers: 1,
        layout: 'genshin-3x7',
        beyondHuman: false,
        beyondHumanReasons: [],
      },
    });
    const muted = recorded([
      ['Lyre', Array.from({ length: 40 }, (_, i) => [60, i * 150]), { muted: true }],
    ]);
    expect(complexity(muted).score).toBe(0);
    expect(complexity(muted).level).toBe(1);
  });

  it('obeys Mute and Solo and deduplicates identical simultaneous notes across audible tracks', () => {
    const calmNotes = Array.from({ length: 24 }, (_, i) => [60, i * 1000]);
    const intenseNotes = Array.from({ length: 60 }, (_, i) => [
      [48, i * 180],
      [83, i * 180],
    ]).flat();

    // Intense track muted -> only calm track counts.
    const withMuted = recorded([
      ['Lyre', calmNotes],
      ['Zither', intenseNotes, { muted: true }],
    ]);
    const calmOnly = recorded([['Lyre', calmNotes]]);
    expect(complexity(withMuted)).toEqual(complexity(calmOnly));

    // Calm track soloed -> intense track excluded.
    const withSolo = recorded([
      ['Lyre', calmNotes, { solo: true }],
      ['Zither', intenseNotes],
    ]);
    expect(complexity(withSolo)).toEqual(complexity(calmOnly));

    // Identical notes doubled across two audible tracks do not become a harder chord.
    const doubled = recorded([
      ['Lyre', calmNotes],
      ['Zither', calmNotes],
    ]);
    expect(complexity(doubled)).toEqual(complexity(calmOnly));
  });

  it('drops Stranded Notes that a track instrument cannot voice', () => {
    const clean = recorded([['Lyre', Array.from({ length: 24 }, (_, i) => [60, i * 800])]]);
    const withStrands = recorded([
      [
        'Lyre',
        [
          ...Array.from({ length: 24 }, (_, i) => [60, i * 800]),
          // Off-scale / out-of-range notes unvoiced on Lyre at Basepoint C.
          ...Array.from({ length: 40 }, (_, i) => [61, i * 150]),
          ...Array.from({ length: 40 }, (_, i) => [100, i * 150]),
        ],
      ],
    ]);
    expect(complexity(withStrands)).toEqual(complexity(clean));
  });

  it('grades progression across pace and complexity archetypes', () => {
    const slowOneHand = complexity(steady(24, 1000, [60]));
    const easyFourPerSec = complexity(
      recorded([['Lyre', Array.from({ length: 48 }, (_, i) => [[60, 62, 64, 65][i % 4] ?? 60, i * 250])]])
    );
    const fast = complexity(steady(60, 180, [60]));
    const brutalTwoHand = complexity(
      recorded([
        [
          'Lyre',
          Array.from({ length: 80 }, (_, i) => {
            const t = i * 140 + (i % 3 === 1 ? 30 : 0);
            return i % 2 === 0
              ? [[48, t], [52, t], [79, t], [83, t]]
              : [[60, t], [74, t], [77, t]];
          }).flat(),
        ],
      ])
    );

    expect(slowOneHand.level).toBe(1);
    expect(slowOneHand.breakdown.drivers).toEqual([]);
    expect(easyFourPerSec.level).toBe(2);
    expect(fast.score).toBeGreaterThan(easyFourPerSec.score);
    expect(brutalTwoHand.level).toBe(5);
    expect(brutalTwoHand.breakdown.handStyle).toBe('two-hands');
    expect(brutalTwoHand.breakdown.beyondHuman).toBe(false);
    expect(brutalTwoHand.breakdown.beyondHumanReasons).toEqual([]);
  });

  it('grades wide two-hand chords above Very easy and discounts static repeated voicings', () => {
    const staticChords = complexity(steady(20, 800, [48, 50, 79, 83]));
    const changingChords = complexity(
      recorded([
        [
          'Lyre',
          Array.from({ length: 20 }, (_, i) =>
            i % 2 === 0
              ? [[48, i * 800], [50, i * 800], [79, i * 800], [83, i * 800]]
              : [[52, i * 800], [55, i * 800], [74, i * 800], [77, i * 800]]
          ).flat(),
        ],
      ])
    );

    expect(staticChords.level).toBeGreaterThanOrEqual(2);
    expect(changingChords.level).toBeGreaterThanOrEqual(3);
    expect(changingChords.score).toBeGreaterThan(staticChords.score);
    expect(changingChords.breakdown.handStyle).toBe('two-hands');
    expect(changingChords.breakdown.drivers).toContain('chords');
    expect(changingChords.breakdown.pillars.chords).toBeGreaterThan(4);
  });

  it('counts held Sustain Duration only on instruments that declare Sustain', () => {
    const notes = [
      ...Array.from({ length: 16 }, (_, i) => [
        [48, i * 1000, 950],
        [52, i * 1000, 950],
      ]).flat(),
      ...Array.from({ length: 48 }, (_, i) => [
        [i % 2 === 0 ? 76 : 79, i * 320, 280],
        [i % 2 === 0 ? 81 : 83, i * 320, 280],
      ]).flat(),
    ];
    const sustained = complexity(recorded([['LeapingSpiritPiano', notes]]));
    const nonSustained = complexity(recorded([['Lyre', notes]]));

    expect(sustained.breakdown.pillars.chords).toBeGreaterThan(
      nonSustained.breakdown.pillars.chords + 2
    );
    expect(sustained.score).toBeGreaterThan(nonSustained.score);
  });

  it('uses a uniform instrument Shape and widens to the Song Grid when Shapes mix', () => {
    const soloDrum = complexity(
      recorded([['DjemDjemDrum', Array.from({ length: 24 }, (_, i) => [[60, 62, 64, 67][i % 4] ?? 60, i * 400])]])
    );
    expect(soloDrum.breakdown.layout).toBe('genshin-2x4');

    const mixedEnsemble = complexity(
      recorded([
        ['DjemDjemDrum', Array.from({ length: 20 }, (_, i) => [60, i * 500])],
        ['Lyre', Array.from({ length: 20 }, (_, i) => [[48, i * 500], [83, i * 500]]).flat()],
      ])
    );
    expect(mixedEnsemble.breakdown.layout).toBe('genshin-3x7');
    expect(mixedEnsemble.breakdown.handStyle).toBe('two-hands');

    // Different registers sharing sky-3x5 (Piano C4-C6 + Contrabass C1-C3).
    const skyEnsemble = complexity(
      recorded(
        [
          ['Piano', Array.from({ length: 20 }, (_, i) => [84, i * 400])],
          ['Contrabass', Array.from({ length: 20 }, (_, i) => [24, i * 400])],
        ],
        'Sky'
      )
    );
    expect(skyEnsemble.breakdown.layout).toBe('sky-3x5');
    expect(skyEnsemble.breakdown.handStyle).toBe('two-hands');
  });

  it('adapts to custom ComplexityLayouts such as a straight piano keyboard', () => {
    // Octave alternation C4 <-> C5 at 3.5/s:
    // - On genshin-3x7: 1 vertical row apart (effortless adjacent jump = 0).
    // - On a straight piano: 7 white keys apart horizontally (noticeable jump load).
    const octaves = recorded([
      ['Lyre', Array.from({ length: 48 }, (_, i) => [i % 2 === 0 ? 60 : 72, i * 285])],
    ]);
    const onGrid = complexity(octaves);
    const onPiano = complexity(octaves, { layout: createPianoLayout() });

    expect(onGrid.breakdown.layout).toBe('genshin-3x7');
    expect(onPiano.breakdown.layout).toBe('straight-piano');
    // A beginner rests one finger of each hand on each octave, on either keyboard.
    expect(onGrid.breakdown.pillars.jumps).toBe(0);
    expect(onPiano.breakdown.pillars.jumps).toBe(0);
    expect(onGrid.breakdown.handStyle).toBe('two-hands');

    // 5-finger piano position C4<->G4 requires zero wrist shift, and Sky Contrabass (24..35)
    // stays in range of the default 88-key piano layout.
    const fiveFinger = complexity(
      recorded([['Lyre', Array.from({ length: 48 }, (_, i) => [i % 2 === 0 ? 60 : 67, i * 285])]]),
      { layout: createPianoLayout() }
    );
    expect(fiveFinger.breakdown.pillars.jumps).toBe(0);

    const contrabass = complexity(
      recorded(
        [['Contrabass', Array.from({ length: 24 }, (_, i) => [[24, 26, 28, 29, 31, 33][i % 6] ?? 24, i * 300])]],
        'Sky'
      ),
      { layout: createPianoLayout() }
    );
    expect(contrabass.score).toBeGreaterThan(0);
  });

  it('ignores one isolated flourish in a calm song while catching a real hard chorus', () => {
    const calm = Array.from({ length: 60 }, (_, i) => [60, i * 1000]);
    const flourish = Array.from({ length: 16 }, (_, i) => [62, 30_000 + 25 + i * 60]);
    expect(complexity(recorded([['Lyre', [...calm, ...flourish]]])).level).toBe(1);

    const chorus = Array.from({ length: 65 }, (_, i) => {
      const t = 20_000 + i * 185;
      return [[48, t], [52, t], [79, t], [83, t]];
    }).flat();
    expect(complexity(recorded([['Lyre', [...calm, ...chorus]]])).level).toBeGreaterThanOrEqual(4);
  });

  it('discounts repetitive loops compared to constantly changing passages at the same speed', () => {
    const loop = recorded([
      ['Lyre', Array.from({ length: 60 }, (_, i) => [[60, 62, 64, 65][i % 4] ?? 60, i * 250])],
    ]);
    const shifting = recorded([
      [
        'Lyre',
        Array.from({ length: 60 }, (_, i) => {
          const pool = [48, 52, 55, 60, 64, 67, 71, 72, 76, 79, 83, 62, 69, 53];
          return [pool[(i * 5 + Math.floor(i / 3)) % pool.length] ?? 60, i * 250];
        }),
      ],
    ]);
    expect(complexity(shifting).score).toBeGreaterThan(complexity(loop).score);
    expect(complexity(shifting).breakdown.pillars.rhythm).toBeGreaterThan(
      complexity(loop).breakdown.pillars.rhythm
    );
  });

  it('flags >10 simultaneous notes as beyondHuman while allowing up to 10-finger human chords', () => {
    const sixFinger = complexity(steady(24, 320, [48, 50, 60, 79, 81, 83]));
    expect(sixFinger.breakdown.beyondHuman).toBe(false);

    const midiDump = complexity(
      steady(24, 250, [48, 50, 52, 53, 55, 57, 60, 62, 64, 72, 74, 76])
    );
    expect(midiDump.level).toBe(5);
    expect(midiDump.breakdown.beyondHuman).toBe(true);
  });

  it('gives a composed song, its recorded conversion, and a time-shifted copy the exact same Complexity', () => {
    // bpm 240: 250 ms a column, every column a note on Genshin Lyre.
    const columns = Array.from({ length: 40 }, () => 0);
    const comp = composed(240, columns, [['Lyre', columns.map((_, i) => [i, 60])]], 'Genshin');
    const rec0 = steady(40, 250, [60]);
    const recShifted = recorded([
      ['Lyre', Array.from({ length: 40 }, (_, i) => [60, 100 + i * 250])],
    ]);
    expect(complexity(comp)).toEqual(complexity(rec0));
    expect(complexity(recShifted)).toEqual(complexity(rec0));
  });

  it('never lets long silences or a stray late note dilute a hard song, and catches solos in long calm songs', () => {
    const brutal30s = Array.from({ length: 180 }, (_, i) => {
      const t = i * 150;
      return i % 2 === 0
        ? [[48, t], [52, t], [79, t], [83, t]]
        : [[53, t], [57, t], [72, t], [76, t]];
    }).flat();
    const withStrayNote = complexity(recorded([['Lyre', [...brutal30s, [60, 510_000]]]]));
    expect(withStrayNote.level).toBe(5);

    const calm5m = Array.from({ length: 300 }, (_, i) => [60, i * 1000]);
    const solo20s = Array.from({ length: 120 }, (_, i) => {
      const t = 120_000 + i * 165;
      return i % 2 === 0
        ? [[48, t], [52, t], [79, t], [83, t]]
        : [[53, t], [57, t], [72, t], [76, t]];
    }).flat();
    expect(complexity(recorded([['Lyre', [...calm5m, ...solo20s]]])).level).toBeGreaterThanOrEqual(4);
  });

  it('measures per-hand travel time, sustained release-to-jump latency, and clears re-tapped holds', () => {
    // Fast RH (200ms) + slow LH bass move every 1600ms offset 100ms: LH has 1600ms to move.
    const fastRhSlowLh = complexity(
      recorded([
        [
          'Lyre',
          [
            ...Array.from({ length: 80 }, (_, i) => [[79, 81, 83, 81][i % 4] ?? 79, i * 200]),
            ...Array.from({ length: 10 }, (_, i) => [i % 2 === 0 ? 48 : 52, i * 1600 + 100]),
          ],
        ],
      ])
    );
    // The same 2-key bass skip every 400ms: finger travel is graded on the left hand's own time.
    const fastRhFastLh = complexity(
      recorded([
        [
          'Lyre',
          [
            ...Array.from({ length: 80 }, (_, i) => [[79, 81, 83, 81][i % 4] ?? 79, i * 200]),
            ...Array.from({ length: 40 }, (_, i) => [i % 2 === 0 ? 48 : 52, i * 400 + 100]),
          ],
        ],
      ])
    );
    expect(fastRhFastLh.breakdown.pillars.jumps).toBeGreaterThan(
      fastRhSlowLh.breakdown.pillars.jumps
    );

    // Sustained hold 0..2000ms then immediate jump at 2010ms leaves only 10ms of free travel time.
    const holdJumpNotes = Array.from({ length: 10 }, (_, i) => [
      [84, i * 2400, 2300],
      [60, i * 2400, 2000],
      [72, i * 2400 + 2010, 300],
    ]).flat();
    const sustainedJump = complexity(recorded([['Violin', holdJumpNotes]], 'Sky'), {
      layout: createPianoLayout(),
    });
    const tapJump = complexity(recorded([['Piano', holdJumpNotes]], 'Sky'), {
      layout: createPianoLayout(),
    });
    expect(sustainedJump.breakdown.pillars.jumps).toBeGreaterThan(tapJump.breakdown.pillars.jumps + 1);

    // Re-tapping a long sustained note short must release the old hold with no ghost chord leak.
    const retap = complexity(
      recorded(
        [
          [
            'Violin',
            [
              [60, 0, 10_000],
              [60, 500, 100],
              ...Array.from({ length: 30 }, (_, i) => [62, 1000 + i * 300, 100]),
            ],
          ],
        ],
        'Sky'
      )
    );
    expect(retap.breakdown.pillars.chords).toBe(0);
    expect(retap.breakdown.handStyle).toBe('one-hand');
  });

  it('plays fast alternation with both hands, the way a beginner would', () => {
    // With one finger per hand, a trill on neighbours and a leap across the grid are both two
    // fingers taking turns: neither is graded harder than the other.
    const trill8 = complexity(
      recorded([['Lyre', Array.from({ length: 96 }, (_, i) => [i % 2 === 0 ? 60 : 62, i * 125])]])
    );
    const leap8 = complexity(
      recorded([['Lyre', Array.from({ length: 96 }, (_, i) => [i % 2 === 0 ? 60 : 71, i * 125])]])
    );
    expect(trill8.breakdown.handStyle).toBe('two-hands');
    expect(leap8.breakdown.handStyle).toBe('two-hands');
    expect(Math.abs(trill8.score - leap8.score)).toBeLessThan(0.5);

    const skyCrossRow5 = complexity(
      recorded([['Piano', Array.from({ length: 60 }, (_, i) => [i % 2 === 0 ? 67 : 69, i * 200])]], 'Sky')
    );
    expect(skyCrossRow5.level).toBeLessThanOrEqual(2);

    // Sweeping all seven columns is no easier than cycling four.
    const sweep7Col8 = complexity(
      recorded([
        ['Lyre', Array.from({ length: 98 }, (_, i) => [[72, 74, 76, 77, 79, 81, 83][i % 7] ?? 72, i * 125])],
      ])
    );
    const asdfCycle8 = complexity(
      recorded([['Lyre', Array.from({ length: 96 }, (_, i) => [[60, 62, 64, 65][i % 4] ?? 60, i * 125])]])
    );
    expect(sweep7Col8.breakdown.handStyle).toBe('two-hands');
    expect(sweep7Col8.score).toBeGreaterThanOrEqual(asdfCycle8.score);
  });

  it('grades movement for a beginner, who plays with one finger per hand', () => {
    const at300 = (keys: number[]) =>
      complexity(
        recorded([['Lyre', Array.from({ length: 64 }, (_, i) => [keys[i % keys.length] ?? 60, i * 300])]])
      );
    // Repeating one key never moves; stepping to neighbours moves a little; leaping between the
    // grid's corners moves far.
    const repeat = at300([60]);
    const steps = at300([60, 62, 64, 62]);
    const corners = at300([48, 83, 59, 72]);
    expect(repeat.breakdown.pillars.jumps).toBe(0);
    expect(steps.breakdown.pillars.jumps).toBeGreaterThan(0.4);
    expect(corners.breakdown.pillars.jumps).toBeGreaterThan(steps.breakdown.pillars.jumps + 1);
    expect(corners.score).toBeGreaterThan(steps.score);

    // Finger travel is a grid's: lane strips keep fingers over their own lanes and the piano's
    // leaps are wrist shifts.
    expect(createLaneStripLayout(4).fingerSpacing).toBeUndefined();
    expect(createPianoLayout().fingerSpacing).toBeUndefined();
  });

  it('says how many fingers per hand the chords need, up to the human four', () => {
    const chords = (keys: number[]) => complexity(steady(24, 500, keys));
    const melody = complexity(steady(24, 300, [60]));
    const triads = chords([48, 52, 55]);
    const fourKeys = chords([48, 52, 55, 60]);
    const sixKeys = chords([48, 52, 55, 60, 64, 67]);
    const eightKeys = chords([48, 50, 52, 53, 72, 74, 76, 77]);
    const nineKeys = chords([48, 50, 52, 53, 55, 57, 60, 62, 64]);
    expect(melody.breakdown.fingers).toBe(1);
    // Three keys split two and one between the hands; four split two and two.
    expect(triads.breakdown.fingers).toBe(2);
    expect(fourKeys.breakdown.fingers).toBe(2);
    expect(sixKeys.breakdown.fingers).toBe(3);
    expect(eightKeys.breakdown.fingers).toBe(4);
    expect(eightKeys.breakdown.beyondHumanReasons).not.toContain('too-many-keys');
    expect(nineKeys.breakdown.fingers).toBe(4);
    expect(nineKeys.breakdown.beyondHumanReasons).toContain('too-many-keys');
    // A beginner, with two fingers per hand, finds six-key chords far harder than triads.
    expect(sixKeys.level).toBeGreaterThan(triads.level);

    // One stray big chord does not raise the fingers a whole song needs.
    const strayChord = complexity(
      recorded([
        [
          'Lyre',
          [...Array.from({ length: 120 }, (_, i) => [60, i * 400]), [48, 60_000], [52, 60_000], [55, 60_000]],
        ],
      ])
    );
    expect(strayChord.breakdown.fingers).toBe(1);
  });

  it('tolerates ±25ms human timing jitter and 3:1 dotted rhythms without inflating Rhythm', () => {
    const jittered = complexity(
      recorded([
        [
          'Lyre',
          Array.from({ length: 60 }, (_, i) => [
            [60, 62, 64, 65][i % 4] ?? 60,
            Math.max(0, i * 250 + ((i * 17) % 51) - 25),
          ]),
        ],
      ])
    );
    expect(jittered.breakdown.pillars.rhythm).toBeLessThan(0.5);

    const dottedNotes: number[][] = [];
    let t = 0;
    const melody = [60, 62, 64, 65, 67, 65, 64, 62];
    for (let i = 0; i < 48; i++) {
      dottedNotes.push([melody[i % melody.length] ?? 60, t]);
      t += i % 2 === 0 ? 600 : 200;
    }
    const dotted = complexity(recorded([['Lyre', dottedNotes]]));
    expect(dotted.breakdown.pillars.rhythm).toBeLessThan(1.0);
  });

  it('reports specific beyondHumanReasons and avoids false positives on fast two-hand alternation or isolated chords', () => {
    // 14/s alternating two hands = 7/s per hand: very hard, but human-playable.
    const twoHand14 = complexity(
      recorded([['Lyre', Array.from({ length: 140 }, (_, i) => [i % 2 === 0 ? 60 : 71, i * 71])]])
    );
    expect(twoHand14.breakdown.beyondHuman).toBe(false);
    expect(twoHand14.breakdown.beyondHumanReasons).toEqual([]);

    // 13/s on one key, which no second hand can share, triggers extreme-speed.
    const jack13 = complexity(recorded([['Lyre', Array.from({ length: 130 }, (_, i) => [60, i * 77])]]));
    expect(jack13.breakdown.beyondHuman).toBe(true);
    expect(jack13.breakdown.beyondHumanReasons).toContain('extreme-speed');

    // More keys at once than two hands of four fingers triggers too-many-keys.
    const twelveKeys = complexity(
      steady(24, 250, [48, 50, 52, 53, 55, 57, 60, 62, 64, 72, 74, 76])
    );
    expect(twelveKeys.breakdown.beyondHumanReasons).toContain('too-many-keys');

    // Three widely spaced notes on straight piano trigger unreachable-span.
    const unreachable = complexity(steady(24, 400, [48, 64, 83]), { layout: createPianoLayout() });
    expect(unreachable.breakdown.beyondHuman).toBe(true);
    expect(unreachable.breakdown.beyondHumanReasons).toContain('unreachable-span');

    // Two isolated wide chords in a 1-minute calm song must not label the whole song two-hands.
    const twoChords = complexity(
      recorded([
        [
          'Lyre',
          [
            ...Array.from({ length: 60 }, (_, i) => [60, i * 1000]),
            [48, 20_000],
            [83, 20_000],
            [48, 40_000],
            [83, 40_000],
          ],
        ],
      ])
    );
    expect(twoChords.breakdown.handStyle).not.toBe('two-hands');
  });

  it('handles low-BPM recorded songs, Zod-free complexityFromRaw, layout validation, and VSRG progression', () => {
    const lowBpm = complexity(
      recorded(
        [['Lyre', Array.from({ length: 80 }, (_, i) => [[60, 64, 67, 71][i % 4] ?? 60, i * 150])]],
        'Genshin',
        1
      )
    );
    expect(lowBpm.level).toBeGreaterThanOrEqual(2);

    const rawSong = {
      ...header,
      type: 'recorded',
      version: 4,
      bpm: 120,
      data: { isComposed: false, isComposedVersion: false, appName: 'Genshin' },
      reverb: false,
      tracks: [
        { instrument: instrument('Lyre'), notes: Array.from({ length: 48 }, (_, i) => [60, i * 250]) },
      ],
    };
    const fromParsed = complexity(read(rawSong));
    expect(complexityFromRaw(rawSong)).toEqual(fromParsed);
    expect(complexityFromRaw(null)).toBeNull();
    expect(complexityFromRaw({ type: 'unknown' })).toBeNull();

    // Prototype property names as instrument names must be ignored safely, never crashing.
    const protoRaw = {
      ...rawSong,
      tracks: [{ instrument: instrument('toString'), notes: [[60, 0]] }],
    };
    expect(complexityFromRaw(protoRaw)?.score).toBe(0);

    expect(() => createGridLayout({ id: 'bad', columns: 0, capacity: 15 })).toThrow(RangeError);
    expect(() => createGridLayout({ id: 'bad', columns: 5, capacity: -1 })).toThrow(RangeError);
    expect(() => createLaneStripLayout(0)).toThrow(RangeError);

    // Composed VSRG generated charts progress monotonically easy < normal < hard.
    const byLabel = new Map(currentFormatFixtures().map((f) => [f.label, f.song]));
    for (const game of ['Genshin', 'Sky']) {
      for (const keys of [4, 6]) {
        const easy = complexityFromRaw(
          byLabel.get(`${game}/vsrg-generated-charts.json.composed-easy-${keys}keys.song`)
        );
        const normal = complexityFromRaw(
          byLabel.get(`${game}/vsrg-generated-charts.json.composed-normal-${keys}keys.song`)
        );
        const hard = complexityFromRaw(
          byLabel.get(`${game}/vsrg-generated-charts.json.composed-hard-${keys}keys.song`)
        );
        expect(easy).not.toBeNull();
        expect(normal).not.toBeNull();
        expect(hard).not.toBeNull();
        if (easy === null || normal === null || hard === null) {
          throw new Error(`Missing VSRG fixture for ${game} ${keys}k`);
        }
        expect(normal.score).toBeGreaterThan(easy.score);
        expect(hard.score).toBeGreaterThan(normal.score);
      }
    }
  });
});
