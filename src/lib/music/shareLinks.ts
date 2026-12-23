/**
 * Which of a person's songs are shared by a Share Link (specy-services, decision 0047), as sync
 * last learnt it from the Account's changes (SyncState.links), and the warning said before what
 * ends a link for good: keeping a song only on this device, and deleting it, from its own "⋯"
 * menu or from the Selection. A song that is not in the Account, or anyone signed out, has none.
 */
import { syncStore } from '$stores/SyncStore.svelte';
import { t } from '$i18n/binding.svelte';

/** Whether the person's song `id` is shared by a Share Link now. */
export function hasShareLink(id: string | null): boolean {
  return id !== null && syncStore.state.links.has(id);
}

/**
 * `question`, followed, when any of the songs `ids` is shared by a link, by the warning that the
 * links will stop working, said by how many of them have one: its link, for one song; one of them,
 * for many songs of which one has a link; their links, for more. As it is, otherwise.
 */
export function withLinkWarning(question: string, ids: readonly (string | null)[]): string {
  const shared = ids.filter(hasShareLink).length;
  if (shared === 0) return question;
  const warning =
    ids.length === 1
      ? t('share:link_will_end')
      : shared === 1
        ? t('share:one_link_will_end')
        : t('share:links_will_end');
  return t('share:with_warning', { question, warning });
}
