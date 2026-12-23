<script lang="ts">
  import { keyBinds } from '$stores/KeybindsStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import Header from '$cmp/header/Header.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { keyBadge, shortcutsTable } from '$cmp/pages/ShortcutsTable.svelte';
  import type { VsrgSongKeys } from '$core/types';

  /** The open chart's key count: the keys listed are the ones that add a note to its lanes. */
  let { keyCount }: { keyCount: VsrgSongKeys } = $props();

  const keys = $derived(keyBinds.getVsrgKeybinds(keyCount));
  const vsrgComposerShortcuts = keyBinds.getShortcutMap('vsrg_composer');
</script>

<Column>
  <Header type="h2">{t('tutorials:help.learn_how_to_use_vsrg_composer')}</Header>
  <p>
    <AppLink href="/blog/posts/how-to-use-vsrg-composer"
      >{t('tutorials:help.click_to_visit_blog')}</AppLink
    >
  </p>
  {#if !globalConfigStore.state.IS_MOBILE}
    <Header type="h2">{t('tutorials:help.vsrg_composer_shortcuts')}</Header>
    <AppLink href="/keybinds" style="margin-top:1rem">
      <AppButton>{t('tutorials:help.change_keybinds')}</AppButton>
    </AppLink>
    {@render shortcutsTable(vsrgComposerShortcuts)}
    <div class="row" style="padding:0.1rem;gap:1rem;margin-top:-0.1rem">
      {@render keyBadge(keys.join('/'))}
      <div>{t('shortcuts:props.vsrg_add_hit_object')}</div>
    </div>
  {/if}
</Column>
