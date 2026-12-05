<script lang="ts">
  import { onMount } from 'svelte';
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import { LANGUAGE_COOKIE } from '$i18n/languageChoice';
  import { LEGAL_COPYRIGHT, LEGAL_PRIVACY, LEGAL_TERMS } from '$lib/legal';
  import { documentTitle } from '$lib/seo';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';

  const appName = `${game.display.name} Music`;
  const signInCookie = `__Host-${game.id}-music-signin`;

  onMount(() => {
    setPageVisited('privacy');
  });
</script>

<DefaultPage narrow>
  <PageMetadata
    text={documentTitle('Privacy')}
    description={`What ${appName} keeps in your browser and sends to other services.`}
  />
  <article class="privacy-notice" lang="en">
    <h1>Privacy on {appName}</h1>

    <h2>On this device</h2>
    <p>
      Your Local Songs, local folders, themes and settings are kept in this browser using IndexedDB
      and local storage. The <code>{LANGUAGE_COOKIE}</code> cookie lets the server show pages in your
      chosen language. It lasts one year.
    </p>

    <h2>When you sign in</h2>
    <p>
      The music App Service at music-api.specy.app stores Synced Songs and folders you sync, songs
      you publish, reviews you leave and changes you make to your music profile. Publishing a song
      makes its title, notes and other published details available in the Song Library. When you
      download a song from the Song Library, the App Service records the download, with its date, in
      your account.
    </p>
    <p>
      If you report a song or a profile, the App Service keeps the report: what it is about, the
      reason you chose and any note you write. A report you send while signed in is kept with your
      account.
    </p>
    <p>
      The music App Service sets its own <code>{signInCookie}</code> cookie to keep you signed in to {appName}.
      It also uses a short-lived cookie during sign-in. These cookies are sent to the App Service,
      and the page cannot read them.
    </p>

    <h2>Song Library checks</h2>
    <p>
      The Song Library may use Cloudflare Turnstile to check that you are a person before giving you
      a Reader Pass. The App keeps the pass in memory. Where the app offers the older Song Library
      search, that search also sends your search text to its search service.
    </p>

    <h2>Google Analytics</h2>
    <p>
      {appName} currently loads Google Analytics automatically. It uses analytics cookies and sends Google
      information about page views and actions such as playing a song. The song search event records that
      a search happened without including the text you typed.
    </p>
    <p>
      This app uses Google Analytics property <code>{game.meta.analytics.configId}</code>. Google
      says Analytics uses IP addresses during collection and discards the raw addresses after use.
      <a href="https://support.google.com/analytics/answer/6004245"
        >How Google Analytics handles this data</a
      >.
    </p>

    <h2>Specy’s legal documents</h2>
    <ul class="legal-links">
      <li><AppLink href={LEGAL_TERMS}>Terms of Service</AppLink></li>
      <li><AppLink href={LEGAL_PRIVACY}>Privacy Policy</AppLink></li>
      <li><AppLink href={LEGAL_COPYRIGHT}>Copyright &amp; Legal Takedown</AppLink></li>
    </ul>
  </article>
</DefaultPage>

<style>
  .privacy-notice {
    line-height: 1.55;
    overflow-wrap: anywhere;
  }

  h2 {
    margin-top: 1.5rem;
  }

  p {
    margin: 0.5rem 0;
  }

  .privacy-notice :global(a) {
    color: var(--primary-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .legal-links {
    padding-left: 1.5em;
  }

  .legal-links :global(a) {
    display: inline-block;
    padding-block: 0.3rem;
  }
</style>
