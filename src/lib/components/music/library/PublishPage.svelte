<svelte:options css="injected" />

<script lang="ts">
  /**
   * Publishing one of the person's songs in the Song Library, first or again (the interface study,
   * 3.9, 3.14 and 3.16; the addition A15; the owner's choices 8, 12 and 13), in one narrow column:
   * the way back and the title, with the line that a copy goes in the library and the song stays
   * theirs; panel 1, the song (opened with none, the person's songs the library takes, to pick
   * one; picked, what is worked out from it, under the banner's art, and "Change song"); panel 2,
   * the title, original artist, description and categories; the credit of the song it was edited
   * from; and the bar that stays in sight with Cancel and Publish (HANDOFF.md, 8.4). The App checks
   * lengths before sending; each refusal of the service goes under its field, which keeps what was
   * typed and takes the focus, or above the bar when it is about the song. Signed out, the button
   * signs in and what was typed comes back after. Loaded only while the music switch is on
   * (MusicOnly, in src/routes/[library=library]/publish).
   */
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { browser, building } from '$app/env';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { game } from '$game';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconGlobe from '~icons/fa6-solid/globe';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconArrowUpRightFromSquare from '~icons/fa6-solid/arrow-up-right-from-square';
  import IconSearch from '~icons/lucide/search';
  import IconClock from '~icons/lucide/clock';
  import IconMusic from '~icons/lucide/music';
  import IconUpload from '~icons/fa6-solid/upload';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import IconChange from '~icons/lucide/arrow-left-right';
  import AppButton from '../../inputs/AppButton.svelte';
  import FilePicker from '../../inputs/FilePicker.svelte';
  import AppLink from '../../AppLink.svelte';
  import Chip from '../../inputs/Chip.svelte';
  import BannerArt from '../../theme/BannerArt.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import PlayableMark from './PlayableMark.svelte';
  import FactPill from './FactPill.svelte';
  import PageHeader from './PageHeader.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import StickyActionBar from './StickyActionBar.svelte';
  import LibraryFooter from './LibraryFooter.svelte';
  import { authorName } from './LibrarySongRow.svelte';
  import { songPageOf, songRoute } from '$lib/music/library/addresses';
  import { fileService } from '$core/Services/FileService';
  import { songService } from '$core/Services/SongService';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import { readLibraryReceipt, readSongLibrary, sourceOf } from '$core/Songs/songLibrary';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';
  import { logger } from '$stores/LoggerStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { registerLeaveHandler } from '$stores/navigationGuard.svelte';
  import {
    SONG_CATEGORIES,
    SONG_CATEGORIES_MAX,
    PUBLISHED_DESCRIPTION_MAX,
    type LibrarySong,
    type MusicError,
    type OwnPublishedSong,
    type PublishedFacts,
  } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { ACCOUNTS_SITE, signIn } from '$lib/music/account';
  import { APP_NAMES, musicText } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { guarded, mustPickFirst, pickFirst } from '$lib/music/songGuard';
  import { errorText } from '$lib/music/library/songActions';
  import { songTime } from '$lib/music/listen/time';
  import {
    againForm,
    firstForm,
    formProblems,
    limitOf,
    problemText,
    publishable,
    openPublishPage,
    publishFileOf,
    publishedBySong,
    readPublishedSongs,
    readPublishAs,
    readPublishSong,
    refusalPlace,
    rememberPublished,
    sameForm,
    signInToPublish,
    takeKeptForm,
    textOf,
    toggledCategory,
    type PublishField,
    type PublishForm,
    type PublishProblem,
    type RefusalPlace,
  } from '$lib/music/library/publish.svelte';
  import { shownRights } from '$lib/music/library/rightsWording';
  import { workedOutFacts } from '$lib/music/library/publishFacts';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import ListenButton from '../ListenButton.svelte';
  import SongSheet from './SongSheet.svelte';
  import { miniPlayerParts } from '../miniPlayerParts.svelte';
  import { publishedSongsChanged } from '$lib/music/library/publishedChanges.svelte';
  import { downloadsBySong, readOwnDownloads } from '$lib/music/library/ownDownloads.svelte';
  import { askUnedited, uneditedDownload } from '$lib/music/library/unedited.svelte';
  import { LEGAL_COPYRIGHT, LEGAL_MUSIC_TERMS } from '$lib/legal';
  import TextCheckReview from '$cmp/music/TextCheckReview.svelte';
  import { language, t, tInstrument } from '$i18n/binding.svelte';
  import { emit, eventWord } from '$lib/telemetry';

  /** The song a credit names, as the library shows it; null when it could not be read. */
  interface Credit {
    readonly id: string;
    readonly song: LibrarySong | null;
  }

  type Shown =
    | { readonly kind: 'loading' }
    /** Opened with no song: the person picks one of theirs. */
    | { readonly kind: 'pick' }
    /** Not among the person's songs on this device. */
    | { readonly kind: 'missing' }
    /** A chart, or a song of a kind the library does not take. */
    | { readonly kind: 'chart' }
    /** Publishing again, signed out: the text in the library is read once signed in. */
    | { readonly kind: 'again-signed-out'; readonly song: SerializedSong }
    /** Publishing again, and the Published Song is gone: taken down, or not this Account's. */
    | { readonly kind: 'gone'; readonly song: SerializedSong }
    /**
     * Publishing again a Published Song the person chose (its "⋯" on their figures), and their song
     * no longer remembers that one: `now` is the one it remembers, or null for none.
     */
    | { readonly kind: 'not-that'; readonly song: SerializedSong; readonly now: string | null }
    | { readonly kind: 'failed'; readonly error: MusicError }
    | {
        readonly kind: 'form';
        readonly song: SerializedSong;
        readonly facts: PublishedFacts | null;
        /** The song as its sheet is drawn from it (sheetOf); null when it could not be read so. */
        readonly sheet: ComposedSong | RecordedSong | null;
        /** The Published Song it replaces, when publishing again. */
        readonly published: OwnPublishedSong | null;
        readonly credit: Credit | null;
        readonly missingOriginal: boolean;
        /** What the form starts from, which leaving with changes asks about. */
        readonly start: PublishForm;
        /** What was typed before this read: kept through a sign-in, or a read again. */
        readonly typed: PublishForm | null;
      };

  const id = $props.id();
  const appGame = musicGameOf(game.id) ?? 'genshin';

  /** True in the browser (and jsdom tests), false while SSR/prerendering. */
  const inBrowser = browser || (!building && typeof window !== 'undefined');
  /** The person's own song the address names (never read during SSR/prerender). */
  const songId = $derived(inBrowser ? readPublishSong(page.url.searchParams) : null);
  /** The Published Song the person chose to publish again, which their song must still remember. */
  const chosen = $derived(inBrowser ? readPublishAs(page.url.searchParams) : null);
  /** The person's songs on this device the library takes (no chart). */
  const ownSongs = $derived(
    songsStore.songs.flatMap((song) =>
      song.id !== null && publishable(song.type)
        ? [{ id: song.id, name: song.name, type: song.type }]
        : []
    )
  );
  /**
   * Set once it is known which of the person's songs the library already has, so the list does
   * not show them and then take them away.
   */
  let inLibraryKnown = $state(false);
  /** While prerendering or waiting for the initial song list/service, show the skeleton inside the picker only. */
  const pickerLoading = $derived(
    !inBrowser ||
      !music.on ||
      (!songsStore.loaded && songsStore.songs.length === 0) ||
      (ownSongs.length > 0 && !inLibraryKnown)
  );
  const account = $derived(
    accountStore.state.kind === 'signed-out' ? null : accountStore.state.profile.id
  );
  /**
   * Chosen in the state of a Published Song that is gone: the song is published as a new one. It
   * holds for the song and the Account it was chosen for, and for no other.
   */
  let asNew = $state.raw<{ readonly songId: string; readonly account: string | null } | null>(null);
  const publishAsNew = $derived(
    asNew !== null && asNew.songId === songId && asNew.account === account
  );
  /** Raised to read again: "Try again". */
  let reads = $state(0);
  let requests = 0;
  /** The number of the newest read: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void songId;
    void account;
    void publishAsNew;
    void chosen;
    void reads;
    void music.service;
    void music.ready;
    return ++requests;
  });
  let rightsConfirmed: boolean = $derived.by(() => {
    void request;
    return false;
  });
  /** Publish was pressed before the rights were confirmed: the box is marked until it is ticked. */
  let rightsAsked: boolean = $derived.by(() => {
    void request;
    return false;
  });
  let rightsInput = $state<HTMLInputElement | null>(null);
  let rightsPanel = $state<HTMLElement | null>(null);
  let answer = $state.raw<{ readonly request: number; readonly shown: Shown } | null>(null);
  /** The song just clicked in the picker: keeps the picker mounted until `prepare` settles so
   *  selecting a song transitions straight into the form without flashing the page skeleton. */
  let pickingSongId = $state<string | null>(null);
  const picking = $derived(
    pickingSongId !== null &&
      (songId === null || songId === pickingSongId) &&
      (answer === null || answer.request !== request)
  );
  const shown: Shown = $derived(
    songId === null || picking
      ? { kind: 'pick' }
      : answer !== null && answer.request === request
        ? answer.shown
        : { kind: 'loading' }
  );
  /**
   * The form kept through a sign-in, taken once as the page opens at that sign-in's return, and put
   * back only into the first form the page shows, when it is of that song; dropped otherwise.
   */
  let kept: { readonly songId: string; readonly form: PublishForm } | null = null;
  let keptTaken = false;
  /**
   * What is typed in the form shown, with the song and the Published Song it is for: a read again of
   * the same (the sign-in read, say) keeps it, and a read of any other never takes it.
   */
  let typed: {
    readonly songId: string;
    readonly published: string | null;
    /** What the form started from; null to start from the read's own (publishing again). */
    readonly start: PublishForm | null;
    readonly form: PublishForm;
  } | null = null;

  let missingOriginal = $derived(shown.kind === 'form' && shown.missingOriginal);
  const start = $derived(shown.kind === 'form' ? shown.start : null);
  let form = $derived<PublishForm | null>(
    shown.kind === 'form' ? (shown.typed ?? shown.start) : null
  );
  /** Publishing again: send the song as it is now, or the text alone (A15). */
  let useSongNow = $state(true);
  /** What the service refused the fields for when last sent, until each field changes. */
  let problems = $state.raw<readonly PublishProblem[]>([]);
  /**
   * A refusal about the song or the person, shown above Publish, or about the credit; and the song
   * the library already shows with these notes, with whether the person's song now remembers it.
   */
  let refused = $state.raw<
    | Extract<RefusalPlace, { at: 'song' | 'credit' }>
    | (Extract<RefusalPlace, { at: 'already' }> & { readonly remembered: boolean })
    | null
  >(null);
  let sending = $state(false);
  /** Set once published: the page is left, and nothing typed is lost. */
  let done = $state(false);
  /** Set while the browser leaves to sign in: what was typed is kept for its return. */
  let leavingToSignIn = false;
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);

  let titleInput = $state<HTMLInputElement | null>(null);
  let artistInput = $state<HTMLInputElement | null>(null);
  let descriptionArea = $state<HTMLTextAreaElement | null>(null);
  let creditLine = $state<HTMLDivElement | null>(null);
  let creditRefusal = $state<HTMLDivElement | null>(null);
  let songMessage = $state<HTMLDivElement | null>(null);
  let switchInput = $state<HTMLInputElement | null>(null);
  let pageElement = $state<HTMLDivElement | null>(null);

  const numbers = $derived(new Intl.NumberFormat(language()));
  const dirty = $derived(start !== null && form !== null && !done && !sameForm(start, form));
  const again = $derived(shown.kind === 'form' && shown.published !== null);
  /** The facts the library will show: of the song as it is now, or as it is published. */
  const facts = $derived.by<PublishedFacts | null>(() => {
    if (shown.kind !== 'form') return null;
    if (shown.published !== null && !useSongNow) return shown.published.facts;
    return shown.facts;
  });
  const descriptionLength = $derived(form === null ? 0 : form.description.trim().length);
  /**
   * What the form would be refused for as it is now, known before anything is sent: each shows
   * under its field as it is typed, and Publish cannot be pressed while there is any.
   */
  const found = $derived(form === null ? [] : formProblems(form));

  let alive = true;
  onMount(() => {
    if (inBrowser && !songsStore.loaded) void songsStore.sync();
    return () => {
      alive = false;
    };
  });

  $effect(() => {
    if (music.on) untrack(() => setPageVisited('publish'));
  });

  // What was typed is not lost without a word: leaving for another page asks first, as the profile
  // editor does; leaving to sign in from the form keeps it instead.
  $effect(() => {
    if (!dirty) return;
    return registerLeaveHandler(async (target) => {
      if (leavingToSignIn && target === ACCOUNTS_SITE) return true;
      return (await asyncConfirm(t('publish:leave_unsaved'), true, { safe: true })) === true;
    });
  });

  // The song, and the Published Song it replaces, read again with each new request.
  $effect(() => {
    const asked = {
      request,
      songId: untrack(() => songId),
      account: untrack(() => account),
      asNew: untrack(() => publishAsNew),
      chosen: untrack(() => chosen),
      service: untrack(() => music.service),
      ready: untrack(() => music.ready),
    };
    untrack(() => void read(asked));
  });

  async function read(asked: {
    request: number;
    songId: string | null;
    account: string | null;
    asNew: boolean;
    chosen: string | null;
    service: typeof music.service;
    ready: boolean;
  }) {
    if (asked.service === null || !asked.ready || asked.songId === null) return;
    const service = asked.service;
    const forSong = asked.songId;
    if (!keptTaken) {
      keptTaken = true;
      const form = takeKeptForm(forSong, accountStore.takeMarkedReturn);
      kept = form === null ? null : { songId: forSong, form };
    }
    let next: Shown;
    try {
      next = await prepare(service, forSong, asked.account, asked.asNew, asked.chosen);
    } catch (error) {
      console.error('library: the song to publish was not read', error);
      next = { kind: 'failed', error: { code: 'NO_ANSWER' } };
    }
    if (!alive || asked.request !== request) return;
    // The form kept through a sign-in goes back into this read's form when it is of that song,
    // and is dropped otherwise. Read again for the same song and the same Published Song (the
    // sign-in ended, say), the form keeps what was typed.
    const fromSignIn = kept;
    kept = null;
    if (next.kind === 'form') {
      const published = next.published?.id ?? null;
      if (fromSignIn !== null && fromSignIn.songId === forSong)
        next = { ...next, typed: fromSignIn.form };
      else if (typed !== null && typed.songId === forSong && typed.published === published)
        next = { ...next, start: typed.start ?? next.start, typed: typed.form };
      typed = {
        songId: forSong,
        published,
        start: next.start,
        form: next.typed ?? next.start,
      };
    }
    answer = { request: asked.request, shown: next };
    if (pickingSongId === forSong) pickingSongId = null;
    problems = [];
    refused = null;
    useSongNow = true;
  }

  async function prepare(
    service: NonNullable<typeof music.service>,
    forSong: string,
    signedIn: string | null,
    publishAsNew: boolean,
    chosen: string | null
  ): Promise<Shown> {
    const song = await songService.getSongById(forSong);
    if (song === null) return { kind: 'missing' };
    if (!publishable(song.type)) return { kind: 'chart' };
    const facts = workedOutFacts(song);
    const sheet = sheetOf(song);
    const remembered = readSongLibrary(song.library);
    const from = sourceOf(remembered)?.id ?? null;
    // A Download that remembers no Published Song of its own, chosen to be published again as the
    // Published Song it came from (from that song's "⋯", or its page): the person's own song back,
    // from before a Download of one's own remembered being published as it, once the service says
    // that song is theirs and of the App's own game, the only one a new file can be published again
    // for (one converted from the other game publishes as a new song crediting it). Opened from the
    // Download's own row, it is a first publishing crediting it, as ever. Signed out, it is taken as
    // theirs, and read again once signed in.
    const fromChosen =
      !publishAsNew && remembered?.publishedAs === undefined && from !== null && from === chosen;
    let ownSource: OwnPublishedSong | null = null;
    if (fromChosen && signedIn !== null) {
      const got = await service.library.getOwn({ id: from });
      if (got.ok) ownSource = got.value.facts.game === appGame ? got.value : null;
      else if (got.error.code !== 'PUBLISHED_SONG_NOT_FOUND')
        return { kind: 'failed', error: got.error };
    }
    // Read here, after the guard in front of the change was answered: the person's song may
    // remember another Published Song since they chose, or none.
    const now =
      remembered?.publishedAs?.id ??
      ownSource?.id ??
      (fromChosen && signedIn === null ? from : null);
    if (!publishAsNew && chosen !== null && now !== chosen) return { kind: 'not-that', song, now };
    const publishedAs = publishAsNew ? null : now;
    if (publishedAs === null) {
      const credit = from === null ? null : await creditOf(service, from);
      // A credit to a song no longer in the library would be refused (REMIX_NOT_FOUND): none.
      const start = firstForm(song, credit === null ? null : credit.id);
      return {
        kind: 'form',
        song,
        facts,
        sheet,
        published: null,
        credit,
        missingOriginal: from !== null && credit === null,
        start,
        typed: null,
      };
    }
    if (signedIn === null) return { kind: 'again-signed-out', song };
    let published = ownSource;
    if (published === null) {
      const got = await service.library.getOwn({ id: publishedAs });
      if (!got.ok) {
        if (got.error.code === 'PUBLISHED_SONG_NOT_FOUND') return { kind: 'gone', song };
        return { kind: 'failed', error: got.error };
      }
      published = got.value;
    }
    const credit = published.remixOf === null ? null : await creditOf(service, published.remixOf);
    return {
      kind: 'form',
      song,
      facts,
      sheet,
      published,
      credit,
      missingOriginal: published.remixOf !== null && credit === null,
      start: againForm(published),
      typed: null,
    };
  }

  /**
   * The song as the Sheet Visualizer reads it, for the sheet the form shows: read from a copy, so
   * that what is sent stays as it was saved. Null when it cannot be read so, and then no sheet shows.
   */
  function sheetOf(song: SerializedSong): ComposedSong | RecordedSong | null {
    try {
      const read = songService.parseSong(structuredClone(song));
      return read.type === 'vsrg' ? null : (read as ComposedSong | RecordedSong);
    } catch (error) {
      console.warn('library: the sheet of the song to publish was not read', error);
      return null;
    }
  }

  /**
   * The song a credit names, as the library shows it: null when it is not in the library any more,
   * and the credit with no song when the library did not answer, which the service checks itself.
   */
  async function creditOf(
    service: NonNullable<typeof music.service>,
    from: string
  ): Promise<Credit | null> {
    try {
      const got = await service.public.songs.get({ id: from });
      if (got.ok) return { id: from, song: got.value.song };
      return got.error.code === 'PUBLISHED_SONG_NOT_FOUND' ? null : { id: from, song: null };
    } catch (error) {
      console.warn('library: the original was not read', error);
      return { id: from, song: null };
    }
  }

  function problemOf(field: PublishField): PublishProblem | undefined {
    return (
      problems.find((problem) => problem.field === field) ??
      found.find((problem) => problem.field === field)
    );
  }

  /** Changes the form; what was said of the field changed goes, as it no longer holds. */
  function change(next: Partial<PublishForm>, field: PublishField | 'credit' | null) {
    // While sending, the fields are read-only: what is sent is what stays on screen.
    if (form === null || sending) return;
    form = { ...form, ...next };
    if (typed !== null) typed = { ...typed, form };
    if (field !== null && field !== 'credit')
      problems = problems.filter((problem) => problem.field !== field);
    if (field === 'credit' && refused?.at === 'credit') refused = null;
  }

  async function focusOn(problem: PublishProblem | undefined) {
    if (problem === undefined) return;
    await tick();
    const target =
      problem.field === 'title'
        ? titleInput
        : problem.field === 'artist'
          ? artistInput
          : descriptionArea;
    target?.focus();
    bringIntoView(document.getElementById(problemId(problem.field)));
  }

  /**
   * Brings a refusal into view once the focus has moved, however many lines it takes: a browser
   * scrolls what takes the focus only to the nearest edge, which the foot covers. The room each
   * refusal keeps clear of the foot is its scroll margin (below).
   */
  function bringIntoView(refusal: Element | null) {
    refusal?.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Leaves the form: back to the App's page that opened it, when its entry in the history says so
   * (openPublishPage marks it), or to the library when it was opened by its address (a reload, a new
   * tab, back from signing in). What was typed is asked about first, as any leaving.
   */
  async function cancel() {
    if (sending) return;
    if (page.state.publishOpenedInApp === true) {
      history.back();
      return;
    }
    await goto(resolve('/[library=library]', { library: 'library' }));
  }

  /** Imports picked song files, as the Player's songs do: the list then has them. */
  async function importSongs(files: readonly { readonly file: File }[]) {
    try {
      await fileService.importFiles(
        files.map((picked) => picked.file),
        composerImporter
      );
    } catch (error) {
      console.error(error);
      logger.error(t('logs:error_importing_file_generic'));
    }
  }

  /** Signs in from the form, keeping what was typed for the sign-in's return. */
  async function signInFromForm() {
    const typed = form;
    if (songId === null || typed === null || sending) return;
    leavingToSignIn = true;
    const leaving = await signInToPublish(songId, typed);
    if (!leaving) leavingToSignIn = false;
  }

  async function publish() {
    if (shown.kind !== 'form' || form === null || sending || !online || songId === null) return;
    if (account === null) {
      await signInFromForm();
      return;
    }
    // Said on the box itself: a grey button far under it would not say what is left to do.
    if (!rightsConfirmed) {
      rightsAsked = true;
      rightsInput?.focus();
      bringIntoView(rightsPanel);
      return;
    }
    const sent = form;
    // As the box says it now: the language can change while the song is read.
    const rights = shownRights();
    refused = null;
    if (found.length > 0) {
      await focusOn(found[0]);
      return;
    }
    problems = [];
    const service = music.service;
    if (service === null) return;
    const asked = {
      request,
      account,
      songId,
      name: shown.song.name,
      published: shown.published,
    };
    /** Whether the page is still for what was asked: the same address, read and Account. */
    const still = () =>
      alive && asked.request === request && account === asked.account && songId === asked.songId;
    const withFile = asked.published === null || useSongNow;
    const publishing = asked.published === null ? 'first' : 'again';
    /** Whether the song was sent (library.publish.started), which its failure is counted after. */
    let started = false;
    // Busy from here until the person's song remembers what it was published as.
    sending = true;
    let got: Awaited<ReturnType<typeof service.library.publishAgain>>;
    try {
      // A song changed on another device is published once the person has picked its version.
      if (mustPickFirst(asked.songId) && !(await pickFirst(asked.songId, asked.name))) {
        if (alive) sending = false;
        return;
      }
      // The song as it is stored now, read as it is sent: the person's song is not touched.
      const now = withFile ? await songService.getSongById(asked.songId) : null;
      // Looked at again just before sending: nothing is sent for a page, read or Account left.
      if (!still()) {
        if (alive) sending = false;
        return;
      }
      if (withFile && now === null) {
        sending = false;
        answer = { request: asked.request, shown: { kind: 'missing' } };
        return;
      }
      const file = now === null ? undefined : await publishFileOf(now);
      if (!still()) {
        if (alive) sending = false;
        return;
      }
      const text = textOf(sent);
      emit('library.publish.started', { detail: publishing });
      started = true;
      if (asked.published === null) {
        got =
          file === undefined
            ? { ok: false, error: { code: 'NO_ANSWER' } }
            : await service.library.publish({ ...text, rights, file });
      } else {
        got = await service.library.publishAgain({
          ...text,
          rights,
          id: asked.published.id,
          ...(file !== undefined && { file }),
        });
      }
    } catch (error) {
      console.error('library: the song was not published', error);
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (got.ok) {
      emit('library.publish.finished', { detail: publishing });
      // The person's song remembers what it was published as, page left or not, while the
      // Account it was published from is still the one signed in.
      if (account !== asked.account) {
        console.warn('library: published from an Account no longer signed in');
        if (alive) sending = false;
        return;
      }
      await rememberPublished(
        asked.songId,
        asked.name,
        got.value.song.id,
        withFile,
        readLibraryReceipt(got.value.receipt)
      );
      if (asked.account !== null) publishedSongsChanged(asked.account);
      if (!alive) return;
      if (asked.request !== request) {
        sending = false;
        return;
      }
      done = true;
      const published = got.value.song.id;
      // The song's page takes the form's place in the history, so that Back does not open the form
      // ready to publish a second time; its line at the top says it is published, and no toast.
      await goto(
        resolve(
          '/[library=library]/song/[id]/[[slug]]',
          songRoute(published, got.value.song.title)
        ),
        {
          replace: true,
          state: { justPublished: { id: published, again: asked.published !== null } },
        }
      );
      return;
    }
    // The person's own song with these notes, published from here before (an answer lost on the
    // way, say): their song remembers it, as after publishing, before the form is free again. Not
    // when publishing again, which is about another Published Song.
    const { error } = got;
    if (started) emit('library.publish.failed', { detail: eventWord(error.code) });
    const remembered =
      still() &&
      error.code === 'ALREADY_IN_LIBRARY' &&
      error.own &&
      asked.published === null &&
      // The service says the song is already the person's, with no receipt: the song remembers
      // being published as it, and gets its receipt when its row is next listed (receiptRefresh).
      (await rememberPublished(asked.songId, asked.name, error.song));
    if (alive) sending = false;
    if (!still()) return;
    await sayRefusal(error, remembered);
  }

  /** Says `error`, where it belongs; `remembered`: the person's song now remembers the song named. */
  async function sayRefusal(error: MusicError, remembered: boolean) {
    const place = refusalPlace(error);
    switch (place.at) {
      case 'fields': {
        problems = place.fields.map((field) => ({ field, kind: 'refused' }));
        await focusOn(problems[0]);
        return;
      }
      case 'credit':
        missingOriginal = true;
        rightsConfirmed = false;
        refused = place;
        await tick();
        creditRefusal?.querySelector<HTMLElement>('.publish-without')?.focus();
        bringIntoView(creditRefusal);
        return;
      case 'song':
        refused = place;
        await tick();
        songMessage?.focus();
        bringIntoView(songMessage);
        return;
      case 'already':
        refused = { ...place, remembered };
        await tick();
        songMessage?.focus();
        bringIntoView(songMessage);
        return;
      case 'signed-out':
        // The sign-in ended meanwhile: the form stays, and its button now signs in.
        logger.warn(musicText({ key: 'signed_out' }));
        return;
      case 'gone':
        reads += 1;
        return;
      case 'toast':
        logger.error(t('toast:song_not_published'), errorText(error));
        return;
      case 'fault':
        console.error('library: the service refused what the App sent', error.code);
        logger.error(t('logs:error_with_the_app'));
        return;
    }
  }

  /**
   * "Publish update" for the song the library already has as the person's own, which their song now
   * remembers: the page reads it again as publishing again, keeping what was typed.
   */
  function publishAgainInstead(published: string) {
    // What was typed goes with it; a form left as it started starts from the library's text.
    if (typed !== null)
      typed = sameForm(typed.start ?? typed.form, typed.form)
        ? null
        : { ...typed, published, start: null };
    refused = null;
    reads += 1;
  }

  /** Opens the page of the Published Song `published`. */
  async function openSongPage(published: string) {
    await goto(resolve('/[library=library]/song/[id]/[[slug]]', songRoute(published)));
  }

  /** Publishing again, the song as it is now or its text alone; the facts shown follow it. */
  function chooseSongNow(now: boolean) {
    if (sending) return;
    useSongNow = now;
    if (refused?.at === 'song' && refused.help === 'text-only') refused = null;
  }

  async function textOnly() {
    chooseSongNow(false);
    await tick();
    switchInput?.focus();
  }

  /**
   * Back to the list of songs to pick from ("Change song"), in the form's place in the history and
   * keeping its mark (openPublishPage), so that Cancel still goes where it went. What was typed is
   * asked about first, as any leaving.
   */
  async function changeSong() {
    if (sending) return;
    pickingSongId = null;
    await goto(resolve('/[library=library]/publish', { library: 'library' }), {
      replace: true,
      reset: false,
      state: page.state.publishOpenedInApp === true ? { publishOpenedInApp: true } : {},
    });
  }

  /**
   * The songs offered to pick: not one the person already published (publishing again starts from
   * its own "⋯"), nor a Download as it was Downloaded, which the library would refuse as a copy
   * (unedited.svelte.ts, as the "⋯" leaves its row out). Both are known from what is on this
   * device: the songs themselves and the copies kept of what was Downloaded, with no call.
   */
  const pickable = $derived(
    ownSongs.filter((song) => !publishedBySong.has(song.id) && uneditedDownload(song.id) !== true)
  );

  // Which songs are in the library, read again when the person's songs change.
  $effect(() => {
    if (shown.kind !== 'pick') return;
    void pickableKey;
    const service = music.service;
    // Without the service a Download is not asked about (askUnedited), so nothing is known yet.
    if (service === null) return;
    let stopped = false;
    void (async () => {
      try {
        await Promise.all([readPublishedSongs(), readOwnDownloads()]);
        if (stopped) return;
        await Promise.all([...downloadsBySong.keys()].map((id) => askUnedited(service, id)));
      } catch (error) {
        console.error('library: the songs in the library were not read', error);
      }
      if (!stopped) inLibraryKnown = true;
    })();
    return () => {
      stopped = true;
    };
  });
  let search = $state('');
  const picked = $derived.by(() => {
    const words = search.trim().toLocaleLowerCase(language());
    if (words === '') return pickable;
    return pickable.filter((song) => song.name.toLocaleLowerCase(language()).includes(words));
  });
  /** What a change of the person's songs is seen by: their IDs and names. */
  const pickableKey = $derived(ownSongs.map((song) => `${song.id}:${song.name}`).join('|'));
  /** The facts of each song offered, by its ID, as publishing would work them out; null for none. */
  const pickFacts = new SvelteMap<string, PublishedFacts | null>();

  // The songs offered are read whole and their facts worked out one after the other, yielding in
  // between, so that a long list of songs does not hold the page; read again when they change.
  $effect(() => {
    if (shown.kind !== 'pick') return;
    void pickableKey;
    let stopped = false;
    void (async () => {
      try {
        // A song that cannot be read is left out, and its row shows its kind alone.
        await songService.eachSong(async (song) => {
          // Thrown to end the reading too, as nothing read after this would be shown.
          if (stopped) throw new Error('library: the songs to pick from are no longer shown');
          if (song.id === null || !publishable(song.type)) return;
          let worked: PublishedFacts | null;
          try {
            worked = workedOutFacts(song);
          } catch (error) {
            console.warn('library: the facts of a song to pick were not worked out', error);
            worked = null;
          }
          pickFacts.set(song.id, worked);
          await new Promise((next) => setTimeout(next, 0));
        });
      } catch (error) {
        if (!stopped) console.error('library: the songs to pick from were not read', error);
      }
    })();
    return () => {
      stopped = true;
    };
  });

  /** Opens the form for the song picked, in the list's place in the history, keeping its mark. */
  function pickSong(song: { readonly id: string; readonly name: string }) {
    guarded(song.id, song.name, () => {
      pickingSongId = song.id;
      void openPublishPage(song.id, null, {
        replacing: { openedInApp: page.state.publishOpenedInApp === true },
      })
        .then(() => {
          if (alive && pickingSongId === song.id && songId !== song.id) pickingSongId = null;
        })
        .catch(() => {
          if (alive && pickingSongId === song.id) pickingSongId = null;
        });
    });
  }

  const instrumentsOf = (worked: PublishedFacts) =>
    [...new Set(worked.instruments)].map(tInstrument).join(', ');

  /**
   * HEARING THE SONG BEFORE IT IS PUBLISHED: a listen of one of the person's songs as this device
   * keeps it, played as the Sheet Visualizer plays its own (ListenRequest.local), in the library's
   * mini player. A row of the list and the form give it the same key, so a listen begun on a row
   * goes on once that song is picked, and its sheet follows it; and back on the list ("Change
   * song"), that row shows it still. `saved` is the song already read; left out, a press reads it.
   */
  function ownListen(
    song: { readonly id: string; readonly name: string },
    worked: PublishedFacts | null | undefined,
    saved: SerializedSong | null = null
  ): ListenRequest {
    return {
      key: `publish:${song.id}`,
      name: song.name,
      author: null,
      local: true,
      lengthS: worked === null || worked === undefined ? undefined : worked.lengthMs / 1000,
      song: async () => {
        const read = saved ?? (await songService.getSongById(song.id));
        if (read === null) throw new Error('library: the song is no longer on this device');
        return read;
      },
    };
  }

  /**
   * What the form shows of the song it sends, beyond its facts: its Listen and its sheet, as its
   * page in the library will show them; none while publishing again keeps the song as published
   * (its text alone), which sends no file.
   */
  const preview = $derived.by(() => {
    if (shown.kind !== 'form' || songId === null) return null;
    if (shown.published !== null && !useSongNow) return null;
    return {
      listen: ownListen({ id: songId, name: shown.song.name }, shown.facts, shown.song),
      sheet: shown.sheet,
    };
  });

  // What is scrolled into view keeps clear of the bar that stays in sight: its height, measured
  // as it changes (a long language wraps its buttons), is the room kept below (--publish-foot).
  $effect(() => {
    void shown.kind;
    const bar = pageElement?.querySelector<HTMLElement>('.action-bar');
    if (pageElement === null || bar === null || bar === undefined) return;
    const holder = pageElement;
    const observer = new ResizeObserver(() =>
      holder.style.setProperty('--publish-foot', `${bar.offsetHeight}px`)
    );
    observer.observe(bar);
    return () => observer.disconnect();
  });

  const problemId = (field: string) => `${id}-${field}-problem`;

  /** Whether the page shows its bar (actionBar), which places the footer above itself. */
  const barShown = $derived(
    shown.kind === 'loading' || shown.kind === 'pick' || (shown.kind === 'form' && form !== null)
  );
</script>

<svelte:window
  ononline={() => (online = true)}
  onoffline={() => (online = false)}
  onbeforeunload={(event) => {
    if (!dirty || leavingToSignIn) return;
    event.preventDefault();
    event.returnValue = '';
  }}
/>

{#snippet problemLine(problem: PublishProblem | undefined, field: string)}
  {#if problem !== undefined}
    <div class="publish-problem" id={problemId(field)} role="alert">
      {problemText(problem)}
    </div>
    {#if problem === problems.find((item) => item.kind === 'refused')}
      <TextCheckReview />
    {/if}
  {/if}
{/snippet}

{#snippet stateBox(text: string, buttons: Snippet | null)}
  <div class="publish-state glass" role="status">
    <div>{text}</div>
    {#if buttons !== null}
      <div class="publish-state-buttons">{@render buttons()}</div>
    {/if}
  </div>
{/snippet}

{#snippet stat(label: string, value: string)}
  <div class="publish-stat">
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
{/snippet}

<!-- The bar that stays in sight, last in the page's column: the song's name, Cancel, and the main
     action, last in the order of the keyboard's focus; with no song picked yet, not pressable. -->
{#snippet actionBar(name: string | null, published: OwnPublishedSong | null)}
  {@const main =
    account === null
      ? t('publish:sign_in_to_publish')
      : published === null
        ? t('publish:publish')
        : t('publish:publish_again')}
  <!-- The library's footer above the bar, so that the bar is the page's last part and stands on
       the window's bottom edge on a short page too (the user, 2026-12-10); the room it keeps for
       the mini player is above the bar, where the player stands on it. -->
  <LibraryFooter />
  <StickyActionBar label={main}>
    {#snippet status()}
      <!-- Offline, the bar says why its Publish cannot be pressed, beside it and in sight. -->
      {#if !online}
        <span class="publish-offline"><IconWifi aria-hidden="true" />{t('publish:offline')}</span>
      {:else}
        <span class="publish-bar-name">{name ?? t('publish:no_song_picked')}</span>
      {/if}
    {/snippet}
    <AppButton class="publish-cancel" disabled={sending} onclick={() => void cancel()}>
      {t('common:cancel')}
    </AppButton>
    <button
      class={['app-button', 'app-button-with-icon', 'publish-button']}
      disabled={name === null || sending || !online || (account !== null && found.length > 0)}
      aria-busy={sending}
      onclick={() => void publish()}
    >
      {#if sending}
        <IconSpinner class="publish-spinner" />
      {:else if published === null}
        <IconGlobe />
      {:else}
        <IconRotate />
      {/if}
      <span class="publish-button-words">{main}</span>
    </button>
  </StickyActionBar>
{/snippet}

<!-- With no song to pick: how to get one, with the words and the buttons of the Player's songs. -->
{#snippet waysToASong()}
  <div class="publish-ways">
    <FilePicker onPick={importSongs} as="file" multiple={true}>
      <AppButton>
        {#snippet icon()}
          <IconUpload />
        {/snippet}
        {t('menu:import_song_sheet')}
      </AppButton>
    </FilePicker>
    <AppLink href="/composer">
      <AppButton cssVar="accent">
        {#snippet icon()}
          <IconCompactDisc />
        {/snippet}
        {t('menu:compose_song')}
      </AppButton>
    </AppLink>
  </div>
{/snippet}

<div
  class="publish-page"
  style:--publish-lift={miniPlayerParts.height > 0 ? `${miniPlayerParts.height}px` : undefined}
  bind:this={pageElement}
>
  <PageHeader
    back={{
      href: '/library',
      label: t('library:title'),
    }}
    title={shown.kind === 'form'
      ? shown.published === null
        ? t('publish:title_first', { title: shown.song.name })
        : t('publish:title_again', { title: shown.published.title })
      : shown.kind === 'again-signed-out' || shown.kind === 'gone' || shown.kind === 'not-that'
        ? t('publish:title_again', { title: shown.song.name })
        : t('publish:page_title')}
    description={shown.kind === 'loading' || shown.kind === 'pick' || shown.kind === 'form'
      ? headLine
      : undefined}
  />
  {#snippet headLine()}
    {shown.kind === 'form' && shown.published !== null
      ? t('publish:replaces_line', { title: shown.published.title })
      : t('publish:copy_line')}
  {/snippet}

  {#if shown.kind === 'loading' || shown.kind === 'pick'}
    <PanelCard title={t('publish:step_song')} level={3} badge={1} class="publish-picker-panel">
      <!-- While prerendering or waiting for songs/preparation, keep the page chrome intact and show
           a skeleton inside the song picker body only. -->
      {#if shown.kind === 'loading' || pickerLoading}
        <div class="publish-pick-skeleton" aria-busy="true" aria-hidden="true">
          {#each [0, 1, 2] as row (row)}
            <div class="publish-pick-skeleton-row">
              <span class="publish-pick-skeleton-circle"></span>
              <div class="publish-pick-skeleton-lines">
                <span class="publish-pick-skeleton-bar" style="width:{48 + ((row * 19) % 28)}%"
                ></span>
                <span
                  class="publish-pick-skeleton-bar publish-pick-skeleton-thin"
                  style="width:{34 + ((row * 17) % 24)}%"
                ></span>
              </div>
              <span class="publish-pick-skeleton-pill"></span>
            </div>
          {/each}
        </div>
      {:else if ownSongs.length === 0}
        <p class="publish-quiet">{t('publish:no_songs_to_pick')}</p>
        {@render waysToASong()}
      {:else if pickable.length === 0}
        <p class="publish-quiet">{t('publish:all_songs_in_library')}</p>
        {@render waysToASong()}
      {:else}
        <label class="publish-search">
          <IconSearch class="publish-search-icon" aria-hidden="true" />
          <input
            type="search"
            class="publish-search-input"
            aria-label={t('publish:search_songs')}
            placeholder={t('publish:search_songs')}
            autocomplete="off"
            bind:value={search}
          />
        </label>
        {#if picked.length === 0}
          <p class="publish-quiet" role="status">{t('library:no_results')}</p>
        {:else}
          <ul class="publish-pick-list">
            {#each picked as song (song.id)}
              {@const worked = pickFacts.get(song.id)}
              <li class="publish-pick-row">
                <!-- Heard before it is picked, from this device (ownListen); above the row's
                     Pick target, which covers the rest of the row. -->
                <ListenButton song={ownListen(song, worked)} round class="publish-pick-listen" />
                <span class="publish-pick-words">
                  <span class="publish-pick-name">{song.name}</span>
                  <!-- Its kind, its instruments together in a small pill, its length and its notes,
                       apart by the gap; the kind alone until they are worked out. -->
                  <span class="publish-pick-line">
                    {#if worked === null || worked === undefined}
                      <span>
                        {song.type === 'recorded'
                          ? t('library:kind_recorded')
                          : t('library:kind_composed')}
                      </span>
                    {:else}
                      {@const instruments = instrumentsOf(worked)}
                      <span>{t(`library:kind_${worked.kind}`)}</span>
                      {#if instruments !== ''}
                        <span class="publish-pick-instruments" title={instruments}>
                          <IconMusic aria-hidden="true" /><span
                            class="publish-pick-instruments-names">{instruments}</span
                          >
                        </span>
                      {/if}
                      <span class="publish-pick-fact">
                        <IconClock aria-hidden="true" />{songTime(
                          worked.lengthMs / 1000,
                          language()
                        )}
                      </span>
                      <span>
                        {t('publish:notes', {
                          count: worked.noteCount,
                          number: numbers.format(worked.noteCount),
                        })}
                      </span>
                    {/if}
                  </span>
                </span>
                {#if worked !== null && worked !== undefined}
                  <span class="publish-pick-complexity">
                    <ComplexityMark level={worked.complexity} labelled wordFirst />
                  </span>
                {/if}
                <button
                  type="button"
                  class="publish-pick-button"
                  disabled={pickingSongId !== null}
                  aria-busy={pickingSongId === song.id}
                  aria-label={t('publish:pick_song', { name: song.name })}
                  onclick={() => pickSong(song)}
                >
                  {t('publish:pick')}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </PanelCard>
    <PanelCard title={t('publish:step_details')} level={3} badge={2}>
      <p class="publish-quiet publish-pick-first">{t('publish:pick_first')}</p>
    </PanelCard>
    {@render actionBar(null, null)}
  {:else if shown.kind === 'missing' || shown.kind === 'chart'}
    <!-- Nothing to publish here: the way back, as a song's page that is not found has. -->
    {#snippet backToLibrary()}
      <AppButton onclick={() => void goto(resolve('/[library=library]', { library: 'library' }))}>
        {t('library_song:back_to_library')}
      </AppButton>
    {/snippet}
    {@render stateBox(
      shown.kind === 'missing'
        ? t('publish:song_missing')
        : musicText({ key: 'chart_not_accepted' }),
      backToLibrary
    )}
  {:else if shown.kind === 'failed'}
    {#snippet tryAgain()}
      <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
    {/snippet}
    {@render stateBox(errorText(shown.error), tryAgain)}
  {:else if shown.kind === 'again-signed-out'}
    {#snippet signInButton()}
      <AppButton cssVar="accent" onclick={() => void signIn()}>
        {t('publish:sign_in_to_publish')}
      </AppButton>
    {/snippet}
    {@render stateBox(t('publish:sign_in_to_publish_again'), signInButton)}
  {:else if shown.kind === 'gone'}
    {#snippet asNewButton()}
      <AppButton
        cssVar="accent"
        onclick={() => {
          if (songId !== null) asNew = { songId, account };
        }}
      >
        {t('publish:publish_as_new')}
      </AppButton>
    {/snippet}
    {@render stateBox(t('publish:gone', { title: shown.song.name }), asNewButton)}
  {:else if shown.kind === 'not-that'}
    {@const now = shown.now}
    {#snippet whatIsTrue()}
      <AppButton
        cssVar="accent"
        onclick={() => {
          if (songId !== null)
            void openPublishPage(songId, now, {
              replacing: { openedInApp: page.state.publishOpenedInApp === true },
            });
        }}
      >
        {now === null ? t('publish:publish_as_new') : t('publish:publish_again')}
      </AppButton>
    {/snippet}
    {@render stateBox(
      now === null
        ? t('publish:remembers_none', { name: shown.song.name })
        : t('publish:remembers_another', { name: shown.song.name }),
      whatIsTrue
    )}
  {:else if form !== null}
    {@const published = shown.published}
    {@const credit = shown.credit}
    {#if published !== null && published.state === 'hidden'}
      <div class="publish-warning glass-plain">{t('publish:stays_hidden')}</div>
    {/if}

    <PanelCard title={t('publish:step_song')} level={3} badge={1} class="publish-song-panel">
      {#snippet actions()}
        <AppButton class="publish-tile-button" disabled={sending} onclick={() => void changeSong()}>
          {#snippet icon()}<IconChange aria-hidden="true" />{/snippet}
          {t('publish:change_song')}
        </AppButton>
      {/snippet}
      <!-- What the library will show of the song, under the banner's art: its name, the facts as
           chips, and the figures it has. -->
      <div class="publish-hero">
        <BannerArt />
        <div class="publish-hero-content">
          <div class="publish-hero-title">{shown.song.name}</div>
          <div
            class="publish-facts"
            role="group"
            aria-label={again && !useSongNow
              ? t('publish:facts_published')
              : t('publish:facts_worked_out')}
          >
            {#if facts === null}
              <span class="publish-quiet">{t('publish:facts_unknown')}</span>
            {:else}
              {@const instruments = instrumentsOf(facts)}
              {@const time = songTime(facts.lengthMs / 1000, language())}
              <div class="publish-chips-row">
                <FactPill>{t(`library:kind_${facts.kind}`)}</FactPill>
                <FactPill><ComplexityMark level={facts.complexity} labelled /></FactPill>
                <FactPill><PlayableMark fit={facts.keyboardFit} /></FactPill>
                <FactPill>
                  <IconClock aria-hidden="true" />
                  <span aria-label={t('library:length_of', { time })}>{time}</span>
                </FactPill>
                {#if instruments !== ''}
                  <FactPill title={instruments}
                    ><IconMusic aria-hidden="true" /><span class="fact-pill-text"
                      >{instruments}</span
                    ></FactPill
                  >
                {/if}
              </div>
              <dl class="publish-stats">
                {@render stat(t('library:game'), APP_NAMES[facts.game])}
                {@render stat(t('library_song:notes'), numbers.format(facts.noteCount))}
                {#if facts.bpm > 0}
                  {@render stat(
                    t('library_song:tempo'),
                    t('library_song:tempo_value', { bpm: numbers.format(facts.bpm) })
                  )}
                {/if}
                {#if published === null || useSongNow}
                  {@render stat(t('common:pitch'), shown.song.pitch)}
                {/if}
              </dl>
            {/if}
          </div>
          {#if preview !== null}
            <div class="publish-hero-actions">
              <ListenButton song={preview.listen} labelled class="publish-listen" />
            </div>
          {/if}
        </div>
      </div>
      {#if published !== null || (facts !== null && facts.game !== appGame)}
        <div class="publish-song-more">
          {#if facts !== null && facts.game !== appGame}
            <div class="publish-quiet">
              {musicText({ key: 'wrong_game', values: { app: APP_NAMES[facts.game] } })}
            </div>
          {/if}
          {#if published !== null}
            <label class="publish-switch">
              <input
                bind:this={switchInput}
                type="checkbox"
                role="switch"
                checked={useSongNow}
                disabled={sending}
                onchange={(event) => chooseSongNow(event.currentTarget.checked)}
              />
              <span class="publish-switch-track" aria-hidden="true"></span>
              <span class="publish-switch-words">
                <span>{t('publish:use_song_now')}</span>
                <span class="publish-quiet">
                  {useSongNow ? t('publish:use_song_now_on') : t('publish:use_song_now_off')}
                </span>
              </span>
            </label>
          {/if}
        </div>
      {/if}
    </PanelCard>

    {#if preview !== null && preview.sheet !== null}
      <!-- Its sheet as its page in the library will show it, following the listen. -->
      <SongSheet song={preview.sheet} listen={preview.listen} />
    {/if}

    <PanelCard title={t('publish:step_details')} level={3} badge={2}>
      <!-- The title and the original artist side by side while each has room for its name and its
           placeholder, which a long language needs more of; one under the other otherwise. -->
      <div class="publish-pair">
        <div class="publish-field">
          <label class="publish-label" for="{id}-title">{t('publish:title')}</label>
          <input
            bind:this={titleInput}
            id="{id}-title"
            class="publish-input"
            type="text"
            maxlength={limitOf('title')}
            autocomplete="off"
            placeholder={t('publish:title')}
            readonly={sending}
            value={form.title}
            aria-invalid={problemOf('title') !== undefined}
            aria-describedby={problemOf('title') !== undefined ? problemId('title') : undefined}
            oninput={(event) => change({ title: event.currentTarget.value }, 'title')}
          />
          {@render problemLine(problemOf('title'), 'title')}
        </div>

        <div class="publish-field">
          <label class="publish-label" for="{id}-artist">{t('publish:artist')}</label>
          <input
            bind:this={artistInput}
            id="{id}-artist"
            class="publish-input"
            type="text"
            maxlength={limitOf('artist')}
            autocomplete="off"
            placeholder={t('publish:artist_placeholder')}
            readonly={sending}
            value={form.artist}
            aria-invalid={problemOf('artist') !== undefined}
            aria-describedby={problemOf('artist') !== undefined ? problemId('artist') : undefined}
            oninput={(event) => change({ artist: event.currentTarget.value }, 'artist')}
          />
          {@render problemLine(problemOf('artist'), 'artist')}
        </div>
      </div>

      <div class="publish-field">
        <div class="publish-label-line">
          <label class="publish-label" for="{id}-description">{t('publish:description')}</label>
          <span
            class={[
              'publish-count',
              { 'publish-over': descriptionLength > PUBLISHED_DESCRIPTION_MAX },
            ]}
            id="{id}-count"
          >
            {t('publish:count', {
              written: numbers.format(descriptionLength),
              max: numbers.format(PUBLISHED_DESCRIPTION_MAX),
            })}
          </span>
        </div>
        <textarea
          bind:this={descriptionArea}
          id="{id}-description"
          class="publish-input publish-textarea"
          rows="3"
          placeholder={t('publish:description_placeholder')}
          readonly={sending}
          value={form.description}
          aria-invalid={problemOf('description') !== undefined}
          aria-describedby="{id}-count{problemOf('description') !== undefined
            ? ` ${problemId('description')}`
            : ''}"
          oninput={(event) => change({ description: event.currentTarget.value }, 'description')}
        ></textarea>
        {@render problemLine(problemOf('description'), 'description')}
      </div>

      <div class="publish-field publish-categories">
        <!-- How many are chosen of the most there may be, beside the name, before the chips. -->
        <div class="publish-label-line">
          <span class="publish-label" id="{id}-categories">{t('library:categories')}</span>
          <span class="publish-count" id="{id}-chosen">
            {t('publish:categories_chosen', {
              count: form.categories.length,
              number: numbers.format(form.categories.length),
              max: numbers.format(SONG_CATEGORIES_MAX),
            })}
          </span>
        </div>
        <div class="publish-chips" role="group" aria-labelledby="{id}-categories {id}-chosen">
          {#each SONG_CATEGORIES as category (category)}
            {@const on = form.categories.includes(category)}
            <Chip
              {on}
              disabled={sending || (!on && form.categories.length >= SONG_CATEGORIES_MAX)}
              title={!on && form.categories.length >= SONG_CATEGORIES_MAX
                ? t('publish:categories_max', { max: numbers.format(SONG_CATEGORIES_MAX) })
                : undefined}
              onclick={() =>
                change({ categories: toggledCategory(form?.categories ?? [], category) }, null)}
            >
              {t(`library:category.${category}`)}
            </Chip>
          {/each}
        </div>
      </div>
    </PanelCard>

    {#if credit !== null || refused?.at === 'credit'}
      <div class="publish-credit glass" bind:this={creditLine}>
        {#if credit === null}
          <!-- A credit the form still names, to a song the page could not find: the refusal alone. -->
        {:else if form.remixOf === credit.id}
          <div class="publish-credit-line">
            <div class="publish-credit-text">
              <p class="publish-credit-words">
                {t('library_song:edited_from')}
                {#if credit.song !== null}
                  <AppLink href={songPageOf(credit.song)}>{credit.song.title}</AppLink>
                  {t('publish:by', { name: authorName(credit.song.author) })}
                {:else}
                  {t('publish:credit_unknown')}
                {/if}
              </p>
              <p class="publish-quiet">{t('publish:credit_helps')}</p>
            </div>
            <AppButton
              class="publish-tile-button"
              disabled={sending}
              onclick={() => change({ remixOf: null }, 'credit')}
            >
              {t('common:remove')}
            </AppButton>
          </div>
        {:else}
          <div class="publish-credit-line">
            <p class="publish-credit-text publish-quiet">
              {credit.song !== null
                ? t('publish:credit_removed', { title: credit.song.title })
                : t('publish:credit_removed_unknown')}
            </p>
            <AppButton
              class="publish-tile-button"
              disabled={sending}
              onclick={() => change({ remixOf: credit.id }, 'credit')}
            >
              {t('publish:credit_put_back')}
            </AppButton>
          </div>
        {/if}
        {#if refused?.at === 'credit'}
          <!-- Drawn from what was sent, found in the library or not. -->
          <div class="publish-problem" role="alert" bind:this={creditRefusal}>
            <span>{musicText(refused.message)}</span>
            {#if form.remixOf !== null}
              <AppButton
                class="publish-without publish-tile-button"
                disabled={sending}
                onclick={() => change({ remixOf: null }, 'credit')}
              >
                {t('publish:remove_link')}
              </AppButton>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    {#if refused?.at === 'song'}
      <div
        class="publish-song-message glass-plain"
        role="alert"
        tabindex="-1"
        bind:this={songMessage}
      >
        <div>{musicText(refused.message)}</div>
        {#if refused.message.key === 'text_refused'}
          <TextCheckReview />
        {:else if refused.message.key === 'notes_hidden_by_owner'}
          <p class="publish-review">
            <AppLink href={`${LEGAL_COPYRIGHT}#contest`} target="_blank" rel="noreferrer">
              {t('music:ask_human_review')}
            </AppLink>
          </p>
        {/if}
        {#if refused.help === 'text-only' && useSongNow}
          <div class="publish-song-message-buttons">
            <AppButton class="publish-tile-button" onclick={() => void textOnly()}>
              {t('publish:text_only')}
            </AppButton>
          </div>
        {/if}
      </div>
    {/if}

    {#if refused?.at === 'already'}
      {@const there = refused.song}
      <div
        class="publish-song-message glass-plain"
        role="alert"
        tabindex="-1"
        bind:this={songMessage}
      >
        <div>{refused.own ? t('publish:already_yours') : t('publish:already_theirs')}</div>
        <div class="publish-song-message-buttons">
          <AppButton
            class="publish-open publish-tile-button"
            onclick={() => void openSongPage(there)}
          >
            {#snippet icon()}<IconArrowUpRightFromSquare />{/snippet}
            {t('publish:open_it')}
          </AppButton>
          {#if refused.remembered}
            <AppButton class="publish-tile-button" onclick={() => publishAgainInstead(there)}>
              {#snippet icon()}<IconRotate />{/snippet}
              {t('publish:publish_again')}
            </AppButton>
          {/if}
        </div>
      </div>
    {/if}

    {#if account !== null}
      {@const rightsMissing = rightsAsked && !rightsConfirmed}
      <div
        class={['publish-rights', 'glass', { 'publish-rights-missing': rightsMissing }]}
        bind:this={rightsPanel}
      >
        {#if missingOriginal && refused?.at !== 'credit'}
          <p class="publish-problem">{t('music:remix_not_found')}</p>
        {/if}
        <p>{t('publish:rights_help')}</p>
        <label class="publish-rights-confirmation">
          <input
            type="checkbox"
            required
            aria-invalid={rightsMissing}
            disabled={sending}
            bind:checked={rightsConfirmed}
            bind:this={rightsInput}
          />
          <span>{t('publish:rights_confirmation')}</span>
        </label>
        <div class="publish-rights-links">
          <AppLink href={`${LEGAL_MUSIC_TERMS}#publishing`} target="_blank" rel="noreferrer">
            {t('common:music_terms')}
          </AppLink>
          <AppLink href={LEGAL_COPYRIGHT} target="_blank" rel="noreferrer">
            {t('common:copyright_and_legal')}
          </AppLink>
        </div>
      </div>
    {/if}

    <!-- Said to a screen reader while sending, when the fields are read-only. -->
    <div class="publish-hidden-status" role="status">
      {sending ? t('publish:sending') : ''}
    </div>
    {@render actionBar(shown.song.name, published)}
  {/if}
  {#if !barShown}
    <LibraryFooter />
  {/if}
</div>

<style>
  .publish-review {
    margin: 0.4rem 0 0;
  }

  .publish-review :global(a) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  /* As tall as the window's room at least, so that the bar stands at its foot (StickyActionBar),
     the library's footer over it taking the room above (its own auto margin, the bar's set off). */
  .publish-page {
    --action-bar-lead: 0;
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1.25rem;
  }

  /* The room kept clear of the bar that stays in sight: its height (measured, --publish-foot), on
     the window's bottom edge (StickyActionBar), the mini player standing on it (--publish-lift,
     its height), and a little more. What takes the keyboard's focus, in
     this page or in a component of it, and each refusal brought into view, scroll clear of it. The
     bar's own controls are in view already, and keep none, so that taking the focus does not
     scroll the page. */
  .publish-page {
    --publish-room: calc(var(--publish-foot, 3.375rem) + var(--publish-lift, 0px) + 0.8rem);
  }

  .publish-page
    :global(
      :is(input, textarea, button, a[href], [tabindex], .publish-problem):not(.action-bar *)
    ) {
    scroll-margin-bottom: var(--publish-room);
  }

  .publish-quiet {
    margin: 0;
    color: var(--text-quiet);
    font-size: 0.90625rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .publish-ways {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.875rem;
  }

  .publish-rights {
    padding: 0.875rem 1rem;
    border-radius: var(--radius-panel);
    line-height: 1.4;
  }

  /* As a field's own problem is marked. */
  .publish-rights-missing {
    outline: 1px solid var(--red);
    background-color: color-mix(in srgb, var(--red) 12%, var(--glass-fill));
  }

  .publish-rights-confirmation {
    display: flex;
    align-items: flex-start;
    gap: 0.65rem;
    cursor: pointer;
  }

  .publish-rights-confirmation input {
    flex-shrink: 0;
    margin: 0.125em 0 0;
    width: 1.15em;
    height: 1.15em;
    accent-color: var(--accent);
  }

  .publish-rights-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.125rem 1rem;
    margin: 0.35rem 0 0 1.8em;
  }

  .publish-rights-links :global(a) {
    padding-block: 0.4rem;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  /* The buttons on the panels' inner tiles: "Change song", "Remove" and the like. */
  .publish-page :global(.app-button.publish-tile-button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-width: unset;
    min-height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
  }

  .publish-page :global(:is(.app-button, .publish-pick-button):focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* Cap the song-picker panel at 60vh so Step 2 stays visible; header and search stay pinned
     above while only the song list scrolls. On a short window (a landscape phone) 60vh left room
     for one song under the search, so there it may be 28rem tall, up to nearly the whole window,
     for a few songs to read at once. */
  .publish-page :global(.publish-picker-panel) {
    /* The panel body's bottom padding (PanelCard), which the song list reaches across. */
    --publish-pick-end: 1.375rem;
    max-height: max(60vh, min(28rem, 90svh));
    overflow: hidden;
  }

  @media only screen and (max-width: 920px) {
    .publish-page :global(.publish-picker-panel) {
      --publish-pick-end: 0.875rem;
    }

    .publish-pick-list,
    .publish-pick-skeleton {
      --listen-round-size: 2.25rem;
    }
  }

  .publish-page :global(.publish-picker-panel .panel-card-head) {
    flex-shrink: 0;
  }

  .publish-page :global(.publish-picker-panel .panel-card-body) {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
  }

  .publish-pick-skeleton {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .publish-pick-skeleton-row {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 10%, transparent);
    border-radius: 0.75rem;
    background-color: var(--inner-tile);
    opacity: 0.65;
    animation: publish-skeleton-pulse 1.4s ease-in-out infinite;
  }

  .publish-pick-skeleton-lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.45rem;
    min-width: 0;
  }

  .publish-pick-skeleton-bar {
    height: 0.95rem;
    border-radius: 0.25rem;
    background-color: var(--primary-text);
    opacity: 0.18;
  }

  .publish-pick-skeleton-thin {
    height: 0.7rem;
  }

  /* Where each row's Listen comes (--listen-round-size, as the list sets it). */
  .publish-pick-skeleton-circle {
    flex-shrink: 0;
    width: var(--listen-round-size, 2.75rem);
    height: var(--listen-round-size, 2.75rem);
    border-radius: 50%;
    background-color: var(--primary-text);
    opacity: 0.14;
  }

  .publish-pick-skeleton-pill {
    flex-shrink: 0;
    width: 3.75rem;
    height: 2.25rem;
    border-radius: 999px;
    background-color: var(--primary-text);
    opacity: 0.14;
  }

  @keyframes publish-skeleton-pulse {
    50% {
      opacity: 0.35;
    }
  }

  /* Panel 1 with no song: the search, and the person's songs, one row each. */
  .publish-search {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.75rem;
    box-sizing: border-box;
    min-height: 3rem;
    padding: 0 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: 0.625rem;
    background-color: color-mix(in srgb, var(--floating-bar) 64%, transparent);
    color: var(--primary-text);
  }

  .publish-search:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .publish-search :global(.publish-search-icon) {
    flex-shrink: 0;
    color: var(--icon-color);
    font-size: 1.125rem;
  }

  .publish-search-input {
    flex: 1;
    min-width: 0;
    height: 2.875rem;
    padding: 0;
    border: none;
    outline: none;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 1.0625rem;
    font-weight: 600;
  }

  .publish-search-input::placeholder {
    color: var(--primary-text);
    opacity: 0.85;
  }

  /* THE LIST REACHES FROM THE SEARCH BOX TO THE CARD'S BOTTOM EDGE, as the App's other scrollers
     do (App.css, .panel-content-wrapper): it takes the gap above it and the body's bottom padding as
     its own padding, and the mask fades rows out across both bands, so a row scrolled past
     disappears under the search box and at the card's edge rather than being cut off. Scrolled to
     either end, nothing is in a band and nothing fades. The scrollbar's track stays out of the
     bands, and scroll-padding keeps a focused row clear of them. */
  .publish-pick-list {
    --publish-pick-start: 1rem;
    /* Each row's Listen: a step off the row's tile, as the instruments' pill. */
    --listen-round-fill: var(--primary);
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 0;
    margin: calc(-1 * var(--publish-pick-start)) 0 calc(-1 * var(--publish-pick-end));
    padding: var(--publish-pick-start) 0.25rem var(--publish-pick-end) 0.125rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    scroll-padding-block: var(--publish-pick-start) var(--publish-pick-end);
    list-style: none;
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 var(--publish-pick-start),
      #000 calc(100% - var(--publish-pick-end)),
      transparent
    );
    mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 var(--publish-pick-start),
      #000 calc(100% - var(--publish-pick-end)),
      transparent
    );
  }

  .publish-pick-list::-webkit-scrollbar-track {
    margin-block: var(--publish-pick-start) var(--publish-pick-end);
  }

  /* The whole row picks: the Pick button's target covers it. */
  .publish-pick-row {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.875rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    border-radius: 0.75rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    transition: background-color 0.12s;
  }

  @media (hover: hover) {
    .publish-pick-row:hover {
      background-color: var(--glass-hover);
    }
  }

  /* Over the Pick button's target, which covers the row (.publish-pick-button::after). */
  .publish-pick-row :global(.publish-pick-listen) {
    z-index: 1;
  }

  .publish-pick-words {
    display: flex;
    flex: 1 1 12.5rem;
    flex-direction: column;
    min-width: 0;
  }

  .publish-pick-name {
    overflow: hidden;
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .publish-pick-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    min-height: 1.2em;
    margin-top: 0.125rem;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 500;
    font-variant-numeric: lining-nums;
  }

  .publish-pick-fact,
  .publish-pick-instruments {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
  }

  /* The instruments together in one small pill, a step off the row's tile. */
  .publish-pick-instruments {
    min-width: 0;
    max-width: min(26rem, 100%);
    padding: 0.0625rem 0.5rem;
    border-radius: 0.375rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-weight: 600;
  }

  /* One line at most: what does not fit ends in "…", and the whole list is the pill's title. */
  .publish-pick-instruments-names {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .publish-pick-line :global(svg) {
    flex-shrink: 0;
    color: var(--icon-color);
  }

  /* Its word, then the diamonds just left of Pick: at the same place on every row, the row that
     wraps (a phone held upright) included. */
  .publish-pick-complexity {
    margin-left: auto;
    font-size: 0.90625rem;
    font-weight: 600;
  }

  .publish-pick-button {
    min-height: 2.25rem;
    padding: 0 1rem;
    border: none;
    border-radius: 999px;
    background-color: var(--accent);
    color: var(--accent-text);
    font-family: inherit;
    font-size: 0.9375rem;
    font-weight: 800;
    cursor: pointer;
  }

  .publish-pick-button::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 0.75rem;
  }

  .publish-page .publish-pick-button:focus-visible {
    outline: none;
  }

  .publish-pick-button:focus-visible::after {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .publish-pick-first {
    font-size: 1rem;
  }

  /* Panel 1 with a song: a banner from edge to edge under the header's line. Keep the header
     height identical to the picker state so the "Change song" button never shifts the separator. */
  .publish-page :global(.publish-song-panel) {
    --panel-card-body-padding: 0;
  }

  .publish-page :global(.publish-song-panel .panel-card-actions) {
    margin-block: -0.25rem;
  }

  .publish-page :global(.publish-song-panel .panel-card-actions .publish-tile-button) {
    min-height: 2.25rem;
    padding: 0 0.875rem;
    font-size: 0.9375rem;
  }

  .publish-hero {
    position: relative;
    padding: 1.25rem;
    border-radius: 0 0 var(--radius-panel) var(--radius-panel);
  }

  .publish-hero:not(:last-child) {
    border-radius: 0;
  }

  .publish-hero-content {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }

  .publish-hero-title {
    font-size: 2rem;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .publish-facts {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .publish-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  /* The figures, one cell each, as many as the song has, in a row parted by thin lines. */
  .publish-stats {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    margin: 0 0 0 -0.875rem;
    font-variant-numeric: lining-nums;
  }

  .publish-stat {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
    padding: 0.5rem 0.875rem;
  }

  .publish-stat + .publish-stat {
    border-left: 1px solid color-mix(in srgb, var(--secondary) 70%, transparent);
  }

  .publish-stat dt {
    color: var(--text-quiet);
    font-size: 0.78125rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .publish-stat dd {
    margin: 0;
    overflow: hidden;
    font-size: 1.0625rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Listen, under the figures: the song as it would be sent. */
  .publish-hero-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.625rem;
  }

  .publish-song-more {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1rem 1.5rem 1.25rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 50%, transparent);
  }

  /* Panel 2: each field's name above it. */
  .publish-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(16.25rem, 100%), 1fr));
    align-items: start;
    gap: 1rem 0.875rem;
  }

  .publish-field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    min-width: 0;
  }

  .publish-categories {
    gap: 0.5rem;
  }

  .publish-label {
    font-size: 1rem;
    font-weight: 700;
  }

  /* A field's name, and on the right what is counted of it. */
  .publish-label-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.2rem 0.75rem;
  }

  .publish-count {
    margin-left: auto;
    color: var(--text-quiet);
    font-size: 0.90625rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .publish-over {
    color: var(--red);
  }

  .publish-input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: 3rem;
    padding: 0 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: 0.625rem;
    outline: 2px solid transparent;
    outline-offset: 2px;
    background-color: color-mix(in srgb, var(--floating-bar) 64%, transparent);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1.0625rem;
    font-weight: 600;
    user-select: text;
  }

  .publish-input:focus-visible {
    outline-color: var(--icon-color);
  }

  .publish-input[aria-invalid='true'] {
    border-color: var(--red);
    outline-color: var(--red);
    outline-offset: -1px;
  }

  .publish-input[readonly] {
    opacity: 0.7;
  }

  .publish-input::placeholder {
    color: var(--primary-text);
    opacity: 0.55;
  }

  .publish-textarea {
    height: auto;
    min-height: 5.75rem;
    padding: 0.625rem 0.875rem;
    line-height: 1.4;
    resize: vertical;
  }

  .publish-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .publish-problem {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.8rem;
    padding: 0.375rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--red) 65%, transparent);
    border-radius: 0.5rem;
    background-color: color-mix(in srgb, var(--red) 12%, var(--inner-tile));
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 600;
  }

  .publish-warning,
  .publish-song-message {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.875rem 1.25rem;
    border: 1px solid var(--orange);
    border-radius: var(--radius-panel);
    font-size: 1rem;
    font-weight: 600;
  }

  .publish-song-message {
    border-color: var(--red);
  }

  .publish-song-message-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  .publish-song-message:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .publish-credit {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1.125rem 1.5rem;
    border-radius: var(--radius-panel);
  }

  /* The credit on the left and its button on the right, also when the button wraps under it. */
  .publish-credit-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }

  .publish-credit-text {
    flex: 1 1 18.75rem;
    min-width: 0;
    margin: 0;
  }

  .publish-credit-words {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .publish-credit-words :global(a) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .publish-credit-words :global(a:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .publish-switch {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.75rem;
    font-weight: 700;
    cursor: pointer;
  }

  /* The checkbox itself is not drawn: its track is, and takes its clicks through the label. */
  .publish-switch input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    opacity: 0;
  }

  .publish-switch-track {
    position: relative;
    flex-shrink: 0;
    width: 2.4rem;
    height: 1.4rem;
    border-radius: 1rem;
    background-color: var(--inner-tile);
  }

  .publish-switch-track::after {
    content: '';
    position: absolute;
    top: 0.2rem;
    left: 0.2rem;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    background-color: var(--primary-text);
    opacity: 0.6;
    transition: transform 0.2s;
  }

  .publish-switch input:checked + .publish-switch-track {
    background-color: var(--accent);
  }

  .publish-switch input:checked + .publish-switch-track::after {
    background-color: var(--accent-text);
    opacity: 1;
    transform: translateX(1rem);
  }

  .publish-switch input:focus-visible + .publish-switch-track {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .publish-switch input:disabled + .publish-switch-track {
    opacity: 0.5;
  }

  .publish-switch-words {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }

  .publish-offline {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1rem;
    font-weight: 600;
  }

  /* On a phone the bar's status gives its room to the buttons, but not the line that says why
     Publish cannot be pressed: it takes a row of its own above them. */
  @media only screen and (max-width: 920px) {
    .publish-page :global(.action-bar-status:has(.publish-offline)) {
      position: static;
      flex-basis: 100%;
      width: auto;
      height: auto;
      clip-path: none;
      white-space: normal;
    }
  }

  /* The bar: Cancel on the panels' colour, the main action in the accent. */
  .publish-bar-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .publish-page :global(.app-button.publish-cancel) {
    min-width: unset;
    padding: 0 1rem;
    font-size: 1rem;
    font-weight: 700;
  }

  .publish-button {
    display: inline-flex;
    justify-content: center;
    gap: 0.625rem;
    min-width: unset;
    padding: 0 1.125rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-family: inherit;
    font-size: 1.0625rem;
    font-weight: 800;
  }

  .publish-button-words {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .publish-state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding: 1.125rem 1.5rem;
    border-radius: var(--radius-panel);
    font-size: 1.0625rem;
    font-weight: 600;
  }

  .publish-state-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  .publish-state-buttons :global(.app-button) {
    min-width: unset;
    min-height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
  }

  .publish-hidden-status {
    position: absolute;
    margin: 0;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  :global(.publish-spinner) {
    animation: publish-spinner-turn 1.2s linear infinite;
  }

  @keyframes publish-spinner-turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.publish-spinner),
    .publish-pick-skeleton-row {
      animation: none;
    }

    .publish-switch-track::after {
      transition: none;
    }
  }

  /* A phone: the bar is lower, the panels are tighter, and the hero's title smaller. */
  @media only screen and (max-width: 920px) {
    .publish-page {
      --publish-room: calc(var(--publish-foot, 2.875rem) + 0.8rem);
      gap: 0.75rem;
    }

    .publish-page :global(.publish-song-panel .panel-card-actions) {
      margin-block: -0.1875rem;
    }

    .publish-page :global(.publish-song-panel .panel-card-actions .publish-tile-button) {
      min-height: 2.125rem;
      padding: 0 0.75rem;
      font-size: 0.875rem;
    }

    .publish-hero {
      padding: 0.75rem 1rem 0.875rem;
      border-radius: 0 0 0.875rem 0.875rem;
    }

    .publish-hero-title {
      font-size: 1.5rem;
    }

    .publish-song-more {
      padding: 0.75rem 1rem 0.875rem;
    }

    .publish-credit,
    .publish-state {
      padding: 0.875rem 1rem;
      border-radius: 0.875rem;
    }

    .publish-page :global(.app-button.publish-cancel) {
      padding: 0 0.875rem;
      font-size: 0.9375rem;
    }

    .publish-button {
      padding-block: 0.3125rem;
      font-size: 1rem;
    }

    /* "Sign in to publish" is long in some languages: two lines rather than cut. */
    .publish-button-words {
      line-height: 1.15;
      text-wrap: balance;
      white-space: normal;
    }
  }

  /* A phone held upright: the figures two by two, with no lines between them; and the bar on
     the rail's bar along the bottom. */
  @media screen and (orientation: portrait) {
    .publish-page {
      --publish-room: calc(var(--publish-foot, 2.875rem) + var(--menu-size) + 0.8rem);
    }
  }

  @media only screen and (max-width: 600px) {
    .publish-stats {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      margin-left: 0;
    }

    .publish-stat {
      padding: 0.25rem 0.75rem 0.25rem 0;
    }

    .publish-stat + .publish-stat {
      border-left: none;
    }
  }
</style>
