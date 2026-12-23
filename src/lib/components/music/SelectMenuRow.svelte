<script lang="ts">
  /**
   * "Select", the first row of a song's "⋯" menu in a Songs Panel that has a Selection: a press
   * closes the menu and opens the Selection with this song ticked. Outside such a panel (the Sheet
   * Visualizer's, a list that only picks a song), and for a song never saved, it is not there.
   */
  import IconSquareCheck from '~icons/fa6-regular/square-check';
  import FloatingDropdownRow from '../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from '../utility/FloatingDropdownIcon.svelte';
  import { floatingDropdown } from '../utility/floatingDropdown';
  import { songSelection } from '../songSelection.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const selection = songSelection();
  const menu = floatingDropdown();

  function press(song: string) {
    menu?.close();
    selection?.start([song], 'menu');
  }
</script>

{#if selection !== null && id !== null}
  <FloatingDropdownRow class="select-menu-row" onclick={() => press(id)}>
    <FloatingDropdownIcon><IconSquareCheck /></FloatingDropdownIcon>
    <FloatingDropdownText text={t('menu:select')} />
  </FloatingDropdownRow>
{/if}
