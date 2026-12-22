<script lang="ts">
  /** The button that picks backup files and imports what they hold: on the backup and transfer pages. */
  import type { Snippet } from 'svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import { fileService, type UnknownFileTypes } from '$core/Services/FileService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { t } from '$i18n/binding.svelte';

  let { icon, class: cls = '' }: { icon?: Snippet; class?: string } = $props();

  async function onPick(files: FileElement<UnknownFileTypes[] | UnknownFileTypes>[]) {
    for (const file of files) {
      try {
        await fileService.importAndLog(Array.isArray(file.data) ? file.data : [file.data]);
      } catch (e) {
        console.error(e);
        logger.error(
          t('toast:file_not_imported'),
          t('logs:error_importing_file', { file_name: file?.file?.name })
        );
      }
    }
  }
</script>

<FilePicker {onPick} as="json" onError={() => logger.error(t('toast:file_not_opened'))}>
  <AppButton
    class={`flex-centered ${cls}`}
    cssVar="accent"
    tooltip={t('backup:import_backup_tooltip')}
    style="padding:0.8rem"
  >
    {@render icon?.()}
    {t('backup:import_backup')}
  </AppButton>
</FilePicker>
