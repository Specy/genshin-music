<script lang="ts">
  import AppLink from '$cmp/AppLink.svelte';
  import DonateButton from '$cmp/DonateButton.svelte';
  import {
    COMPOSER_WHEEL_SHORTCUTS,
    fixedShortcutsTable,
    shortcutsTable,
  } from '$cmp/pages/ShortcutsTable.svelte';
  import { t } from '$i18n/binding.svelte';
  import { keyBinds } from '$stores/KeybindsStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import IconDiscord from '~icons/fa6-brands/discord';
  import IconGithub from '~icons/fa6-brands/github';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import IconChevronRight from '~icons/fa6-solid/chevron-right';

  const playerShortcuts = keyBinds.getShortcutMap('player');
  const composerShortcuts = keyBinds.getShortcutMap('composer');
</script>

<div class="help-panel">
  <header class="help-header">
    <h2>{t('common:help')}</h2>
    <nav class="help-support" aria-label={t('tutorials:help.community_and_support')}>
      <a href="https://discord.gg/Arsf65YYHq" target="_blank" rel="noopener" aria-label="Discord">
        <IconDiscord aria-hidden="true" />
        <span>Discord</span>
      </a>
      <a
        href="https://github.com/Specy/genshin-music"
        target="_blank"
        rel="noopener"
        aria-label="GitHub"
      >
        <IconGithub aria-hidden="true" />
        <span>GitHub</span>
      </a>
      <DonateButton compact />
    </nav>
  </header>

  <div class="help-guides help-card">
    <AppLink href="/blog/posts/how-to-use-player" class="help-guide">
      <IconBookOpen aria-hidden="true" />
      <span>
        <strong>{t('tutorials:help.player_guide')}</strong>
        <small>{t('tutorials:help.player_guide_description')}</small>
      </span>
      <IconChevronRight aria-hidden="true" />
    </AppLink>
    <AppLink href="/blog/posts/how-to-use-composer" class="help-guide">
      <IconCompactDisc aria-hidden="true" />
      <span>
        <strong>{t('tutorials:help.composer_guide')}</strong>
        <small>{t('tutorials:help.composer_guide_description')}</small>
      </span>
      <IconChevronRight aria-hidden="true" />
    </AppLink>
  </div>

  {#if !globalConfigStore.state.IS_MOBILE}
    <div>
      <div class="help-shortcuts-header">
        <h3>{t('tutorials:help.player_shortcuts')}</h3>
        <AppLink href="/keybinds#player-shortcuts" class="app-button help-edit-shortcuts">
          {t('tutorials:help.edit_shortcuts')}
        </AppLink>
      </div>
      <div class="help-card">
        {@render shortcutsTable(playerShortcuts, '', true)}
      </div>
    </div>

    <div>
      <div class="help-shortcuts-header">
        <h3>{t('tutorials:help.composer_shortcuts')}</h3>
        <AppLink href="/keybinds#composer-shortcuts" class="app-button help-edit-shortcuts">
          {t('tutorials:help.edit_shortcuts')}
        </AppLink>
      </div>
      <div class="help-card">
        {@render shortcutsTable(composerShortcuts, '', true)}
        {@render fixedShortcutsTable(COMPOSER_WHEEL_SHORTCUTS, '', true)}
      </div>
    </div>
  {/if}
</div>

<style>
  .help-panel {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    container-type: inline-size;
  }

  .help-header,
  .help-shortcuts-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }

  h2,
  h3 {
    margin: 0;
    line-height: 1.2;
  }

  h2 {
    font-size: 1.75rem;
    overflow-wrap: anywhere;
  }

  h3 {
    font-size: 1.3rem;
  }

  .help-card {
    border: 1px solid var(--menu-card-border);
    border-radius: 0.625rem;
    background: var(--menu-card);
    color: var(--menu-card-text);
  }

  .help-support {
    display: flex;
    flex-shrink: 0;
    border: 1px solid var(--menu-card-border);
    border-radius: var(--control-radius);
    overflow: hidden;
    background: var(--menu-card);
    color: var(--menu-card-text);
  }

  .help-support :global(a) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    padding: 0.25rem 0.5rem;
    min-height: 2rem;
    color: inherit;
    font-family: var(--font-controls);
    font-weight: 600;
    text-decoration: none;
    outline-offset: -2px;
  }

  .help-support :global(a + a) {
    border-inline-start: 1px solid var(--menu-hairline);
  }

  .help-support :global(svg),
  .help-guides :global(svg) {
    flex-shrink: 0;
  }

  .help-guides {
    overflow: hidden;
  }

  .help-guides :global(.help-guide) {
    display: grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.625rem;
    padding: 0.5rem 0.625rem;
    min-height: 2.75rem;
    color: inherit;
    text-decoration: none;
    outline-offset: -2px;
    overflow-wrap: anywhere;
  }

  .help-guides :global(.help-guide > svg:first-child) {
    justify-self: center;
  }

  .help-guides :global(.help-guide + .help-guide),
  .help-card :global(.keys-table-panel + .keys-table-panel) {
    border-top: 1px solid var(--menu-hairline);
  }

  small {
    display: block;
    font-family: var(--font-controls);
    font-weight: 400;
    line-height: 1.3;
  }

  @media (hover: hover) {
    .help-support :global(a:hover),
    .help-guides :global(.help-guide:hover) {
      background: color-mix(in srgb, var(--menu-card), var(--menu-card-text) 7%);
    }
  }

  .help-shortcuts-header {
    flex-wrap: wrap;
    margin-bottom: 0.35rem;
  }

  .help-shortcuts-header :global(.help-edit-shortcuts) {
    padding: 0.25rem 0.625rem;
    text-decoration: none;
  }

  @container (max-width: 22rem) {
    .help-support :global(a) {
      min-width: 2.25rem;
    }

    .help-support :global(a > span) {
      display: none;
    }
  }

  @media (pointer: coarse) {
    .help-support :global(a) {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
