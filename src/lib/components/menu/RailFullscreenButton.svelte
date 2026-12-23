<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { t } from '$i18n/binding.svelte';
  import { browserFullscreen } from '$lib/components/shell/browserFullscreen.svelte';
  import { isLandscapeOnlyPath } from '$lib/components/shell/landscapeOnlyRoutes';
  import MenuButton from './MenuButton.svelte';
  import RailIcon from './RailIcon.svelte';

  // THE RAIL'S FULLSCREEN BUTTON (user, 2026-12-14), in the rail's start slot right after its back
  // or close button: it carries `.menu-pinned-start` too, and App.css stands the two together.
  // Only where the browser has a fullscreen to give (browserFullscreen.svelte.ts: a phone, in a
  // browser tab, not an iPhone), which is known once mounted; nothing is drawn before.
  let shown = $state(false);
  onMount(() => {
    shown = browserFullscreen.available();
  });

  function toggle() {
    if (browserFullscreen.active) {
      browserFullscreen.exit();
      return;
    }
    // On the pages that want landscape, the screen turns to it as well (and is let go of on
    // any other page, AppInit.svelte).
    void browserFullscreen.enter(
      isLandscapeOnlyPath(page.url.pathname)
        ? { orientation: 'landscape', owner: 'landscape-pages' }
        : undefined
    );
  }
</script>

{#if shown}
  <MenuButton
    class="menu-pinned-start"
    onclick={toggle}
    ariaLabel={browserFullscreen.active ? t('menu:leave_fullscreen') : t('menu:fullscreen')}
  >
    <RailIcon glyph={browserFullscreen.active ? 'leaveFullscreen' : 'fullscreen'} />
  </MenuButton>
{/if}
