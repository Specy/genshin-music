<script lang="ts">
  // THE HOME SCREEN'S CONTENT, rendered by two wrappers: HomePage.svelte (the live one, mounted by
  // routes/+page.svelte at '/') and Home.svelte (the old floating popup, kept mounted in the root
  // layout but dormant - nothing opens it any more). Everything that differs between the two is a
  // prop below; there is no runtime flag anywhere.
  //
  // WHAT CHANGED: '/' used to be a second copy of the player page and the home screen was an
  // overlay that auto-opened on load. Now '/' IS the home screen, the player lives only at
  // '/player', and no auto-open exists.
  //
  // TO REVERT TO THE POPUP:
  //   1. AppInit.svelte - restore the auto-open block (its own comment holds the removed code's
  //      shape: seed homeStore.canShow/visible from APP_NAME + '_ShowHome', skipping /blog).
  //   2. The menus - PlayerMenu, ComposerMenu, VsrgComposerMenu, VsrgPlayerMenu, ZenKeyboardMenu,
  //      SheetVisualizerMenu and SimpleMenu each render a home MenuButton; swap its
  //      `onclick={() => goto(resolve('/'))}` back for `onclick={homeStore.open}` (and drop the
  //      goto/resolve imports where nothing else in the file uses them).
  //   3. routes/+page.svelte - restore the byte-for-byte copy of routes/player/+page.svelte
  //      (setPageVisited('player') included), and point the player card below back at '/'.
  //   4. HomePage.svelte becomes unused and can be deleted, and HomeAbout.svelte (the about text
  //      under the page's first screen) with it; Home.svelte is already complete.
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { homeStore } from '$stores/HomeStore.svelte';
  import { pwaStore } from '$stores/PwaStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { hasVisitedPage } from '$stores/PageVisitStore.svelte';
  import {
    googleAnalyticsConsent,
    setGoogleAnalyticsConsent,
  } from '$lib/telemetry/googleAnalyticsConsent.svelte';
  import { isTWA } from '$core/utils/Utilities';
  import {
    APP_SCALE_MAX,
    APP_SCALE_MIN,
    applyAppScale,
    readStoredAppScale,
    storeAppScale,
  } from './appScale';
  import { appPathname, gameAsset } from '$lib/utils/appPathname';
  import { APP_NAME } from '$core/legacyConfig';
  import { IS_BETA } from '$lib/env';
  import type { PagesVersionsKeys } from '$core/PagesVersions';
  import { game } from '$game';
  import { t } from '$i18n/binding.svelte';
  import AppLink from '../AppLink.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import Row from '../layout/Row.svelte';
  import LanguageSelector from '../i18n/LanguageSelector.svelte';
  import PromotionCard from '../PromotionCard.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { musicPagesBuilt } from '$lib/music/musicPagesBuilt';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconMobileScreenButton from '~icons/fa6-solid/mobile-screen-button';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import IconHardDrive from '~icons/fa6-solid/hard-drive';
  import IconHeart from '~icons/lucide/heart';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import IconMusicPlayer from '~icons/bi/music-player-fill';
  import ThemedScreenshot, { type ThemedShot } from './ThemedScreenshot.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';

  // The cards' pictures in the theme that is on, where the game has a themed shot of that page
  // (games/<id>/themedShots/<page>.json); where it has none, the plain screenshot.
  const themedShots = import.meta.glob<ThemedShot>('$game/themedShots/*.json', {
    eager: true,
    import: 'default',
  });
  const themedShot = (name: string): ThemedShot | undefined =>
    Object.entries(themedShots).find(([path]) => path.endsWith(`/${name}.json`))?.[1];
  const playerShot = themedShot('player');
  const composerShot = themedShot('composer');

  let {
    // Popup only: every link closes the overlay it floats over. The page variant leaves this
    // undefined - its links are plain navigations with nothing to dismiss.
    onNavigate,
    // Popup only: it floats over some OTHER page, so marking which one is useful. The page
    // variant IS the target of none of these links' siblings and always sits at '/', so it
    // highlights nothing.
    highlightCurrentPage = false,
    // The popup drops the title block on small screens to buy vertical room over the page it
    // covers; the page variant owns the whole viewport and the title is its identity.
    alwaysShowTitle = false,
    // Rendered in the bottom bar beside the language selector. The popup puts its
    // "hide on open" checkbox here - that setting only means anything to the popup.
    bottomControls,
  }: {
    onNavigate?: () => void;
    highlightCurrentPage?: boolean;
    alwaysShowTitle?: boolean;
    bottomControls?: Snippet;
  } = $props();

  // hasVisited/isTwa/breakpoint/appScale below are local $state, not on a
  // shared store: nothing else in the app reads them (AppInit.svelte owns
  // every other piece of shared init state - homeStore's hasPersistentStorage,
  // update-check, language detection).
  // DEFAULTS TO VISITED, i.e. to the returning user. This value is only truthful once onMount has
  // read localStorage, so whatever it starts as is what the prerendered HTML and the first paint
  // commit to. Two blocks below swing on it in opposite directions - the welcome card
  // ({#if !hasVisited}) and the PromotionCard ({#if hasVisited}) - so starting at false shipped
  // every load a tall welcome card that then vanished and a promotion card that then appeared,
  // shoving the card grid twice. Measured on the dev server: CLS 0.074 before, 0.0005 after.
  //
  // Guessing wrong now costs a first-time visitor one shift, once, on the only load where they
  // have never seen the app anyway. Guessing wrong the other way cost every returning user a
  // shift on every load.
  const firstVisitKey = APP_NAME + '_Visited';
  const welcomeNoticeKey = APP_NAME + '_WelcomeNotice_2';
  let hasVisited = $state(true);
  let analyticsChoice = $state<boolean | null>(null);
  const analyticsSelected = $derived(analyticsChoice ?? googleAnalyticsConsent.state !== 'denied');
  const analyticsDescription = $props.id();
  let isTwa = $state(false);
  // Browsers with no install prompt to offer (every iOS browser - they are all WebKit - plus
  // desktop Safari and Firefox) get the Install button anyway, pointing at the add-to-home-screen
  // guide instead. Feature-detected, not UA-sniffed: Chromium exposes `onbeforeinstallprompt` on
  // window even when the event never fires (already installed, criteria unmet), so this never
  // shows the guide where the native prompt might still arrive. Hidden when already running
  // installed - display-mode standalone, or iOS's own `navigator.standalone`.
  let showInstallGuide = $state(false);
  let breakpoint = $state(false);
  let appScale = $state(100);
  // THE SONG LIBRARY'S CARD IS PLAIN MARKUP, prerendered in every build that can turn the music
  // switch on (musicPagesBuilt, the same test by which /library exists at all): it is only a link,
  // so nothing of the music part is loaded to draw it, and it is there at the first paint instead
  // of pushing the rows under it down when the switch turns on. `musicOff` is the one load that
  // could turn the switch on and does not - the development server without the demo chosen - and
  // only the browser knows it (musicExpected is false on the server), so it is read at mount, after
  // a first render that matches the prerendered HTML. A build with a service always expects the
  // switch, so the card never goes there; only in development does it show for a moment and go.
  let musicOff = $state(false);
  const libraryShown = $derived(musicPagesBuilt() && (music.on || !musicOff));

  // page.url.pathname includes the SvelteKit base prefix on no-root builds
  // - appPathname() strips it before the route-literal comparisons below.
  // Empty when highlighting is off, so no route literal below can match.
  const currentPage = $derived(highlightCurrentPage ? appPathname(page.url.pathname) : '');

  function continueFromWelcome(allowAnalytics: boolean) {
    setGoogleAnalyticsConsent(allowAnalytics);
    localStorage.setItem(welcomeNoticeKey, 'true');
    hasVisited = true;

    // The old marker still lets the rest of the app recognize returning visitors.
    if (localStorage.getItem(firstVisitKey) === null) {
      localStorage.setItem(firstVisitKey, 'true');
      void askForStorage();
    }
  }

  async function askForStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        if (await navigator.storage.persist()) {
          logger.success(t('logs:storage_persisted'), 5000);
        }
      }
    } catch (e) {
      console.error(e);
      logger.error(t('logs:storage_persisted_error'), 5000);
    }
  }

  async function handleSpecyClick(e: MouseEvent) {
    e.preventDefault();
    const confirmed = await asyncConfirm(t('home:about_to_leave_warning', { to: 'specy.app' }));
    if (!confirmed) return;
    window.open('https://specy.app', '_blank');
  }

  function decreaseScale() {
    const newScale = appScale - 2;
    if (newScale < APP_SCALE_MIN) return;
    appScale = newScale;
  }

  function increaseScale() {
    const newScale = appScale + 2;
    if (newScale > APP_SCALE_MAX) return;
    appScale = newScale;
  }

  onMount(() => {
    hasVisited = localStorage.getItem(welcomeNoticeKey) === 'true';

    isTwa = isTWA();
    showInstallGuide =
      !isTwa &&
      !('onbeforeinstallprompt' in window) &&
      !window.matchMedia('(display-mode: standalone)').matches &&
      !(navigator as Navigator & { standalone?: boolean }).standalone;
    appScale = readStoredAppScale();
    musicOff = !musicExpected();

    breakpoint = window.innerWidth > 1000;
  });

  $effect(() => {
    storeAppScale(appScale);
    applyAppScale(appScale);
  });
</script>

{#snippet middleSizePage(href: string, isCurrent: boolean, label: string, icon: Snippet)}
  <AppLink
    {href}
    onclick={onNavigate}
    class={['middle-size-page', 'glass-fill', 'bevel', 'row', isCurrent && 'current-page']}
  >
    {@render icon()}
    <span class="middle-size-page-label">{label}</span>
  </AppLink>
{/snippet}

{#snippet pageRedirect(
  pageKey: PagesVersionsKeys,
  href: string,
  isCurrent: boolean,
  label: string,
  icon?: Snippet
)}
  {@const visited = hasVisitedPage(pageKey)}
  <AppLink
    {href}
    onclick={onNavigate}
    class={[!visited && 'non-visited', isCurrent && 'current-page']}
    style={visited ? undefined : `--new-text:"${t('common:new')}!"`}
  >
    {@render icon?.()}
    {label}
  </AppLink>
{/snippet}

<!-- Donate's heart, in the red-pink of specy.app's own donate heart. -->
{#snippet donateHeart()}
  <IconHeart class="home-donate-heart" aria-hidden="true" />
{/snippet}

{#snippet vsrgComposerIcon()}
  <svg
    class="middle-size-page-icon"
    width="1em"
    height="1em"
    viewBox="0 0 192 177"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M71 129C71 141.15 61.1503 151 49 151C36.8497 151 27 141.15 27 129C27 116.85 36.8497 107 49 107C61.1503 107 71 116.85 71 129Z"
    />
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M16.7385 0H175.262C184.506 0 192 7.36161 192 16.4426V160.557C192 169.638 184.506 177 175.262 177H16.7385C7.49406 177 0 169.638 0 160.557V16.4426C0 7.36161 7.49407 0 16.7385 0ZM15.7538 75.9262V20.3115C15.7538 17.6406 17.958 15.4754 20.6769 15.4754H171.323C174.042 15.4754 176.246 17.6406 176.246 20.3115V75.9262C176.246 78.5971 174.042 80.7623 171.323 80.7623H20.6769C17.958 80.7623 15.7538 78.5971 15.7538 75.9262ZM171.323 96.2377H20.6769C17.958 96.2377 15.7538 98.4029 15.7538 101.074V156.689C15.7538 159.359 17.958 161.525 20.6769 161.525H171.323C174.042 161.525 176.246 159.359 176.246 156.689V101.074C176.246 98.4029 174.042 96.2377 171.323 96.2377Z"
    />
    <path
      d="M167 46.5C167 58.6503 157.15 68.5 145 68.5C132.85 68.5 123 58.6503 123 46.5C123 34.3497 132.85 24.5 145 24.5C157.15 24.5 167 34.3497 167 46.5Z"
    />
  </svg>
{/snippet}

{#snippet vsrgIcon()}
  <svg
    class="middle-size-page-icon"
    width="1em"
    height="1em"
    viewBox="0 0 222 211"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M190 176C190 191.464 177.464 204 162 204C146.536 204 134 191.464 134 176C134 160.536 146.536 148 162 148C177.464 148 190 160.536 190 176Z"
    />
    <path
      d="M32.4832 178.489C31.1118 177.118 31.1118 174.894 32.4832 173.523L63.5229 142.483C64.8943 141.112 67.1179 141.112 68.4893 142.483L99.529 173.523C100.9 174.894 100.9 177.118 99.529 178.489L68.4893 209.529C67.1179 210.9 64.8943 210.9 63.5229 209.529L32.4832 178.489Z"
    />
    <path
      d="M41 3.51175C41 1.57226 42.5723 0 44.5117 0H88.4086C90.3481 0 91.9203 1.57226 91.9203 3.51175V47.4086C91.9203 49.3481 90.3481 50.9203 88.4086 50.9203H44.5117C42.5723 50.9203 41 49.3481 41 47.4086V3.51175Z"
    />
    <path
      d="M49 36C49 34.8954 49.8954 34 51 34H81C82.1046 34 83 34.8954 83 36V162C83 163.105 82.1046 164 81 164H51C49.8954 164 49 163.105 49 162V36Z"
    />
    <path
      d="M33.551 160.54C34.0997 159.957 33.6863 159 32.8858 159H17C7.61116 159 0 166.611 0 176C0 185.389 7.61116 193 17 193H32.8858C33.6863 193 34.0997 192.043 33.551 191.46L19.6451 176.685C19.2827 176.3 19.2827 175.7 19.6451 175.315L33.551 160.54Z"
    />
    <path
      d="M98.5862 160.685C97.9856 160.047 98.4381 159 99.3144 159H128.338C129.064 159 129.508 159.796 129.127 160.414C123.226 169.967 123.226 182.033 129.127 191.586C129.508 192.204 129.064 193 128.338 193H99.3144C98.4381 193 97.9856 191.953 98.5862 191.315L112.355 176.685C112.717 176.3 112.717 175.7 112.355 175.315L98.5862 160.685Z"
    />
    <path
      d="M221.5 176C221.5 166.611 213.889 159 204.5 159H195.662C194.936 159 194.492 159.796 194.873 160.414C200.774 169.967 200.774 182.033 194.873 191.586C194.492 192.204 194.936 193 195.662 193H204.5C213.889 193 221.5 185.389 221.5 176Z"
    />
  </svg>
{/snippet}

{#snippet mdOutlinePianoIcon()}
  <svg
    class="middle-size-page-icon"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 24 24"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path fill="none" d="M0 0h24v24H0z" /><path
      d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 11.5h.25V19h-4.5v-4.5H10c.55 0 1-.45 1-1V5h2v8.5c0 .55.45 1 1 1zM5 5h2v8.5c0 .55.45 1 1 1h.25V19H5V5zm14 14h-3.25v-4.5H16c.55 0 1-.45 1-1V5h2v14z"
    /></svg
  >
{/snippet}

{#snippet faDownloadIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M216 0h80c13.3 0 24 10.7 24 24v168h87.7c17.8 0 26.7 21.5 14.1 34.1L269.7 378.3c-7.5 7.5-19.8 7.5-27.3 0L90.1 226.1c-12.6-12.6-3.7-34.1 14.1-34.1H192V24c0-13.3 10.7-24 24-24zm296 376v112c0 13.3-10.7 24-24 24H24c-13.3 0-24-10.7-24-24V376c0-13.3 10.7-24 24-24h146.7l49 49c20.1 20.1 52.5 20.1 72.6 0l49-49H488c13.3 0 24 10.7 24 24zm-124 88c0-11-9-20-20-20s-20 9-20 20 9 20 20 20 20-9 20-20zm64 0c0-11-9-20-20-20s-20 9-20 20 9 20 20 20 20-9 20-20z"
    /></svg
  >
{/snippet}

{#snippet faMinusIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M416 208H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h384c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
    /></svg
  >
{/snippet}

{#snippet faPlusIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M416 208H272V64c0-17.67-14.33-32-32-32h-32c-17.67 0-32 14.33-32 32v144H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h144v144c0 17.67 14.33 32 32 32h32c17.67 0 32-14.33 32-32V304h144c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
    /></svg
  >
{/snippet}

<div class="home-padded column">
  {#if alwaysShowTitle || breakpoint || !hasVisited}
    <div class="home-top">
      <h1 class="home-title">
        {game.meta.title}
      </h1>
      <div class="home-top-text">
        {t('home:app_description', { APP_NAME })}
      </div>
    </div>
  {/if}

  {#if !hasVisited}
    <section class="home-welcome">
      <ul class="home-welcome-list">
        {#if !isTwa}
          <li class="home-welcome-item home-welcome-item-info">
            <IconMobileScreenButton class="home-welcome-icon" />
            <div>
              {t('home:add_to_home_screen')}
              <AppLink
                href="/blog/posts/add-to-home-screen"
                onclick={onNavigate}
                class="home-welcome-link"
              >
                {t('home:how_to_install')}
              </AppLink>
            </div>
          </li>
        {/if}
        <li class="home-welcome-item home-welcome-item-warning">
          <IconTriangleExclamation class="home-welcome-icon" />
          <div>
            <strong class="home-welcome-warning-label">{t('common:warning')}</strong>
            {t('home:clear_cache_warning')}
          </div>
        </li>
        <!-- hasPersistentStorage is still seeded by AppInit.svelte - it is a browser-capability
             probe, not part of the auto-open wiring that block lost. -->
        {#if homeStore.state.hasPersistentStorage}
          <li class="home-welcome-item home-welcome-item-warning">
            <IconHardDrive class="home-welcome-icon" />
            <div>
              <strong class="home-welcome-warning-label">{t('common:warning')}</strong>
              {t('home:persistent_storage_button')}
            </div>
          </li>
        {/if}
      </ul>
      <div class="home-analytics">
        <label>
          <input
            type="checkbox"
            checked={analyticsSelected}
            aria-describedby={analyticsDescription}
            onchange={(event) => (analyticsChoice = event.currentTarget.checked)}
          />
          {t('analytics:allow_usage')}
        </label>
        <p id={analyticsDescription}>{t('analytics:description')}</p>
      </div>
      <div class="home-welcome-footer">
        <div class="home-welcome-fineprint">
          <p>
            {t('home:privacy_policy')}
            <AppLink href="/privacy" onclick={onNavigate} class="home-welcome-link">
              {t('common:privacy')}
            </AppLink>
          </p>
          <p>
            {t('home:no_affiliation', { company_name: game.display.company.name })}
          </p>
        </div>
        <div class="home-welcome-actions">
          <button
            type="button"
            class="home-welcome-button"
            onclick={() => continueFromWelcome(false)}
          >
            {t('analytics:continue')}
          </button>
          <button
            type="button"
            class="home-welcome-button home-welcome-allow"
            disabled={!analyticsSelected}
            onclick={() => continueFromWelcome(true)}
          >
            {t('analytics:allow_and_continue')}
          </button>
        </div>
      </div>
    </section>
  {/if}
  {#if hasVisited}
    <PromotionCard style="margin-bottom:0.5rem" onclick={onNavigate} />
  {/if}
  <div class="home-content">
    <AppLink
      class={[
        !hasVisitedPage('composer') && 'non-visited',
        'home-content-element',
        'glass-fill',
        'bevel',
        currentPage === '/composer' && 'current-page',
      ]}
      href="/composer"
      style={hasVisitedPage('composer') ? undefined : `--new-text:"${t('common:new')}!"`}
      onclick={onNavigate}
    >
      {#if composerShot}
        <div class="home-content-background">
          <ThemedScreenshot
            shot={composerShot}
            backgroundImage={ThemeProvider.getOther('backgroundImageComposer')}
          />
        </div>
      {:else}
        <div
          class="home-content-background"
          style="background-image:url('{gameAsset('manifestData/composer.webp')}')"
        ></div>
      {/if}
      <div class="home-content-main">
        <div class="home-content-head">
          <h2 class="home-content-title">
            <IconCompactDisc class="home-content-title-icon" />{t('home:composer_name')}
          </h2>
          <span class="home-open bevel bevel-accent">{t('common:open').toUpperCase()}</span>
        </div>
        <div class="home-content-text">
          {t('home:composer_description')}
        </div>
      </div>
    </AppLink>
    <!-- '/player', not '/': the root is this home screen now, the player has exactly one route. -->
    <AppLink
      class={[
        !hasVisitedPage('player') && 'non-visited',
        'home-content-element',
        'glass-fill',
        'bevel',
        currentPage === '/player' && 'current-page',
      ]}
      href="/player"
      style={hasVisitedPage('player') ? undefined : `--new-text:"${t('common:new')}!"`}
      onclick={onNavigate}
    >
      {#if playerShot}
        <div class="home-content-background">
          <ThemedScreenshot
            shot={playerShot}
            backgroundImage={ThemeProvider.getOther('backgroundImageMain')}
          />
        </div>
      {:else}
        <div
          class="home-content-background"
          style="background-image:url('{gameAsset('manifestData/player.webp')}')"
        ></div>
      {/if}
      <div class="home-content-main">
        <div class="home-content-head">
          <h2 class="home-content-title">
            <IconMusicPlayer class="home-content-title-icon" />{t('home:player_name')}
          </h2>
          <span class="home-open bevel bevel-accent">{t('common:open').toUpperCase()}</span>
        </div>
        <div class="home-content-text">
          {t('home:player_description')}
        </div>
      </div>
    </AppLink>
  </div>
  <!-- The Song Library's card (the owner's choice 1), wide and short under the two big ones, with
       the "New!" mark until the library is first opened: see `libraryShown` for when it is here. -->
  {#if libraryShown}
    {@const visited = hasVisitedPage('library')}
    <AppLink
      class={['library-home-card', 'glass-fill', 'bevel', !visited && 'non-visited']}
      href="/library"
      style={visited ? undefined : `--new-text:"${t('common:new')}!"`}
      onclick={onNavigate}
    >
      <IconBookOpen class="library-home-icon" />
      <span class="library-home-text">
        <span class="library-home-title">{t('library:title')}</span>
        <span class="library-home-description">{t('library:home_text')}</span>
      </span>
      <span class="home-open bevel bevel-accent">{t('common:open').toUpperCase()}</span>
    </AppLink>
  {/if}
  <div class="middle-size-pages-wrapper">
    {@render middleSizePage(
      '/vsrg-composer',
      currentPage === '/vsrg-composer',
      t('home:vsrg_composer_name'),
      vsrgComposerIcon
    )}
    {@render middleSizePage(
      '/vsrg-player',
      currentPage === '/vsrg-player',
      t('home:vsrg_player_name'),
      vsrgIcon
    )}
    {@render middleSizePage(
      '/zen-keyboard',
      currentPage === '/zen-keyboard',
      t('home:zen_keyboard_name'),
      mdOutlinePianoIcon
    )}
  </div>
  <div class="home-separator"></div>
  <div class="page-redirect-wrapper">
    {#if !isTwa}
      {@render pageRedirect(
        'donate',
        '/donate',
        currentPage === '/donate',
        t('common:donate'),
        donateHeart
      )}
    {/if}

    {@render pageRedirect(
      'sheetVisualizer',
      '/sheet-visualizer',
      currentPage === '/sheet-visualizer',
      t('home:sheet_visualizer_name')
    )}
    {@render pageRedirect('theme', '/theme', currentPage === '/theme', t('home:themes_name'))}
    {@render pageRedirect(
      'keybinds',
      '/keybinds',
      currentPage === '/keybinds',
      t('home:keybinds_or_midi_name')
    )}

    {@render pageRedirect('backup', '/backup', currentPage === '/backup', t('home:backup_name'))}
    {@render pageRedirect(
      'changelog',
      '/changelog',
      currentPage === '/changelog',
      t('home:changelog_name')
    )}
    {@render pageRedirect(
      'blog',
      '/blog',
      currentPage.startsWith('/blog'),
      t('home:blog_and_guides_name')
    )}

    <a href="https://specy.app" target="_blank" onclick={handleSpecyClick}>
      {t('home:other_apps_name')}
    </a>
    {#if pwaStore.state.installEvent}
      <AppButton onclick={pwaStore.install} cssVar="accent" class="home-chip-accent">
        {@render faDownloadIcon()}
        {t('home:install_app')}
      </AppButton>
    {:else if showInstallGuide}
      <AppLink
        href="/blog/posts/add-to-home-screen"
        onclick={onNavigate}
        class="home-chip-accent bevel-accent"
      >
        {@render faDownloadIcon()}
        {t('home:install_app')}
      </AppLink>
    {/if}
  </div>
</div>

<div class="home-bottom">
  <Row align="center" class="home-app-scaling">
    <span>
      {t('home:scale')}
    </span>
    <AppButton ariaLabel="Decrease app scale" class="flex-centered" onclick={decreaseScale}>
      {@render faMinusIcon()}
    </AppButton>
    <AppButton
      class="flex-centered"
      ariaLabel="Increase app scale"
      style="margin-right:0.5rem"
      onclick={increaseScale}
    >
      {@render faPlusIcon()}
    </AppButton>
    {appScale}%
  </Row>
  <span class="home-rights">
    {t('home:rights', { company_name: game.display.company.shortName })}
  </span>
  <Row gap="0.5rem">
    {@render bottomControls?.()}
    {#if hasVisited}
      <AppLink href="/privacy" onclick={onNavigate} class="home-privacy-link">
        {t('common:privacy')}
      </AppLink>
    {/if}
    <LanguageSelector />
  </Row>
</div>
{#if IS_BETA}
  <div class="top-right-home-label">
    {t('home:beta')}
  </div>
{/if}

<style>
  /* Was an inline style on this span; it needs a class of its own so the page variant can let it
     take a row of its own when the bottom bar wraps in portrait (see HomePage.svelte). The rest of
     the home CSS follows below - it used to live in the global App.css ("Home overlay" block). */
  .home-rights {
    padding: 0 1rem;
    text-align: center;
  }

  /* ==================================================================================
     THE HOME SCREEN'S OWN CSS. Old: src/components/pages/Index/Home.css, which the SvelteKit port
     parked in the global App.css ("Home overlay" block) and the App.css break-up brought here.
     Ported verbatim MINUS lines 41-157 of the old file (the `.logger-*`/`.pill*` block) - that
     block was already relocated into App.css during P3 Task 6, ahead of that port, for
     Logger.svelte's own needs. The old file's own @media block is merged into the single mobile
     query at the end of this style block instead of duplicated per rule.

     WHY SOME HALVES ARE `:global(...)`: everything this component writes in its OWN markup is
     scoped normally. The `:global` halves are the classes that land on a CHILD component's
     element - AppLink's <a> (`.home-content-element`, `.current-page`, `.non-visited`), Row's
     <div> (`.home-app-scaling`) and AppButton's <button>. Svelte never puts this component's
     scoping hash on a child component's markup, and it does NOT warn about it either: a plain
     selector there compiles to a hash-scoped rule that silently matches nothing. Each `:global`
     below is written to keep the ORIGINAL specificity, so nothing it used to lose to starts
     losing to it.

     `.middle-size-page` and `.middle-size-page:hover` deliberately stayed in App.css - see the
     note next to them there.
     ================================================================================== */
  /* THE COLUMN: centred, at most 48rem wide (the width it always had, which the App's text sizes
     are made for), sized so the whole page fits a 844 x 390 landscape phone without scrolling. */
  .home-padded {
    width: 100%;
    max-width: 48rem;
    padding: 0.6rem 0 0.4rem;
    margin: 0 auto;
  }

  .home-bottom {
    width: 100%;
    padding: 0.4rem;
    color: var(--background-text);
    padding-top: 0rem;
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    font-size: 0.8rem;
  }

  /* THE TWO TOOL CARDS, side by side. Outside, each is a secondary button in glass (App.css's
     `.glass-fill` and `.bevel`, in the markup); inside, a screenshot of the tool fills it, anchored at
     its bottom so the keyboard shows, and fades out down the card, so the card's own colour is behind
     the words at its foot. */
  .home-content {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.625rem;
    width: 100%;
  }

  :global(.home-content-element) {
    display: block;
    width: 100%;
    /* the heights the cards always had: 10rem, 8.5rem on the phone tier (below) */
    height: 10rem;
    color: var(--primary-text);
    border-radius: var(--control-radius);
    position: relative;
    text-decoration: none;
    cursor: pointer;
  }

  @media only screen and (max-width: 920px) {
    :global(.home-content-element) {
      height: 8.5rem;
    }
  }

  @media (hover: hover) {
    :global(.home-content-element:hover) {
      filter: brightness(1.08);
    }
  }

  /* Fully there down to 36% of the card, gone by 73%: the screenshot reads as a picture of the tool
     and the words below it sit on the card's plain colour. The picture is cropped from its top, the
     owner's choice: the bottom of each screenshot (the keyboard) is the part worth seeing. */
  .home-content-background {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background-size: cover;
    background-position: bottom center;
    background-repeat: no-repeat;
    -webkit-mask-image: linear-gradient(to bottom, #000 36%, transparent 73%);
    mask-image: linear-gradient(to bottom, #000 36%, transparent 73%);
  }

  .home-content-main {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 0.25rem;
    padding: 0.75rem;
  }

  .home-content-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  /* The words carry a heavy shadow of the card's own deepest tone, a tight one under the letters and
     a wide halo around them, so they stay legible where the screenshot has not quite faded out under
     them, on any theme. The icon gets the same shadow as a filter (text-shadow does not reach SVG). */
  .home-content-title,
  .home-content-text {
    /* the card's deepest tone pushed a further 35% toward black, fully opaque; the stacked layers
       compound into a dense halo with a crisp edge under each letter */
    --home-text-shadow-tone: color-mix(in srgb, var(--primary-darken-20) 65%, black);
    text-shadow:
      0 1px 1px var(--home-text-shadow-tone),
      0 0 3px var(--home-text-shadow-tone),
      0 0 6px var(--home-text-shadow-tone),
      0 0 12px var(--home-text-shadow-tone),
      0 0 18px var(--home-text-shadow-tone);
  }

  .home-content-title {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    min-width: 0;
    font-size: 1.2rem;
    font-weight: 700;
  }

  .home-content-title :global(.home-content-title-icon) {
    flex-shrink: 0;
    font-size: 1.1rem;
    filter: drop-shadow(0 1px 1px var(--home-text-shadow-tone))
      drop-shadow(0 0 4px var(--home-text-shadow-tone))
      drop-shadow(0 0 10px var(--home-text-shadow-tone));
  }

  .home-content-text {
    font-size: 0.8rem;
    line-height: 1rem;
  }

  /* OPEN: a small primary button, drawn rather than nested (a button inside the card's link is not
     valid markup, and the whole card is what is pressed). */
  .home-open {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    padding: 0.4rem 1.5rem;
    border-radius: var(--control-radius-small);
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-shadow: none;
  }

  .home-welcome {
    --home-welcome-warning: rgb(255, 51, 74);
    font-size: 0.8rem;
    line-height: 1.35;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
    padding: 0.5rem;
    border-radius: 0.5rem;
    margin: 0.5rem 0;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .home-welcome-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .home-welcome-item {
    --home-welcome-tone: var(--accent);
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.35rem 0.5rem;
    /* Square on the left: a rounded corner would bend the tone bar into a crescent. */
    border-radius: 0 0.3rem 0.3rem 0;
    border-left: 3px solid var(--home-welcome-tone);
    background-color: color-mix(in srgb, var(--home-welcome-tone) 10%, transparent);
  }

  .home-welcome-item-warning {
    --home-welcome-tone: var(--home-welcome-warning);
  }

  .home-welcome-item :global(.home-welcome-icon) {
    flex-shrink: 0;
    /* Fixed box so the narrow phone glyph lines its text up with the wider warning glyphs. */
    width: 1rem;
    font-size: 0.9rem;
    /* Optically centred on the first text line (line-height 1.35 x 0.8rem). */
    margin-top: 0.05rem;
    color: var(--home-welcome-tone);
  }

  .home-welcome-warning-label {
    color: var(--home-welcome-warning);
    margin-right: 0.2rem;
  }

  .home-welcome-warning-label::after {
    content: ':';
  }

  .home-welcome :global(.home-welcome-link) {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .home-analytics {
    font-size: 0.85rem;
  }

  .home-analytics label {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
    cursor: pointer;
  }

  .home-analytics input {
    flex-shrink: 0;
    width: 1.1rem;
    height: 1.1rem;
    margin: 0;
    accent-color: var(--accent);
  }

  .home-analytics p {
    margin: 0;
    line-height: 1.4;
  }

  .home-welcome-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .home-welcome-fineprint {
    flex: 1 1 20rem;
    font-size: 0.7rem;
    opacity: 0.75;
  }

  .home-welcome-fineprint p {
    margin: 0;
  }

  .home-welcome-fineprint p + p {
    margin-top: 0.1rem;
  }

  .home-welcome-fineprint :global(.home-welcome-link) {
    color: inherit;
  }

  .home-bottom :global(.home-privacy-link) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .home-welcome-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-inline-size: min(16rem, 100%);
    max-inline-size: 100%;
    gap: 0.5rem;
    margin-inline-start: auto;
  }

  .home-welcome-button {
    min-height: 2rem;
    padding: 0.3rem 0.9rem;
    border: 1px solid var(--secondary);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .home-welcome-allow {
    border-color: var(--accent);
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .home-welcome-button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  @media (hover: hover) {
    .home-welcome-button:hover:enabled {
      filter: brightness(1.1);
    }
  }

  /* Was one rule with `.home-dont-show-again *`; that half moved to Home.svelte, which owns the
     hide-on-open button, and this half stayed with the Row it sits on here. */
  :global(.home-app-scaling *) {
    white-space: nowrap;
  }

  /* The "Beta" corner ribbon, on the accent. */
  .top-right-home-label {
    background-color: var(--accent);
    color: var(--accent-text);
    display: flex;
    justify-content: center;
    align-items: flex-end;
    position: fixed;
    top: 0;
    z-index: 2;
    padding: 0rem 3rem;
    height: 4rem;
    font-size: 1.5rem;
    font-weight: 700;
    right: 0;
    /*kinda hacky way to make this but eh */
    transform: rotate(45deg) translate(20%, -70%);
  }

  :global(.home-app-scaling) {
    gap: 0.25rem;
  }

  :global(.home-app-scaling button) {
    min-width: unset;
    min-height: unset;
    padding: 0rem;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: var(--control-radius-small);
    font-size: 0.6rem;
    font-weight: bold;
  }

  /* THE LINKS: a wrapping row of secondary chips - App.css's button look at a chip's size. */
  .page-redirect-wrapper {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    width: 100%;
  }

  .page-redirect-wrapper :global(a),
  .page-redirect-wrapper :global(button) {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: unset;
    min-height: unset;
    margin: 0;
    padding: 0.4rem 1rem;
    border: none;
    border-radius: var(--control-radius-small);
    background-color: transparent;
    color: var(--primary-text);
    font-size: 0.9rem;
    font-weight: 700;
    cursor: pointer;
    box-shadow: var(--bevel);
  }

  /* THE GLASS IS DRAWN BY `::before`, BEHIND THE CHIP, and not by the chip itself: a
     backdrop-filter makes its element a stacking context, and a "New!" pill (`.non-visited::after`
     below) inside one is drawn under the next chip, which overlaps the corner it sits on. With the
     filter on a pseudo-element the chip stays out of the stacking order and every pill is above
     every chip. The fill and blur are App.css's `--glass-fill` and `--glass-filter`. */
  .page-redirect-wrapper :global(a)::before,
  .page-redirect-wrapper :global(button)::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background-color: var(--glass-fill);
    -webkit-backdrop-filter: var(--glass-filter, blur(var(--glass-blur)));
    backdrop-filter: var(--glass-filter, blur(var(--glass-blur)));
  }

  /* A chip with a leading icon (Donate's heart, Install App's download): the space left of the icon
     is the space above it, as App.css's LEADING ICON RULE has it, and 0.125rem more (user's call:
     exactly equal read as a touch tight at a chip's size). The chip is its line plus 0.4rem above
     and below, so the space above an icon of 1.2em (iconify's size) is 0.4rem plus half of what
     the line is taller than the icon. */
  .page-redirect-wrapper :global(a:has(> svg:first-child)),
  .page-redirect-wrapper :global(button:has(> svg:first-child)) {
    padding-left: calc(0.525rem + (1lh - 1.2em) / 2);
  }

  /* specy.app's donate heart colour (its BeatingHeart's fill). Lucide's heart, filled in: its
     outline drawn and filled in the one colour gives round lobes on both sides, as specy.app's
     heart has. Font Awesome's solid heart runs straight down its two sides, which at a chip's size
     snaps to a pixel column and reads as the heart cut off at the edge. */
  .page-redirect-wrapper :global(.home-donate-heart) {
    flex-shrink: 0;
    color: rgb(214 48 79);
  }

  .page-redirect-wrapper :global(.home-donate-heart path) {
    fill: currentColor;
  }

  /* Install App, the one primary chip: solid on the accent, its download icon leading. */
  .page-redirect-wrapper :global(.home-chip-accent) {
    background-color: var(--accent);
    color: var(--accent-text);
    box-shadow: var(--bevel-accent);
  }

  .page-redirect-wrapper :global(.home-chip-accent)::before {
    display: none;
  }

  /* Pointer-only (see App.css's `.app-button:hover`), and this one had to be guarded HERE: Svelte
     scopes the wrapper half of the selector, so it out-specifies the `.app-button:hover` guarded
     upstream - the Install button in the markup above is an AppButton, so the upstream guard never
     reached it. Two controls in this wrapper survive their own tap and would have kept the
     brightness afterwards: Install stays mounted when the native prompt is DISMISSED
     (PwaStore.install only clears `installEvent` on `accepted`), and the specy.app link
     preventDefaults itself to raise a confirm instead of navigating. */
  @media (hover: hover) {
    .page-redirect-wrapper :global(a:hover),
    .page-redirect-wrapper :global(button:hover) {
      filter: brightness(1.1);
    }
  }

  /* THE SONG LIBRARY ROW, under the two cards: the same glass button outside (`.glass-fill` and
     `.bevel` in the markup), the book, and OPEN at its end. */
  :global(.library-home-card) {
    display: flex;
    align-items: center;
    gap: 0.6875rem;
    width: 100%;
    min-height: 3.6rem;
    margin-top: 0.625rem;
    padding: 0.5rem 0.8rem;
    border-radius: var(--control-radius);
    color: var(--primary-text);
    text-decoration: none;
  }

  @media (hover: hover) {
    :global(.library-home-card:hover) {
      filter: brightness(1.08);
    }
  }

  :global(.library-home-card) :global(.library-home-icon) {
    flex-shrink: 0;
    font-size: 1.4rem;
  }

  .library-home-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .library-home-title {
    font-size: 1.1rem;
    font-weight: 700;
  }

  .library-home-description {
    font-size: 0.8rem;
    opacity: 0.8;
  }

  /* The library row's OPEN, a little narrower than the cards' as it always was. */
  :global(.library-home-card) .home-open {
    padding: 0.4rem 1.2rem;
  }

  /* On a phone in portrait, laid out as the Composer and Player cards are: the book, the title and
     OPEN on one line, and the description under them across the card's whole width. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    :global(.library-home-card) {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-rows: auto auto;
      align-items: center;
      column-gap: 0.5rem;
      row-gap: 0.25rem;
      padding-top: 0.5rem;
      padding-bottom: 0.6rem;
    }

    :global(.library-home-card) :global(.library-home-icon) {
      grid-column: 1;
      grid-row: 1;
      font-size: 1.1rem;
    }

    .library-home-text {
      display: contents;
    }

    .library-home-title {
      grid-column: 2;
      grid-row: 1;
    }

    .library-home-description {
      grid-column: 1 / -1;
      grid-row: 2;
      line-height: 1rem;
    }

    :global(.library-home-card) .home-open {
      grid-column: 3;
      grid-row: 1;
      padding: 0.4rem 1.5rem;
    }
  }

  /* THE OTHER TOOLS: three equal glass buttons, the icon leading, the label
     left-aligned. */
  .middle-size-pages-wrapper {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.625rem;
    margin-top: 0.625rem;
  }

  .middle-size-pages-wrapper :global(.middle-size-page) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: unset;
    /* as much room left of the icon as above it */
    padding: 0.6rem 1rem 0.6rem 0.6rem;
    border-radius: var(--control-radius);
  }

  @media (hover: hover) {
    .middle-size-pages-wrapper :global(.middle-size-page:hover) {
      filter: brightness(1.08);
    }
  }

  /* THE PRESS, ONE FOR EVERY BUTTON ON THE PAGE: the two cards, the Song Library row, the three
     tools and the link chips under them all shrink by the same amount and light up by the same
     amount while held, so a press reads the same whichever one you touch. The light-up is the
     colour change touch gets (it has no hover); on a pointer it goes past the hover's 1.08 so the
     press still shows. Kept after every hover rule above: same specificity, so the later one
     wins. Reduced motion keeps the colour and drops the shrink. */
  :global(.home-content-element),
  :global(.library-home-card),
  .middle-size-pages-wrapper :global(.middle-size-page),
  .page-redirect-wrapper :global(a),
  .page-redirect-wrapper :global(button) {
    transition:
      transform 0.15s ease-out,
      filter 0.15s ease-out;
  }

  :global(.home-content-element:active),
  :global(.library-home-card:active),
  .middle-size-pages-wrapper :global(.middle-size-page:active),
  .page-redirect-wrapper :global(a:active),
  .page-redirect-wrapper :global(button:active) {
    transform: scale(0.96);
    filter: brightness(1.15);
    transition-duration: 0.08s;
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.home-content-element:active),
    :global(.library-home-card:active),
    .middle-size-pages-wrapper :global(.middle-size-page:active),
    .page-redirect-wrapper :global(a:active),
    .page-redirect-wrapper :global(button:active) {
      transform: none;
    }
  }

  .middle-size-page-icon {
    flex-shrink: 0;
    color: var(--primary-text);
    font-size: 1.6rem;
  }

  .middle-size-page-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1rem;
    font-weight: 700;
  }

  :global(.current-page) {
    /* Could be added */
    outline: var(--accent) solid 2px;
    filter: none;
  }

  .home-top {
    text-align: center;
    margin-bottom: 1rem;
  }

  /* THE TITLE BLOCK IS THE FIRST THING TO GO ON A SHORT SCREEN. It is pure identity - the app's name
     and its one-line description - while everything under it is navigation, so on a window too short
     to hold both (a phone held in landscape is ~390px tall) the cards win. Height, not width or
     orientation: the same 2.5rem of title is the problem on a short landscape phone and on a desktop
     window dragged flat. */
  @media (max-height: 460px) {
    .home-top {
      display: none;
    }
  }

  .home-title {
    font-size: 2rem;
    margin: 0;
    font-weight: bold;
    line-height: 1.2;
  }

  .home-top-text {
    font-size: 0.8rem;
    /* The page's text, faded: a fixed grey vanished on a light theme's background. */
    color: color-mix(in srgb, currentColor 72%, transparent);
  }

  .home-separator {
    border-top: 1px solid color-mix(in srgb, var(--background-text) 16%, transparent);
    margin: 0.625rem 0;
    width: 100%;
  }

  /* The "New!" marker on a card, the library row or a chip is App.css's `.non-visited`. */

  /* The phone tier's sizes and the chips' padding, as they were. */
  @media only screen and (max-width: 920px) {
    .page-redirect-wrapper :global(a),
    .page-redirect-wrapper :global(button) {
      padding: 0.4rem 0.7rem;
    }

    :global(.home-app-scaling) {
      font-size: 0.8rem;
    }

    .home-content-title {
      font-size: 1.1rem;
    }

    .home-bottom {
      font-size: 0.6rem;
    }
  }

  /* PORTRAIT: the two cards and the three tools stack (HomePage.svelte makes the same call for the
     grid). */
  @media screen and (orientation: portrait) {
    .middle-size-pages-wrapper {
      grid-template-columns: 1fr;
      gap: 0.5rem;
      margin-top: 0.5rem;
    }

    .home-content {
      gap: 0.5rem;
    }
  }
</style>
