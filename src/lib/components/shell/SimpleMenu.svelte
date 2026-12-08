<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import { onMount, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import MenuSidebar from '../menu/MenuSidebar.svelte';
  import MenuButton from '../menu/MenuButton.svelte';
  import MenuItem from '../menu/MenuItem.svelte';
  import MenuPanel from '../menu/MenuPanel.svelte';
  import MenuPanelWrapper from '../menu/MenuPanelWrapper.svelte';
  import { clickOutside } from '$lib/utils/clickOutside';
  import AccountButton from '../music/AccountButton.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { musicPagesBuilt } from '$lib/music/musicPagesBuilt';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { appPathname } from '$lib/utils/appPathname';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { t } from '$i18n/binding.svelte';

  // `window.history.back()` below needs no leave-guard code of its own: the
  // root layout's `beforeNavigate` handler already intercepts this button's
  // popstate like any other in-app navigation (same as AppLink.svelte).
  let {
    children,
    // OFF EVERYWHERE BUT THE HOME PAGE. Every page of this app is reachable from home and shows the
    // home button below, so a second way back was one button of noise on /theme, /blog, /backup and
    // the rest; home itself is the one page with nothing behind it to offer, which is why the back
    // button lives there now (HomePage.svelte, which also decides WHEN there is somewhere to go
    // back to). The Song Library's and the account's pages have it too (DefaultPage's `showBack`,
    // by the same rule): one goes from page to page among them, and back is how one returns. The
    // rail's start slot is otherwise the panel-closing X on the pages that have one.
    showBack = false,
    songs = false,
    class: cls = '',
    style = '',
  }: {
    children?: Snippet;
    showBack?: boolean;
    /**
     * The person's songs on this device in a panel of the rail, as the Player's Songs panel lists
     * them, each taken to the Player from there (PlayerSongsPanel): the Song Library's pages, where
     * a person reads the library and goes back to playing their own songs. Loaded when it opens.
     */
    songs?: boolean;
    class?: ClassValue;
    style?: string;
  } = $props();

  // The songs panel's state, as the pages with a menu of their own keep it: closed at first, and
  // closed again by a press outside it.
  let current = $state('');
  let open = $state(false);
  let wrapperEl: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (!wrapperEl || !songs) return;
    const action = clickOutside(wrapperEl, {
      active: true,
      ignoreFocusable: true,
      onOutside: () => {
        open = false;
      },
    });
    return () => action.destroy?.();
  });

  function loadSongsPanel() {
    return import('$cmp/pages/Player/PlayerSongsPanel.svelte');
  }

  // '/' is already here, so the home button has nowhere to send anyone. Left visible on purpose -
  // it is the anchor the rail is recognised by (see HomePage.svelte) - but inert, and inert rather
  // than merely pointless: goto('/') from '/' is still a navigation, which would rebuild the page
  // and replay HomePage's entry animation for a button press that changed nothing.
  //
  // appPathname() and not a raw pathname compare: no-root builds serve the app under a base prefix,
  // where the home page's own pathname is that prefix and never the literal '/'.
  const isOnHomePage = $derived(appPathname(page.url.pathname) === '/');

  // THE ACCOUNT BUTTON IS PRERENDERED as a plain user icon in every build that can turn the music
  // switch on (musicPagesBuilt, the same test by which /account exists at all), so the rail has its
  // final shape at the first paint. Once the switch is on, AccountButton (loaded behind it, with the
  // account it reads) takes its place in the same spot and size, and shows the person's picture
  // once someone is signed in. `musicOff` is the one load that could turn the switch on and does
  // not - the development server without the demo chosen - and only the browser knows it
  // (musicExpected is false on the server), so it is read at mount, after a first render that
  // matches the prerendered HTML. A build with a service always expects the switch, so the button
  // never goes there; only in development does it show for a moment and go.
  let musicOff = $state(false);
  onMount(() => {
    musicOff = !musicExpected();
  });
  const accountShown = $derived(musicPagesBuilt() && (music.on || !musicOff));

  async function handleDiscordClick(e: MouseEvent) {
    e.preventDefault();
    const confirmed = await asyncConfirm(t('home:about_to_leave_warning', { to: 'discord' }));
    if (!confirmed) return;
    window.open('https://discord.gg/Arsf65YYHq', '_blank');
  }
</script>

<MenuSidebar
  bind:wrapperEl
  class={cls}
  {style}
  {current}
  setCurrent={(chosen) => (current = chosen)}
  {open}
  setOpen={(chosen) => (open = chosen)}
  panel={songs ? songsPanel : undefined}
>
  {#if songs && open}
    <MenuButton
      class="menu-pinned-start"
      onclick={() => (open = false)}
      ariaLabel={t('menu:close_menu')}
    >
      <RailIcon glyph="close" />
    </MenuButton>
  {:else if showBack}
    <MenuButton
      class="menu-pinned-start"
      onclick={() => window.history.back()}
      ariaLabel={t('menu:go_back')}
    >
      <RailIcon glyph="back" />
    </MenuButton>
  {/if}
  {@render children?.()}
  {#if songs}
    <MenuItem id="Songs" ariaLabel={t('menu:open_songs_menu')}>
      <RailIcon glyph="songs" />
    </MenuItem>
  {/if}
  {#if accountShown}
    <AccountButton />
  {/if}
  <a
    href="https://discord.gg/Arsf65YYHq"
    target="_blank"
    rel="noreferrer"
    title="Discord"
    onclick={handleDiscordClick}
  >
    <MenuButton ariaLabel="Discord">
      <RailIcon glyph="discord" />
    </MenuButton>
  </a>
  <!-- Navigates to '/' (the home page) rather than opening the old home overlay - see
       HomeContent.svelte's header. goto()/resolve() and not an <a>, so the button keeps the exact
       markup and styling every other menu item has; the leave-guard in the root layout covers a
       goto() the same way it covers a link. -->
  <MenuButton
    onclick={() => goto(resolve('/'))}
    disabled={isOnHomePage}
    ariaLabel={t('menu:open_home_menu')}
    style="border:solid 0.1rem var(--secondary)"
  >
    <RailIcon glyph="home" />
  </MenuButton>
</MenuSidebar>

{#snippet songsPanel()}
  <MenuPanelWrapper surface="library.menu">
    <MenuPanel id="Songs">
      {#await loadSongsPanel() then panel}
        <panel.default />
      {/await}
    </MenuPanel>
  </MenuPanelWrapper>
{/snippet}
