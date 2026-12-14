/**
 * What is being listened to (the interface study, 3.6): one song at a time in the whole App, played
 * through its own instruments on a page with no keyboard (src/lib/music/listen/playback.ts). The
 * Listen buttons and the mini player read it and call it; the Song Library's parts load it only
 * while the music switch is on (src/lib/music/switch.svelte.ts). The Sheet Visualizer loads it
 * always, for the songs the App holds itself (ListenRequest.local), which need no switch.
 *
 * One at a time: a listen stops the one before it, and pauses the Player's song if one is playing;
 * the Player starting a song stops the listen, as the switch turning off does. Leaving the page stops
 * it, unless a mini player shows it and the next page is one that shows a mini player too (the Song
 * Library's and the account's): then it goes on from page to page. A song's own page is the
 * exception: going to another song's page stops it, as that page offers its own song to listen to.
 * The pages that play, which keep whether they play to themselves, are never reached with a listen
 * still going.
 */
import { untrack } from 'svelte';
import type { TransportTimer } from '$lib/audio/ComposerTransport';
import { appListenAudio } from '$lib/music/listen/appAudio';
import {
  listenableSong,
  ListenPlayback,
  planListen,
  WHOLE_SONG,
  type ListenAudio,
  type ListenShape,
} from '$lib/music/listen/playback';
import { music } from '$lib/music/switch.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { playerStore } from '$stores/PlayerStore.svelte';
import { t } from '$i18n/binding.svelte';
import { SaidRefusal } from '$lib/music/library/saidRefusal';
import { tellKeptAcrossPages } from '$lib/keptAcrossPages';

export type ListenPhase = 'loading' | 'playing' | 'paused';

/** A song a button offers to listen to. */
export interface ListenRequest {
  /** Names the song: every button given the same key shows, and controls, the same listen. */
  readonly key: string;
  readonly name: string;
  /** Who made it, as the page shows them; null shows no one. */
  readonly author: string | null;
  /** The song as the App holds one, serialized, of this App's game or of the other game. */
  readonly song: () => Promise<unknown>;
  /**
   * How long the page that offers it says the song is, in seconds (a Published Song's length, as
   * the library shows it): the mini player's time says this, while its bar runs on to the end of
   * the last notes' sound. Left out, the time is that of the sound.
   */
  readonly lengthS?: number;
  /**
   * The address of the song's own page, as an AppLink is given one ("/library/song/<id>/<slug>"): the mini
   * player's title links to it wherever the listen goes on. Left out where the song has none.
   */
  readonly page?: string;
  /**
   * A song the App itself holds, as the Sheet Visualizer's (the person's own, or one they opened):
   * nothing of the Song Library is needed to play it, so it plays, and goes on playing, with the
   * music switch off too. Left out, a listen needs the switch on.
   */
  readonly local?: boolean;
  /**
   * How the page wants it played (ListenShape): how fast, which part, and whether that part loops,
   * read when the listen starts; the page tells a change while it goes on with `reshape`. Left
   * out, the whole song plays once at its own pace.
   */
  readonly shape?: () => ListenShape;
}

export interface Listening {
  readonly key: string;
  readonly name: string;
  readonly author: string | null;
  readonly phase: ListenPhase;
  /** Where it is, in seconds. */
  readonly positionS: number;
  /** How long it lasts, in seconds, to the end of its sound; 0 while it loads. */
  readonly durationS: number;
  /** How long the page said it is (ListenRequest.lengthS); null when it said nothing. */
  readonly lengthS: number | null;
  /** The address of the song's own page (ListenRequest.page); null when it has none. */
  readonly page: string | null;
}

/** A navigation away from the page, as a Listen button or a mini player sees it begin. */
export interface Leaving {
  /** The SvelteKit route id of the page it goes to; null when it leaves the App. */
  readonly to: string | null;
  /** Settles when the next page is shown, or rejects when the navigation does not happen. */
  readonly arrived: Promise<unknown>;
  /** The id of the Published Song whose page it goes to; null or left out for any other page. */
  readonly songId?: string | null;
}

/** The Song Library's page of one song, by SvelteKit route id. */
const SONG_PAGE = '/[library=library]/song/[id]/[[slug]]';

/** What a navigation that begins (beforeNavigate's) says of where it leaves the page for. */
export function leavingOf(navigation: {
  readonly to: {
    readonly route: { readonly id: string | null };
    readonly params: Record<string, string> | null;
  } | null;
  readonly complete: Promise<unknown>;
}): Leaving {
  const to = navigation.to;
  return {
    to: to?.route.id ?? null,
    arrived: navigation.complete,
    songId: to !== null && to.route.id === SONG_PAGE ? (to.params?.id ?? null) : null,
  };
}

/** Whether the listen `key` (listenKeyOf's "library:<id>:<version>") is of the Published Song `id`. */
function isListenOf(key: string, id: string): boolean {
  return key.startsWith(`library:${id}:`);
}

export interface ListenStoreInputs {
  readonly audio: () => ListenAudio;
  /** The transport's wake timer; the Player's own when left out. */
  readonly timer?: TransportTimer;
  /** Calls `handler` every `ms`, until the answer is called. */
  readonly every: (handler: () => void, ms: number) => () => void;
  /** Calls `handler` once, after `ms`, unless the answer is called first. */
  readonly after: (handler: () => void, ms: number) => () => void;
}

const BROWSER: ListenStoreInputs = {
  audio: appListenAudio,
  every(handler, ms) {
    const id = window.setInterval(handler, ms);
    return () => window.clearInterval(id);
  },
  after(handler, ms) {
    const id = window.setTimeout(handler, ms);
    return () => window.clearTimeout(id);
  },
};

/** How often the mini player's time and bar move: four times a second reads as smooth. */
const TICK_MS = 250;
/**
 * How long a listen a mini player carried off a page waits, once the next page is shown, for that
 * page's mini player, which a page may load only once it is shown (MusicOnly), before it stops.
 */
const CARRY_MS = 1500;

/**
 * The pages that show a mini player, by SvelteKit route id, each with the pages under it: the Song
 * Library's and the account's. A listen goes on only to one of these; on the way to any other page
 * it stops as the navigation begins, so that no page that plays can start while it still sounds.
 */
const MINI_PLAYER_PAGES = ['/[library=library]', '/[account=account]'];

export function showsMiniPlayer(route: string | null): boolean {
  return (
    route !== null &&
    MINI_PLAYER_PAGES.some((page) => route === page || route.startsWith(page + '/'))
  );
}

/** A listen carried from page to page, until the next page's mini player takes it. */
interface Carry {
  /** Calls off its wait for the next mini player, once the navigation is done and it waits. */
  cancel: () => void;
}

export class ListenStore {
  current: Listening | null = $state.raw(null);
  private readonly inputs: ListenStoreInputs;
  private audio: ListenAudio | null = null;
  private playback: ListenPlayback | null = null;
  /** Counts the listens and stops: a load that sees a later one gives up. */
  private run = 0;
  /** Counts the presses of play and pause: a resume that sees a later one gives up. */
  private asks = 0;
  /** Whether the listen is of a song the App holds (ListenRequest.local): the switch is not asked. */
  private local = false;
  /** How the listen plays (ListenRequest.shape), kept while its song loads. */
  private shape: ListenShape = WHOLE_SONG;
  /** The control the listen was started from, which takes the focus back when it is closed. */
  private startedFrom: HTMLElement | null = null;
  private stopTicking: (() => void) | null = null;
  private stopWatching: (() => void) | null = null;
  /** The mini players mounted, and the Listen buttons mounted for each song. */
  private minis = 0;
  /** The listen left a page in a mini player, and the next page's has not come yet. */
  private carry: Carry | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- counts, never shown
  private readonly buttons = new Map<string, number>();

  constructor(inputs: ListenStoreInputs = BROWSER) {
    this.inputs = inputs;
  }

  /**
   * Plays `request`'s song from the start of the part its shape plays (from `atS` seconds into the
   * song, kept inside that part, when given), after stopping whatever listen was playing. `from` is
   * the control pressed, which takes the focus back when the mini player is closed.
   */
  async listen(
    request: ListenRequest,
    from: HTMLElement | null = null,
    atS?: number
  ): Promise<void> {
    const local = request.local === true;
    if (!music.on && !local) return;
    // The instruments are kept: what the next song shares with this one is not loaded again.
    this.halt();
    this.local = local;
    this.shape = request.shape?.() ?? WHOLE_SONG;
    const run = this.run;
    const wanted = () => run === this.run;
    this.startedFrom = from;
    const audio = (this.audio ??= this.inputs.audio());
    // Asked now, inside the press: a browser lets audio start only from one. Its answer is taken
    // at once, so that a refusal that comes while the song is fetched is not left unheard.
    const started = audio.start().then(
      () => true,
      (error: unknown) => {
        console.error('listen: the audio did not start', error);
        return false;
      }
    );
    this.pauseOthers();
    this.current = {
      key: request.key,
      name: request.name,
      author: request.author,
      phase: 'loading',
      positionS: 0,
      durationS: 0,
      lengthS: request.lengthS ?? null,
      page: request.page ?? null,
    };
    this.watch();
    const pill = t('logs:loading_instruments');
    logger.showPill(pill, { spinner: true });
    try {
      const song = listenableSong(await request.song());
      if (!wanted()) return;
      if (song === null) return this.fail(t('listen:cannot_play'));
      const plan = planListen(song);
      if (plan.events.length === 0) return this.fail(t('listen:nothing_to_play'));
      const loaded = await audio.load(plan.tracks, wanted);
      if (!wanted()) return;
      // The Player goes on with what loaded too: a missing sample is a silent note.
      if (!loaded) logger.error(t('toast:instrument_not_loaded'));
      const running = await started;
      if (!wanted()) return;
      this.playback = new ListenPlayback(
        plan,
        audio,
        () => this.finished(run),
        this.inputs.timer,
        this.shape
      );
      if (atS !== undefined) this.playback.seek(atS);
      // Audio the browser refused leaves the song ready at its start, paused: play is a new press,
      // which the browser may let start it.
      if (running) this.play();
      else this.show('paused');
    } catch (error) {
      if (!wanted()) return;
      // Refused by the Listening Limit, which its question has said: nothing more here.
      if (error instanceof SaidRefusal) {
        this.stop();
        return;
      }
      console.error('listen: the song did not play', error);
      this.fail(t('listen:cannot_play'));
    } finally {
      // Left to a newer listen still loading, which says the same.
      if (this.current?.phase !== 'loading' && logger.pillState.text === pill) logger.hidePill();
    }
  }

  /** What a Listen button does: listens, or pauses and resumes the song it is already playing. */
  toggle(request: ListenRequest, from: HTMLElement | null = null): void {
    const current = this.current;
    if (current === null || current.key !== request.key) void this.listen(request, from);
    else if (current.phase === 'playing') this.pause();
    else if (current.phase === 'paused') void this.resume();
  }

  pause(): void {
    if (this.playback === null || this.current?.phase !== 'playing') return;
    this.asks += 1;
    this.playback.pause();
    this.show('paused');
    this.tick(false);
  }

  /**
   * Plays on from where it is paused, once the audio runs: the clock it is read off stands still
   * until then. It stays paused when the audio is refused, or when another press came meanwhile.
   */
  async resume(): Promise<void> {
    if (this.playback === null || this.audio === null || this.current?.phase !== 'paused') return;
    const ask = ++this.asks;
    const run = this.run;
    const running = await this.audio.start().then(
      () => true,
      (error: unknown) => {
        console.error('listen: the audio did not start', error);
        return false;
      }
    );
    if (!running || ask !== this.asks || run !== this.run) return;
    if (this.current?.phase !== 'paused') return;
    this.pauseOthers();
    this.play();
  }

  /**
   * Where the listen is at this moment, in seconds, read off the audio clock: `current.positionS`
   * moves only as often as the mini player's time does, too seldom for a sheet that follows it.
   */
  positionNow(): number {
    return this.playback?.position() ?? this.current?.positionS ?? 0;
  }

  /** How fast the listen goes, the song's own pace being 1: a sheet that follows it times its wakes by it. */
  speedNow(): number {
    return this.playback?.speed ?? this.shape.speed;
  }

  /** Moves to `seconds` into the song, playing on from there if it was playing. */
  seek(seconds: number): void {
    if (this.playback === null || this.current === null) return;
    if (!this.playback.seek(seconds)) return this.finished(this.run);
    this.show(this.current.phase);
  }

  /**
   * Plays the listen of `key` as `shape` says from now on, from where it is (from the part's start
   * when the part no longer holds where it is); nothing for another song's.
   */
  reshape(key: string, shape: ListenShape): void {
    if (this.current?.key !== key) return;
    this.shape = shape;
    if (this.playback === null) return;
    if (!this.playback.reshape(shape)) return this.finished(this.run);
    this.show(this.current.phase);
  }

  /**
   * Plays `request`'s song again from the start of the part it plays: its listen, or a new one when
   * another song's is going or none is.
   */
  restart(request: ListenRequest, from: HTMLElement | null = null): void {
    this.goTo(request, request.shape?.().fromS ?? 0, from);
  }

  /**
   * Plays `request`'s song from `seconds` into it (kept inside the part it plays): its listen moved
   * there and played, or a new one begun there.
   */
  goTo(request: ListenRequest, seconds: number, from: HTMLElement | null = null): void {
    const current = this.current;
    if (current === null || current.key !== request.key || current.phase === 'loading') {
      void this.listen(request, from, seconds);
      return;
    }
    this.seek(seconds);
    if (this.current?.phase === 'paused') void this.resume();
  }

  /** Stops the listen and lets its instruments go. */
  stop(): void {
    this.halt();
    this.audio?.release();
  }

  /**
   * What the mini player's cross does: stops the listen, and answers the control it was started
   * from, for the focus to go back to while it is still on the page.
   */
  close(): HTMLElement | null {
    const from = this.startedFrom;
    this.stop();
    return from;
  }

  private halt(): void {
    this.run += 1;
    this.asks += 1;
    this.startedFrom = null;
    this.carry?.cancel();
    this.carry = null;
    this.playback?.stop();
    this.playback = null;
    this.shape = WHOLE_SONG;
    this.tick(false);
    this.stopWatching?.();
    this.stopWatching = null;
    this.current = null;
  }

  /** A mini player is mounted: while one is, a listen goes on from page to page. */
  holdMini(): () => void {
    this.minis += 1;
    this.carry?.cancel();
    this.carry = null;
    return () => {
      this.minis -= 1;
      this.inputs.after(() => this.settle(), 0);
    };
  }

  /** A Listen button for the song `key` is mounted: the listen stops once none shows it. */
  holdButton(key: string): () => void {
    this.buttons.set(key, (this.buttons.get(key) ?? 0) + 1);
    return () => {
      const left = (this.buttons.get(key) ?? 1) - 1;
      if (left > 0) this.buttons.set(key, left);
      else this.buttons.delete(key);
      this.inputs.after(() => this.settle(), 0);
    };
  }

  /**
   * The person is leaving the page: the listen stops at once, unless a mini player is what plays it
   * and the next page shows one too. Then it waits for that page's mini player, from the moment
   * the page is shown; each hand-over waits on its own, and a later one calls off the one before.
   */
  leavePage(leaving: Leaving): void {
    if (this.current === null) return;
    if (this.minis === 0 || !showsMiniPlayer(leaving.to)) return this.stop();
    // Another song's page: the listen does not follow the person there, over the song they open.
    if (leaving.songId != null && !isListenOf(this.current.key, leaving.songId)) return this.stop();
    const carry: Carry = { cancel: () => {} };
    this.carry?.cancel();
    this.carry = carry;
    leaving.arrived.then(
      () => {
        if (this.carry !== carry) return;
        carry.cancel = this.inputs.after(() => {
          if (this.carry !== carry) return;
          this.carry = null;
          this.settle();
        }, CARRY_MS);
      },
      () => {
        // The navigation did not happen: the page and its mini player are where they were.
        if (this.carry !== carry) return;
        this.carry = null;
        this.settle();
      }
    );
  }

  /**
   * Stops a listen nothing shows any more: no mini player, and no button of its song, once the
   * page it was carried to had its time to show its own mini player.
   */
  private settle(): void {
    const current = this.current;
    if (current === null || this.carry !== null) return;
    if (this.minis > 0 || (this.buttons.get(current.key) ?? 0) > 0) return;
    this.stop();
  }

  private play(): void {
    if (this.playback === null) return;
    if (!this.playback.play()) return this.finished(this.run);
    this.show('playing');
    this.tick(true);
  }

  private tick(on: boolean): void {
    if (!on) {
      this.stopTicking?.();
      this.stopTicking = null;
    } else {
      this.stopTicking ??= this.inputs.every(() => this.show('playing'), TICK_MS);
    }
  }

  private show(phase: ListenPhase): void {
    if (this.current === null || this.playback === null) return;
    this.current = {
      ...this.current,
      phase,
      positionS: this.playback.position(),
      durationS: this.playback.durationS,
    };
  }

  /**
   * The end of the song, or of the part it plays: it waits there, paused, with its instruments kept,
   * and play starts it again from the start (ListenPlayback.play).
   */
  private finished(run: number): void {
    if (run !== this.run || this.current === null) return;
    this.playback?.finish();
    this.tick(false);
    this.current = { ...this.current, phase: 'paused', positionS: this.playback?.position() ?? 0 };
  }

  private fail(message: string): void {
    logger.error(message);
    this.stop();
  }

  /**
   * Pauses the Player's song, as its own pause button does. The Composer and the other pages keep
   * whether they play to themselves, so they cannot be asked.
   */
  private pauseOthers(): void {
    if (playerPlays()) playerStore.setPaused(true);
  }

  /** Stops the listen when the Player starts a song, or when the switch turns off. */
  private watch(): void {
    if (this.stopWatching !== null || this.audio === null) return;
    const stopTeardown = this.audio.onTeardown(() => this.pause());
    const stopEffects = $effect.root(() => {
      $effect(() => {
        const othersPlay = playerPlays();
        if ((!music.on && !this.local) || othersPlay) untrack(() => this.stop());
      });
    });
    this.stopWatching = () => {
      stopTeardown();
      stopEffects();
    };
  }
}

/** Whether the Player is playing a song: practice waits for the person and plays nothing itself. */
function playerPlays(): boolean {
  const { eventType, paused } = playerStore.state;
  // A new run of the same mode is a new start, even with nothing else changed.
  void playerStore.state.key;
  return (eventType === 'play' || eventType === 'approaching') && !paused;
}

export const listenStore = new ListenStore();
// A listen goes on across pages: a newer version of the App waits to load until it ends
// (src/lib/newVersion.ts).
tellKeptAcrossPages(() => listenStore.current !== null);
