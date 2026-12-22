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
  import { usageCounts } from '$lib/telemetry/usageCounts.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import RememberDeviceSwitch from './RememberDeviceSwitch.svelte';
  import UsageCountsSwitch from './UsageCountsSwitch.svelte';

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
    description={`How ${appName} handles your songs and data, how to change your choices and how to delete your data.`}
  />
  <article class="privacy-notice" lang="en">
    <h1>Privacy Policy for {appName}</h1>
    <p>Updated <time datetime="2026-12-22">22 December 2026</time></p>
    <p>
      For privacy questions or requests, email
      {@render contact()}. <a href="#delete-data">How to delete your data</a>
    </p>

    <h2>What the app sends automatically</h2>
    <p>
      The app may send us usage events and error reports even if you’re signed out or “Remember this
      device” is off. We store them with Cloudflare.
    </p>
    <p>
      To fix problems, we receive error messages, recent actions and browser details. We keep
      reports for up to three months. For up to seven days, a failed request’s reference number can
      link a report to your account. We keep grouped error summaries for up to 13 months after the
      last report.
      <AppLink href={`${LEGAL_MUSIC_PRIVACY}#diagnostics`}>What error reports include</AppLink>
    </p>

    <h2>Send usage counts</h2>
    <p>
      Usage events tell us which screens you open and what you do, like playing a song. A random ID
      groups events from one visit. We keep individual events for up to three months, and may keep
      anonymous summary totals longer.
    </p>
    <p>
      We also use Cloudflare Web Analytics to count visits. It shows us visit totals by page,
      country, browser and type of device. It also shows us which sites people came from and how
      fast pages load. These figures don’t tell us who you are.
      It uses no cookies and saves nothing in your browser. It doesn’t load when you open a shared
      link.
    </p>
    <p>
      By default, the app sends usage events and loads Cloudflare Web Analytics. Turn off
      “Send usage counts” to stop both in this browser. If the app is open in other tabs, reload
      them to stop Cloudflare Web Analytics there. The app still sends error reports so we can
      fix problems.
    </p>
    <label class="choice" for="usage-counts">
      <span>Send usage counts</span>
      <UsageCountsSwitch />
    </label>
    {#if usageCounts.unsaved}
      <p role="status">
        Your browser couldn’t save this choice. It applies until you close or reload this page.
      </p>
    {/if}

    <h2>Remember this device</h2>
    <p>
      This is off by default. If you turn it on, the app adds a random ID to usage events so we can
      count return visits from this browser. Turning it off deletes the ID from this browser. After {ANSWER_KEPT_MONTHS}
      months, the app turns it off automatically. This setting only works when “Send usage counts” is
      on. Turning off “Send usage counts” also turns off “Remember this device”.
    </p>
    <p>Turn it on only if you are 16 or over, or if a parent or guardian agrees.</p>
    <label class="choice" for="remember-device">
      <span>Remember this device</span>
      <RememberDeviceSwitch />
    </label>

    <h2>Feedback and help</h2>
    <p>
      We receive your message, any files you attach and your email address if you provide one. The
      app automatically attaches device details and recent errors saved in this browser. You can
      also choose to link your account to your message.
    </p>

    <h2>Your music</h2>
    <p>
      You can use the app without an account. Local songs, folders, themes and settings stay in your
      browser. A cookie remembers your language.
    </p>
    {#if accountsAvailable}
      <p>
        If you sign in, we store data connected to your account, such as the songs and folders you
        sync, your music profile, reviews and Song Library download history. Cookies keep you signed
        in.
      </p>
      <p>
        Anyone with a shared link can access what you share (for example, songs) and save a copy. If
        you stop sharing, the link stops working shortly after once temporary caches clear, and
        people keep any copies they already saved. Songs you publish are public in the Song Library.
        In
        <AppLink href="/account">Account</AppLink>, you can choose whether shared links or
        downloaded song files credit you as the last editor.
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

    <h3>Your account</h3>
    {#if accountsAvailable}
      <p>
        Before closing your account,
        <AppLink href="/account#account-data">download your music data</AppLink> while signed in. If you
        can’t access the download, email {@render contact()} to request a copy first.
      </p>
    {:else}
      <p>
        If you have an account, email {@render contact()} to request a copy of your data before closing
        it.
      </p>
    {/if}
    <p>
      In <AppLink href={`${ACCOUNTS_ORIGIN}/settings`}>Account settings</AppLink>, download your
      account details separately or request deletion of your entire account. You have a grace period
      (currently 14 days) to cancel.
      <AppLink href={`${LEGAL_MUSIC_PRIVACY}#retention`}>What we keep and for how long</AppLink>
    </p>

    <h2>Full policies</h2>
    <ul class="legal-links">
      <li><AppLink href={LEGAL_MUSIC_PRIVACY}>Music Privacy Policy</AppLink></li>
      <li><AppLink href={LEGAL_MUSIC_TERMS}>Music Terms</AppLink></li>
      <li><AppLink href={LEGAL_PRIVACY}>General Privacy Policy</AppLink></li>
      <li><AppLink href={LEGAL_TERMS}>General Terms of Service</AppLink></li>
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
