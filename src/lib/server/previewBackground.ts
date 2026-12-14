/**
 * Draws the background every link preview's picture is laid over (./previewImage.ts): the reading
 * pages' own, the glow of the accent at the top and the four Starsong tiles, each in the colour the
 * page gives it and all faded toward the corner as BannerArt.svelte fades them.
 *
 * It is drawn beforehand, by scripts/previewImages.js, into
 * src/lib/assets/images/preview/card-background.png, and never by the Worker: its tiles are long
 * curves, which cost about 300 ms of CPU to draw in a Worker instance that has drawn nothing yet
 * (the plan, docs/superpowers/plans/2026-12-14-link-preview-images.md). A card drawn over the
 * picture is, byte for byte, the card drawn over the tiles. Draw it again when the tiles, the
 * default theme's colours or the fade change, and raise CARD_DESIGN ($lib/music/library/previewCard.ts).
 */
import linesTile from '$lib/assets/images/background/tile-starsong-lines.svg?raw';
import notesAccentTile from '$lib/assets/images/background/tile-starsong-notes-accent.svg?raw';
import notesIconTile from '$lib/assets/images/background/tile-starsong-notes-icon.svg?raw';
import notesTextTile from '$lib/assets/images/background/tile-starsong-notes-text.svg?raw';
import { faded, PREVIEW_COLOURS, PREVIEW_HEIGHT, PREVIEW_WIDTH } from './previewLook';

/** Each tile, the colour the pages draw it in (ReadingBackground.svelte), and how strongly (BannerArt.svelte). */
const TILES = [
  { name: 'lines', svg: linesTile, colour: PREVIEW_COLOURS.text, opacity: 0.55 },
  { name: 'notes-icon', svg: notesIconTile, colour: PREVIEW_COLOURS.icon, opacity: 0.7 },
  { name: 'notes-accent', svg: notesAccentTile, colour: PREVIEW_COLOURS.accent, opacity: 0.7 },
  { name: 'notes-text', svg: notesTextTile, colour: PREVIEW_COLOURS.text, opacity: 0.7 },
] as const;

/** The background as a PNG, 1200 by 630. */
export async function drawPreviewBackground(): Promise<Uint8Array> {
  const { render } = await import('takumi-js');
  const { container } = await import('takumi-js/helpers');
  const full = {
    position: 'absolute',
    top: 0,
    left: 0,
    width: PREVIEW_WIDTH,
    height: PREVIEW_HEIGHT,
  };
  // A tile is a mask in the App, black on nothing: here it is drawn in its colour.
  const images = TILES.map(({ name, svg, colour }) => ({
    src: `tile-${name}`,
    data: new TextEncoder().encode(svg.replaceAll('#000', colour)),
  }));
  const tree = container({
    style: {
      position: 'relative',
      display: 'flex',
      width: '100%',
      height: '100%',
      backgroundColor: PREVIEW_COLOURS.background,
    },
    children: [
      container({
        style: {
          ...full,
          backgroundImage: `radial-gradient(90% 80% at 50% -20%, ${faded(PREVIEW_COLOURS.accent, 0.2)}, transparent 70%)`,
        },
      }),
      container({
        style: {
          ...full,
          maskImage: 'radial-gradient(120% 110% at 100% 0%, #000 25%, transparent 72%)',
        },
        children: TILES.map(({ name, opacity }) =>
          container({
            style: {
              ...full,
              opacity,
              backgroundImage: `url(tile-${name})`,
              backgroundRepeat: 'repeat',
              backgroundSize: '1600px 1200px',
              // BannerArt.svelte's corner offset, in pixels.
              backgroundPosition: '307px -520px',
            },
          })
        ),
      }),
    ],
  });
  return render(tree, { width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, format: 'png', images });
}
