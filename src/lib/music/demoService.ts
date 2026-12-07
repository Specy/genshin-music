/**
 * The demo of accounts, sync and the Song Library, for development with no server: the stand-in
 * (./standIn.ts) seeded with authors and a few dozen songs made from this repository's test songs,
 * and a sign-in that fakes the trip to the accounts site and back to `returnTo`. ./start.ts imports
 * it behind import.meta.env.DEV once its flag (`?music-demo`) chose it, and a production build drops
 * that import (checked by searching a build for the demo's strings).
 *
 * It runs on a library of its own: while the demo is chosen, the App's database and sync's records
 * are kept under the demo's name (./demoChoice.ts), apart from the person's, so that nothing done in
 * the demo reaches their songs. What the stand-in holds lasts as long as the page: a reload seeds it
 * again, still signed in if it was, and forgets the songs kept in the demo's Account; signing out
 * then takes those off the demo's library, as a real sign-out takes an Account's songs off a device.
 */
import { on } from 'svelte/events';
import { songService } from '$core/Services/SongService';
import { RecordedSong, type SerializedRecordedSong } from '$core/Songs/RecordedSong';
import { ComposedSong, type SerializedComposedSong } from '$core/Songs/ComposedSong.svelte';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { APP_NAME } from '$core/legacyConfig';
import { PITCHES } from '$core/sharedConfig';
import { game as currentGame } from '$game';
import { encodeSongFile } from '../sync/songFile';
import type { MusicProfile } from '../sync/service';
import {
  GAMES,
  SONG_CATEGORIES,
  type Game,
  type ProfileLink,
  type ProfilePicture,
  type ReviewScore,
} from './contract';
import type { MusicAppService } from './service';
import { musicAppStandIn, type MusicAppStandIn, type StandInListening } from './standIn';

/** Remembers, across the page loads of the faked trip, that the demo is signed in. */
const DEMO_SIGNED_IN = 'music-demo-signed-in';

/**
 * To see what a limit on calls shows: `?music-demo-limit=reviews.put` in the address refuses that
 * call, named as the stand-in names it, for an hour of this page load; the name may be given again.
 */
const DEMO_LIMIT = 'music-demo-limit';

/**
 * To see what a check of texts that gives no answer shows (TEXT_CHECK_UNAVAILABLE, as when its
 * daily allowance is spent): `?music-demo-text-check=off` in the address, for this page load.
 */
const DEMO_TEXT_CHECK = 'music-demo-text-check';

/**
 * The demo's Listening Limits [0042], small so that each refusal can be met in a few listens: three
 * songs a day with no pass, then the pass's four an hour and six a day signed out (three and five
 * for a pass of proof of work, `?music-demo-check=cannot-load`), and eight a day signed in. A page
 * load seeds the demo again, and its counts with it.
 */
export const DEMO_LISTENING: StandInListening = {
  account: { hour: null, day: 8 },
  caller: { hour: 4, day: 6 },
  callerWithWork: { hour: 3, day: 5 },
  callerWithoutPass: { hour: 4, day: 3 },
};

/**
 * `?music-demo-network=moving`: the demo's reader moves to another network address before the
 * second read of a file, as a phone between Wi-Fi and mobile data does, once: to an address that has
 * used up what a read with no pass may open today, so that the pass it holds, given to the old one,
 * is refused (PASS_NEEDED), and the App gets another and reads once more.
 */
const DEMO_NETWORK = 'music-demo-network';

/** The person using the demo. */
export const DEMO_PROFILE: MusicProfile = { id: 'demo-you-0000000001', displayName: 'Demo Player' };

const DAY_MS = 24 * 60 * 60 * 1000;

interface DemoAuthor {
  readonly profile: MusicProfile;
  readonly handle: string;
  readonly name?: string;
  readonly picture?: ProfilePicture;
  readonly description?: string;
  readonly links?: readonly ProfileLink[];
  /** Whether the server's check of the Account's name passed it, so that it shows: some have not yet. */
  readonly nameChecked?: boolean;
}

const AUTHORS: readonly DemoAuthor[] = [
  {
    profile: { id: 'demo-author-0000001', displayName: 'Mira Lune' },
    handle: 'miralune',
    nameChecked: true,
    picture: 'lyre',
    description:
      'I arrange game music for the lyre.\n\n**Favourites**: anything slow and sad.\n\n- Requests welcome\n- One song a week',
    links: [
      { service: 'youtube', name: 'miralune' },
      { service: 'discord', name: 'miralune-music' },
    ],
  },
  {
    profile: { id: 'demo-author-0000002', displayName: '小林 春' },
    handle: 'haru_k',
    nameChecked: true,
    picture: 'flute',
    description: 'ゲーム音楽を中心に。',
    links: [{ service: 'pixiv', name: '1234567' }],
  },
  {
    profile: { id: 'demo-author-0000003', displayName: '王小明' },
    handle: 'xiaoming',
    picture: 'drum',
    links: [{ service: 'bilibili', name: '987654' }],
  },
  {
    profile: { id: 'demo-author-0000004', displayName: null },
    handle: 'kq7wn2xr9a',
  },
  {
    profile: { id: 'demo-author-0000005', displayName: 'Alexandra Konstantinopolskaya' },
    handle: 'alexandra_k',
    name: 'Sasha K.',
    picture: 'moon',
    description: '> Music is the silence between the notes.',
  },
  {
    profile: { id: 'demo-author-0000006', displayName: 'Rafa' },
    handle: 'rafa_toca',
    picture: 'lantern',
  },
];

const TITLES = [
  'Starfall Overture',
  'Moonlit Path',
  'Windward Waltz',
  'Lantern Rite',
  'Morning in the Valley',
  'The Long Road Home',
  'Petals on the River',
  'Song of the Tides',
  'Clockwork Garden',
  'Embers',
  'Above the Clouds',
  'A Quiet Harbour',
  'Firefly Night',
  'Snowbound',
  'Desert Caravan',
  'Old Lighthouse',
  'Rainy Afternoon',
  'Spring Festival',
  'The Last Lantern',
  'Glass Mountains',
  'Little Fox',
  'Northern Lights',
  'Harvest Moon',
  'Paper Boats',
  'Over the Hills',
  'Crimson Leaves',
  'Silver Wind',
  'Dreamers',
  'Sea of Stars',
  'Evening Bells',
  '風の歌',
  '月光小夜曲',
  'Canção do Mar',
  'Pequeña Luz',
];

const ARTISTS = ['Some Artist', 'The Night Orchestra', 'Folk tune', null, 'Unknown', null];

/** The App's game, as the Contract names it. */
function appGame(): Game {
  const found = GAMES.find((known) => known === currentGame.id);
  if (found === undefined) throw new Error(`no music game for ${currentGame.id}`);
  return found;
}

/** The test songs of this repository, read as this App reads an import, without the charts. */
function baseSongs(): RecordedSong[] {
  const files = import.meta.glob('../../../test-songs/*.json', { eager: true, import: 'default' });
  return Object.values(files).flatMap((file) => {
    try {
      const song = songService.parseSong(file);
      if (song instanceof RecordedSong) return [song];
      return song instanceof ComposedSong ? [song.toRecordedSong()] : [];
    } catch {
      return [];
    }
  });
}

/**
 * `base` played `times` over, as a composed song on every third, to vary length and kind. With
 * `spread`, a recorded one gets a second Track on its first one's instrument, a Basepoint higher,
 * that doubles its first two notes there: no one instrument has a key for every note of it then,
 * as the library's "Playable" filter leaves out.
 */
function variant(
  base: RecordedSong,
  times: number,
  composed: boolean,
  title: string,
  spread = false
): SerializedComposedSong | SerializedRecordedSong {
  const song = base.clone();
  const end = Math.max(0, ...base.notes.map((note) => note.time + note.duration)) + 400;
  song.notes = Array.from({ length: times }, (_, round) =>
    base.notes.map((note) => {
      const copy = note.clone();
      copy.time += round * end;
      return copy;
    })
  ).flat();
  song.name = title;
  if (composed) return song.toComposedSong().serialize();
  const first = song.instruments[0];
  if (spread && first !== undefined) {
    const from = PITCHES.indexOf(first.pitch || song.pitch);
    const to = (from + 1) % PITCHES.length;
    song.addInstrument(first.name);
    const added = song.instruments.length - 1;
    song.instruments[added]?.set({ pitch: PITCHES[to] });
    const doubled = base.notes
      .filter((note) => note.trackIndex === 0)
      .slice(0, 2)
      .map((note) => {
        const copy = note.clone();
        copy.id += to - from;
        copy.trackIndex = added;
        return copy;
      });
    song.notes = [...song.notes, ...doubled].sort((a, b) => a.time - b.time);
  }
  return song.serialize();
}

const fileOf = (song: SerializedSong) =>
  new File([encodeSongFile(song)], 'song.json.gz', { type: 'application/gzip' });

const pick = <T>(list: readonly T[], index: number): T => list[index % list.length];

/** The demo's stand-in, seeded, with no browser around it: what the development server's pages read on the server. */
export async function openServerDemo(): Promise<MusicAppService> {
  const standIn = musicAppStandIn({ clock: { now: () => Date.now() }, game: appGame() });
  await seedDemo(standIn, Date.now());
  return standIn.service;
}

/**
 * Seeds the stand-in with the demo's authors and songs, published `now` and before. The stand-in
 * numbers its IDs in order, so every seeding gives the same songs the same IDs: the browser's demo and
 * the one the development server renders its pages from (openServerDemo) name the same songs.
 */
async function seedDemo(standIn: MusicAppStandIn, now: number): Promise<void> {
  for (const author of AUTHORS) {
    standIn.addAuthor(author.profile, author.handle, author);
    if (author.nameChecked === true) standIn.checkAccountName(author.profile.id, true);
  }
  standIn.addAuthor(DEMO_PROFILE, 'demo_player', { picture: 'piano' });
  standIn.checkAccountName(DEMO_PROFILE.id, true);

  const bases = baseSongs();
  const otherApp = APP_NAME === 'Sky' ? 'Genshin' : 'Sky';
  const otherInstrument = otherApp === 'Sky' ? 'Piano' : 'Lyre';
  const listeners = Array.from(
    { length: 12 },
    (_, index) => `demo-listener-${String(index).padStart(6, '0')}`
  );
  const ids: string[] = [];
  for (const [index, title] of TITLES.entries()) {
    // Every fourth song is spread over two Basepoints, where it is recorded.
    const serialized = variant(
      pick(bases, index),
      1 + ((index * 7) % 40),
      index % 3 === 0,
      title,
      index % 4 === 1
    );
    // Every seventh song is the other game's, as the library shows with "All games".
    const song: SerializedSong =
      index % 7 === 6
        ? serialized.type === 'composed'
          ? {
              ...serialized,
              data: { ...serialized.data, appName: otherApp },
              tracks: serialized.tracks.map((track) => ({
                ...track,
                instrument: { ...track.instrument, name: otherInstrument },
              })),
            }
          : serialized.type === 'recorded'
            ? {
                ...serialized,
                data: { ...serialized.data, appName: otherApp },
                tracks: serialized.tracks.map((track) => ({
                  ...track,
                  instrument: { ...track.instrument, name: otherInstrument },
                })),
              }
            : serialized
        : serialized;
    const id = await standIn.addSong({
      author: pick(AUTHORS, index).profile.id,
      file: fileOf(song),
      title,
      artist: pick(ARTISTS, index) ?? undefined,
      description:
        index % 4 === 0 ? `An arrangement of ${title}.\n\nThe second half is harder.` : undefined,
      categories: [pick(SONG_CATEGORIES, index), pick(SONG_CATEGORIES, index * 5 + 2)].filter(
        (category, at, all) => all.indexOf(category) === at
      ),
      remixOf: index % 5 === 4 ? pick(ids, index) : undefined,
      publishedAt: now - ((index * 37) % 60) * DAY_MS - index * 60_000,
    });
    ids.push(id);
    const reviews = (index * 3) % 9;
    for (const [at, listener] of listeners.slice(0, reviews).entries()) {
      const overall = pick<ReviewScore>([5, 4, 5, 3, 4, 2, 5, 1], index + at);
      standIn.addReview(id, listener, {
        overall,
        accuracy: at % 2 === 0 ? pick<ReviewScore>([4, 5, 3], at) : undefined,
        playability: at % 3 === 0 ? pick<ReviewScore>([3, 4, 5], at) : undefined,
      });
    }
    standIn.addDownloads(id, listeners.slice(0, (index * 5) % 12), (index * 41) % 1500);
  }

  // The demo person's own: two in the library, with Downloads on each of their days, Reviews and
  // a Remix made from one, and one the owner hid, which leaves them a notice.
  const own = await standIn.addSong({
    author: DEMO_PROFILE.id,
    title: 'My First Arrangement',
    categories: ['original'],
    file: fileOf(variant(pick(bases, 1), 12, true, 'My First Arrangement')),
    publishedAt: now - 24 * DAY_MS,
  });
  for (const [at, listener] of listeners.slice(0, 7).entries())
    standIn.addReview(own, listener, {
      overall: pick<ReviewScore>([5, 4, 5, 3, 4, 5, 2], at),
      accuracy: at % 2 === 0 ? pick<ReviewScore>([4, 5, 3], at) : undefined,
      playability: at % 3 === 0 ? pick<ReviewScore>([3, 4, 5], at) : undefined,
    });
  for (let day = 24; day >= 0; day--)
    standIn.addDownloads(
      own,
      listeners.slice(day % 12, (day % 12) + (day % 3)),
      Math.round(4 + 3 * Math.sin(day / 3) + (24 - day) / 4),
      now - day * DAY_MS
    );
  await standIn.addSong({
    author: pick(AUTHORS, 0).profile.id,
    title: 'My First Arrangement (lyre)',
    categories: ['original'],
    file: fileOf(variant(pick(bases, 1), 10, false, 'My First Arrangement (lyre)')),
    remixOf: own,
    publishedAt: now - 6 * DAY_MS,
  });
  const second = await standIn.addSong({
    author: DEMO_PROFILE.id,
    title: 'Evening by the Sea',
    categories: ['game'],
    file: fileOf(variant(pick(bases, 3), 4, false, 'Evening by the Sea')),
    publishedAt: now - 2 * DAY_MS,
  });
  standIn.addReview(second, pick(listeners, 1), { overall: 5 });
  standIn.addDownloads(second, [], 3, now - DAY_MS);
  standIn.addDownloads(second, listeners.slice(0, 2), 1, now);
  const hidden = await standIn.addSong({
    author: DEMO_PROFILE.id,
    title: 'Old Tune',
    categories: ['folk'],
    file: fileOf(variant(pick(bases, 2), 6, false, 'Old Tune')),
    publishedAt: now - 10 * DAY_MS,
  });
  standIn.hideSong(hidden, 'misleading');
}

export async function openDemoService(): Promise<MusicAppService> {
  const game = appGame();
  const now = Date.now();
  const standIn = musicAppStandIn({
    clock: { now: () => Date.now() },
    game,
    listening: DEMO_LISTENING,
    authorizeUrl(returnTo) {
      const back = new URL(returnTo);
      back.searchParams.set('signin', 'signed-in');
      return back.href;
    },
  });
  await seedDemo(standIn, now);

  if (window.localStorage.getItem(DEMO_SIGNED_IN) === 'yes') standIn.signInAs(DEMO_PROFILE);
  for (const call of new URL(window.location.href).searchParams.getAll(DEMO_LIMIT))
    standIn.limitCall(call, 60 * 60);
  if (new URL(window.location.href).searchParams.get(DEMO_TEXT_CHECK) === 'off')
    standIn.setTextCheck(false);
  // With no connection the demo answers nothing, as the service would: the pages say they are offline.
  const followConnection = () => standIn.setOffline(!window.navigator.onLine);
  on(window, 'online', followConnection);
  on(window, 'offline', followConnection);
  followConnection();
  const moving = new URL(window.location.href).searchParams.get(DEMO_NETWORK) === 'moving';
  let fileReads = 0;
  return {
    ...standIn.service,
    public: {
      ...standIn.service.public,
      songs: {
        ...standIn.service.public.songs,
        async file(input) {
          fileReads += 1;
          if (moving && fileReads === 2) standIn.changeNetwork({ withoutPassUsed: true });
          return standIn.service.public.songs.file(input);
        },
      },
    },
    signIn: {
      ...standIn.service.signIn,
      async start(input) {
        const answer = await standIn.service.signIn.start(input);
        // The trip comes back at once: the next page load finds the demo signed in.
        if (answer.ok) window.localStorage.setItem(DEMO_SIGNED_IN, 'yes');
        return answer;
      },
      async end() {
        window.localStorage.removeItem(DEMO_SIGNED_IN);
        return standIn.service.signIn.end();
      },
    },
  };
}
