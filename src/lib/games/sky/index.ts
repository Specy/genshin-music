// Sky GameDefinition — assembled from this folder's data by defineGame (ADR-0003).
// See games/genshin/index.ts for the folder layout; only the Shape registry
// (shapes.ts) and the glyph components below are code. Runtime values are pinned
// by test/configSurface.test.ts (config-surface-v2 + equivalence vs the frozen v1).
import { GAME_IDENTITY } from './identity';
import { defineGame } from '../defineGame';
import type { InstrumentIconModule } from '../types';
import { shapes } from './shapes';
import CrGlyph from './glyphs/cr.svelte';
import DmGlyph from './glyphs/dm.svelte';
import DmcrGlyph from './glyphs/dmcr.svelte';

// Globbed inside this game's own entry so each build bundles only its active game's icons.
const instrumentIcons = import.meta.glob('./instruments/*/icon.svg', {
  query: '?icon',
  eager: true,
}) as Record<string, InstrumentIconModule>;

// Full identity passed so defineGame asserts game.json ↔ identity.ts agreement
// (see genshin/index.ts).
export const game = defineGame(GAME_IDENTITY, {
  shapes,
  instrumentIcons,
  svgGlyphs: {
    cr: CrGlyph,
    dm: DmGlyph,
    dmcr: DmcrGlyph,
  },
});
