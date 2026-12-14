// Draws the pictures of link previews (src/lib/server/previewImage.ts) into a folder, to look at
// them: sample cards of a Published Song, an author and a Share Link, for each game. They are the
// pictures the Worker answers, byte for byte, since Takumi draws the same in Node.
//
//   node ./scripts/previewImages.js <folder>                 # the samples, both games
//   node ./scripts/previewImages.js <folder> --background    # first draw the background again
//
// --background writes src/lib/assets/images/preview/card-background.png, which every picture is
// laid over (src/lib/server/previewBackground.ts): run it when the Starsong tiles, the default
// theme's colours or the fade change, and raise CARD_DESIGN (src/lib/music/library/previewCard.ts).
//
// The drawing is TypeScript with the App's aliases and Svelte components, so it is loaded through
// Vite, as the development server loads it. Each game is drawn by a run of its own (PUBLIC_GAME
// decides `$game` when Vite starts).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKGROUND = path.join(ROOT, 'src/lib/assets/images/preview/card-background.png');
const GAMES = ['sky', 'genshin'];

const args = process.argv.slice(2);
const folder = args.find((arg) => !arg.startsWith('--'));
const game = args.find((arg) => arg.startsWith('--game='))?.slice('--game='.length);
if (folder === undefined) {
  console.error('Usage: node ./scripts/previewImages.js <folder> [--background]');
  process.exit(1);
}

const ana = { name: 'Mira Lune', handle: 'mira_lune', picture: 'lyre' };
const song = (change) => ({
  kind: 'song',
  title: 'Starfall Overture',
  artist: 'Stardew Valley',
  author: ana,
  instruments: ['Piano', 'Harp'],
  moreInstruments: 2,
  lengthS: 154,
  complexity: 2,
  ...change,
});
const LONG =
  'The Extremely Long Title Of A Song That Somebody Typed Without Any Mercy For The People Who Have To Lay It Out On A Card, Part Two';

/** A shared song's facts, which its picture is given beside its card. */
const FACTS = { instruments: ['Piano', 'Harp'], moreInstruments: 2, lengthS: 154, complexity: 2 };

/** [file name, card, a shared song's facts]: each thing a card can hold, at its shortest and its longest. */
const SAMPLES = [
  ['song-latin', song({})],
  [
    'song-no-artist-one-instrument',
    song({ artist: null, instruments: ['Flute'], moreInstruments: 0, complexity: 1, lengthS: 8 }),
  ],
  [
    'song-long',
    song({
      title: LONG,
      artist:
        'An Artist With A Rather Long Name As Well, And Friends, And Their Friends, And An Orchestra Besides',
      author: {
        name: 'A Person Whose Display Name Goes On And On',
        handle: 'a_handle_of_thirty_characters_',
        picture: 'compass',
      },
      instruments: ['Winter-Piano', 'Contrabass'],
      moreInstruments: 12,
      lengthS: 5999,
      complexity: 5,
    }),
  ],
  [
    'song-hidden-profile',
    song({ author: { name: null, handle: 'xiaoming', picture: null }, complexity: 3 }),
  ],
  [
    'song-no-picture',
    song({ author: { name: 'sasha k.', handle: 'sasha', picture: null }, complexity: 4 }),
  ],
  [
    'song-chinese',
    song({
      title: '月光小夜曲 千本樱 起风了',
      artist: '周杰伦',
      author: { name: '小林 春', handle: 'xiaoming', picture: 'moon' },
      complexity: 5,
    }),
  ],
  [
    'song-japanese',
    song({
      title: '千本桜 feat. 初音ミク ピアノアレンジ',
      artist: '黒うさP',
      author: { name: 'さくら', handle: 'sakura', picture: 'bird' },
      complexity: 4,
    }),
  ],
  [
    'song-korean',
    song({
      title: '봄날 피아노 편곡',
      artist: '방탄소년단',
      author: { name: '하늘', handle: 'haneul', picture: 'cloud' },
      complexity: 1,
    }),
  ],
  [
    'song-arabic',
    song({
      title: 'أغنية القمر الجميلة Moonlight',
      artist: 'فيروز',
      author: { name: 'ليلى', handle: 'layla', picture: null },
      complexity: 3,
    }),
  ],
  [
    'song-cyrillic',
    song({
      title: 'Лунная соната для лиры',
      artist: 'Людвиг ван Бетховен',
      author: { name: 'Саша', handle: 'sasha_k', picture: 'star' },
      complexity: 4,
    }),
  ],
  [
    'song-vietnamese',
    song({
      title: 'Nơi này có anh',
      artist: 'Sơn Tùng M-TP',
      author: { name: 'Thảo', handle: 'thao', picture: 'lantern' },
      complexity: 2,
    }),
  ],
  [
    'song-emoji',
    song({
      title: 'Summer Night 🌙✨ Lantern Song 🏮',
      artist: null,
      author: { name: 'Sasha K. 🎹', handle: 'sasha', picture: 'piano' },
      complexity: 3,
    }),
  ],
  [
    'author',
    {
      kind: 'author',
      author: ana,
      description:
        'Arrangements of game music for the lyre and the piano, mostly slow ones. New songs most weekends.',
    },
  ],
  [
    'author-no-description',
    {
      kind: 'author',
      author: { name: '小林 春', handle: 'xiaoming', picture: 'moon' },
      description: '',
    },
  ],
  [
    'author-hidden-profile',
    {
      kind: 'author',
      author: { name: null, handle: 'a_handle_of_thirty_characters_', picture: null },
      description: '',
    },
  ],
  [
    'author-long',
    {
      kind: 'author',
      author: {
        name: 'A Person Whose Display Name Goes On And On And Does Not Stop Where A Name Would',
        handle: 'a_handle_of_thirty_characters_',
        picture: 'boat',
      },
      description:
        `${'A description that keeps going, sentence after sentence, to see where the picture cuts it. '.repeat(3)}`.trim(),
    },
  ],
  ['share', { kind: 'share', title: 'Paper Boats', handle: 'mira_lune', version: 3 }, FACTS],
  [
    'share-long',
    { kind: 'share', title: LONG, handle: 'a_handle_of_thirty_characters_', version: 3 },
    {
      instruments: ['Winter-Piano', 'Contrabass'],
      moreInstruments: 12,
      lengthS: 5999,
      complexity: 5,
    },
  ],
  ['share-no-title', { kind: 'share', title: null, handle: 'mira_lune', version: 3 }, FACTS],
  ['share-nobody', { kind: 'share', title: 'Paper Boats', handle: null, version: 3 }, FACTS],
  // A file that was not read, or is no song the App shares: the picture names no facts.
  [
    'share-no-facts',
    { kind: 'share', title: 'Paper Boats', handle: 'mira_lune', version: 3 },
    null,
  ],
  ['share-nothing', { kind: 'share', title: null, handle: null, version: 3 }, null],
];

/** A static file of the App by the address Vite gives it on the development server. */
function readStatic(address) {
  const clean = decodeURIComponent(address.split('?')[0]);
  const file = clean.startsWith('/@fs/') ? clean.slice('/@fs'.length) : path.join(ROOT, clean);
  const bytes = fs.readFileSync(file);
  return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

async function drawGame() {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  try {
    if (args.includes('--background')) {
      const { drawPreviewBackground } = await vite.ssrLoadModule(
        '/src/lib/server/previewBackground.ts'
      );
      fs.mkdirSync(path.dirname(BACKGROUND), { recursive: true });
      fs.writeFileSync(BACKGROUND, await drawPreviewBackground());
      console.log(`The background is drawn: ${path.relative(ROOT, BACKGROUND)}`);
      return;
    }
    const { drawPreview } = await vite.ssrLoadModule('/src/lib/server/previewImage.ts');
    const out = path.join(folder, game);
    fs.mkdirSync(out, { recursive: true });
    for (const [name, card, shareFacts] of SAMPLES) {
      const started = performance.now();
      const { bytes, whole } = await drawPreview(card, readStatic, { shareFacts });
      fs.writeFileSync(path.join(out, `${name}.jpg`), bytes);
      const note = whole ? '' : '  (something from outside did not come: not a picture to keep)';
      console.log(
        `${game}/${name}.jpg  ${Math.round(bytes.length / 1024)} KB  ${Math.round(performance.now() - started)} ms${note}`
      );
    }
  } finally {
    await vite.close();
  }
}

if (game !== undefined) {
  await drawGame();
} else {
  const self = fileURLToPath(import.meta.url);
  const once = (id, extra, stdio) =>
    execFileSync(process.execPath, [self, folder, `--game=${id}`, ...extra], {
      stdio,
      env: { ...process.env, PUBLIC_GAME: id },
    });
  // A first run for a game, with nothing of Vite's kept yet (node_modules/.vite), can fail: Vite
  // bundles the dependencies it finds while the drawing loads, then bundles them again, and a
  // Svelte component rendered across the two copies of Svelte's server code throws. What it kept
  // makes the second run whole, so a failed run is tried once more, and its own errors shown then.
  const run = (id, extra) => {
    try {
      once(id, extra, ['inherit', 'inherit', 'ignore']);
    } catch {
      once(id, extra, 'inherit');
    }
  };
  // The background is the same for every game: one run draws it.
  if (args.includes('--background')) run(GAMES[0], ['--background']);
  for (const id of GAMES) run(id, []);
}
