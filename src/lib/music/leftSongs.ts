/**
 * The question about the songs of an Account that another one took the place of on this device
 * (SyncState.leftSongs). They are on the device already, as Local Songs: that Account may have been
 * deleted, and its songs with it. The person says whether to remove them, as on a computer shared
 * with someone else. It waits its turn as the App's other dialogs do (noticeDialogs.svelte.ts), and
 * closing it, or closing the App before answering, keeps the songs.
 */
import { t } from '$i18n/binding.svelte';
import { accountStore } from '$stores/AccountStore.svelte';
import { songNames } from './account';
import { askWithSelect, BROWSER_DIALOGS, NoticeDialogs } from './noticeDialogs.svelte';

export class LeftSongs {
  readonly #account: Pick<typeof accountStore, 'leftSongs' | 'settleLeftSongs'>;
  readonly #dialogs: NoticeDialogs;

  constructor(
    account: Pick<typeof accountStore, 'leftSongs' | 'settleLeftSongs'> = accountStore,
    parts = BROWSER_DIALOGS
  ) {
    this.#account = account;
    this.#dialogs = new NoticeDialogs({ ...parts, show: (text, gone) => this.#ask(text, gone) });
  }

  /** Asks about the songs left now: once for each list of them. */
  ask = (): Promise<void> => {
    const songs = this.#account.leftSongs;
    if (songs.length === 0) return Promise.resolve();
    return this.#dialogs.add(
      songs.join(' '),
      () =>
        t('account:left_songs_question', {
          songs: songNames(this.#account.leftSongs)
            .map((name) => `• ${name}`)
            .join('\n'),
        }),
      () => undefined,
      () => this.#account.leftSongs.length > 0
    );
  };

  stop(): void {
    this.#dialogs.stop();
  }

  async #ask(text: string, gone: () => boolean): Promise<'closed' | 'withdrawn'> {
    const asked = await askWithSelect(
      text,
      [
        {
          value: 'keep',
          text: t('account:keep_on_device'),
          description: t('account:keep_on_device_text'),
        },
        {
          value: 'remove',
          text: t('account:remove_them'),
          description: t('account:remove_unsure_text'),
        },
      ],
      gone,
      { focus: 'keep' }
    );
    if (asked === null) return 'withdrawn';
    await this.#account.settleLeftSongs(asked.answer === 'remove');
    return 'closed';
  }
}
