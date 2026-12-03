<script lang="ts">
  /**
   * The check of a reader with no sign-in, on the library's pages (the library's home, a song's page,
   * an author's profile), where a Reader Pass is first needed [0042]: Turnstile, its script loaded
   * only here and only while the music switch is on, in a build with a site key; else a stand-in
   * (library/readerCheck.ts). As the page opens, once the start has read who is signed in, the pass
   * is asked for, so that it is ready by the first listen; signed out that runs the check, which most
   * people never see. Drawn in the page's corner, where a doubtful reader's checkbox shows.
   *
   * MusicShell places one on every page with `prepare` off: it asks for nothing as the page opens,
   * and runs only when a file is read there with no pass to read it with, as the Download of a newer
   * version in the person's own songs does; a library page's or the Player's Library tab's own takes
   * its place while it is open.
   */
  import { untrack } from 'svelte';
  import { music } from '$lib/music/switch.svelte';
  import { demoCheckVerdict, demoChosen } from '$lib/music/demoChoice';
  import { READER_CHECK_SITE_KEY } from '$lib/sync/config';
  import { readerPasses, useReaderCheck } from '$lib/music/library/readerPass';
  import { standInCheck, turnstileCheck } from '$lib/music/library/readerCheck';

  let { prepare = true }: { prepare?: boolean } = $props();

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
