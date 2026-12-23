<script lang="ts">
  /**
   * The rows of a song's "⋯" in the Songs panels of the Player and the composer that share it (the
   * share-links design; the music Apps' decision 0023): "Share", for anyone, which opens the Share
   * dialog as src/lib/music/share.svelte.ts decides for the song, and "Stop sharing" for a song
   * shared by its Share Link, which ends the link after a question. A chart is offered neither, as
   * charts are not shared at first. A press closes the menu first, so that what it asks is asked
   * over the page; focus goes back to the menu's own button as the dialog closes.
   */
  import IconShareNodes from '~icons/fa6-solid/share-nodes';
  import IconLinkSlash from '~icons/fa6-solid/link-slash';
  import FloatingDropdownRow from '../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from '../utility/FloatingDropdownIcon.svelte';
  import { floatingDropdown } from '../utility/floatingDropdown';
  import { shareSong, stopSharing } from '$lib/music/share.svelte';
  import { shareable } from '$lib/music/shareCase';
  import { hasShareLink } from '$lib/music/shareLinks';
  import { t } from '$i18n/binding.svelte';

  let { id, name, type }: { id: string | null; name: string; type: string } = $props();

  const menu = floatingDropdown();
  const shared = $derived(hasShareLink(id));

  /** Closes the menu, then runs `act` with the control focus goes back to. */
  function press(act: (returnFocus: Element | null) => void) {
    menu?.close();
    act(document.activeElement);
  }
</script>

{#if id !== null && shareable(type)}
  {@const song = id}
  <FloatingDropdownRow
    class="music-menu-row"
    onclick={() => press((returnFocus) => shareSong({ id: song, name, type }, returnFocus))}
  >
    <FloatingDropdownIcon><IconShareNodes /></FloatingDropdownIcon>
    <FloatingDropdownText text={t('share:share')} />
  </FloatingDropdownRow>
  {#if shared}
    <FloatingDropdownRow
      class="music-menu-row"
      onclick={() => press(() => void stopSharing(song, name))}
    >
      <FloatingDropdownIcon><IconLinkSlash /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('share:stop_sharing')} />
    </FloatingDropdownRow>
  {/if}
{/if}
