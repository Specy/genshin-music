<script lang="ts">
  /**
   * The check of a reader with no sign-in, on the library's pages (the library's home, a song's page,
   * an author's profile), where a Reader Pass is first needed [0042]: Turnstile, its script loaded
   * only here and only while the music switch is on, in a build with a site key; else a stand-in;
   * and where it cannot load, proof of work in Web Workers, which shows nothing [0046]
   * (library/readerCheck.ts, pageCheck). Once the page shows a song the person could play, and the
   * start has read who is signed in, the pass is asked for, so that it is ready by the first listen;
   * signed out that runs the check, which most people never see. Drawn in the page's corner, where a
   * doubtful reader's checkbox shows.
   *
   * A page that shows no song (an empty library, a search with no results, the Player's tab while it
   * is closed) passes `prepare` off: it asks for nothing, and loads nothing of Turnstile, until a file
   * is first read there with no pass to read it with, when its check runs. MusicShell places one on
   * every page with `prepare` off for the same, as the Download of a newer version in the person's own
   * songs reads a file; a library page's or the Player's Library tab's own takes its place while it is
   * open.
   *
   * A page that reads no file as it shows its songs (the library's home, an author's profile, the
   * Player's tab) passes `onIntent`: it asks for the pass only once the pointer, a finger or the
   * keyboard comes onto a Listen, Play or Download (READS_FILE), so that a visit that plays nothing
   * calls the service's Worker for no pass. Turnstile's script is loaded as the page shows its songs,
   * as before, so that the check after the pointer comes is short; the first press can still wait a
   * moment for it. A song's page reads its file at once, for its sheet, and asks as it shows.
   */
  import { untrack } from 'svelte';
  import { music } from '$lib/music/switch.svelte';
  import { demoCheckVerdict, demoChosen } from '$lib/music/demoChoice';
  import { READER_CHECK_SITE_KEY } from '$lib/sync/config';
  import { readerPasses, useReaderCheck } from '$lib/music/library/readerPass';
  import { READS_FILE } from '$lib/music/library/readsFile';
  import { loadTurnstile, pageCheck } from '$lib/music/library/readerCheck';

  /** The events by which a press is near: a pointer or a finger comes onto a button, or the keyboard. */
  const INTENT_EVENTS = ['pointerover', 'focusin'] as const;

  let {
    prepare,
    onIntent = false,
  }: {
    /** Whether to ask for the pass: the page shows at least one song the person could play. */
    prepare: boolean;
    /** Whether to wait for a Listen, Play or Download to be near before asking. */
    onIntent?: boolean;
  } = $props();

  let container = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const place = container;
    if (!music.on || place === null) return;
    const check = pageCheck(place, READER_CHECK_SITE_KEY, demoChosen() ? demoCheckVerdict() : null);
    const release = untrack(() => useReaderCheck(check));
    return () => {
      release();
      check.close();
    };
  });

  $effect(() => {
    const service = music.service;
    void music.session;
    // Once the start is done, or while sync waits for the songs' storage (music.syncWaits), when
    // the page is read as for nobody signed in until it starts.
    if (!prepare || !(music.ready || music.syncWaits) || service === null) return;
    if (!onIntent) {
      untrack(() => readerPasses.prepare(service));
      return;
    }
    // Turnstile's script, which asks the service's Worker nothing, loaded now: the check then takes
    // less time between the pointer coming onto a button and its press.
    if (READER_CHECK_SITE_KEY !== '' && !demoChosen()) void loadTurnstile();
    const near = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest(`[${READS_FILE}]`) === null)
        return;
      stop();
      readerPasses.prepare(service);
    };
    const stop = () => {
      for (const type of INTENT_EVENTS) document.removeEventListener(type, near, true);
    };
    for (const type of INTENT_EVENTS)
      document.addEventListener(type, near, { capture: true, passive: true });
    return stop;
  });
</script>

<div class="reader-check" bind:this={container}></div>

<style>
  .reader-check {
    position: fixed;
    right: 1rem;
    bottom: 1rem;
    z-index: 20;
  }

  .reader-check:empty {
    display: none;
  }
</style>
