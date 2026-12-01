<script lang="ts">
  import { documentTitle } from '$lib/seo';
  import { game } from '$game';
  import { onMount } from 'svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import Header from '$cmp/header/Header.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';

  // QUIRK: this whole page is hardcoded English, no t() calls anywhere - preserved as-is, not
  // a missed translation. It is the policy Google Play reviews, and it must keep naming the app
  // and the developer exactly as the store listing does (`meta.title`, DEVELOPER), with a contact.
  const DEVELOPER = 'Specy';
  const CONTACT_EMAIL = 'specy.dev@gmail.com';
  const LAST_UPDATED = 'December 1, 2026';

  const appName = game.meta.title;
  // Every address this game is served at ("a, b, and c"), so the policy covers the page the
  // reader opened it from, old address included
  const addresses = new Intl.ListFormat('en', { type: 'conjunction' }).format(
    game.display.transferOrigins.map((origin) => origin.replace(/^https?:\/\//, ''))
  );
  const playStore = game.meta.playStore;
  const playStoreHost = playStore && new URL(playStore.origin).host;
  // The "Delete your data" section's anchor is the Delete data URL of the Google Play listing
  // (/privacy#delete-data) - keep the id stable.
  const DELETE_DATA_ID = 'delete-data';

  onMount(() => {
    setPageVisited('privacy');
  });
</script>

{#snippet contactLink()}
  <a href="mailto:{CONTACT_EMAIL}" class="privacy-link">{CONTACT_EMAIL}</a>
{/snippet}

<DefaultPage>
  <PageMetadata
    text={documentTitle('Privacy Policy')}
    description={`How ${appName} by ${DEVELOPER} handles your data, and how to contact us about it.`}
  />
  <article class="privacy-policy">
    <!-- A visible heading, not the off-screen PageHeading the canvas pages use: app stores check
         that this page labels itself "Privacy Policy" at the top. -->
    <Header style="margin-bottom: 0.5rem;">Privacy Policy</Header>
    <p class="privacy-updated">Last updated: {LAST_UPDATED}</p>

    <p>
      This privacy policy covers <strong>{appName}</strong>, the app at {addresses}.
      {#if playStore}
        It also covers its Android app on Google Play, "{appName}" (package
        <code>{playStore.packageId}</code>).
      {/if}
      The app is made by <strong>{DEVELOPER}</strong>, an independent developer, who is responsible
      for the data described here.
    </p>

    <h2>Contact</h2>
    <p>
      For any question or request about your privacy, email {DEVELOPER} at {@render contactLink()}.
    </p>

    <h2>In short</h2>
    <ul>
      <li>
        You don't need an account, and the app never asks for your name, email or other personal
        details.
      </li>
      <li>Your songs, folders, themes and settings stay on your device.</li>
      <li>
        The app uses Google Analytics to see how it is used, and sends your searches in the song
        Library to our server. Nothing else about you leaves your device.
      </li>
      <li>We don't sell data and we don't show ads.</li>
      <li>
        You can delete your data yourself at any time: see
        <a href="#{DELETE_DATA_ID}" class="privacy-link">Delete your data</a>.
      </li>
    </ul>

    <h2>What stays on your device</h2>
    <p>
      Your songs, folders, themes, keybinds and settings are saved in your browser's storage on your
      device. They are never uploaded, and they leave your device only when you export or share them
      yourself. Files you import, such as songs, MIDI files and audio files, are processed on your
      device. If you connect a MIDI keyboard, the app reads its notes on your device only.
    </p>
    <p>
      To delete it, follow the steps in
      <a href="#{DELETE_DATA_ID}" class="privacy-link">Delete your data</a>.
    </p>

    <h2>Analytics</h2>
    <p>
      The app uses Google Analytics, a service of Google, to understand how people use it so that we
      can improve it. When you use the app, Google Analytics receives:
    </p>
    <ul>
      <li>the pages you open and the version of the app</li>
      <li>
        what you do with songs: playing them (and in which mode), creating, recording, downloading
        or deleting them, importing MIDI files, and opening them in the Sheet Visualizer
      </li>
      <li>the text you type in the song Library search</li>
      <li>
        information about your device and browser, such as its type, operating system, screen size
        and language
      </li>
      <li>
        your approximate location (country and city), which Google works out from your IP address.
        Google Analytics doesn't store the IP address itself.
      </li>
      <li>
        a random identifier saved in a cookie, so that visits from the same browser count as one
        user
      </li>
    </ul>
    <p>
      This data isn't linked to your name or contact details, and we use it only for statistics
      about the app. Google processes it for us; you can read how in
      <a
        href="https://policies.google.com/technologies/partner-sites"
        target="_blank"
        rel="noreferrer"
        class="privacy-link">How Google uses information from sites or apps that use its services</a
      >
      and
      <a
        href="https://support.google.com/analytics/answer/11593727"
        target="_blank"
        rel="noreferrer"
        class="privacy-link">Google Analytics data collection</a
      >.
    </p>
    <p>
      On the website, you can stop Google Analytics by blocking cookies for the site or by
      installing the
      <a
        href="https://tools.google.com/dlpage/gaoptout"
        target="_blank"
        rel="noreferrer"
        class="privacy-link">Google Analytics opt-out add-on</a
      >.
    </p>

    <h2>Other services the app contacts</h2>
    <ul>
      <li>
        <strong>Song Library:</strong> when you search the Library, the app sends your search text to
        our song library server (sky-music.herokuapp.com) to find matching songs, and downloads the song
        you pick from it. No identifier is sent with a search.
      </li>
      <li>
        <strong>Update check:</strong> the app downloads a small file from GitHub to check whether a new
        version is available.
      </li>
      <li>
        <strong>Hosting:</strong> the app's files are served by Cloudflare and GitHub Pages.
      </li>
    </ul>
    <p>
      Like every website, these services receive your IP address when your device downloads
      something from them. Links in the app to other sites, such as Discord, YouTube, PayPal or
      Ko-fi, take you to services with their own privacy policies.
    </p>

    <h2>Who receives your data</h2>
    <p>
      We don't sell or share your data. Apart from the services named on this page, nobody receives
      data from the app.
    </p>

    <h2>How your data is protected</h2>
    <p>
      The app talks to every service on this page over encrypted HTTPS connections. Only {DEVELOPER}
      can see the analytics reports.
    </p>

    <h2 id={DELETE_DATA_ID}>Delete your data</h2>
    <p>
      {appName} by {DEVELOPER} has no accounts. The data it keeps is on your device, plus the analytics
      described above, and you can delete the data on your device yourself at any time.
    </p>

    <h3>Delete your songs, folders and themes</h3>
    <ol>
      <li>
        Open the <AppLink href="/backup" class="privacy-link">Backup</AppLink> page of the app (it is
        in the Home menu).
      </li>
      <li>
        Under <strong>Delete data</strong>, press <strong>Delete songs and folders</strong>, type
        <code>delete</code> and confirm.
      </li>
      <li>Press <strong>Delete themes</strong>, type <code>delete</code> and confirm.</li>
    </ol>
    <p>
      They are deleted from your device right away and can't be recovered. To keep a copy, download
      a backup from the same page first.
    </p>

    <h3>Delete everything, including settings and keybinds</h3>
    <p>
      Clear the app's site data in your browser. In Chrome on Android, open
      <strong>Settings → Site settings → All sites</strong>, choose the app's address and delete its
      data.
      {#if playStoreHost}
        The Android app from Google Play keeps its data in the browser that runs it (usually
        Chrome), under <strong>{playStoreHost}</strong>.
      {/if}
      This also deletes the Google Analytics identifier, so later visits can't be connected to earlier
      ones.
    </p>

    <h3>What is deleted and what is kept</h3>
    <ul>
      <li>
        <strong>Songs, folders and themes:</strong> deleted from your device as soon as you delete them.
        Nothing is kept.
      </li>
      <li>
        <strong>Settings and keybinds:</strong> deleted when you clear the site data. Nothing is kept.
      </li>
      <li>
        <strong>Google Analytics data:</strong> it isn't linked to your name or email, so we can't find
        yours to delete it on request. Google Analytics deletes it automatically after at most 14 months.
      </li>
      <li>
        <strong>Library searches:</strong> sent with no identifier, so we hold nothing linked to you to
        delete.
      </li>
    </ul>
    <p>
      For any other deletion request, email {@render contactLink()} with the subject "Delete my data"
      and the name of the app.
    </p>

    <h2>Your rights</h2>
    <p>
      Depending on where you live, you may have the right to see, correct or delete the personal
      data we hold about you, to object to how we use it, and to complain to your local data
      protection authority. To make a request, email {@render contactLink()}.
    </p>

    <h2>Children</h2>
    <p>
      The app has no accounts and doesn't ask anyone, including children, for personal information.
    </p>

    <h2>Changes to this policy</h2>
    <p>When this policy changes, we update this page and the date at the top.</p>
  </article>
</DefaultPage>

<style>
  .privacy-policy {
    max-width: 70ch;
    line-height: 1.5;
  }

  .privacy-policy h2 {
    font-size: 1.3rem;
    margin: 1.6rem 0 0.5rem 0;
    /* the Delete data URL lands on an h2: leave air above it instead of pinning it to the edge */
    scroll-margin-top: 1rem;
  }

  .privacy-policy h3 {
    font-size: 1.1rem;
    margin: 1.1rem 0 0.4rem 0;
  }

  .privacy-policy p {
    margin: 0 0 0.8rem 0;
  }

  .privacy-policy ul,
  .privacy-policy ol {
    margin: 0 0 0.8rem 0;
    padding-left: 1.4rem;
  }

  .privacy-policy li {
    margin-bottom: 0.3rem;
  }

  .privacy-updated {
    opacity: 0.8;
  }

  /* :global() because the Backup link is AppLink's own <a>, outside this file's scope */
  .privacy-policy :global(.privacy-link) {
    color: var(--primary-text);
    text-decoration: underline;
  }

  /* PORTRAIT: the links sit inside running prose, so they stay inline; the extra leading gives a
     fingertip more room between lines of links. */
  @media (orientation: portrait) {
    .privacy-policy {
      line-height: 1.7;
    }
  }
</style>
