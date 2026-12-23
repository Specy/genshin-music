/**
 * One's own Published Songs with their figures (the owner's choice 12; the interface study, 3.2 and
 * 3.9), apart from the account page's card and the page /account/published that show them: reading
 * them for the session signed in, what each state shows, the totals for all of them, and what the
 * chart of Downloads by day draws and says. A person's figures are theirs alone: nothing of them is
 * kept on the device, each reading belongs to the session it was started in, and with no answer
 * from the service the page says so (the rule of ./kept.ts: offline as the browser says, or the
 * service not answering). Loaded only while the music switch is on and someone is signed in.
 *
 * The card and the page share one reading for a minute (FIGURES_SHARED_MS), in this tab's memory
 * alone: going from one to the other, or back, does not ask the music service's Worker again while
 * the person's Published Songs did not change.
 */
import { accountStore } from '$stores/AccountStore.svelte';
import type { DayDownloads, ReviewSpread, SongFigures } from '../contract';
import { messageOf, musicText } from '../messages';
import type { MusicAppService } from '../service';
import { music } from '../switch.svelte';
import { t } from '$i18n/binding.svelte';

/** What a reading of one's figures shows. */
export type FiguresShown =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly songs: readonly SongFigures[] }
  /** No answer, and the browser says it is offline. */
  | { readonly kind: 'offline' }
  /** No answer while online, a limit or a refusal: `text` says which. */
  | { readonly kind: 'failed'; readonly text: string }
  /**
   * The service says nobody is signed in, or refuses the Account: nothing of the figures is shown,
   * and the person goes where a signed-out person goes, the account page.
   */
  | { readonly kind: 'signed-out' };

/** The Account signed in now: null while nobody is. */
export function signedInAccount(): string | null {
  return accountStore.state.kind === 'signed-in' ? accountStore.state.profile.id : null;
}

/**
 * Reads the person's figures as the page shows them: `online` is whether the browser says there is
 * a connection, which tells being offline from the service not answering.
 */
export async function readOwnFigures(
  service: MusicAppService,
  online: () => boolean
): Promise<FiguresShown> {
  let got: Awaited<ReturnType<MusicAppService['library']['figures']>>;
  try {
    got = await service.library.figures();
  } catch (error) {
    console.error('library: the figures were not read', error);
    got = { ok: false, error: { code: 'NO_ANSWER' } };
  }
  if (got.ok) return { kind: 'ready', songs: got.value.songs };
  if (got.error.code === 'SIGNED_OUT' || got.error.code === 'ACCOUNT_REFUSED')
    return { kind: 'signed-out' };
  if (got.error.code === 'NO_ANSWER' && !online()) return { kind: 'offline' };
  if (got.error.code === 'NO_ANSWER') return { kind: 'failed', text: t('library:no_answer') };
  return { kind: 'failed', text: musicText(messageOf(got.error) ?? { key: 'no_answer' }) };
}

/** How long a reading of the figures serves a card or page that opens after it, in its session. */
export const FIGURES_SHARED_MS = 60_000;

/**
 * The newest reading of the figures that answered, for a card or page that opens after it: from one
 * service, in one session, while the Published Songs had changed `changes` times (changesOf).
 */
let shared: {
  readonly service: MusicAppService;
  readonly session: number;
  readonly changes: number;
  readonly at: number;
  readonly songs: readonly SongFigures[];
} | null = null;

/** Where a reading stands: how many times the Published Songs had changed, and whether it opens. */
export interface FiguresAsk {
  readonly changes: number;
  /**
   * The component opens, or opens again in another session: a reading of the same Published Songs
   * shared less than FIGURES_SHARED_MS ago is shown, with no read. Never on "Try again".
   */
  readonly opening: boolean;
}

/**
 * The figures of the person signed in, read for each component that shows them. The Contract's
 * answer does not name whose figures they are, so each reading belongs to the session it was
 * started in (music.session, which goes up whenever who is signed in changes, heard from any tab):
 * an answer is taken only while the component is there, for the newest reading, in that session;
 * and what is shown goes at once when the session changes.
 */
export class OwnFigures {
  /** What the last reading taken shows, and in which session. */
  #shown = $state.raw<{ readonly session: number; readonly shown: FiguresShown } | null>(null);
  #request = 0;
  #alive = true;
  readonly #online: () => boolean;

  constructor(online: () => boolean) {
    this.#online = online;
  }

  /** What to show now: loading until a reading was taken in this session. */
  get shown(): FiguresShown {
    const shown = this.#shown;
    return shown !== null && shown.session === music.session ? shown.shown : { kind: 'loading' };
  }

  /**
   * Reads the figures of the person signed in. `quiet` keeps what is shown until the answer comes,
   * as after a change of their Published Songs; otherwise the reading shows as loading. An answer
   * that nobody is signed in, or that the Account is refused, has the account store ask again who
   * is, so that the App goes where a signed-out person goes.
   */
  async read(
    service: MusicAppService,
    quiet = false,
    ask: FiguresAsk | null = null
  ): Promise<void> {
    const session = music.session;
    if (signedInAccount() === null) return;
    const request = ++this.#request;
    const reading = shared;
    if (
      ask !== null &&
      ask.opening &&
      reading !== null &&
      reading.service === service &&
      reading.session === session &&
      reading.changes === ask.changes &&
      Date.now() - reading.at >= 0 &&
      Date.now() - reading.at < FIGURES_SHARED_MS
    ) {
      this.#shown = { session, shown: { kind: 'ready', songs: reading.songs } };
      return;
    }
    if (!quiet || this.#shown?.session !== session)
      this.#shown = { session, shown: { kind: 'loading' } };
    const shown = await readOwnFigures(service, this.#online);
    if (shown.kind === 'ready' && ask !== null && music.session === session)
      shared = { service, session, changes: ask.changes, at: Date.now(), songs: shown.songs };
    if (!this.#alive || request !== this.#request || music.session !== session) return;
    this.#shown = { session, shown };
    if (shown.kind === 'signed-out') void accountStore.refresh();
  }

  /** The song `id` left the library under this Account: it leaves what is shown at once. */
  remove(id: string): void {
    if (shared !== null && shared.session === music.session)
      shared = { ...shared, songs: shared.songs.filter((song) => song.id !== id) };
    const now = this.#shown;
    if (now === null || now.shown.kind !== 'ready' || now.session !== music.session) return;
    this.#shown = {
      session: now.session,
      shown: { kind: 'ready', songs: now.shown.songs.filter((song) => song.id !== id) },
    };
  }

  /** The component is gone: no answer is taken any more. */
  stop(): void {
    this.#alive = false;
    this.#request += 1;
  }
}

/** All of a song's Downloads, with and without a sign-in. */
export function downloadsOf(song: Pick<SongFigures, 'downloads'>): number {
  return song.downloads.signedIn + song.downloads.signedOut;
}

export interface FiguresTotals {
  readonly songs: number;
  readonly downloads: number;
  readonly signedIn: number;
  readonly signedOut: number;
  readonly reviews: number;
  readonly remixes: number;
}

/** The totals of all the person's Published Songs, the hidden ones too. */
export function totalsOf(songs: readonly SongFigures[]): FiguresTotals {
  let signedIn = 0;
  let signedOut = 0;
  let reviews = 0;
  let remixes = 0;
  for (const song of songs) {
    signedIn += song.downloads.signedIn;
    signedOut += song.downloads.signedOut;
    reviews += song.reviews.count;
    remixes += song.remixes;
  }
  return {
    songs: songs.length,
    downloads: signedIn + signedOut,
    signedIn,
    signedOut,
    reviews,
    remixes,
  };
}

/** The Downloads of a song's days in all: what its chart counts, apart from those before its days. */
export function daysTotalOf(days: readonly DayDownloads[]): number {
  let total = 0;
  for (const one of days) total += one.signedIn + one.signedOut;
  return total;
}

/**
 * The days of all the songs as one, the oldest first: each day's Downloads added up across them, for
 * the chart of every song together. Every song is read on the same days; a day only some give is
 * still counted.
 */
export function combinedDays(
  songs: readonly Pick<SongFigures, 'downloadsByDay'>[]
): DayDownloads[] {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read here, never shown
  const days = new Map<string, { signedIn: number; signedOut: number }>();
  for (const song of songs)
    for (const one of song.downloadsByDay) {
      const held = days.get(one.day) ?? { signedIn: 0, signedOut: 0 };
      days.set(one.day, {
        signedIn: held.signedIn + one.signedIn,
        signedOut: held.signedOut + one.signedOut,
      });
    }
  return [...days]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, counts]) => ({ day, ...counts }));
}

/**
 * The average of every song's Reviews together, each song weighing as many Reviews as it has: null
 * while no song has an average.
 */
export function averageOf(songs: readonly Pick<SongFigures, 'reviews'>[]): number | null {
  let sum = 0;
  let count = 0;
  for (const song of songs) {
    if (song.reviews.overall === null || song.reviews.count === 0) continue;
    sum += song.reviews.overall * song.reviews.count;
    count += song.reviews.count;
  }
  return count === 0 ? null : sum / count;
}

/** The orders the page can list the songs in: as the service gives them, newest first, or by a figure. */
export const FIGURES_ORDERS = ['newest', 'downloads', 'rating'] as const;
export type FiguresOrder = (typeof FIGURES_ORDERS)[number];

/**
 * The songs in `order`: `newest` as given; `downloads` the most Downloads in all first; `rating` the
 * best average first, then the most Reviews, a song with no average last. Songs that tie keep the
 * order they were given in.
 */
export function orderedSongs<T extends Pick<SongFigures, 'downloads' | 'reviews'>>(
  songs: readonly T[],
  order: FiguresOrder
): readonly T[] {
  if (order === 'newest') return songs;
  const by =
    order === 'downloads'
      ? (a: T, b: T) => downloadsOf(b) - downloadsOf(a)
      : (a: T, b: T) =>
          (b.reviews.overall ?? -1) - (a.reviews.overall ?? -1) ||
          b.reviews.count - a.reviews.count;
  return [...songs].sort(by);
}

/** A day of the figures, `YYYY-MM-DD` in UTC, as the language writes a short date, such as "Nov 20"; the day as given for one that is not a day. */
export function dayWords(day: string, locale: string): string {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (found === null) return day;
  const time = Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3]));
  if (Number.isNaN(time)) return day;
  // Kept on one line: a line that breaks inside a date ("2 / дек.") reads as two things.
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
    .format(time)
    .replace(/ /g, '\u00a0');
}

/** A day as the chart and its table read it: its date, and its Downloads in all and split. */
export interface ChartDay {
  readonly day: string;
  readonly signedIn: number;
  readonly signedOut: number;
  readonly total: number;
}

export interface DownloadsChart {
  readonly days: readonly ChartDay[];
  readonly total: number;
  /** The most Downloads of one day, and the last day that had them; null when no day had any. */
  readonly most: { readonly day: string; readonly total: number } | null;
}

/** What the chart of a song's Downloads by day draws and says, the oldest day first. */
export function chartOf(byDay: readonly DayDownloads[]): DownloadsChart {
  const days = byDay.map((one) => ({
    day: one.day,
    signedIn: one.signedIn,
    signedOut: one.signedOut,
    total: one.signedIn + one.signedOut,
  }));
  let most: DownloadsChart['most'] = null;
  let total = 0;
  for (const one of days) {
    total += one.total;
    if (one.total > 0 && (most === null || one.total >= most.total))
      most = { day: one.day, total: one.total };
  }
  return { days, total, most };
}

/** A bar of the chart, in the chart's own pixels: its left edge, width, top and height. */
export interface ChartBar {
  readonly x: number;
  readonly width: number;
  readonly y: number;
  readonly height: number;
}

/**
 * Where each day's bar is drawn in a chart `width` by `height` pixels: the days side by side with a
 * gap between them, each bar as tall as its share of the most, from the baseline at the bottom. A
 * day with no Downloads has no height.
 */
export function barsOf(
  days: readonly Pick<ChartDay, 'total'>[],
  width: number,
  height: number,
  gap = 2
): ChartBar[] {
  if (days.length === 0 || width <= 0 || height <= 0) return [];
  const most = Math.max(1, ...days.map((one) => one.total));
  const step = width / days.length;
  const barWidth = Math.max(1, step - gap);
  return days.map((one, index) => {
    const barHeight = (one.total / most) * height;
    return {
      x: index * step + (step - barWidth) / 2,
      width: barWidth,
      y: height - barHeight,
      height: barHeight,
    };
  });
}

/** The SVG path of a bar with its top corners rounded by up to `radius`, anchored to the baseline. */
export function barPath(bar: ChartBar, radius = 4): string {
  const r = Math.min(radius, bar.width / 2, bar.height);
  const right = bar.x + bar.width;
  const bottom = bar.y + bar.height;
  return [
    `M${bar.x},${bottom}`,
    `V${bar.y + r}`,
    `Q${bar.x},${bar.y} ${bar.x + r},${bar.y}`,
    `H${right - r}`,
    `Q${right},${bar.y} ${right},${bar.y + r}`,
    `V${bottom}`,
    'Z',
  ].join(' ');
}

/** The spread of the overall scores from five stars down to one, each as a share of the most given. */
export function spreadBars(
  spread: ReviewSpread
): { readonly stars: number; readonly given: number; readonly share: number }[] {
  const most = Math.max(1, ...spread);
  return [5, 4, 3, 2, 1].map((stars) => {
    const given = spread[stars - 1] ?? 0;
    return { stars, given, share: given / most };
  });
}
