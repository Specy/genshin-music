<script lang="ts">
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import { page } from '$app/state';
  import isMobile from 'is-mobile';
  import { homeStore } from '$stores/HomeStore.svelte';
  import '$stores/LogsStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { themeStore } from '$stores/ThemeStore.svelte';
  import { keyBinds } from '$stores/KeybindsStore.svelte';
  import { pwaStore, wantsInstallGuide } from '$stores/PwaStore.svelte';
  import AppButton from '$lib/components/inputs/AppButton.svelte';
  import AppLink from '$lib/components/AppLink.svelte';
  import IconDownload from '~icons/fa6-solid/download';
  import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
  import { AudioProvider } from '$lib/providers/AudioProvider';
  import { MIDIProvider } from '$lib/providers/MIDIProvider';
  import { metronome } from '$lib/audio/Metronome';
  import { setupProtocol } from '$lib/protocol/appProtocol';
  import { browserHistoryStore } from '$stores/BrowserHistoryStore';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { sayIfDamaged } from '$stores/storageMessages';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { linkServices } from '$core/Services/globalServices';
  import { settingsService } from '$core/Services/SettingsService';
  import { fileService } from '$core/Services/FileService';
  import { checkIfneedsUpdate } from '$core/needsUpdate';
  import { screenNavigated, startTelemetry } from '$lib/telemetry/start';
  import { scheduleStorageSurvey } from '$core/Services/storageSurvey';
  import { library, libraryReady, onceReady } from '$core/Services/library';
  import { whenStorageNotKept } from '$core/Services/Database/keepStorage';
  import { delay, setIfInTWA } from '$core/utils/Utilities';
  import { isLandscapeOnlyPath } from './landscapeOnlyRoutes';
  import { browserFullscreen } from './browserFullscreen.svelte';
  import IconExpand from '~icons/fa6-solid/expand';
  import * as serviceWorker from '$lib/serviceWorkerRegistration';
  import {
    APP_NAME,
    APP_VERSION,
    LANG_PREFERENCE_KEY_NAME,
    UPDATE_MESSAGE,
  } from '$core/legacyConfig';
  import { AVAILABLE_LANGUAGES, i18n, setI18nLanguage, type AppLanguage } from '$i18n/i18n';
  import { cookieLanguage } from '$i18n/languageChoice';
  import { t } from '$i18n/binding.svelte';
  import rotateImg from '$lib/assets/images/rotate.svg';
  import { applyAppScale, readStoredAppScale } from './appScale';
  import { startMusic, stopMusic } from '$lib/music/switch.svelte';
  import { remindToBackUp } from '$lib/music/songPlaces.svelte';

  // Effects-only orchestrator: no visual output except the rotate-screen
  // overlay markup below. Each block is commented with what it does.

  // True until onMount says otherwise: the screen that asks to turn the device is server-rendered,
  // and it shows only upright, which is almost always a phone or a tablet, so the phone's picture
  // and words are the ones to draw first. A tall desktop window swaps to its own once mounted.
  let isOnMobile = $state(true);
  // The rotate screen's install button points at the add-to-home-screen guide where the browser
  // has no install prompt to offer (PwaStore's wantsInstallGuide). Browser only, so set on mount.
  let showInstallGuide = $state(false);
  // Whether the rotate screen offers the browser's fullscreen, locked to landscape
  // (browserFullscreen.svelte.ts). Browser only, so set on mount.
  let offerLandscape = $state(false);

  // THE ROTATE WARNING IS NOT GLOBAL: it covers only the pages landscapeOnlyRoutes.ts lists.
  // Not to be confused with the '/blog' string in the dormant home-popup wiring further down -
  // that one gates the OLD home overlay, not this.
  //
  // Read from $app/state's `page` (not a one-shot at mount) so a client-side navigation between
  // a warned and a de-warned route flips the overlay without a reload. The ORIENTATION half of
  // the condition stays in CSS (@media (orientation: portrait) on .rotate-screen).
  const isLandscapeOnlyRoute = $derived(isLandscapeOnlyPath(page.url.pathname));

  // A phone locked to landscape for those pages (the button below, or the rail's fullscreen
  // button) lets go of the lock on any other page: they read upright as well.
  $effect(() => {
    if (!isLandscapeOnlyRoute) browserFullscreen.release('landscape-pages');
  });

  // The App's errors (uncaught errors, unhandled rejections, and console.error outside localhost,
  // where the native console stays for development) are heard by the error log itself, from the
  // moment its module loads ($stores/LogsStore.svelte.ts, createErrorLog of
  // @specy/specy-client/errors): earlier than this component mounts, and with nothing to undo.

  // A damaged song (its notes gone or unreadable) read by a press that does not catch it: said, with
  // where to restore it, as every place that opens a song says it (storageMessages.ts). The error
  // log keeps the rejection itself, as it keeps any other.
  onMount(() => {
    const sayDamaged = (event: PromiseRejectionEvent) => sayIfDamaged(event.reason);
    window.addEventListener('unhandledrejection', sayDamaged);
    return () => window.removeEventListener('unhandledrejection', sayDamaged);
  });

  type VirtualKeyboard = {
    overlaysContent: boolean;
  };

  function getVirtualKeyboard(): VirtualKeyboard | undefined {
    return (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;
  }

  onMount(() => {
    async function registerServiceWorker() {
      try {
        const virtualKeyboard = getVirtualKeyboard();
        if (virtualKeyboard) {
          virtualKeyboard.overlaysContent = true;
          console.warn('virtual keyboard supported');
        } else {
          console.warn('virtual keyboard not supported');
        }
        setIfInTWA();
        console.log('Registering service worker');
        await serviceWorker.register({
          onUpdate: async (registration) => {
            await delay(3000);
            // Not while storage is not ready: the question would open over the storage gate,
            // which says what to do then (StorageGate.svelte). Asked once it is ready.
            await libraryReady();
            // `i18n.t(...)`, not the reactive `t` from
            // $i18n/binding.svelte used elsewhere in this file:
            // this question is resolved once at call time, not
            // re-rendered on language change.
            const shouldUpdate = await asyncConfirm(i18n.t('logs:update_available'), false);
            if (!shouldUpdate) return;
            registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
            localStorage.setItem(APP_NAME + '_repeat_update_notice', 'true');
            await delay(1000);
            window.location.reload();
          },
        });
      } catch (error) {
        console.error(error);
      }
    }

    console.log('Checking for changelog...');
    void registerServiceWorker();
  });

  // Auto-blurs a focused <input> when the window itself loses focus.
  onMount(() => {
    function handleBlur() {
      const active = document.activeElement;
      if (active && active.tagName === 'INPUT') (active as HTMLElement).blur();
    }

    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  });

  // Persistent-storage capability probe (the first-visit welcome offers the prompt only where the
  // browser has one), mobile detection for the rotate-screen markup, exposing services via
  // linkServices(), and the backup-warning nudge.
  //
  // THE HOME AUTO-OPEN THAT USED TO LEAD THIS BLOCK IS GONE. Home is a page now
  // (routes/+page.svelte -> HomePage.svelte); nothing opens the old popup, so nothing seeds it.
  // What was removed, if the popup is ever restored (see HomeContent.svelte's header for the rest
  // of the revert): read APP_NAME + '_ShowHome' from localStorage, defaulting a missing value to
  // 'true', AND it with `!window.location.pathname.startsWith('/blog')` (raw pathname, not
  // appPathname() - the one deliberate exception to that convention, and a latent no-root bug that
  // let the overlay show on blog pages behind a base prefix), then setState canShow/visible to that
  // result with isInPosition: false.
  onMount(() => {
    homeStore.setState({
      hasPersistentStorage: Boolean(navigator.storage && navigator.storage.persist),
    });
    // Said once per page load, when asking to keep the storage was refused and there are songs.
    whenStorageNotKept(() =>
      logger.warn(
        t('toast:storage_not_persisted'),
        t('settings:memory_not_persisted_description').replace(/\s+/g, ' ').trim()
      )
    );
    isOnMobile = 'ontouchstart' in window || isMobile();
    showInstallGuide = wantsInstallGuide();
    offerLandscape = browserFullscreen.available();
    checkIfneedsUpdate();
    linkServices();
    const shouldShowBackupWarning = settingsService.shouldShowBackupWarning(
      1000 * 60 * 60 * 24 * 7 * 3
    ); //3 weeks
    // Not for a person whose songs are all in their account, once the switch says who that is.
    if (shouldShowBackupWarning)
      remindToBackUp(() => {
        logger.warn(t('toast:backup_reminder'), t('logs:suggest_backup'));
        settingsService.setLastBackupWarningTime(Date.now());
      });
  });

  // File Handling API launch consumer -> confirm -> fileService.importAndLog.
  onMount(() => {
    if (!('launchQueue' in window)) return;
    async function consumer(launchParams: { files?: FileSystemFileHandle[] }) {
      if (launchParams.files && launchParams.files.length) {
        const name = launchParams.files.map((file) => file.name).join(', ');
        const confirmed = await asyncConfirm(
          t('confirm:confirm_import_opened_file', { files_names: name }),
          false
        );
        if (!confirmed) return;
        for (const file of launchParams.files) {
          // one unreadable file must not stop the rest, nor fail silently
          try {
            const blob = (await file.getFile()) as File & { handle?: FileSystemFileHandle };
            blob.handle = file;
            const text = await blob.text();
            const parsedFile = JSON.parse(text);
            if (parsedFile) {
              // importAndLog toasts and logs its own failure before rethrowing
              await fileService.importAndLog(parsedFile).catch(() => {});
            }
          } catch (e) {
            console.error(e);
            logger.error(
              t('toast:file_not_imported'),
              t('logs:error_importing_file', { file_name: file.name })
            );
          }
        }
      }
    }

    // @ts-expect-error launchQueue (File Handling API) not in Window type definitions
    window.launchQueue.setConsumer(consumer);
    return () => {
      // @ts-expect-error launchQueue (File Handling API) not in Window type definitions
      window.launchQueue.setConsumer(() => {});
    };
  });

  // Stored preference -> the cookie the server rendered the page in ($i18n/languageChoice) ->
  // navigator -> exact-then-root match -> 'en'. setI18nLanguage writes the cookie, so the next page
  // the server renders is in this language.
  onMount(() => {
    try {
      const lang = (localStorage.getItem(LANG_PREFERENCE_KEY_NAME) ??
        cookieLanguage(document.cookie) ??
        navigator.language ??
        'en') as string | string[];
      const langName = Array.isArray(lang) ? lang[0] : lang;
      const rootLang = langName.split('-')[0].toLowerCase();
      const langToUse = AVAILABLE_LANGUAGES.includes(langName as AppLanguage)
        ? (langName as AppLanguage)
        : AVAILABLE_LANGUAGES.includes(rootLang as AppLanguage)
          ? (rootLang as AppLanguage)
          : 'en';
      window.document.documentElement.lang = langToUse;
      setI18nLanguage(i18n, langToUse);
    } catch (e) {
      console.error(e);
    }
  });

  // The home page's scale option, on every route and not only where HomeContent is mounted - see
  // appScale.ts.
  onMount(() => {
    applyAppScale(readStoredAppScale());
  });

  onMount(() => {
    async function checkUpdate() {
      await delay(1000);
      const visited = localStorage.getItem(APP_NAME + '_Visited');
      const storedVersion = localStorage.getItem(APP_NAME + '_Version');
      const repeatNotice = localStorage.getItem(APP_NAME + '_repeat_update_notice') === 'true';
      if (!visited) {
        localStorage.setItem(APP_NAME + '_Version', APP_VERSION);
        return;
      }
      if (APP_VERSION !== storedVersion || repeatNotice) {
        logger.info(t('toast:app_updated', { version: APP_VERSION }), UPDATE_MESSAGE);
        localStorage.setItem(APP_NAME + '_repeat_update_notice', 'false');
        localStorage.setItem(APP_NAME + '_Version', APP_VERSION);
      }
    }

    checkUpdate();
  });

  // Usage telemetry ($lib/telemetry, ADR-0022): the person's answer, the sinks, `app.started`.
  // Before the first afterNavigate below runs, so that the first screen's view has somewhere to go.
  onMount(startTelemetry);

  // Once per device, in idle time well after start: what the v4 stores held, read only, as counts.
  // Scheduled only once storage is ready: the survey opens the database raw, and an open of its own
  // made before the move's version change would hold it up or wait behind it (F12). Its connection
  // closes itself on another tab's version change (rawReader.ts).
  onMount(() => {
    let stopSurvey = () => {};
    const stopWaiting = onceReady(() => {
      stopSurvey = scheduleStorageSurvey();
    });
    return () => {
      stopWaiting();
      stopSurvey();
    };
  });

  // Accounts, sync and the Song Library: off unless the switch in music/switch.svelte.ts says
  // otherwise, and then nothing of them starts or is fetched. Started at once, so that the public
  // Song Library works while storage is updating or has failed; sync itself waits for storage to
  // be ready (plan R16, music/start.ts): it takes locks every tab of the App shares and then reads
  // the songs, and a tab that held them while it waited would hang another tab's saves.
  onMount(() => {
    startMusic().catch(console.error);
    return stopMusic;
  });

  // The screen's view fires on every navigation to another path (including the first; a shallow
  // one, or one that only changes the query, is the same screen - $lib/telemetry/screen.ts); addPage
  // is deliberately gated by hasSettledFirstNavigation so the
  // very first (already-current) page isn't added to history again. That flag
  // lives on the store rather than here because HomePage.svelte reads it too,
  // to tell an in-app arrival from a cold load - see its `animateEntry`.
  afterNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    const url = navigation.to?.url;
    if (url) {
      screenNavigated(navigation.to?.route.id ?? null, url.pathname);
      // Raw url.pathname/url.search, not appPathname(): this becomes a
      // LABEL (the history-store entry), not
      // a route comparison, so base-path-stripping doesn't apply here.
      const pagePath = `${url.pathname}${url.search}`;
      if (browserHistoryStore.hasSettledFirstNavigation) {
        browserHistoryStore.addPage(pagePath);
      }
    }
    browserHistoryStore.hasSettledFirstNavigation = true;
  });

  // The returned cleanup below never runs in practice - this component
  // lives for the whole app session in the root layout - but is kept for
  // parity/correctness.
  onMount(() => {
    AudioProvider.init().catch(console.error);
    metronome.init(AudioProvider.getAudioContext());
    // The metronome owns a gain node and a queue of beats committed to the audio clock, none of
    // which AudioProvider's node registry can see, so a context rebuild has to hand it over
    // explicitly. Teardown runs while the outgoing context is still open - stopping a committed
    // beat on a closed one throws - and the rebuilt hook re-creates the node and re-decodes the
    // click samples against the replacement.
    // destroy() stops it and init() does not start anything, so a metronome that was ticking
    // would come back silent while its toggle still read ON - the page-level flags mirror it in
    // component state and nothing would rerun to correct them.
    let metronomeWasRunning = false;
    const disposeTeardown = AudioProvider.onContextTeardown(() => {
      metronomeWasRunning = metronome.running;
      metronome.destroy();
    });
    const disposeRebuilt = AudioProvider.onContextRebuilt((context) => {
      metronome.init(context);
      if (metronomeWasRunning) metronome.start();
      metronomeWasRunning = false;
    });
    KeyboardProvider.create();
    MIDIProvider.init().catch(console.error);
    globalConfigStore.load(); //before songsStore
    // Opens the songs' database and starts the move out of the v4 stores, if any, before anything
    // asks for it. The reads below (the lists, the theme, the protocol) wait until storage is
    // ready, and complete then; none fails for the wait (plan R17).
    library.start();
    songsStore.sync().catch(console.error);
    folderStore.sync().catch(console.error);
    themeStore.sync().catch(console.error);
    keyBinds.load();
    pwaStore.load();
    ThemeProvider.load().catch(console.error);
    // QUIRK: setupProtocol() has no matching cleanup below, unlike
    // Audio/Keyboard/MIDI - preserved as-is, not an oversight.
    setupProtocol().catch(console.error);
    return () => {
      disposeTeardown();
      disposeRebuilt();
      AudioProvider.destroy();
      KeyboardProvider.destroy();
      MIDIProvider.destroy();
      // Symmetry with the init() above. metronome.destroy() stops the scheduler and cancels
      // beats already committed to the audio clock before it drops the gain node.
      metronome.destroy();
    };
  });

  // QUIRK: the two toast messages below are hardcoded English, not run
  // through i18n - not something to translate as a "fix".
  onMount(() => {
    let sources = MIDIProvider.inputs;
    const cb = (inputs: MIDIInput[]) => {
      if (sources.length > inputs.length) logger.warn('MIDI device disconnected');
      else if (inputs.length > 0) logger.warn('MIDI device connected');
      sources = inputs;
    };
    MIDIProvider.addInputsListener(cb);
    return () => {
      MIDIProvider.removeInputsListener(cb);
    };
  });
</script>

<!-- CSS (.rotate-screen) lives in this file's own <style> block below, which supplies the other
     half of the condition: the overlay is `display: none` until @media (orientation: portrait)
     matches. This {#if} is the ROUTE half - see LANDSCAPE_ONLY_ROUTES above for which pages earn a
     warning at all. -->
{#if isLandscapeOnlyRoute}
  <div class="rotate-screen">
    {#if isOnMobile}
      <img src={rotateImg} alt="icon for the rotating screen" />
      <p>{t('home:rotate_screen')}</p>
    {:else}
      <svg
        stroke="currentColor"
        fill="currentColor"
        stroke-width="0"
        viewBox="0 0 448 512"
        height="1em"
        width="1em"
        xmlns="http://www.w3.org/2000/svg"
        ><path
          d="M212.686 315.314L120 408l32.922 31.029c15.12 15.12 4.412 40.971-16.97 40.971h-112C10.697 480 0 469.255 0 456V344c0-21.382 25.803-32.09 40.922-16.971L72 360l92.686-92.686c6.248-6.248 16.379-6.248 22.627 0l25.373 25.373c6.249 6.248 6.249 16.378 0 22.627zm22.628-118.628L328 104l-32.922-31.029C279.958 57.851 290.666 32 312.048 32h112C437.303 32 448 42.745 448 56v112c0 21.382-25.803 32.09-40.922 16.971L376 152l-92.686 92.686c-6.248 6.248-16.379 6.248-22.627 0l-25.373-25.373c-6.249-6.248-6.249-16.378 0-22.627z"
        /></svg
      >
      <p>{t('home:expand_screen')}</p>
    {/if}
    <!-- The install button's room is kept whether or not there is a button to put in it: the
         browser's install prompt can arrive well after the page, and the picture and words above
         must not move when it does. -->
    <div class="rotate-screen-install">
      {#if isOnMobile}
        {#if pwaStore.state.installEvent}
          <AppButton onclick={() => pwaStore.install().catch(() => {})} cssVar="accent">
            <IconDownload aria-hidden="true" />
            {t('home:install_app')}
          </AppButton>
        {:else if showInstallGuide}
          <AppLink href="/blog/posts/add-to-home-screen" class="rotate-screen-guide bevel-accent">
            <IconDownload aria-hidden="true" />
            {t('home:install_app')}
          </AppLink>
        {/if}
      {/if}
    </div>
    <!-- Kept like the install button's room above, on a phone, so nothing moves once the App
         knows whether the browser has a fullscreen to offer. Below it, so an empty room (an
         iPhone's) is only space at the foot. -->
    {#if isOnMobile}
      <div class="rotate-screen-install">
        {#if offerLandscape}
          <AppButton
            onclick={() =>
              browserFullscreen.enter({ orientation: 'landscape', owner: 'landscape-pages' })}
          >
            <IconExpand aria-hidden="true" />
            {t('home:open_in_landscape')}
          </AppButton>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* pulled forward from Player/menu.css (P3 final review Important-2) — Phase 4 must SKIP this block when porting menu.css */
  .rotate-screen {
    width: 100%;
    height: 100%;
    /* Two things are drawn over it on purpose and count from this number: a foremost dialog
       (DialogFrame's FOREMOST_LAYER) and StorageGate's notice. */
    z-index: 1000;
    position: fixed;
    display: none;
    justify-content: center;
    align-items: center;
    padding: 2rem;
    flex-direction: column;
    background-color: rgba(var(--primary-rgb), 0.85);
    backdrop-filter: blur(4px);
    font-size: 1.5rem;
  }

  .rotate-screen p {
    text-align: center;
  }

  /* A fixed height, held whether or not a button is in it (the markup says why). */
  .rotate-screen-install {
    display: flex;
    justify-content: center;
    height: 2.75rem;
    margin-top: 1.25rem;
  }

  .rotate-screen-install + .rotate-screen-install {
    margin-top: 0.75rem;
  }

  .rotate-screen-install > :global(*) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: 100%;
    padding: 0 1.25rem;
    border-radius: var(--control-radius);
    font-size: 1.1rem;
    font-weight: 700;
  }

  .rotate-screen-install :global(.rotate-screen-guide) {
    background-color: var(--accent);
    color: var(--accent-text);
    text-decoration: none;
  }

  .rotate-screen > img,
  .rotate-screen > svg {
    width: 60vw;
    height: 60vw;
    margin-bottom: 1rem;
    background-color: rgba(var(--primary-rgb), 1);
    color: var(--icon-color);
    filter: brightness(1.1);
    padding: 1.5rem;
    border-radius: 1rem;
  }

  /* ONLY THE ORIENTATION HALF OF THE CONDITION LIVES HERE. Which pages get a warning at all is
     decided in AppInit.svelte (LANDSCAPE_ONLY_ROUTES): the overlay markup is not rendered on any
     other route, so this rule has nothing to reveal there. It used to be effectively global - every
     route but /blog - which is why the reading pages (donate, changelog, theme, blog, ...) were
     refused to a phone held upright; those now render in portrait with the bottom-bar menu below. */
  @media screen and (orientation: portrait) {
    .rotate-screen {
      display: flex;
      /* Clear of the menu bar and the page's menu button, which App.css' portrait shell keeps over
         this screen so the page can still be left. */
      padding-bottom: calc(var(--menu-size) + 2rem);
    }
  }
</style>
