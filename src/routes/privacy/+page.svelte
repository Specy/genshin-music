<script lang="ts">
  import { onMount } from 'svelte';
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import { LANGUAGE_COOKIE } from '$i18n/languageChoice';
  import { LEGAL_COPYRIGHT, LEGAL_PRIVACY, LEGAL_TERMS } from '$lib/legal';
  import { documentTitle } from '$lib/seo';
  import { ANSWER_KEPT_MONTHS } from '$lib/telemetry/answerExpiry';
  import {
    GOOGLE_ANALYTICS_CHOICE_MONTHS,
    googleAnalyticsConsent,
    setGoogleAnalyticsConsent,
  } from '$lib/telemetry/googleAnalyticsConsent.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import RememberDeviceSwitch from './RememberDeviceSwitch.svelte';

  const appName = `${game.display.name} Music`;
  const signInCookie = `__Host-${game.id}-music-signin`;

  onMount(() => {
    setPageVisited('privacy');
  });
</script>

<DefaultPage narrow>
  <PageMetadata
    text={documentTitle('Privacy')}
    description={`What happens to your songs and data when you use ${appName}.`}
  />
  <article class="privacy-notice" lang="en">
    <h1>Privacy on {appName}</h1>

    <h2>On this device</h2>
    <p>
      Songs and folders you keep only on this device, your themes and your settings are saved in
      this browser. A cookie (<code>{LANGUAGE_COOKIE}</code>) remembers your language for one year
      so the server can show pages in the language you chose.
    </p>

    <h2>When you sign in</h2>
    <p>
      The music server at music-api.specy.app stores the songs and folders you keep in your account,
      the songs you publish, the reviews you leave and changes to your music profile. When you
      publish a song, people can see its title, notes and other published details in the Song
      Library. When you download a song from the Song Library, we record the download and its date
      in your account.
    </p>
    <p>
      If you share a song in your account, anyone with the link can open and play it. They can also
      save a copy, which the app saves only on their own device. The page shows the song’s title if
      it passes the automatic check of names and text when the page is opened. It shows your public
      handle if your music profile is public. Search engines can list the page if someone posts the
      link publicly. Stopping sharing, deleting the song or moving it to only this device ends the
      link.
    </p>
    <p>
      If you report a song or profile, we keep what you reported, the reason you chose and any note
      you write. If you send the report while signed in, we keep it with your account.
    </p>
    <p>
      A cookie (<code>{signInCookie}</code>) keeps you signed in to {appName}. We also use a
      short-lived cookie while you sign in. The browser sends these cookies to the music server. The
      app page cannot read them.
    </p>

    <h2>Song Library checks</h2>
    <p>
      The app may use Cloudflare Turnstile to check that you are a person before letting you open
      songs from the Song Library. In mainland China, Turnstile often cannot load. Your device may
      spend a few seconds solving a small puzzle instead. Only the music server receives the answer.
      Cloudflare tells the music server which country your connection appears to come from. We use
      that information only to decide whether to offer the puzzle and do not keep it. The app
      remembers that you passed the check for up to an hour in that browser tab, also when you
      reload the page, and forgets it when you close the tab.
    </p>
    <p>
      If you use the older Song Library search, it also sends what you type to
      sky-music.herokuapp.com.
    </p>

    <h2>Usage counts</h2>
    <p>
      The app sends usage events to our own server, which stores them with Cloudflare. It does this
      for everyone, whether or not you are signed in. We use the events to see how people use
      {appName} and where things go wrong. An event records what you opened, such as a screen, dialog,
      menu or tab, or what you did, such as playing a song. It also records when it happened and in what
      order during your visit. Some events record how long a step took, such as loading an instrument.
    </p>
    <p>
      With the events, the app sends the game, language, app version and layout (portrait or
      landscape). It also sends whether you use touch or a mouse, whether a MIDI device is
      connected, whether the app is installed, whether you are signed in, and your plan.
    </p>
    <p>
      A random visit ID links the events from one visit. The app forgets it when you close the page
      and makes a new one after you have been away from the page for 30 minutes. The events carry no
      account ID and nothing you type. The app sets no cookie for them and we do not keep your IP
      address.
    </p>

    <h2>Remember this device</h2>
    <p>
      If you turn on Remember this device, the app saves a random device ID in this browser and
      sends it with the events. It lets us count return visits from the same browser without an
      account ID. The app keeps the device ID for {ANSWER_KEPT_MONTHS} months from the day you turn it
      on, then deletes it and turns the switch off so you can choose again. Turning it off deletes the
      device ID at once. It is off until you turn it on.
    </p>
    <div class="remember-device">
      <span>Remember this device</span>
      <RememberDeviceSwitch />
    </div>

    <h2>Error reports</h2>
    <p>
      When something goes wrong, the app sends an error report to the same server. It includes the
      error message, where in the app’s code it happened and the address of the page you were on.
      The app removes extra details in the address, starting at the first <code>?</code> or
      <code>#</code>. The app shows you a short code you can quote when you ask for help. The report
      includes that code.
    </p>
    <p>
      The report also says what led to the error: the screen you were on and up to 30 of the last
      things that happened before it. These are the names of events, and a few other moments: the
      page being hidden or shown again, the browser going offline or back online, a request to the
      server failing, with its reason code, and your account being slow to load. Each comes with
      roughly how long before the error it happened, as a word such as “seconds” or “minutes”, never
      an exact time.
    </p>
    <p>
      The report describes the page at that moment: whether the app is installed, the layout
      (portrait or landscape), whether you use touch or a mouse, whether you are signed in, whether
      the page was visible, whether the browser was online, and roughly how long the page had been
      open.
    </p>
    <p>
      The server adds the kind of browser and its main version number, the system it runs on, such
      as Android or Windows, and whether it is a mobile device. It works these out from what your
      browser sends with every request, and keeps only those words, not the text your browser sent.
    </p>
    <p>
      A report never carries the visit ID. If a request failed, the report includes its reference
      number. The music server’s logs can match that number to your account for 7 days, which links
      the report to your account for that time. Before the report is 7 days old, our server deletes
      the reference number from it, and after that the report is not linked to any account, unless
      its code was in a message you sent with your account linked.
    </p>
    <p>
      Our server keeps each report and counts it together with other reports of the same error, so
      we can see how often an error happens, since when and in which versions of the app. Reports of
      the same error have the same kind of error, a message of the same shape and, where it can
      tell, the same places in the app’s code.
    </p>
    <p>
      Before an error leaves the app, the app removes from its message, from the places in the app’s
      code and from the page’s address anything that could be yours, and the server removes it
      again:
    </p>
    <ul>
      <li>everything in an address from the first <code>?</code> or <code>#</code>;</li>
      <li>
        anything that looks like an ID, such as the ID of an account, a song or a shared link, or a
        sign-in token;
      </li>
      <li>email addresses;</li>
      <li>a song or file written into an address, such as a <code>data:</code> address;</li>
      <li>
        text in quotes, such as the name of a song, a folder or a file, which becomes only how many
        characters it had;
      </li>
      <li>the names of your files, keeping only their kind, such as <code>.json</code>;</li>
      <li>the addresses of browser extensions, which would say which ones you have installed;</li>
      <li>
        in a page’s address, every part that is not a plain word, such as a song’s ID and the title
        after it. The app names the page by what kind of page it is instead, such as a shared song’s
        page.
      </li>
    </ul>
    <p>
      Times are kept to the minute. These rules can miss something unusual, so we add to them when
      we find one.
    </p>

    <h2>Messages you send</h2>
    <p>
      When you send a message from Feedback and help, we receive what you write in it: the category,
      the title, the description and, if you give one, your email address. We also receive the files
      you attach and, if you choose to link your account, which account sent it.
    </p>
    <p>
      Every message also carries, without being shown in the form, a description of your device: the
      size of the screen and of the window, what your browser says about itself (its name, version
      and system), whether it is a mobile device, whether you use touch, and whether the app is
      installed.
    </p>
    <p>
      If the app met errors on this device, the message also carries its recent errors, again
      without being shown: up to the last 30, each with the kind of error, its message, where in the
      app’s code it happened, the page and screen it happened on, how many times it happened and
      when, to the minute, and the app’s version. If the app sent an error report for one, it adds
      that report’s code and what the report said about what led to the error and the page at that
      moment. It never adds the visit ID, the device ID or the reference number of a failed request.
      Each error is cleaned by the rules above before the app keeps it, and our server cleans it
      again. To survive a reload, the app keeps these errors in this browser; Clear logs on the
      Error page deletes them.
    </p>
    <p>
      An error code in a message ties the error report with that code to the message, for as long as
      we keep both. If you linked your account to the message, the report is then linked to your
      account too. If you did not, the report can still be matched to your account during its first
      7 days, when it includes the reference number of a failed request.
    </p>
    <p>Only the app’s developer reads your messages. They are stored with Cloudflare.</p>

    <h2>How long it is kept</h2>
    <p>
      Usage events are kept for about three months. Daily totals made from the events, such as how
      many visits each screen had, are kept longer. They hold no visit ID or device ID.
    </p>
    <p>
      Error reports are kept for 3 months, and the reference number of a failed request in them for
      7 days. For each error, we keep how many reports came each day and from each version of the
      app, with the error’s kind, its latest message and where in the app’s code it happened, for 13
      months after its last report. These counts hold no visit ID, device ID or reference number.
    </p>
    <p>
      How long messages you send are kept, with their files and recent errors, is not decided yet.
      This page will say it once it is.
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

    <h2>Legal documents</h2>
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

  /* The switch itself, under the paragraph that says what it does. */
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
