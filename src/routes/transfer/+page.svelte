<script lang="ts">
  /**
   * How to bring songs from the old address, where the Apps used to live, into this one: a backup
   * downloaded there and imported here. Browsers give a framed page of another site its own empty
   * storage, so the App can no longer read them from there itself.
   *
   * The old address sends a browser with nothing saved there on to this App (legacy-redirect.js in
   * specy.github.io), which the first step says.
   */
  import { onMount } from 'svelte';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import BackupPicker from '$cmp/utility/BackupPicker.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { game } from '$game';
  import { t } from '$i18n/binding.svelte';

  const oldAddress = game.display.oldAddress;
  const oldSite = oldAddress.replace(/^https:\/\//, '');

  onMount(() => setPageVisited('transfer'));
</script>

<DefaultPage>
  <PageMetadata
    text={documentTitle(t('transfer:title'))}
    description={`Bring the songs, folders and themes you saved on ${oldSite} into ${game.display.name} Music`}
  />
  <PageHeading text={t('transfer:title')} />
  <Column gap="1rem" style="padding-bottom:1rem">
    <p class="transfer-intro">{t('transfer:intro', { old_site: oldSite })}</p>

    <PanelCard title={t('transfer:open_title')} badge={1}>
      <p>{t('transfer:open_description')}</p>
      <AppLink href={`${oldAddress}/backup`} target="_blank" rel="noopener" class="transfer-link">
        <AppButton cssVar="accent" class="transfer-action">{t('transfer:open_button')}</AppButton>
      </AppLink>
    </PanelCard>

    <PanelCard title={t('transfer:download_title')} badge={2}>
      <p>{t('transfer:download_description', { button: t('backup:download_all_backup') })}</p>
    </PanelCard>

    <PanelCard title={t('transfer:import_title')} badge={3}>
      <p>{t('transfer:import_description')}</p>
      <BackupPicker class="transfer-action" />
    </PanelCard>
  </Column>
</DefaultPage>

<style>
  .transfer-intro,
  p {
    margin: 0;
  }

  :global(.transfer-link) {
    display: inline-block;
  }

  :global(.app-button.transfer-action) {
    min-height: 2.75rem;
    padding-left: 1rem;
    padding-right: 1rem;
  }

  /* One action a line, as wide as the card, on a phone: as on the backup page. */
  @media screen and (orientation: portrait) and (max-width: 920px) {
    :global(.transfer-link) {
      display: block;
    }

    :global(.app-button.transfer-action) {
      width: 100%;
    }
  }
</style>
