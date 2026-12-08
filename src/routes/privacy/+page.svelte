<script lang="ts">
  import { onMount } from 'svelte';
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import Switch from '$cmp/inputs/Switch.svelte';
  import { LANGUAGE_COOKIE } from '$i18n/languageChoice';
  import { LEGAL_COPYRIGHT, LEGAL_PRIVACY, LEGAL_TERMS } from '$lib/legal';
  import { documentTitle } from '$lib/seo';
  import { setConsent } from '$lib/telemetry';
  import { ANSWER_KEPT_MONTHS } from '$lib/telemetry/answerExpiry';
  import { telemetryConsent } from '$lib/telemetry/consent.svelte';
  import {
    GOOGLE_ANALYTICS_CHOICE_MONTHS,
    googleAnalyticsConsent,
    setGoogleAnalyticsConsent,
  } from '$lib/telemetry/googleAnalyticsConsent.svelte';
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
      a Reader Pass. In mainland China, where Turnstile often cannot load, the App may instead work
      out a small puzzle on your device for a few seconds and send the answer only to the music App
      Service. To decide whether to offer the puzzle, the App Service reads the country Cloudflare
      gives for your connection, and keeps nothing of it. The App keeps the pass in memory. Where
      the app offers the older Song Library search, that search also sends your search text to its
      search service.
    </p>

    <h2>Usage counts</h2>
    <p>
      To learn how {appName} is used and where it goes wrong, the App sends usage events to Specy’s own
      collector, which stores them with Cloudflare. This happens for everyone. An event says which screen,
      dialog, menu or tab you opened, or which action you took, such as playing a song, with its order
      and time within your visit. Some events say how long a step took, such as loading an instrument.
      With the events, the App sends the game, the language, the App’s version, the layout (portrait or
      landscape), whether you use touch or a mouse and whether a MIDI device is connected, whether the
      App is installed, whether you are signed in, and your plan.
    </p>
    <p>
      The events of one visit are linked by a random visit ID that the App keeps only in memory. It
      is gone when you close the page, and the App makes a new one after you have been away from the
      page for 30 minutes. The events carry no account ID and nothing you type. The App sets no
      cookie for them, and your IP address is not kept.
    </p>

    <h2>Remember this device</h2>
    <p>
      If you turn on Remember this device, here or at the bottom of the Settings on any page, the
      App also keeps a random device ID in this browser and sends it with the events. It lets us see
      that a visit came back, never who you are. The App keeps the device ID for {ANSWER_KEPT_MONTHS}
      months from the day you turned it on, then deletes it and turns the switch off, so that you can
      choose again. Turning it off deletes the device ID at once. It is off until you turn it on.
    </p>
    <div class="remember-device">
      <span>Remember this device</span>
      <Switch
        checked={telemetryConsent.state === 'granted'}
        onchange={(on) => setConsent(on ? 'granted' : 'denied')}
      />
    </div>

    <h2>Error reports</h2>
    <p>
      When something goes wrong, the App sends an error report to the same collector. It holds the
      error’s message and where in the App’s code it happened, the address of the page without
      anything after a <code>?</code> or <code>#</code>, the screen, the names of the last events
      before it, and a short code that the App shows you so that you can quote it when you ask for
      help. A report never carries the visit ID. Each report also has the ID of the request that
      failed, if one did. The music App Service’s logs can link that request ID to your account for
      7 days.
    </p>

    <h2>How long it is kept</h2>
    <p>
      Usage events are kept for about three months, and error reports for 7 days. Daily totals made
      from the events, such as how many visits each screen had, are kept longer. They hold no visit
      ID or device ID.
    </p>

    <h2 id="google-analytics">Usage analytics</h2>
    <p>
      Google Analytics is optional. If you allow it, Google uses cookies to count page views and
      actions such as playing a song. The song search event counts searches without sending the text
      you type. Your choice applies to this app in this browser and lasts
      {GOOGLE_ANALYTICS_CHOICE_MONTHS} months. You can change it here at any time.
    </p>
    <label class="remember-device">
      <span>Allow usage analytics</span>
      <input
        type="checkbox"
        checked={googleAnalyticsConsent.state === 'granted'}
        onchange={(event) => setGoogleAnalyticsConsent(event.currentTarget.checked)}
      />
    </label>
    <p>
      Google says Analytics uses IP addresses during collection and discards the raw addresses after
      use.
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

  /* The switch itself, under the paragraph that says what it does (RememberDeviceRow.svelte has
     the same in every Settings panel). */
  .remember-device {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    max-width: 22rem;
    margin: 0.75rem 0;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--secondary);
    border-radius: 0.5rem;
    font-weight: 700;
  }

  .legal-links {
    padding-left: 1.5em;
  }

  .legal-links :global(a) {
    display: inline-block;
    padding-block: 0.3rem;
  }
</style>
