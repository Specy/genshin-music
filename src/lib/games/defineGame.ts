// Tier-2 assembler (ADR-0003): gamesMeta (JSON, all games) + the game's CODE parts
// (Shape registry, glyph components) -> the full runtime GameDefinition.
// games/<id>/index.ts is a thin call site; everything data-derived happens here.
//
// Throws on cross-domain invariants the registry can't check (they need the code
// side): unknown Shape ids, notes exceeding a Shape's capacity, icons without a
// glyph component, and a Shape whose note→position assignment isn't a real placement
// for that instrument. Module-eval throws fail dev instantly and prod at prerender.
import type {
  GameDefinition,
  GameIdentity,
  GlyphComponent,
  InstrumentIcon,
  InstrumentIconModule,
  NoteImage,
  ShapeDefinition,
  ShapeId,
} from './types';
import { assertShapeAssignment, shapeNoteOf } from './shapes/assignment';
import { gamesMeta } from './registry';

const ICON_PATH_PREFIX = './instruments/';

export function defineGame(
  identity: GameIdentity,
  code: {
    shapes: Readonly<Record<ShapeId, ShapeDefinition>>;
    svgGlyphs: Readonly<Partial<Record<NoteImage, GlyphComponent>>>;
    /** Per-game `import.meta.glob('./instruments/*\/icon.svg', { query: '?icon', eager: true })`. */
    instrumentIcons?: Readonly<Record<string, InstrumentIconModule>>;
  }
): GameDefinition {
  const meta = gamesMeta[identity.id];
  if (!meta) throw new Error(`[defineGame] no game folder for id "${identity.id}"`);
  const { gameJson, instruments } = meta;
  const id = identity.id;

  // identity.ts (the DOM-free module the service worker imports) and game.json (what
  // everything else reads through this definition) MUST agree — storageId names the
  // IndexedDB database, every storage key prefix, serialized song appName AND the
  // service worker's cache namespace; drift between the two sources would present as
  // total local-data loss to existing users (Codex review M2).
  if (gameJson.id !== identity.id || gameJson.storageId !== identity.storageId) {
    throw new Error(
      `[defineGame] ${id}: game.json identity {${gameJson.id}, ${gameJson.storageId}} ` +
        `!= identity.ts {${identity.id}, ${identity.storageId}}`
    );
  }

  for (const shape of Object.values(code.shapes)) {
    for (const [mode, labels] of Object.entries(shape.labels)) {
      if (labels.length !== shape.capacity) {
        throw new Error(
          `[defineGame] ${id}: shape "${shape.id}" ${mode} labels have ${labels.length} entries, capacity is ${shape.capacity}`
        );
      }
    }
  }

  for (const instrument of Object.values(instruments)) {
    const context = `[defineGame] ${id}/${instrument.name}`;
    const shape = code.shapes[instrument.shape];
    if (!shape) throw new Error(`${context}: unknown shape "${instrument.shape}"`);
    if (instrument.notes.length > shape.capacity) {
      throw new Error(
        `${context}: ${instrument.notes.length} notes exceed shape "${shape.id}" capacity ${shape.capacity}`
      );
    }
    for (const [index, note] of instrument.notes.entries()) {
      if (!code.svgGlyphs[note.icon]) {
        throw new Error(`${context}: note ${index} icon "${note.icon}" has no glyph component`);
      }
    }
    // The Shape decides where these notes sit (ADR-0005 §2) and the engine reads Label Sets
    // at those slots, so a broken assignment would silently mislabel or hide buttons at
    // runtime. Checked with the same helper the engine and the arrangement use.
    assertShapeAssignment(shape, instrument.notes.map(shapeNoteOf), context);
  }
  if (!code.svgGlyphs[gameJson.notes.defaultIcon]) {
    throw new Error(`[defineGame] ${id}: defaultIcon "${gameJson.notes.defaultIcon}" has no glyph`);
  }

  const icons: Record<string, InstrumentIcon> = {};
  for (const [path, mod] of Object.entries(code.instrumentIcons ?? {})) {
    if (!path.startsWith(ICON_PATH_PREFIX)) continue;
    const name = path.slice(ICON_PATH_PREFIX.length).split('/')[0];
    if (name in instruments) icons[name] = { icon: mod.default, ink: mod.ink };
  }

  return {
    id: gameJson.id,
    storageId: gameJson.storageId,
    display: gameJson.display,
    meta: gameJson.meta,
    notes: {
      ...gameJson.notes,
      svgGlyphs: code.svgGlyphs,
    },
    shapes: code.shapes,
    instruments: {
      list: gameJson.instruments.list,
      data: instruments,
      icons,
      defaultVolume: gameJson.instruments.defaultVolume,
    },
    midi: {
      bounds: gameJson.midi.bounds,
      presets: gameJson.midi.presets,
    },
    composer: gameJson.composer,
    themes: gameJson.themes,
    settings: gameJson.settings,
    features: gameJson.features,
    i18n: {
      // APP_NAME is always the display name — derived, never authored (schema.ts).
      interpolation: { APP_NAME: gameJson.display.name },
      updateMessage: gameJson.i18n.updateMessage,
      overrides: gameJson.i18n.overrides,
    },
  };
}
