<script lang="ts">
  import { onMount } from 'svelte';
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import {
    LEGAL_COPYRIGHT,
    LEGAL_MUSIC_PRIVACY,
    LEGAL_MUSIC_TERMS,
    LEGAL_PRIVACY,
    LEGAL_TERMS,
  } from '$lib/legal';
  import { music, musicComing } from '$lib/music/switch.svelte';
  import { ACCOUNTS_ORIGIN } from '$lib/sync/config';
  import { documentTitle } from '$lib/seo';
  import { ANSWER_KEPT_MONTHS } from '$lib/telemetry/answerExpiry';
  import {
    GOOGLE_ANALYTICS_CHOICE_MONTHS,
    googleAnalyticsConsent,
    setGoogleAnalyticsConsent,
  } from '$lib/telemetry/googleAnalyticsConsent.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import RememberDeviceSwitch from './RememberDeviceSwitch.svelte';

  const appName = game.meta.title;
  const accountsAvailable = $derived(music.on || musicComing());

  onMount(() => {
    setPageVisited('privacy');
  });
</script>

{#snippet contact()}
  <a href="mailto:privacy@specy.app">privacy@specy.app</a>
{/snippet}

<DefaultPage narrow>
  <PageMetadata
    text={documentTitle('Privacy Policy')}
    description={`How Specy handles your songs and data in ${appName}, how to change your choices and how to delete your data.`}
  />
  <article class="privacy-notice" lang="en">
    <h1>Privacy Policy for {appName}</h1>
    <p>Updated <time datetime="2026-12-17">17 December 2026</time></p>
    <p>
      Specy makes Genshin Music and Sky Music. For privacy questions or requests, email
      {@render contact()}. <a href="#delete-data">How to delete your data</a>
    </p>

    <h2 id="google-analytics">Google Analytics</h2>
    <p>
      If you agree, Google uses cookies to count page views and actions like playing a song. We
      count searches without sending Google your search text. This app remembers your choice in this
      browser for {GOOGLE_ANALYTICS_CHOICE_MONTHS} months. You can change it here anytime.
      <a href="https://support.google.com/analytics/answer/6004245">How Google uses your data</a>
    </p>
    <label class="choice">
      <span>Allow Google Analytics</span>
      <input
        type="checkbox"
        checked={googleAnalyticsConsent.state === 'granted'}
        onchange={(event) => setGoogleAnalyticsConsent(event.currentTarget.checked)}
      />
    </label>

    <h2>Remember this device</h2>
    <p>
      This is off by default. If you turn it on, the app adds a random ID to usage events so we can
      count return visits from this browser. Turning it off deletes the ID from this browser. After {ANSWER_KEPT_MONTHS}
      months, the app turns it off automatically.
    </p>
    <label class="choice" for="remember-device">
      <span>Remember this device</span>
      <RememberDeviceSwitch />
    </label>

    <h2>What the app sends automatically</h2>
    <p>
      When Specy enables collection, the app sends us usage events and error reports even if you’re
      signed out and both switches are off. We store them with Cloudflare.
    </p>
    <p>
      Usage events tell us which screens you open and what you do, like playing a song. A random ID
      groups events from one visit. Events exclude your account ID and anything you type. We keep
      events for up to three months and daily totals without IDs for longer.
    </p>
    <p>
      To fix problems, we receive error messages, recent actions and browser details. We keep
      reports for up to three months. For up to seven days, a failed request’s reference number can
      link a report to your account. We keep grouped error summaries for up to 13 months after the
      last report.
      <AppLink href={`${LEGAL_MUSIC_PRIVACY}#diagnostics`}>What error reports include</AppLink>
    </p>

    <h2>Feedback and help</h2>
    <p>
      We receive your message, any files and any email address you provide. The app automatically
      attaches device details and recent errors saved in this browser without showing them in the
      form. If you link your account, error codes can connect reports to it for as long as we keep
      both the message and the reports.
    </p>

    <h2>Your music</h2>
    <p>
      You can use the app without an account. Local songs, folders, themes and settings stay in your
      browser. A cookie remembers your language.
    </p>
    {#if accountsAvailable}
      <p>
        If you sign in, we store the songs and folders you sync, your music profile, reviews and
        Song Library download history. Cookies keep you signed in.
      </p>
      <p>
        Anyone with a shared link can play the song and save a copy. If you stop sharing, the link
        stops working shortly after once temporary caches clear, and people keep any copies they
        already saved. Songs you publish are public in the Song Library. In
        <AppLink href="/account">Account</AppLink>, you can choose whether a shared link or
        downloaded song file credits you as the last editor.
      </p>
      <p>
        The Song Library may use automated checks (such as Cloudflare Turnstile) to verify that
        you’re human.
      </p>
    {/if}

    <!-- Google Play links directly to /privacy#delete-data. -->
    <h2 id="delete-data" tabindex="-1">Delete your data</h2>
    <h3>On this device</h3>
    <p>
      Back up local songs first. Clear this app’s site data in your browser to erase local songs,
      folders, themes and settings. This leaves your account and synced music intact.
    </p>
    <p>
      If you installed the app from Google Play, use the browser that runs it. In Chrome, open
      <strong>Settings → Site settings → All sites</strong> and select the app’s site. For older
      versions, also check <strong>specy.github.io</strong>. Clearing that site can erase other
      apps’ data too.
    </p>

    <h3>Your Specy account</h3>
    {#if accountsAvailable}
      <p>
        Before closing your account,
        <AppLink href="/account#account-data">download your music data</AppLink> while signed in. If you
        can’t access the download, email {@render contact()} to request a copy first.
      </p>
    {:else}
      <p>
        If you have a Specy account, email {@render contact()} to request a copy of your music before
        closing it.
      </p>
    {/if}
    <p>
      In <AppLink href={`${ACCOUNTS_ORIGIN}/settings`}>Account settings</AppLink>, download your
      account details separately or request deletion of your entire Specy account. You have a grace
      period (currently 14 days) to cancel.
      <AppLink href={`${LEGAL_MUSIC_PRIVACY}#retention`}>What we keep and for how long</AppLink>
    </p>

    <h2>Full policies</h2>
    <ul class="legal-links">
      <li><AppLink href={LEGAL_MUSIC_PRIVACY}>Music Privacy Policy</AppLink></li>
      <li><AppLink href={LEGAL_MUSIC_TERMS}>Music Terms of Service</AppLink></li>
      <li><AppLink href={LEGAL_PRIVACY}>Specy Privacy Policy</AppLink></li>
      <li><AppLink href={LEGAL_TERMS}>Specy Terms of Service</AppLink></li>
      <li><AppLink href={LEGAL_COPYRIGHT}>Copyright and legal takedowns</AppLink></li>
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
    scroll-margin-top: 1rem;
  }

  h3 {
    margin-top: 1rem;
  }

  p {
    margin: 0.5rem 0;
  }

  .privacy-notice :global(a) {
    color: var(--primary-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .choice {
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
