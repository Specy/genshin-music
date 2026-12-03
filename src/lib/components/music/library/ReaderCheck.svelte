<script lang="ts">
  /**
   * The check of a reader with no sign-in, on the library's pages (the library's home, a song's page,
   * an author's profile), where a Reader Pass is first needed [0042]: Turnstile, its script loaded
   * only here and only while the music switch is on, in a build with a site key; else a stand-in
   * (library/readerCheck.ts). Once the page shows a song the person could play, and the start has
   * read who is signed in, the pass is asked for, so that it is ready by the first listen; signed out
   * that runs the check, which most people never see. Drawn in the page's corner, where a doubtful
   * reader's checkbox shows.
   *
   * A page that shows no song (an empty library, a search with no results, the Player's tab while it
   * is closed) passes `prepare` off: it asks for nothing, and loads nothing of Turnstile, until a file
   * is first read there with no pass to read it with, when its check runs. MusicShell places one on
   * every page with `prepare` off for the same, as the Download of a newer version in the person's own
   * songs reads a file; a library page's or the Player's Library tab's own takes its place while it is
   * open.
   */
  import { untrack } from 'svelte';
  import { music } from '$lib/music/switch.svelte';
  import { demoCheckVerdict, demoChosen } from '$lib/music/demoChoice';
  import { READER_CHECK_SITE_KEY } from '$lib/sync/config';
  import { readerPasses, useReaderCheck } from '$lib/music/library/readerPass';
  import { standInCheck, turnstileCheck } from '$lib/music/library/readerCheck';

  /** Whether to ask for the pass now: the page shows at least one song the person could play. */
  let { prepare }: { prepare: boolean } = $props();

  let container = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const place = container;
    if (!music.on || place === null) return;
    const check =
      READER_CHECK_SITE_KEY === '' || demoChosen()
        ? { ...standInCheck(demoChosen() ? demoCheckVerdict() : 'passed'), close() {} }
        : turnstileCheck(place, READER_CHECK_SITE_KEY);
    const release = untrack(() => useReaderCheck(check));
    return () => {
      release();
      check.close();
    };
  });

  $effect(() => {
    const service = music.service;
    void music.session;
    if (!prepare || !music.ready || service === null) return;
    untrack(() => readerPasses.prepare(service));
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
