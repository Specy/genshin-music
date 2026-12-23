<svelte:options css="injected" />

<script lang="ts">
  /**
   * The page a Share Link opens (the share-links design, "The page a Share Link opens"; the music
   * Apps' decision 0023 and specy-services' decision 0047), at /shared/<linkId>/<slug>, for anyone,
   * signed in or not: one card with the song's title as the service let it through its check of
   * text ("A shared song" when it did not), never the name inside its file, which nobody checked;
   * who shared it, by their public handle, a link to their author page, once their profile is
   * public; the song's game, kind, Complexity, Keyboard Fit and instruments, worked out on this
   * device from its file as a Download's page shows them; Listen, which plays it on the page; "Add
   * to my songs", which keeps a copy only on this device (../../music/sharedSong.ts); the ways to
   * open it a Library song's page has (OpenSongTiles): Play, which opens it in the Player without
   * keeping it, and Practice, Approach and Edit a copy, which add it first when there is no copy
   * from this link; and Report in its "⋯". A song added from this link before is remembered on this
   * device (../../music/shareNotes.ts): the page then offers "Open my copy", which shows it in the
   * Player's Songs panel without playing it, and "Add the new version" once the song changed. A link
   * that no longer works shows SharedLinkGone. Loaded only while the music switch is on (src/routes/[shared=shared]/[id]/[[slug]]), or as the server
   * renders the link.
   */
  import { onMount, untrack } from 'svelte';
  import { page } from '$app/state';
  import { game as appGameConfig } from '$game';
  import IconMusic from '~icons/fa6-solid/music';
  import IconPlayMusic from '~icons/lucide/music';
  import IconCrosshairs from '~icons/lucide/crosshair';
  import IconApproach from '~icons/lucide/circle-dot';
  import IconPenToSquare from '~icons/lucide/pencil';
  import IconPlus from '~icons/fa6-solid/plus';
  import IconFolderOpen from '~icons/fa6-solid/folder-open';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconFlag from '~icons/fa6-solid/flag';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconShareNodes from '~icons/fa6-solid/share-nodes';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import { documentTitle } from '$lib/seo';
  import { sharePicture } from '$lib/music/library/previewPicture';
  import { emit } from '$lib/telemetry';
  import { revealInPlayer } from '$stores/PlayerSongRoute';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES } from '$lib/music/messages';
  import { report } from '$lib/music/report.svelte';
  import {
    authorPagePath,
    readShareLinkIdParam,
    shareLinkAddress,
  } from '$lib/music/library/addresses';
  import { errorText } from '$lib/music/library/songActions';
  import type { MusicError, ShareLinkPage } from '$lib/music/contract';
  import type { ShareNote } from '$lib/music/shareNotes';
  import {
    addShared,
    editShared,
    noteOf,
    playShared,
    practiseShared,
    readSharedFile,
    sharedFacts,
    type SharedFacts,
  } from '$lib/music/sharedSong';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import { t, tInstrument } from '$i18n/binding.svelte';
  import IconWifiOff from '~icons/lucide/wifi-off';
  import { LIBRARY_PATH } from '$lib/music/library/addresses';
  import StatusCard from '../shell/StatusCard.svelte';
  import PageMetadata from '../shell/PageMetadata.svelte';
  import PageHeading from '../shell/PageHeading.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import FloatingDropdown from '../utility/FloatingDropdown.svelte';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip } from '../utility/tooltip';
  import FaEllipsisH from '../icons/FaEllipsisH.svelte';
  import BannerArt from '../theme/BannerArt.svelte';
  import ListenButton from './ListenButton.svelte';
  import ComplexityMark from './library/ComplexityMark.svelte';
  import FactPill from './library/FactPill.svelte';
  import OpenSongTiles, { type OpenWay } from './library/OpenSongTiles.svelte';
  import PlayableMark from './library/PlayableMark.svelte';
  import SongMenuRow from './library/SongMenuRow.svelte';
  import SharedLinkGone from './SharedLinkGone.svelte';
  import SharedSongPlaceholder from './SharedSongPlaceholder.svelte';

  type Shown =
    | { readonly kind: 'loading' }
    | { readonly kind: 'ready'; readonly link: ShareLinkPage }
    /** The link is not on: never made, or ended for good. */
    | { readonly kind: 'gone' }
    | { readonly kind: 'offline' | 'failed' }
    | { readonly kind: 'limited'; readonly error: MusicError };

  /** The link's song as its file was read: undefined while it is read. */
  type FileShown =
    | {
        readonly ok: true;
        readonly song: SerializedSong;
        readonly facts: SharedFacts | null | undefined;
      }
    | { readonly ok: false; readonly kind: 'not-a-song' | 'failed' };

  const appGame = musicGameOf(appGameConfig.id) ?? 'genshin';

  /**
   * The link the server rendered (the route's load): shown until a read in the browser answers, and
   * taken as the answer to the first one, so that the browser does not read again what the page
   * arrived with.
   */
  let { initial = null }: { initial?: ShareLinkPage | null } = $props();
  let initialTaken = false;

  const id = $derived(readShareLinkIdParam(page.params.id));
  /** Raised to read the link again: "Try again", back online, its song moved on. */
  let reads = $state(0);
  let requests = 0;
  /** The number of the newest read of the link: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void id;
    void reads;
    void music.service;
    return ++requests;
  });
  let answer = $state.raw<{ readonly request: number; readonly shown: Shown } | null>(null);
  const fromServer = $derived(
    initial !== null && initial.id === id && answer === null ? initial : null
  );
  const shown: Shown = $derived(
    id === null
      ? { kind: 'gone' }
      : answer !== null && answer.request === request
        ? answer.shown
        : fromServer !== null
          ? { kind: 'ready', link: fromServer }
          : { kind: 'loading' }
  );
  const link = $derived(shown.kind === 'ready' ? shown.link : null);
  /** The picture a link to this page shows: the shared song's own, drawn for it, once the link is read. */
  const picture = $derived(sharePicture(link, page.url.origin));
  /** The title the page shows: the one the service let through, never the file's own name. */
  const title = $derived(link?.title ?? t('shared_song:a_shared_song'));
  const otherGame = $derived(link !== null && link.game !== appGame);

  /** Whether there is a connection, as the browser last said. */
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  let alive = true;

  /** The file of the link's song at its version, by `<link>:<version>`. */
  let file = $state.raw<{ readonly key: string; readonly shown: FileShown | undefined } | null>(
    null
  );
  let fileReads = $state(0);
  let fileRequest = 0;
  /** The versions whose file was answered as moved on once: a second time it is a failure. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping of the reads, never shown
  const movedOnce = new Set<string>();
  /**
   * The version whose file failed because the song moved on, while the page still names it: the
   * edge keeps a link's page a minute (KEEP_SECONDS.song), so asking for that file again cannot
   * help. Trying again then reads the page again, and so does a timer once the minute is over.
   */
  let staleFile: string | null = null;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  /** A little over the minute the edge keeps a link's page. */
  const STALE_PAGE_MS = 65_000;
  const keyOf = (of: ShareLinkPage) => `${of.id}:${of.version}`;
  const fileShown = $derived(link !== null && file?.key === keyOf(link) ? file.shown : undefined);
  const song = $derived(fileShown?.ok === true ? fileShown.song : null);
  const facts = $derived(fileShown?.ok === true ? fileShown.facts : undefined);

  /** The note this device keeps of the song added from this link, while that song is here. */
  let note = $state.raw<{ readonly link: string; readonly note: ShareNote | null } | null>(null);
  const kept = $derived(note !== null && note.link === id ? note.note : null);
  const newer = $derived(kept !== null && link !== null && link.version > kept.version);

  /** The one action under way on the page: a second press waits for it to settle. */
  let pressing = $state<'play' | 'practice' | 'approaching' | 'edit' | 'add' | 'open' | null>(null);

  const instruments = $derived(
    facts == null ? '' : [...new Set(facts.instruments)].map(tInstrument).join(', ')
  );
  /**
   * The page's description for search engines and link previews: the game, as the server renders
   * it, and the instruments once the file is read on this device (the link's page names none, and
   * its file stays out of the page the server renders).
   */
  const description = $derived.by(() => {
    const app = APP_NAMES[link?.game ?? appGame];
    return instruments === ''
      ? t('shared_song:page_description', { app })
      : t('shared_song:page_description_instruments', { app, instruments });
  });

  onMount(() => {
    return () => {
      alive = false;
      clearTimeout(staleTimer);
    };
  });

  // The link, read again with each new request.
  $effect(() => {
    const asked = { request, id, service: untrack(() => music.service) };
    untrack(() => void readLink(asked));
  });

  // The link shown, counted once as it first shows (library.share.opened, link).
  let opened: string | null = null;
  $effect(() => {
    if (link === null || link.id === opened) return;
    opened = link.id;
    emit('library.share.opened', { detail: 'link' });
  });

  // The song's file, at the link's version, once the service has started.
  $effect(() => {
    const of = link;
    const service = music.service;
    void fileReads;
    if (of === null || service === null) return;
    untrack(() => void readFile(of));
  });

  // What this device remembers of the link, read again whenever the person's songs change.
  $effect(() => {
    const at = id;
    void songsStore.songs.length;
    if (at === null || !music.on) return;
    untrack(() => void readNote(at));
  });

  async function readLink(asked: {
    request: number;
    id: string | null;
    service: typeof music.service;
  }) {
    if (asked.service === null || asked.id === null) return;
    if (!initialTaken && initial !== null && initial.id === asked.id) {
      initialTaken = true;
      answer = { request: asked.request, shown: { kind: 'ready', link: initial } };
      return;
    }
    let next: Shown;
    try {
      const got = await asked.service.public.shares.get({ id: asked.id });
      if (got.ok) next = { kind: 'ready', link: got.value };
      else if (got.error.code === 'SHARE_LINK_NOT_FOUND') next = { kind: 'gone' };
      else if (got.error.code === 'RATE_LIMITED') next = { kind: 'limited', error: got.error };
      else if (got.error.code === 'NO_ANSWER') next = { kind: online ? 'failed' : 'offline' };
      else next = { kind: 'failed' };
    } catch (error) {
      console.error('music: the shared song was not read', error);
      next = { kind: online ? 'failed' : 'offline' };
    }
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, shown: next };
  }

  async function readFile(of: ShareLinkPage) {
    const service = music.service;
    const key = keyOf(of);
    if (service === null || (file?.key === key && file.shown?.ok !== false)) return;
    const req = ++fileRequest;
    file = { key, shown: undefined };
    const read = await readSharedFile(service, of);
    if (!alive || req !== fileRequest) return;
    if (!read.ok && read.kind === 'moved') {
      // The song moved on since its page was read (or the link ended): the link is read again, once
      // for each version, so that an answer kept a little longer than the file does not go round.
      if (!movedOnce.has(key)) {
        movedOnce.add(key);
        // Cleared, so that a page read again at the same version (the edge keeps it a minute) reads
        // the file again instead of waiting on this read, which has ended.
        file = null;
        reads += 1;
        return;
      }
      file = { key, shown: { ok: false, kind: 'failed' } };
      staleFile = key;
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => {
        if (alive && staleFile === key) retryFile();
      }, STALE_PAGE_MS);
      return;
    }
    if (!read.ok) {
      file = {
        key,
        shown: { ok: false, kind: read.kind === 'not-a-song' ? 'not-a-song' : 'failed' },
      };
      return;
    }
    // Shown at once, so that Play and Add never wait for the facts.
    file = { key, shown: { ok: true, song: read.song, facts: undefined } };
    let worked: SharedFacts | null = null;
    try {
      worked = await sharedFacts(read.song);
    } catch (error) {
      console.warn('music: the facts of the shared song were not worked out', error);
    }
    if (!alive || req !== fileRequest) return;
    file = { key, shown: { ok: true, song: read.song, facts: worked } };
  }

  /**
   * Tries the file again: when it failed because the song moved on, by reading the link's page
   * again, for the version it names now; otherwise by asking for the same file again.
   */
  function retryFile() {
    if (staleFile !== null) {
      movedOnce.delete(staleFile);
      staleFile = null;
      clearTimeout(staleTimer);
      reads += 1;
    } else {
      fileReads += 1;
    }
  }

  async function readNote(of: string) {
    const found = await noteOf(of);
    if (!alive || id !== of) return;
    note = { link: of, note: found };
  }

  /**
   * Runs one of the page's actions, unless one is under way: it ends before another starts. `still`
   * says whether the person is still on this page, for this link.
   */
  async function act(
    which: NonNullable<typeof pressing>,
    run: (still: () => boolean) => Promise<void>
  ) {
    if (pressing !== null) return;
    const asked = id;
    pressing = which;
    try {
      await run(() => alive && id === asked);
    } finally {
      if (alive) pressing = null;
    }
  }

  function add(of: ShareLinkPage, adding: SerializedSong) {
    void act('add', async (still) => {
      const songId = await addShared(of, adding);
      if (songId !== null && still()) note = { link: of.id, note: { songId, version: of.version } };
    });
  }

  /**
   * Listen: the song as its file was read, played on the page; off until the file is read. Every
   * version of the link is a listen of its own.
   */
  const listen: ListenRequest | null = $derived.by(() => {
    if (link === null) return null;
    const of = link;
    return {
      key: `shared:${of.id}:${of.version}`,
      name: title,
      author: of.author === null ? null : `@${of.author.handle}`,
      page: shareLinkAddress(of.id, of.title),
      song: async () => {
        if (song === null) throw new Error('the shared song is not read yet');
        return song;
      },
    };
  });

  /**
   * The ways to open the song, as a Library song's page has them: Play, which keeps nothing, then
   * Practice, Approach and Edit a copy, which add the song first when there is no copy from this
   * link, and say so to a screen reader.
   */
  const ways = $derived.by((): OpenWay[] => {
    if (link === null) return [];
    const of = link;
    const file = song;
    const copy = kept?.songId ?? null;
    const off = file === null || pressing !== null;
    const first = copy === null ? `. ${t('shared_song:adds_first')}` : '';
    const added = (songId: string | null, still: () => boolean) => {
      if (songId !== null && still()) note = { link: of.id, note: { songId, version: of.version } };
    };
    const modes = (['practice', 'approaching'] as const).map((mode) => ({
      id: mode,
      Icon: mode === 'practice' ? IconCrosshairs : IconApproach,
      word: mode === 'practice' ? t('library_song:practice') : t('library_song:approach'),
      hint: mode === 'practice' ? t('library_song:practice_hint') : t('library_song:approach_hint'),
      label: `${
        mode === 'practice'
          ? t('library_song:practice_song', { song_name: title })
          : t('library_song:approach_song', { song_name: title })
      }${first}`,
      disabled: off,
      tooltip: undefined,
      run: () => {
        if (file !== null)
          void act(mode, async (still) =>
            added(await practiseShared(of, file, mode, copy, still), still)
          );
      },
    }));
    return [
      {
        id: 'play',
        Icon: IconPlayMusic,
        word: t('library_song:play'),
        hint: t('library_song:play_hint'),
        label: t('library_song:play_song', { song_name: title }),
        disabled: off,
        tooltip: undefined,
        run: () => {
          if (file !== null) void act('play', (still) => playShared(file, still).then(() => {}));
        },
      },
      ...modes,
      {
        id: 'edit',
        Icon: IconPenToSquare,
        word: t('library_song:edit_copy'),
        hint: t('library_song:edit_copy_hint'),
        label: `${t('library_song:edit_copy_song', { song_name: title })}${first}`,
        disabled: off,
        tooltip: undefined,
        run: () => {
          if (file !== null)
            void act('edit', async (still) =>
              added(await editShared(of, file, title, copy, still), still)
            );
        },
      },
    ];
  });

  /** The page's "⋯", where focus goes back once a report started from it ends. */
  let titleRow: HTMLDivElement | null = $state(null);
</script>

<svelte:window
  ononline={() => {
    online = true;
    if (shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
    else if (fileShown?.ok === false && fileShown.kind === 'failed') retryFile();
  }}
  onoffline={() => (online = false)}
/>

{#if shown.kind === 'gone'}
  <SharedLinkGone slug={page.params.slug} />
{:else}
  <PageMetadata image={picture} text={documentTitle(title)} {description} />
  <PageHeading text={title} />
  {#if shown.kind === 'ready' && link !== null}
    {@const sharer = link.author}
    <div class={['shared-card', 'glass']}>
      <BannerArt height="15rem" />
      <header class="shared-head">
        <span class="shared-eyebrow">
          <IconShareNodes aria-hidden="true" />
          {t('shared_song:eyebrow')}
        </span>
        <div class="shared-title-row" bind:this={titleRow}>
          <h2 class="shared-title">{title}</h2>
          <FloatingDropdown
            surface="shared.song-menu"
            Icon={FaEllipsisH}
            class="shared-more"
            offset={2.75}
            tooltip={t('settings:more_options')}
          >
            <SongMenuRow
              disabled={!online}
              text={t('library_song:report')}
              reason={online ? null : t('library_song:offline')}
              onclick={() =>
                void report(
                  { about: 'share-link', id: link.id, title },
                  titleRow?.querySelector('.shared-more button') ?? null
                )}
            >
              {#snippet icon()}<IconFlag />{/snippet}
            </SongMenuRow>
          </FloatingDropdown>
        </div>
        {#if sharer !== null}
          <AppLink class="shared-by" href={authorPagePath(sharer.id, sharer.handle)}>
            {t('shared_song:shared_by', { name: `@${sharer.handle}` })}
          </AppLink>
        {/if}
        <div class="shared-facts">
          {#if otherGame}
            <span class={['shared-game-mark', hasTooltip(true)]}>
              <FactPill accent>{t('library_song:made_for', { app: APP_NAMES[link.game] })}</FactPill
              >
              <Tooltip style="left:0;width:max-content;max-width:14rem">
                {t('library:other_game', { app: APP_NAMES[link.game] })}
              </Tooltip>
            </span>
          {/if}
          {#if facts === undefined && fileShown?.ok !== false}
            <!-- Worked out from the file, on this device: their places held until then. -->
            {#each [6, 8, 7] as width, index (index)}
              <span class="shared-fact-placeholder" style="width:{width}rem" aria-hidden="true"
              ></span>
            {/each}
          {:else if facts != null}
            <FactPill>{t(`library:kind_${facts.kind}`)}</FactPill>
            <FactPill>
              <ComplexityMark level={facts.complexity} tooltip={false} labelled />
            </FactPill>
            <FactPill>
              <PlayableMark fit={facts.keyboardFit} instrument={facts.fitOn} />
            </FactPill>
            {#if instruments !== ''}
              <FactPill title={instruments}
                ><IconMusic aria-hidden="true" /><span class="fact-pill-text">{instruments}</span
                ></FactPill
              >
            {/if}
          {/if}
        </div>
      </header>

      {#if fileShown?.ok === false}
        <div class={['shared-line', 'glass-plain']} role="status">
          <span class="shared-line-words">
            <span class="shared-line-badge" aria-hidden="true">
              {#if fileShown.kind === 'failed' && !online}
                <IconWifi />
              {:else}
                <IconTriangleExclamation />
              {/if}
            </span>
            <span>
              {fileShown.kind === 'not-a-song'
                ? t('shared_song:not_a_song')
                : online
                  ? t('shared_song:not_loaded')
                  : t('library_song:offline')}
            </span>
          </span>
          {#if fileShown.kind === 'failed' && online}
            <AppButton onclick={retryFile}>{t('library:try_again')}</AppButton>
          {/if}
        </div>
      {/if}

      <!-- Listen in the accent; then the person's copy once they added it from this link, else
           "Add to my songs", and "Add the new version" once the song changed since. -->
      <div class="shared-actions">
        {#if listen !== null}
          <ListenButton song={listen} labelled class="shared-listen" disabled={song === null} />
        {/if}
        {#if kept !== null}
          {@const copy = kept.songId}
          <AppButton
            class={['shared-keep', 'shared-keep-again']}
            disabled={pressing !== null}
            onclick={() => void act('open', () => revealInPlayer(copy))}
          >
            {#snippet icon()}<IconFolderOpen />{/snippet}
            {t('shared_song:open_copy')}
          </AppButton>
        {/if}
        {#if kept === null || newer}
          <AppButton
            class="shared-keep"
            disabled={song === null || pressing !== null}
            ariaLabel={kept === null ? t('shared_song:add_song', { song_name: title }) : undefined}
            onclick={() => {
              if (song !== null) add(link, song);
            }}
          >
            {#snippet icon()}
              {#if pressing === 'add'}
                <IconSpinner class="listen-spinner" />
              {:else if kept === null}
                <IconPlus />
              {:else}
                <IconRotate />
              {/if}
            {/snippet}
            {kept === null ? t('shared_song:add') : t('shared_song:add_new_version')}
          </AppButton>
        {/if}
      </div>
      {#if kept !== null}
        <p class="shared-note">
          {newer ? t('shared_song:changed_since') : t('shared_song:added_before')}
        </p>
      {/if}
      <OpenSongTiles {ways} {pressing} />
    </div>
  {:else if shown.kind === 'loading'}
    <div aria-busy="true"><SharedSongPlaceholder /></div>
  {:else}
    <StatusCard
      centered
      level={2}
      title={shown.kind === 'offline'
        ? t('account:offline_title')
        : t('shared_song:load_failed_title')}
      tag={shown.kind === 'offline'
        ? t('account:offline_tag')
        : shown.kind === 'limited'
          ? '429'
          : undefined}
      tagTone={shown.kind === 'offline' ? 'neutral' : 'danger'}
      back={{ href: LIBRARY_PATH, label: t('library:title') }}
    >
      {#snippet tagIcon()}
        {#if shown.kind === 'offline'}
          <IconWifiOff aria-hidden="true" />
        {/if}
      {/snippet}
      <p>
        {#if shown.kind === 'offline'}
          {t('library:offline')}
        {:else if shown.kind === 'limited'}
          {errorText(shown.error)}
        {:else}
          {t('library:no_answer')}
        {/if}
      </p>
      {#snippet actions()}
        {#if shown.kind !== 'offline'}
          <AppButton cssVar="accent" onclick={() => (reads += 1)}>
            {t('library:try_again')}
          </AppButton>
        {/if}
        <AppLink class="status-action-link" href={LIBRARY_PATH}>
          {t('shared_song:open_library')}
        </AppLink>
      {/snippet}
    </StatusCard>
  {/if}
{/if}

<style>
  .shared-card {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
    min-width: 0;
    margin-top: 0.5rem;
    padding: 1.625rem 1.75rem 1.5rem;
    border-radius: var(--radius-panel);
  }

  /* Over the banner art, which is drawn first. */
  .shared-head,
  .shared-line,
  .shared-actions,
  .shared-note {
    position: relative;
  }

  .shared-head {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }

  .shared-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .shared-title-row {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
  }

  .shared-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 2.875rem;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .shared-title-row :global(.shared-more) {
    flex-shrink: 0;
  }

  /* The "⋯", drawn as a song's page draws its own (SongPage): an inner tile, a finger's size. */
  .shared-title-row :global(.shared-more > .song-button) {
    width: 2.75rem;
    height: 2.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, var(--inner-tile));
    border-radius: 0.625rem;
    background-color: rgb(var(--primary-rgb));
    background-image: linear-gradient(var(--inner-tile), var(--inner-tile));
    font-size: 1.125rem;
  }

  .shared-title-row :global(.shared-more.floating-dropdown-active > .song-button) {
    background-image: none;
  }

  .shared-title-row :global(.shared-more > .song-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .shared-title-row :global(.shared-more .floating-dropdown-children) {
    min-width: 12rem;
  }

  /* Who shared it: a finger's height, reaching over the line's own. */
  .shared-head :global(.shared-by) {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    min-height: 2.75rem;
    margin: -0.375rem 0;
    border-radius: 0.375rem;
    color: inherit;
    font-size: 1.0625rem;
    font-weight: 600;
    text-decoration: none;
  }

  @media (hover: hover) {
    .shared-head :global(.shared-by:hover) {
      text-decoration: underline;
    }
  }

  .shared-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }

  .shared-game-mark {
    display: inline-flex;
    position: relative;
  }

  .shared-fact-placeholder {
    height: 2rem;
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
  }

  .shared-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    font-weight: 600;
  }

  .shared-line {
    --banner-tone: var(--orange);
    min-height: 3rem;
    padding: 0.5rem 0.625rem 0.5rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--banner-tone) 65%, transparent);
    border-radius: var(--radius-card);
    background-color: color-mix(in srgb, var(--banner-tone) 12%, var(--glass-fill));
  }

  .shared-line-words {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.625rem;
    min-height: 2rem;
  }

  .shared-line-badge {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    background-color: color-mix(in srgb, var(--banner-tone) 18%, transparent);
    color: var(--banner-tone);
    font-size: 1rem;
  }

  /* Two equal buttons under a line, as a song's page has them: Listen in the accent, and the
     outlined one that keeps it, or the quiet tile that opens the copy kept. No button is narrower
     than its label: when a label does not fit in half the line, they stack, each the full width,
     and a phone upright stacks them always (below), as a song's page does. */
  .shared-actions {
    --shared-actions-gap: 0.625rem;
    display: flex;
    flex-wrap: wrap;
    gap: var(--shared-actions-gap);
    padding-top: 1.125rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
  }

  .shared-actions :global(.app-button) {
    display: inline-flex;
    flex: 1 1 calc(50% - var(--shared-actions-gap));
    justify-content: center;
    align-items: center;
    gap: 0.625rem;
    min-width: max-content;
    height: 3.25rem;
    margin: 0;
    padding: 0 1.375rem;
    border-radius: 0.75rem;
    white-space: nowrap;
  }

  .shared-actions :global(.shared-listen) {
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.1875rem;
    font-weight: 800;
  }

  .shared-actions :global(.shared-keep) {
    border: 2px solid var(--accent);
    background-color: transparent;
    box-shadow: none;
    color: var(--primary-text);
    font-size: 1.125rem;
    font-weight: 700;
  }

  .shared-actions :global(.shared-keep-again) {
    border: 0;
    padding: 0 calc(1.375rem + 2px);
    background-color: var(--inner-tile);
    box-shadow: var(--bevel);
  }

  .shared-actions :global(.shared-keep svg) {
    flex-shrink: 0;
    color: var(--accent);
  }

  .shared-actions :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .shared-note {
    margin: -0.375rem 0 0;
    color: var(--text-quiet);
    font-size: 0.9375rem;
    font-weight: 500;
  }

  @media only screen and (max-width: 920px) {
    .shared-card {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .shared-title {
      font-size: 1.875rem;
    }

    .shared-actions {
      --shared-actions-gap: 0.5rem;
    }

    .shared-actions :global(.app-button) {
      height: 3rem;
      padding: 0 1rem;
    }

    .shared-actions :global(.shared-keep-again) {
      padding: 0 calc(1rem + 2px);
    }
  }

  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .shared-actions :global(.app-button) {
      flex-basis: 100%;
    }
  }
</style>
