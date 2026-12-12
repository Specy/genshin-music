<script lang="ts">
  import { untrack } from 'svelte';
  import { on } from 'svelte/events';
  import {
    FEEDBACK_CATEGORIES,
    FEEDBACK_LIMITS,
    FeedbackError,
    attachmentExtensions,
    createFeedbackClient,
    validateAttachments,
    type FeedbackCategory,
    type FeedbackErrorCode,
    type PreparedFeedback,
  } from '@specy/specy-client/feedback';
  import IconMessageSquare from '~icons/lucide/message-square';
  import IconPaperclip from '~icons/lucide/paperclip';
  import IconCheck from '~icons/lucide/check';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import AppSelect from '$cmp/inputs/AppSelect.svelte';
  import TickBox from '$cmp/inputs/TickBox.svelte';
  import DialogFrame from '$cmp/shell/DialogFrame.svelte';
  import { APP_VERSION } from '$core/legacyConfig';
  import { game } from '$game';
  import { t, language } from '$i18n/binding.svelte';
  import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { logsStore } from '$stores/LogsStore.svelte';
  import { accountProof } from './account';
  import { FEEDBACK_ORIGIN } from './config';
  import { reportCodes, deviceDetails } from './details';

  let { opener, bug, close }: { opener: Element; bug: boolean; close: () => void } = $props();
  const id = $props.id();
  const client = createFeedbackClient({ origin: FEEDBACK_ORIGIN });
  const accept = attachmentExtensions(game.id)
    .map((ext) => '.' + ext)
    .join(',');
  const limits = { max: FEEDBACK_LIMITS.attachments, mb: FEEDBACK_LIMITS.bytes / 1_000_000 };

  // Taken once, as the dialog opens: what the device was when the person chose to write.
  const codes = reportCodes(logsStore.entries);
  const device = deviceDetails();
  const signedIn = $derived(accountStore.state);
  const profile = $derived(
    signedIn.kind === 'signed-in' && MUSIC_SERVICE_ORIGIN ? signedIn.profile : null
  );

  let category = $state<FeedbackCategory>(untrack(() => (bug ? 'bug' : 'feedback')));
  let title = $state('');
  let description = $state('');
  let email = $state('');
  let code = $state('');
  let files = $state.raw<readonly File[]>([]);
  // A different profile gets a fresh unchecked choice, even after signing out and back in.
  class AccountChoice {
    include = $state(false);
    readonly id?: string;
    constructor(id?: string) {
      this.id = id;
    }
  }
  const profileId = $derived(profile?.id);
  const choice = $derived(new AccountChoice(profileId));
  const linked = $derived(choice.include ? choice.id : undefined);
  let form = $state<HTMLFormElement>();
  const categories = $derived(
    FEEDBACK_CATEGORIES.map((value) => ({ value, label: t(`feedback:${value}`) }))
  );
  const codeOptions = $derived([
    { value: '', label: t('common:none') },
    ...codes.map((value) => ({ value, label: value })),
  ]);
  let error = $state<FeedbackErrorCode>();
  let sending = $state.raw<AbortController>();
  let percent = $state(0);
  let reference = $state('');

  const properties = $derived({
    ...device,
    ...(category === 'bug' && code ? { errorCode: code } : {}),
  });
  const selection = $derived({
    draft: {
      app: game.id,
      version: APP_VERSION,
      language: language(),
      category,
      title: title.trim(),
      description: description.trim(),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(Object.keys(properties).length ? { properties } : {}),
    },
    files,
    linked,
  });

  // Preserve the request on lost responses. Changing any reviewed field, file or consent
  // produces a new selection, and with it a new request.
  let previous = $state.raw<{ selection: typeof selection; request: PreparedFeedback }>();

  function add(filesToAdd: readonly File[]) {
    const next = [...files, ...filesToAdd];
    error = validateAttachments(game.id, next);
    if (!error) files = next;
  }

  function remove(index: number) {
    files = files.filter((_, position) => position !== index);
    error = undefined;
  }

  function message(problem: FeedbackErrorCode) {
    switch (problem) {
      case 'too_large':
      case 'too_many_files':
        return t('feedback:limits', limits);
      case 'invalid_attachment':
        return t('feedback:invalid_file');
      case 'invalid_submission':
        return t('feedback:invalid');
      case 'invalid_account':
        return t('feedback:account_error');
      case 'rate_limited':
        return t('feedback:wait');
      case 'conflict':
        return t('feedback:changed');
      default:
        return t('feedback:failed');
    }
  }

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (sending || reference) return;
    const controller = new AbortController();
    sending = controller;
    error = undefined;
    percent = 0;
    try {
      if (previous?.selection !== selection) {
        // The App's Recent Errors go with every message that has any, unseen, as the device
        // details do (specy-services decision 0067): cleaned as they were taken, and their own
        // part of the message, so the person's files keep all their room.
        const errors = logsStore.document();
        let request: PreparedFeedback;
        try {
          request = client.prepare(selection.draft, selection.files, { errors });
        } catch (reason) {
          // Errors the client would not take are the App's mistake: the message goes without them.
          if (errors === null) throw reason;
          request = client.prepare(selection.draft, selection.files);
        }
        previous = { selection, request };
      }
      const { request } = previous;
      const proof = await accountProof(
        request.idempotencyKey,
        selection.linked,
        () => profile?.id,
        controller.signal
      );
      const receipt = await request.send({
        accountProof: proof,
        signal: controller.signal,
        onProgress: (sent, total) => {
          if (total) percent = Math.floor((sent * 100) / total);
        },
      });
      reference = receipt.reference;
    } catch (reason) {
      error = reason instanceof FeedbackError ? reason.code : 'network';
    } finally {
      sending = undefined;
    }
  }

  // While the dialog replaces the App's song importer, a drop adds a file only here.
  function receiveFiles() {
    const over = on(window, 'dragover', (event) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    });
    const drop = on(window, 'drop', (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (!sending && !reference) add(Array.from(event.dataTransfer.files));
    });
    return () => {
      over();
      drop();
      sending?.abort();
    };
  }
</script>

<DialogFrame
  surface="feedback.form"
  look={{ width: 'wide' }}
  head={{ title: reference ? t('feedback:sent') : t('feedback:open') }}
  close={{ onclose: close, button: true, disabled: !!sending }}
  modal={{ returnFocus: opener }}
>
  {#snippet icon()}
    {#if reference}<IconCheck />{:else}<IconMessageSquare />{/if}
  {/snippet}
  <div {@attach receiveFiles}>
    {#if reference}
      <p class="receipt" role="status">{t('feedback:reference')} <strong>{reference}</strong></p>
    {:else}
      <form {id} bind:this={form} onsubmit={send} autocomplete="off">
        <fieldset disabled={!!sending}>
          <div class="top">
            <div class="field">
              <span id="{id}-category">{t('feedback:category')}</span>
              <AppSelect
                surface="feedback.category"
                labelledby="{id}-category"
                value={category}
                options={categories}
                disabled={!!sending}
                onChange={(value) => (category = value)}
              />
            </div>
            <label
              >{t('feedback:title')}
              <input
                class="app-input"
                required
                maxlength={FEEDBACK_LIMITS.title}
                bind:value={title}
              />
            </label>
          </div>
          <label
            >{t('feedback:description')}
            <textarea
              class="app-input"
              required
              rows="4"
              maxlength={FEEDBACK_LIMITS.description}
              bind:value={description}></textarea>
          </label>
          <label
            >{t('feedback:email')}
            <input
              class="app-input"
              type="email"
              maxlength={FEEDBACK_LIMITS.email}
              bind:value={email}
            />
          </label>
          {#if profile}
            {@const linkText = t('feedback:link', { name: profile.displayName || profile.id })}
            <label class="choice">
              <TickBox
                checked={choice.include}
                ariaLabel={linkText}
                disabled={!!sending}
                onchange={() => (choice.include = !choice.include)}
              />
              {linkText}
            </label>
          {/if}
          <div class="files">
            <label class="picker app-button">
              <IconPaperclip aria-hidden="true" />{t('feedback:attach')}
              <input
                type="file"
                multiple
                {accept}
                onchange={(event) => {
                  const input = event.currentTarget;
                  add(Array.from(input.files ?? []));
                  input.value = '';
                }}
              />
            </label>
            <small>{t('feedback:limits', limits)}</small>
          </div>
          {#each files as file, i (i)}
            <div class="file">
              <span>{file.name} <small>({Math.ceil(file.size / 1000)} KB)</small></span>
              <AppButton
                type="button"
                style="flex-shrink:0; white-space:nowrap"
                onclick={() => remove(i)}
                ariaLabel={`${t('common:remove')} ${file.name}`}>{t('common:remove')}</AppButton
              >
            </div>
          {/each}
          {#if category === 'bug' && codes.length}
            <div class="field">
              <span id="{id}-code">{t('feedback:code')}</span>
              <AppSelect
                surface="feedback.error-code"
                labelledby="{id}-code"
                value={code}
                options={codeOptions}
                disabled={!!sending}
                onChange={(value) => (code = value)}
              />
            </div>
          {/if}
        </fieldset>
      </form>
    {/if}
  </div>
  {#snippet footer()}
    {#if error}
      <span role="alert">{message(error)}</span>
    {:else if sending}
      <div role="status">
        {t('library_song:sending')}
        {percent}%
        <progress value={percent} max="100" aria-label={t('library_song:sending')}></progress>
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if reference}
      <AppButton onclick={close}>{t('common:done')}</AppButton>
    {:else if sending}
      <AppButton onclick={() => sending?.abort()}>{t('common:stop')}</AppButton>
    {:else}
      <AppButton onclick={close}>{t('common:cancel')}</AppButton>
      <AppButton cssVar="accent" onclick={() => form?.requestSubmit()}>
        {error && previous?.selection === selection ? t('account:try_again') : t('feedback:send')}
      </AppButton>
    {/if}
  {/snippet}
</DialogFrame>

<style>
  fieldset,
  label,
  .field {
    display: grid;
    min-width: 0;
    gap: 0.35rem;
  }
  fieldset {
    gap: 0.85rem;
    border: 0;
    padding: 0.2rem;
    margin: 0;
  }
  .top {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 0.7rem;
  }
  label,
  .field > span {
    font-weight: 600;
    font-size: 0.95rem;
  }
  /* The App's text field (App.css's `.app-input`), the form's full width, as tall as the select
     beside it; 16px at least, or a phone zooms in on a field it focuses. */
  .app-input {
    width: 100%;
    min-width: 0;
    padding: 0 0.5rem;
    font-size: max(1rem, 16px);
    user-select: text;
  }
  textarea {
    resize: vertical;
    line-height: 1.4;
    padding-block: 0.3rem;
  }
  .files,
  .file,
  .picker,
  .choice {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .picker {
    position: relative;
    cursor: pointer;
  }
  .picker:focus-within {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }
  .picker input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .files {
    flex-wrap: wrap;
  }
  .file {
    justify-content: space-between;
    overflow-wrap: anywhere;
  }
  .choice {
    cursor: pointer;
    min-height: 2.25rem;
  }
  .receipt {
    text-align: center;
    margin: 1rem 0;
  }
  strong {
    display: block;
    font-size: 1.5rem;
    user-select: all;
    margin-top: 0.5rem;
  }
  small {
    font-size: 0.87rem;
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
  @media (max-width: 34rem) {
    .top {
      grid-template-columns: minmax(0, 1fr);
    }
    .picker {
      min-height: 2.75rem;
    }
  }
</style>
