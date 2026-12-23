// Folder-config filesystem invariants (ADR-0003). Complements the validation that
// already runs at module eval: the registry throws on unknown presets / listed-but-
// missing folders, and defineGame throws on unknown Shapes, capacity overflows and
// missing glyphs. What ONLY a node context can check is the disk itself — that every
// note's sample file actually exists next to its meta.json (the overlay copies
// exactly these files to the URL-locked static paths, so a missing file here is a
// 404 in production).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import {
  gamesMeta,
  nearestChromaticMatch,
  normalizeInstrumentSettings,
  normalizeNotes,
  parseNoteName,
} from '$lib/games/registry';
import { BASE_NOTE_PITCH_CLASSES, BASE_NOTES } from '$lib/games/types';
import { baseNoteText, DO_RE_MI_NOTE_SCALE, NOTE_SCALE, PITCHES } from '$core/sharedConfig';
import type { InstrumentMetaJson, NoteMetaJson } from '$lib/games/schema';
import { game } from '$game';

const GAMES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'games');

describe('game folders (all games, via the registry)', () => {
  it('registry discovered the active game', () => {
    expect(Object.keys(gamesMeta).length).toBeGreaterThanOrEqual(1);
    expect(gamesMeta[game.id]).toBeTruthy();
  });

  it('every normalized note has its sample file on disk', () => {
    for (const [gameId, meta] of Object.entries(gamesMeta)) {
      for (const instrument of Object.values(meta.instruments)) {
        const dir = path.join(GAMES_DIR, gameId, 'instruments', instrument.name);
        expect(fs.existsSync(dir), `${gameId}/${instrument.name} folder`).toBe(true);
        for (const note of instrument.notes) {
          expect(
            fs.existsSync(path.join(dir, note.file)),
            `${gameId}/${instrument.name}/${note.file}`
          ).toBe(true);
        }
      }
    }
  });

  it("every Variant option's samples are on disk (ADR-0017)", () => {
    // A note's `file` is only the DEFAULT option's sample; the other options' Takes are
    // copied by gameStatic.js too, and would 404 as silence if one were missing.
    for (const [gameId, meta] of Object.entries(gamesMeta)) {
      for (const instrument of Object.values(meta.instruments)) {
        for (const setting of Object.values(instrument.settings ?? {})) {
          const dir = path.join(GAMES_DIR, gameId, 'instruments', instrument.name);
          for (const option of setting.options) {
            for (const file of option.files) {
              expect(
                fs.existsSync(path.join(dir, file)),
                `${gameId}/${instrument.name} ${option.id}: ${file}`
              ).toBe(true);
            }
          }
        }
      }
    }
  });

  it('every instrument folder with a meta.json is known to the registry', () => {
    // A folder the glob missed (bad meta.json name, nesting typo) would silently
    // drop an instrument; surface it here.
    for (const [gameId, meta] of Object.entries(gamesMeta)) {
      const instrumentsDir = path.join(GAMES_DIR, gameId, 'instruments');
      if (!fs.existsSync(instrumentsDir)) continue;
      for (const folder of fs.readdirSync(instrumentsDir)) {
        if (!fs.existsSync(path.join(instrumentsDir, folder, 'meta.json'))) continue;
        expect(meta.instruments[folder], `${gameId}/${folder} missing from registry`).toBeTruthy();
      }
    }
  });

  it('active game: every instrument Shape exists with sufficient capacity (defineGame contract)', () => {
    // defineGame would have thrown at import if this failed — this pins the
    // contract observably per game (pnpm test runs both PUBLIC_GAMEs).
    for (const instrument of Object.values(game.instruments.data)) {
      const shape = game.shapes[instrument.shape];
      expect(shape, `${instrument.name} shape ${instrument.shape}`).toBeTruthy();
      expect(instrument.notes.length).toBeLessThanOrEqual(shape.capacity);
      for (const labels of Object.values(shape.labels)) {
        expect(labels.length, `${shape.id} label set length`).toBe(shape.capacity);
      }
    }
  });
});

// ADR-0007 Phase A. Everything here reads `gamesMeta`, which globs EVERY game folder, so
// both games' data is checked under either PUBLIC_GAME.
describe('Sounding Pitch derivation (ADR-0007)', () => {
  const notesOf = (gameId: 'genshin' | 'sky', instrument: string) =>
    gamesMeta[gameId].instruments[instrument].notes;

  it('every base-note spelling but the empty label names a semitone class', () => {
    // The two tables are authored side by side in games/types.ts precisely because a
    // spelling missing here silently becomes "not a bare pitch class" and rejects an
    // instrument that used it.
    for (const spelling of BASE_NOTES) {
      const pitchClass = BASE_NOTE_PITCH_CLASSES.get(spelling);
      if (spelling === '') {
        expect(pitchClass, "'' names no pitch, so it can only label an Assigned Button").toBe(
          undefined
        );
        continue;
      }
      expect(pitchClass, `no semitone class for "${spelling}"`).toBeTypeOf('number');
    }
  });

  it('nearestChromaticMatch takes the nearer neighbour in either direction', () => {
    expect(nearestChromaticMatch(72, 0)).toBe(72); // C on 72: already there
    expect(nearestChromaticMatch(74, 1)).toBe(73); // Db on 74: down one
    expect(nearestChromaticMatch(83, 10)).toBe(82); // Bb on 83: down one
    expect(nearestChromaticMatch(71, 0)).toBe(72); // C on 71: up one, across the octave
    expect(nearestChromaticMatch(72, 11)).toBe(71); // B on 72: down one, across the octave
    expect(nearestChromaticMatch(60, 7)).toBe(55); // G on 60: down five beats up seven
  });

  it('a tritone label is ambiguous, and nothing else can be farther than five semitones', () => {
    expect(nearestChromaticMatch(72, 6)).toBe(null); // Gb/F# on C
    expect(nearestChromaticMatch(67, 1)).toBe(null); // Db on G
    // A semitone class repeats every 12 semitones, so a match within 6 of ANY nominal always
    // exists: the ">6 apart" failure the design lists cannot occur, and the ±6 tie is the
    // whole of the rule. Exhaustive over every (nominal class, label class) pair.
    for (let nominal = 60; nominal < 72; nominal++) {
      for (let pitchClass = 0; pitchClass < 12; pitchClass++) {
        const match = nearestChromaticMatch(nominal, pitchClass);
        if (match === null) {
          expect((((pitchClass - nominal) % 12) + 12) % 12).toBe(6);
          continue;
        }
        expect(Math.abs(match - nominal), `${nominal} -> class ${pitchClass}`).toBeLessThanOrEqual(
          5
        );
        expect(((match % 12) + 12) % 12).toBe(pitchClass);
      }
    }
  });

  it("Vintage-Lyre's flats sound a semitone under their Nominal Ids", () => {
    // The instrument the whole design turns on: its buttons are named for grid rows it does
    // not actually play, and the flat rows are what a song must record honestly.
    for (const note of notesOf('genshin', 'Vintage-Lyre')) {
      expect(note.pitched, `${note.baseNote}@${note.nominal}`).toBe(true);
      expect(note.sounding, `${note.baseNote}@${note.nominal}`).toBe(
        note.baseNote.endsWith('b') ? note.nominal - 1 : note.nominal
      );
    }
  });

  it("the ukulele-21 top row is a chord row: Assigned, named, and riding the instrument's register", () => {
    // In-game those seven buttons strum chords (capture 2026-08-19); both instruments that
    // share the preset must show it. Their Note Numbers are their Nominal Ids TRANSLATED BY THE
    // INSTRUMENT'S REGISTER (ADR-0007 addendum) — Ukulele registers "C4" and Euphonia does not,
    // so the same preset row lands an octave apart on the two, which is exactly the point: the
    // number is an identity that stays rigid with its own instrument, not a shared constant.
    for (const instrument of ['Ukulele', 'LingeringEuphonia']) {
      const notes = notesOf('genshin', instrument);
      // the displacement this instrument applies, read off a PITCHED button (whose derivation
      // the previous tests pin) rather than assumed
      const pitchedSample = notes.find((note) => note.pitched)!;
      const displacement =
        pitchedSample.sounding -
        nearestChromaticMatch(pitchedSample.nominal, BASE_NOTE_PITCH_CLASSES.get(pitchedSample.baseNote)!)!;
      const chordRow = notes.slice(0, 7);
      expect(chordRow.map((note) => note.baseNote), instrument).toEqual([
        'C',
        'Dm',
        'Em',
        'F',
        'G',
        'Am',
        'G7',
      ]);
      for (const note of chordRow) {
        expect(note.pitched, `${instrument} ${note.baseNote}`).toBe(false);
        expect(note.sounding, `${instrument} ${note.baseNote}`).toBe(note.nominal + displacement);
      }
      // and the two rows below it are ordinary tuned buttons, untouched by the reclassification
      for (const note of notesOf('genshin', instrument).slice(7)) {
        expect(note.pitched, `${instrument} ${note.baseNote}@${note.nominal}`).toBe(true);
      }
    }
  });

  it('every shipped button derives an identity consistent with its class', () => {
    for (const [gameId, meta] of Object.entries(gamesMeta)) {
      for (const instrument of Object.values(meta.instruments)) {
        // The authored register is meta.json's business, not the registry output's — read
        // it back off disk so this reproduces the WHOLE derivation, register included.
        const authored = JSON.parse(
          fs.readFileSync(
            path.join(GAMES_DIR, gameId, 'instruments', instrument.name, 'meta.json'),
            'utf8'
          )
        );
        // The class half first: nearest chromatic match to each nominal, register-free.
        const unshifted = instrument.notes.map((note) =>
          note.pitched
            ? nearestChromaticMatch(note.nominal, BASE_NOTE_PITCH_CLASSES.get(note.baseNote)!)!
            : note.nominal
        );
        // The octave half: the anchor pitch of the lowest Pitched Button, whole octaves only.
        let displacement = 0;
        if (authored.register !== undefined) {
          const anchor = parseNoteName(authored.register);
          expect(anchor, `${gameId}/${instrument.name} register "${authored.register}"`).not.toBe(
            null
          );
          const lowest = Math.min(
            ...instrument.notes.map((note, i) => (note.pitched ? unshifted[i] : Infinity))
          );
          displacement = anchor! - lowest;
          expect(Math.abs(displacement % 12), `${gameId}/${instrument.name} register octave-only`).toBe(0);
        }
        instrument.notes.forEach((note, i) => {
          const where = `${gameId}/${instrument.name} ${note.baseNote}@${note.nominal}`;
          if (!note.pitched) {
            //no pitch to derive, but it rides the instrument's register like everything else
            expect(note.sounding, where).toBe(note.nominal + displacement);
            return;
          }
          // a Pitched Button's Sounding Pitch spells its own label...
          expect(((note.sounding % 12) + 12) % 12, where).toBe(
            BASE_NOTE_PITCH_CLASSES.get(note.baseNote)
          );
          // ...at the nearest chromatic match to the nominal, placed in the instrument's
          // authored register — the exact derivation, no other displacement possible
          expect(note.sounding, where).toBe(unshifted[i] + displacement);
        });
      }
    }
  });
});

describe('registry rejections around note identity (ADR-0007)', () => {
  // Drives the very validator buildGameMeta runs, on authored note lists the shipped games
  // must never contain — the shipped data can only ever prove the passing half.
  const note = (fields: Partial<NoteMetaJson>): NoteMetaJson => ({
    nominal: 72,
    baseNote: 'C',
    icon: 'do',
    ...fields,
  });
  const normalize = (notes: NoteMetaJson[]) => () => normalizeNotes('test', notes, {});

  it('a Pitched Button whose label is not a bare pitch class', () => {
    expect(normalize([note({ baseNote: 'Dm' })])).toThrow(/bare pitch class/);
    expect(normalize([note({ baseNote: '' })])).toThrow(/bare pitch class/);
  });

  it('...but the same label on an Assigned Button is fine, and sounds its Nominal Id', () => {
    expect(normalize([note({ baseNote: 'G7', pitched: false })])()[0]).toMatchObject({
      baseNote: 'G7',
      pitched: false,
      sounding: 72,
    });
    expect(normalize([note({ baseNote: '', pitched: false })])()[0].sounding).toBe(72);
  });

  it('a tritone between label and Nominal Id (two equally near Sounding Pitches)', () => {
    expect(normalize([note({ nominal: 72, baseNote: 'Gb' })])).toThrow(/tritone/);
    expect(normalize([note({ nominal: 72, baseNote: 'F#' })])).toThrow(/tritone/);
  });

  it('two Pitched Buttons that would sound the same pitch', () => {
    // distinct Nominal Ids, one Sounding Pitch: both labels resolve to 72
    expect(normalize([note({ nominal: 72, baseNote: 'C' }), note({ nominal: 73, baseNote: 'C' })])).toThrow(
      /duplicate Sounding Pitches/
    );
    // Two Assigned Buttons cannot collide: their Sounding Pitches are their Nominal Ids, which
    // the check above already keeps distinct — which is exactly why an Assigned Button keeps its
    // Nominal Id in the first place, so alike-sounding buttons stay addressable.
    expect(
      normalize([
        note({ nominal: 72, baseNote: 'C', pitched: false }),
        note({ nominal: 73, baseNote: 'C', pitched: false }),
      ])
    ).not.toThrow();
  });

  it('an Assigned Button landing on a Pitched neighbour’s Sounding Pitch', () => {
    // The cross-kind case, which the pitched-only check used to wave through: distinct Nominal
    // Ids (73 and 72), but the pitched button is tuned DOWN onto 72, so both buttons enter Note
    // Number 72 and only the first of them could ever be addressed (noteIds.numberToButton is
    // first-occurrence-wins). Both orders, since the reverse map's answer depends on it.
    expect(
      normalize([note({ nominal: 73, baseNote: 'C' }), note({ nominal: 72, baseNote: 'C', pitched: false })])
    ).toThrow(/duplicate Sounding Pitches.*72/);
    expect(
      normalize([note({ nominal: 72, baseNote: 'C', pitched: false }), note({ nominal: 73, baseNote: 'C' })])
    ).toThrow(/duplicate Sounding Pitches.*72/);
    // ...and the same pair with the pitched button tuned anywhere else is fine
    expect(
      normalize([note({ nominal: 73, baseNote: 'Db' }), note({ nominal: 72, baseNote: 'C', pitched: false })])
    ).not.toThrow();
  });

  it('the register anchors the lowest Pitched Button by whole octaves, and rejects everything else', () => {
    const withRegister = (notes: NoteMetaJson[], register: string) => () =>
      normalizeNotes('test', notes, {}, register);
    const scale = [note({ nominal: 60 }), note({ nominal: 62, baseNote: 'D' })];
    // the anchor names the lowest button's own class in another octave — every pitched
    // button moves together
    expect(withRegister(scale, 'C2')().map((n) => n.sounding)).toEqual([36, 38]);
    expect(withRegister(scale, 'C6')().map((n) => n.sounding)).toEqual([84, 86]);
    // parseNoteName speaks MIDI's own octave numbering
    expect(parseNoteName('C4')).toBe(60);
    expect(parseNoteName('Db2')).toBe(37);
    expect(parseNoteName('C-1')).toBe(0);
    expect(parseNoteName('H2')).toBe(null);
    // not a note name at all
    expect(withRegister(scale, 'low')).toThrow(/absolute note name/);
    // a class the lowest button does not sound: octave moves belong here, semitone flavor
    // to baseNote
    expect(withRegister(scale, 'D2')).toThrow(/same pitch class/);
    // an instrument of only Assigned Buttons has nothing to anchor
    expect(withRegister([note({ pitched: false, baseNote: '' })], 'C2')).toThrow(/no button is Pitched/);
    // an anchor that walks off the MIDI axis
    expect(withRegister(scale, 'C-2')).toThrow(/outside the MIDI axis/);
    // an Assigned Button RIDES ALONG (ADR-0007 addendum): it has no pitch to place, but its
    // Note Number is an identity, and translating the instrument rigidly is what keeps those
    // identities collision-free — moving only the pitched half is what created the collision
    // this rule exists to prevent (genshin's Ukulele, whose middle row walked onto its own
    // chord row's numbers).
    expect(
      withRegister([note({ nominal: 60 }), note({ nominal: 62, baseNote: '', pitched: false })], 'C2')()
        .map((n) => n.sounding)
    ).toEqual([36, 38]);
    // ...and that is exactly why it cannot collide: the pitched-only rule DID collide here,
    // where the assigned button sits an octave above a scale the register lifts by one
    const collidable = [note({ nominal: 60 }), note({ nominal: 72, baseNote: '', pitched: false })];
    expect(withRegister(collidable, 'C5')().map((n) => n.sounding)).toEqual([72, 84]);
  });
});

describe('declared Instrument Settings (ADR-0017/0018)', () => {
  // Drives the validator buildGameMeta runs, on declarations the shipped data must never hold.
  const authored: NoteMetaJson[] = [
    { nominal: 60, baseNote: 'C', icon: 'do' },
    { nominal: 62, baseNote: 'D', icon: 're' },
  ];
  const notes = normalizeNotes('test', authored, {});
  const variant = (
    options: Record<string, { label: string; files: string[] }> = {
      ah: { label: 'Ah', files: ['C-a.mp3', 'D-a.mp3'] },
      oo: { label: 'Oo', files: ['C-a.mp3', 'D-o.mp3'] },
    },
    fallback = 'ah'
  ): InstrumentMetaJson['settings'] => ({ variant: { kind: 'variant', default: fallback, options } });
  const normalize =
    (settings: InstrumentMetaJson['settings'], name = 'Voice', notesAuthored = authored) =>
    () =>
      normalizeInstrumentSettings('test', name, settings, notesAuthored, notes);

  it('an instrument that declares nothing is left exactly as it was', () => {
    const result = normalize(undefined)();
    expect(result.settings).toBeUndefined();
    expect(result.notes).toBe(notes);
  });

  it('a Variant: options in declared order, notes take the default option’s files', () => {
    const result = normalize(variant(undefined, 'oo'))();
    expect(result.settings).toEqual({
      variant: {
        kind: 'variant',
        default: 'oo',
        options: [
          { id: 'ah', label: 'Ah', files: ['C-a.mp3', 'D-a.mp3'] },
          { id: 'oo', label: 'Oo', files: ['C-a.mp3', 'D-o.mp3'] },
        ],
      },
    });
    expect(result.notes.map((note) => note.file)).toEqual(['C-a.mp3', 'D-o.mp3']);
    // shared Take, same Button: allowed (the user's picks share Takes on purpose)
    expect(result.notes[0].nominal).toBe(60);
  });

  it('rejects an unknown kind, ids that cannot be song data or i18n keys, and empty declarations', () => {
    expect(normalize({ vibrato: { kind: 'vibrato' } } as never)).toThrow(/unknown kind/);
    expect(normalize({ Variant: variant()!.variant })).toThrow(/setting id/);
    expect(normalize(variant({ 'a.h': { label: 'Ah', files: ['1.mp3', '2.mp3'] }, oo: { label: 'Oo', files: ['3.mp3', '4.mp3'] } }))).toThrow(/option id/);
    expect(normalize({})).toThrow(/at least one setting/);
    expect(normalize(variant(), 'Voice.v2')).toThrow(/folder name/);
  });

  it('rejects a Variant that cannot resolve every button to one sample', () => {
    expect(normalize(variant({ ah: { label: 'Ah', files: ['a.mp3', 'b.mp3'] } }))).toThrow(/at least two options/);
    expect(normalize(variant(undefined, 'eh'))).toThrow(/default "eh"/);
    expect(normalize(variant({ ah: { label: 'Ah', files: ['a.mp3'] }, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/one sample per button/);
    expect(normalize(variant({ ah: { label: '', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/label/);
    expect(normalize(variant({ ah: { label: 'Ah', files: ['a.mp3', 'x/b.mp3'] }, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/must match/);
  });

  it('rejects malformed shapes with a message, never a TypeError', () => {
    expect(normalize([] as never)).toThrow(/object keyed by setting id/);
    expect(normalize({ variant: null } as never)).toThrow(/must be an object/);
    expect(normalize({ variant: { kind: 'variant', default: 'ah', options: [] } } as never)).toThrow(/at least two options/);
    expect(normalize(variant({ ah: null, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } } as never))).toThrow(/must be an object/);
  });

  it('refuses ids an object already has, which a lookup would find where the value is missing', () => {
    expect(normalize({ constructor: variant()!.variant })).toThrow(/built-in object member/);
    expect(normalize(variant({ constructor: { label: 'Ah', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/built-in object member/);
  });

  it('refuses a second Variant, labels that cannot tell options apart, and options that change nothing', () => {
    expect(normalize({ variant: variant()!.variant, vowel: variant()!.variant })).toThrow(/at most one Variant/);
    expect(normalize(variant({ ah: { label: '  ', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Oo', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/non-empty text/);
    expect(normalize(variant({ ah: { label: 'Voice', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Voice', files: ['c.mp3', 'd.mp3'] } }))).toThrow(/already used/);
    expect(normalize(variant({ ah: { label: 'Ah', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Oo', files: ['a.mp3', 'b.mp3'] } }))).toThrow(/changes nothing/);
  });

  it('refuses a Variant on an instrument with loop regions (loops are measured per recording)', () => {
    expect(() => normalizeInstrumentSettings('test', 'Voice', variant(), authored, notes, true)).toThrow(/loop regions/);
  });

  it('rejects a Take reused on another Button, and notes that name their own files', () => {
    expect(normalize(variant({ ah: { label: 'Ah', files: ['a.mp3', 'b.mp3'] }, oo: { label: 'Oo', files: ['b.mp3', 'd.mp3'] } }))).toThrow(/belongs to one Button/);
    const withFile: NoteMetaJson[] = [{ ...authored[0], file: 'own.mp3' }, authored[1]];
    expect(normalize(variant(), 'Voice', withFile)).toThrow(/names its own file/);
  });
});

describe('chord-label fallback (design 2026-08-19 §6)', () => {
  it('an Assigned Button renders its authored label verbatim at every Basepoint', () => {
    for (const [index] of PITCHES.entries()) {
      expect(baseNoteText(NOTE_SCALE, 'G7', index, false)).toBe('G7');
      expect(baseNoteText(DO_RE_MI_NOTE_SCALE, 'Dm', index, false)).toBe('Dm');
      // the half a label-based test cannot see: a chord row's bare triads ('C', 'F', 'G') are
      // listed in every table, and respelling THOSE put one row of chords in two keys
      expect(baseNoteText(NOTE_SCALE, 'C', index, false)).toBe('C');
      expect(baseNoteText(DO_RE_MI_NOTE_SCALE, 'F', index, false)).toBe('F');
    }
  });

  it('a Pitched Button still transposes with the Basepoint', () => {
    expect(baseNoteText(NOTE_SCALE, 'C', 0, true)).toBe('C');
    expect(baseNoteText(NOTE_SCALE, 'C', 2, true)).toBe('D');
    expect(baseNoteText(NOTE_SCALE, 'Db', 1, true)).toBe('Ebb');
    expect(baseNoteText(DO_RE_MI_NOTE_SCALE, 'C', 2, true)).toBe('re');
    // '' is a listed spelling with an all-empty row: silent SFX buttons stay blank rather
    // than falling through to the verbatim branch
    expect(baseNoteText(NOTE_SCALE, '', 5, true)).toBe('');
  });

  it('every shipped button either spells a scale row or is an Assigned Button', () => {
    // What the fallback is FOR: only a free label may miss the tables, and only an Assigned
    // Button may carry one. A Pitched Button reaching the verbatim branch would mean a
    // tuned instrument silently stopped transposing.
    for (const [gameId, meta] of Object.entries(gamesMeta)) {
      for (const instrument of Object.values(meta.instruments)) {
        for (const note of instrument.notes) {
          if (note.baseNote in NOTE_SCALE) continue;
          expect(note.pitched, `${gameId}/${instrument.name} "${note.baseNote}"`).toBe(false);
          expect(baseNoteText(NOTE_SCALE, note.baseNote, 7, note.pitched)).toBe(note.baseNote);
        }
      }
    }
  });
});
