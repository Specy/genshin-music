<svelte:options css="injected" />

<script lang="ts">
  /**
   * Editing one's own profile (the interface study, 3.11, 3.14 and 3.16): two cards, the name, the
   * handle and the picture in one, the description and the links in the other, and a foot that
   * stays in view with View and Save on the right. The App
   * checks what it can before sending; the service answers the rest when it is saved, and each
   * refusal goes under its field, which keeps what was typed and takes the focus. Signed out, the
   * address goes to the account page. Loaded only while the music switch is on (MusicOnly, in
   * src/routes/[account=account]/profile).
   */
  import { onMount, tick, untrack, type Component } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconBold from '~icons/fa6-solid/bold';
  import IconItalic from '~icons/fa6-solid/italic';
  import IconHeading from '~icons/fa6-solid/heading';
  import IconList from '~icons/fa6-solid/list-ul';
  import IconQuote from '~icons/fa6-solid/quote-left';
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconPlus from '~icons/fa6-solid/plus';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import Card from '../../layout/Card.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import ProfilePicture, { pictureName } from '../ProfilePicture.svelte';
  import AccountPlaceholder from '../AccountPlaceholder.svelte';
  import LinkServiceIcon from './LinkServiceIcon.svelte';
  import ProfileDescription from './ProfileDescription.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { registerLeaveHandler } from '$stores/navigationGuard.svelte';
  import { music, startMusic } from '$lib/music/switch.svelte';
  import {
    HANDLE_MAX,
    LINK_SERVICES,
    PROFILE_DESCRIPTION_MAX,
    PROFILE_LINKS_MAX,
    PROFILE_NAME_MAX,
    PROFILE_PICTURES,
    type LinkService,
    type OwnProfile,
  } from '$lib/music/contract';
  import { HANDLE_RULES_MESSAGE, messageOf, musicText } from '$lib/music/messages';
  import {
    canAddLink,
    changed,
    changeOf,
    descriptionOf,
    formOf,
    formProblems,
    LINK_SITES,
    problemText,
    refusalProblems,
    serviceName,
    unusedService,
    withMark,
    type DescriptionMark,
    type ProfileForm,
    type ProfileProblem,
  } from '$lib/music/profile';
  import { language, t } from '$i18n/binding.svelte';

  type Field = Exclude<ProfileProblem['field'], 'link'>;

  const MARKS = [
    { mark: 'bold', Icon: IconBold },
    { mark: 'italic', Icon: IconItalic },
    { mark: 'heading', Icon: IconHeading },
    { mark: 'list', Icon: IconList },
    { mark: 'quote', Icon: IconQuote },
  ] as const satisfies readonly { mark: DescriptionMark; Icon: Component }[];

  const id = $props.id();
  const account = $derived(accountStore.state);
  const signedInId = $derived(account.kind === 'signed-in' ? account.profile.id : null);
  const own = $derived(signedInId === null ? null : accountStore.ownProfile);
  /** Raised by each save that went through: the form starts again from what was saved. */
  let saves = $state(0);
  const hasOwn = $derived(own !== null);
  /**
   * The profile the form started from: as read once the page has it, for each Account, and as each
   * save answered. The profile read again while the page is open does not start the form again, so
   * that what is typed stays; and a save sends what the form changed from this, never from the
   * profile as last read, so that what another device changed since is not put back.
   */
  const start = $derived.by<OwnProfile | null>(() => {
    void saves;
    void signedInId;
    void hasOwn;
    return untrack(() => own);
  });
  let form = $derived<ProfileForm | null>(start === null ? null : formOf(start));
  let problems = $state.raw<readonly ProfileProblem[]>([]);
  let saving = $state(false);
  let preview = $state(false);
  let online = $state(typeof navigator === 'undefined' || navigator.onLine);
  /** Raised to read the profile again ("Try again"). */
  let rereads = $state(0);
  /** The Account whose profile was last read to its end: until then, the page shows its shape. */
  let readFor = $state<string | null>(null);
  let nextKey = 1000;

  let nameInput = $state<HTMLInputElement | null>(null);
  let handleInput = $state<HTMLInputElement | null>(null);
  let descriptionArea = $state<HTMLTextAreaElement | null>(null);
  let linksCard = $state<HTMLDivElement | null>(null);
  let addButton = $state<HTMLButtonElement | null>(null);
  let saveButton = $state<HTMLButtonElement | null>(null);
  /** The height of the bar that stays in view, which what is scrolled into view keeps clear of. */
  let barHeight = $state(0);

  const numbers = $derived(new Intl.NumberFormat(language()));
  /** The description as it will be saved, which the count and the preview read too. */
  const description = $derived(form === null ? '' : descriptionOf(form.description));
  const left = $derived(PROFILE_DESCRIPTION_MAX - description.length);
  /** Whether the form holds changes, which leaving would lose. */
  const dirty = $derived(start !== null && form !== null && changed(start, form));
  /** Whether Save may be pressed: a change, or a profile not public yet, which a save makes public. */
  const canSave = $derived(own !== null && (dirty || !own.public));
  /** The name the picture's letter is taken from, as the profile will show it. */
  const shownName = $derived(
    form === null || own === null ? null : form.name.trim() || own.accountName || form.handle
  );

  let alive = true;
  onMount(() => {
    setPageVisited('profile');
    return () => {
      alive = false;
    };
  });

  // Changes not saved are not lost without a word: leaving for another page asks first, as the
  // Composer does (navigationGuard), and the browser asks before the document is left. Before the
  // effect below, so that a form gone with the person signed out asks nothing on the way out.
  $effect(() => {
    if (!dirty) return;
    return registerLeaveHandler(
      async () => (await asyncConfirm(t('profile:leave_unsaved'), true, { safe: true })) === true
    );
  });

  // Signed out, or no longer allowed, the page is the account page's: it says why.
  $effect(() => {
    if (!music.ready || account.kind === 'signed-in') return;
    untrack(
      () => void goto(resolve('/[account=account]', { account: 'account' }), { replaceState: true })
    );
  });

  // The profile read again on opening, for whoever is signed in, and when the person asks.
  $effect(() => {
    void rereads;
    const reading = signedInId;
    if (!music.ready || reading === null) return;
    untrack(() => {
      void accountStore.load().then(() => {
        if (alive) readFor = reading;
      });
    });
  });

  function problemOf(field: Field): ProfileProblem | undefined {
    return problems.find((problem) => problem.field === field);
  }

  function linkProblem(index: number): ProfileProblem | undefined {
    return problems.find((problem) => problem.field === 'link' && problem.index === index);
  }

  /** Changes the form; what was said of the field changed goes, as it no longer holds. */
  function change(
    next: Partial<ProfileForm>,
    field: ProfileProblem['field'] | null,
    index?: number
  ) {
    // While a save is under way the fields are read-only: what it sends is what stays on screen.
    if (form === null || saving) return;
    form = { ...form, ...next };
    problems = problems.filter(
      (problem) =>
        problem.field !== 'save' &&
        (problem.field !== field || (problem.field === 'link' && problem.index !== index))
    );
  }

  function setLink(index: number, next: { service?: LinkService; name?: string }) {
    if (form === null || saving) return;
    change(
      { links: form.links.map((link, at) => (at === index ? { ...link, ...next } : link)) },
      'link',
      index
    );
  }

  async function addLink() {
    if (form === null || saving || !canAddLink(form)) return;
    const service = unusedService(form);
    if (service === null) return;
    change({ links: [...form.links, { key: nextKey++, service, name: '' }] }, 'link', -1);
    await tick();
    linksCard?.querySelector<HTMLInputElement>('.profile-link-row:last-of-type input')?.focus();
  }

  async function removeLink(index: number) {
    if (form === null || saving) return;
    // What was said of the links after it moves up with them.
    problems = problems.flatMap((problem): ProfileProblem[] =>
      problem.field !== 'link'
        ? [problem]
        : problem.index === index
          ? []
          : [{ ...problem, index: problem.index > index ? problem.index - 1 : problem.index }]
    );
    form = { ...form, links: form.links.filter((_, at) => at !== index) };
    await tick();
    const rows = linksCard?.querySelectorAll<HTMLElement>('.profile-link-row');
    (rows?.item(Math.max(0, index - 1))?.querySelector<HTMLElement>('input') ?? addButton)?.focus();
  }

  async function insert(mark: DescriptionMark) {
    const area = descriptionArea;
    if (form === null || area === null || saving) return;
    const next = withMark(form.description, area.selectionStart, area.selectionEnd, mark);
    change({ description: next.text }, 'description');
    await tick();
    area.focus();
    area.setSelectionRange(next.start, next.end);
  }

  async function focusOn(problem: ProfileProblem | undefined) {
    if (problem === undefined) return;
    await tick();
    if (problem.field === 'description' && preview) {
      preview = false;
      await tick();
    }
    const target: HTMLElement | null | undefined =
      problem.field === 'name'
        ? nameInput
        : problem.field === 'handle'
          ? handleInput
          : problem.field === 'description'
            ? descriptionArea
            : problem.field === 'link'
              ? linksCard
                  ?.querySelectorAll<HTMLElement>('.profile-link-row')
                  .item(problem.index)
                  ?.querySelector('input')
              : saveButton;
    target?.focus();
    // The refusal under its field brought into view, however many lines it takes: a browser scrolls
    // what takes the focus only to the nearest edge, which the bar covers. A refusal of the save
    // itself is in the bar, in view already.
    const line =
      problem.field === 'link'
        ? (form?.links[problem.index]?.key ?? null)
        : problem.field === 'save'
          ? null
          : problem.field;
    if (line !== null)
      document
        .getElementById(problemId(typeof line === 'number' ? `link-${line}` : line))
        ?.scrollIntoView({ block: 'nearest' });
  }

  async function save() {
    const saved = start;
    const typed = form;
    if (saving || saved === null || typed === null || !online || !canSave) return;
    const found = formProblems(typed);
    if (found.length > 0) {
      problems = found;
      await focusOn(found[0]);
      return;
    }
    saving = true;
    problems = [];
    const answer = await accountStore.updateProfile(changeOf(saved, typed));
    saving = false;
    // Kept only while the page is open and the person is the one it was asked for.
    if (!alive || answer === null || signedInId !== saved.id) return;
    if (answer.ok) {
      saves += 1;
      logger.success(t('profile:saved'));
      return;
    }
    const refused = refusalProblems(answer.error);
    if (refused !== null && refused.length > 0) {
      problems = refused;
      await focusOn(refused[0]);
      return;
    }
    const message = messageOf(answer.error, { profile: true });
    logger.error(musicText(message ?? { key: 'no_answer' }));
  }

  function view(profileId: string) {
    const path = resolve('/[library=library]/author', { library: 'library' });
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the profile's ID after it
    void goto(`${path}?id=${encodeURIComponent(profileId)}`);
  }

  /** The id of a field's problem, for the field to name. */
  const problemId = (field: string) => `${id}-${field}-problem`;
</script>

<svelte:window
  ononline={() => (online = true)}
  onoffline={() => (online = false)}
  onbeforeunload={(event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  }}
/>

{#snippet problemLine(problem: ProfileProblem | undefined, field: string)}
  {#if problem !== undefined}
    <div class="profile-problem" id={problemId(field)} role="alert">
      {problemText(problem, language())}
    </div>
  {/if}
{/snippet}

{#if music.failed}
  <div class="profile-editor">
    <Card background="none" border="secondary" gap="0.8rem">
      <div class="profile-line">
        <div class="profile-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else if !music.ready || signedInId === null || (own === null && readFor !== signedInId)}
  <AccountPlaceholder />
{:else if own === null || form === null}
  <div class="profile-editor">
    <Card background="none" border="secondary" gap="0.8rem">
      <div class="profile-line">
        <div class="profile-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => (rereads += 1)}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else}
  <div class="profile-editor" style:--profile-bar={barHeight > 0 ? `${barHeight}px` : undefined}>
    {#if !online}
      <div class="profile-offline">{t('profile:offline')}</div>
    {/if}
    {#if own.hiddenFor !== null}
      <div class="profile-warning">
        {t('account:notice_profile_hidden', {
          reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
        })}
      </div>
    {/if}

    <Card class="profile-card" background="none" border="secondary" gap="0.8rem">
      <div class="profile-pair">
        <div class="profile-field">
          <label class="profile-label" for="{id}-name">{t('profile:name')}</label>
          <input
            bind:this={nameInput}
            id="{id}-name"
            class="profile-input"
            type="text"
            maxlength={PROFILE_NAME_MAX}
            autocomplete="nickname"
            placeholder={own.accountName ?? t('profile:name')}
            readonly={saving}
            value={form.name}
            aria-invalid={problemOf('name') !== undefined}
            aria-describedby={problemOf('name') !== undefined ? problemId('name') : undefined}
            oninput={(event) => change({ name: event.currentTarget.value }, 'name')}
          />
          {@render problemLine(problemOf('name'), 'name')}
          {#if form.name.trim() === ''}
            <div class="profile-muted profile-hint">{t('profile:name_follows_account')}</div>
          {:else if own.name !== null}
            <div>
              <button
                class="profile-text-button"
                disabled={saving}
                onclick={() => change({ name: '' }, 'name')}
              >
                {t('profile:use_account_name')}
              </button>
            </div>
          {/if}
        </div>

        <div class="profile-field">
          <label class="profile-label" for="{id}-handle">{t('profile:handle')}</label>
          <div class="profile-input profile-handle">
            <span aria-hidden="true">@</span>
            <input
              bind:this={handleInput}
              id="{id}-handle"
              type="text"
              maxlength={HANDLE_MAX + 1}
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              placeholder={t('profile:handle')}
              readonly={saving}
              value={form.handle}
              aria-invalid={problemOf('handle') !== undefined}
              aria-describedby="{id}-handle-rules{problemOf('handle') !== undefined
                ? ` ${problemId('handle')}`
                : ''}"
              oninput={(event) => change({ handle: event.currentTarget.value }, 'handle')}
            />
          </div>
          {@render problemLine(problemOf('handle'), 'handle')}
          <div class="profile-muted profile-hint" id="{id}-handle-rules">
            {musicText(HANDLE_RULES_MESSAGE)}
            {#if own.handle === null}
              {t('profile:handle_made_for_you')}
            {/if}
          </div>
        </div>
      </div>

      <div class="profile-field">
        <span class="profile-label" id="{id}-picture">{t('profile:picture')}</span>
        <div class="profile-pictures" role="radiogroup" aria-labelledby="{id}-picture">
          {#each [null, ...PROFILE_PICTURES] as picture (picture ?? 'none')}
            {@const label = picture === null ? t('profile:picture_none') : pictureName(picture)}
            <label
              class={[
                'profile-picture-choice',
                hasTooltip(true),
                { chosen: form.picture === picture },
              ]}
            >
              <input
                class="profile-picture-input"
                type="radio"
                name="{id}-picture"
                value={picture ?? 'none'}
                checked={form.picture === picture}
                disabled={saving}
                aria-label={label}
                onchange={() => change({ picture }, null)}
              />
              <ProfilePicture {picture} name={shownName} size="2.3rem" />
              <!-- Centred under its picture by its margins: the tooltip's animation sets its transform. -->
              <Tooltip style="left:-6rem;right:-6rem;margin-inline:auto;white-space:nowrap">
                {label}
              </Tooltip>
            </label>
          {/each}
        </div>
      </div>
    </Card>

    <Card class="profile-card" background="none" border="secondary" gap="0.8rem">
      <div class="profile-field">
        <div class="profile-marks">
          <label class="profile-label" for="{id}-description">{t('profile:description')}</label>
          <div class="profile-marks-end">
            <div class="profile-marks-buttons" role="group" aria-label={t('profile:marks')}>
              {#each MARKS as { mark, Icon } (mark)}
                <button
                  class={['profile-mark', hasTooltip(true)]}
                  aria-label={t(`profile:mark.${mark}`)}
                  disabled={preview || saving}
                  onclick={() => void insert(mark)}
                >
                  <Icon />
                  <Tooltip style="right:0;white-space:nowrap">{t(`profile:mark.${mark}`)}</Tooltip>
                </button>
              {/each}
            </div>
            <AppButton
              toggled={preview}
              style="padding:0.35rem 0.8rem;min-width:unset"
              onclick={() => (preview = !preview)}
            >
              {t('profile:preview')}
            </AppButton>
          </div>
        </div>
        {#if preview}
          <div class="profile-preview">
            <!-- The text as it will be saved; one over the limit is not read for marks at all. -->
            {#if left < 0}
              <div class="profile-muted">
                {t('profile:description_too_long', {
                  max: numbers.format(PROFILE_DESCRIPTION_MAX),
                })}
              </div>
            {:else if description !== ''}
              <ProfileDescription source={description} full />
            {/if}
          </div>
        {:else}
          <textarea
            bind:this={descriptionArea}
            id="{id}-description"
            class="profile-input profile-textarea"
            rows="4"
            placeholder={t('profile:description_placeholder')}
            readonly={saving}
            value={form.description}
            aria-invalid={problemOf('description') !== undefined}
            aria-describedby="{id}-left{problemOf('description') !== undefined
              ? ` ${problemId('description')}`
              : ''}"
            oninput={(event) => change({ description: event.currentTarget.value }, 'description')}
          ></textarea>
        {/if}
        {@render problemLine(problemOf('description'), 'description')}
        <div class={['profile-muted', 'profile-left', { 'profile-over': left < 0 }]} id="{id}-left">
          {left >= 0
            ? t('profile:characters_left', { count: left, number: numbers.format(left) })
            : t('profile:description_too_long', { max: numbers.format(PROFILE_DESCRIPTION_MAX) })}
        </div>
      </div>

      <div class="profile-field profile-links-part">
        <span class="profile-label" id="{id}-links">{t('profile:links')}</span>
        <div class="profile-links" role="group" aria-labelledby="{id}-links" bind:this={linksCard}>
          {#each form.links as link, index (link.key)}
            {@const problem = linkProblem(index)}
            <div class="profile-link-row">
              <span class="profile-link-icon" aria-hidden="true"
                ><LinkServiceIcon service={link.service} /></span
              >
              <select
                class="profile-link-service"
                aria-label={t('profile:link_service')}
                disabled={saving}
                value={link.service}
                onchange={(event) => {
                  const value = event.currentTarget.value;
                  const service = LINK_SERVICES.find((known) => known === value);
                  if (service !== undefined) setLink(index, { service });
                }}
              >
                {#each LINK_SERVICES.filter((service) => service === link.service || !form?.links.some((other) => other.service === service)) as service (service)}
                  <option value={service}>{serviceName(service)}</option>
                {/each}
              </select>
              <div class="profile-input profile-link-name">
                <span class="profile-link-prefix" aria-hidden="true"
                  >{LINK_SITES[link.service].prefix}</span
                >
                <input
                  type="text"
                  autocomplete="off"
                  autocapitalize="none"
                  spellcheck="false"
                  placeholder={t(`profile:link_kind.${LINK_SITES[link.service].kind}`)}
                  readonly={saving}
                  aria-label={t('profile:link_name', { service: serviceName(link.service) })}
                  value={link.name}
                  aria-invalid={problem !== undefined}
                  aria-describedby={problem !== undefined
                    ? problemId(`link-${link.key}`)
                    : undefined}
                  oninput={(event) => setLink(index, { name: event.currentTarget.value })}
                />
              </div>
              <button
                class={['profile-link-remove', hasTooltip(true)]}
                aria-label={t('profile:remove_link', { service: serviceName(link.service) })}
                disabled={saving}
                onclick={() => void removeLink(index)}
              >
                <IconXmark />
                <Tooltip style="right:0;white-space:nowrap">{t('common:remove')}</Tooltip>
              </button>
            </div>
            {@render problemLine(problem, `link-${link.key}`)}
          {/each}
        </div>
        <div class="profile-line">
          <div class="profile-muted">
            {t('profile:links_max', {
              count: PROFILE_LINKS_MAX,
              max: numbers.format(PROFILE_LINKS_MAX),
            })}
          </div>
          <button
            bind:this={addButton}
            class="app-button app-button-with-icon profile-add"
            disabled={saving || !canAddLink(form)}
            onclick={() => void addLink()}
          >
            <IconPlus />{t('profile:add_link')}
          </button>
        </div>
      </div>
    </Card>

    <!-- Said to a screen reader while a save is under way, when the fields are read-only. -->
    <div class="profile-hidden-status" role="status">
      {saving ? t('profile:saving') : ''}
    </div>
    <!-- The foot that stays in view while the page scrolls: what a save would do, then View and
         Save on the right, last in the order of the keyboard's focus. -->
    <div class="profile-bar" bind:offsetHeight={barHeight}>
      {@render problemLine(problemOf('save'), 'save')}
      <div class="profile-bar-line">
        <div class="profile-muted profile-bar-state">
          {!own.public
            ? t('profile:becomes_public')
            : dirty
              ? t('profile:unsaved_changes')
              : own.hiddenFor !== null
                ? t('profile:state_hidden')
                : t('profile:state_public')}
        </div>
        <div class="profile-save">
          {#if own.public && own.handle !== null}
            {@const ownId = own.id}
            <AppButton style="min-width:unset" onclick={() => view(ownId)}
              >{t('profile:view')}</AppButton
            >
          {/if}
          <button
            bind:this={saveButton}
            class={['app-button', { 'app-button-with-icon': saving }]}
            style="background-color:var(--accent);color:var(--accent-text)"
            disabled={saving || !online || !canSave}
            aria-busy={saving}
            aria-describedby={problemOf('save') !== undefined ? problemId('save') : undefined}
            onclick={() => void save()}
          >
            {#if saving}
              <IconSpinner class="profile-spinner" />
            {/if}
            {t('common:save')}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .profile-editor {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  /* The room kept clear of the bar that stays in view, as high as the bar is (measured; in portrait,
     with the rail's bar under it): what takes the keyboard's focus, in this page or in a component
     of it, and each refusal brought into view, scroll clear of it. The bar's own controls are in
     view already, and keep none, so that taking the focus does not scroll the page. */
  .profile-editor {
    --profile-room: calc(var(--profile-bar, 4.5rem) + 0.8rem);
  }

  .profile-editor
    :global(
      :is(input, textarea, select, button, a[href], [tabindex], .profile-problem):not(
        .profile-bar *
      )
    ) {
    scroll-margin-bottom: var(--profile-room);
  }

  /* The name and the handle side by side while each has room, one above the other otherwise. The
     room decides, not the window's width. */
  .profile-pair {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.8rem 1rem;
  }

  .profile-pair > .profile-field {
    flex: 1 1 16rem;
  }

  .profile-field {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }

  .profile-label {
    font-size: 1.05rem;
    font-weight: bold;
  }

  .profile-hint {
    font-size: 0.9rem;
  }

  .profile-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .profile-muted {
    opacity: 0.8;
  }

  .profile-input {
    min-width: 0;
    height: 2.3rem;
    padding: 0 0.8rem;
    border: none;
    border-radius: 0.4rem;
    outline: solid 0.15rem transparent;
    outline-offset: -0.15rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 1rem;
  }

  .profile-input:focus-within {
    outline-color: var(--accent);
  }

  .profile-input[aria-invalid='true'],
  .profile-input:has(input[aria-invalid='true']) {
    outline-color: var(--red);
  }

  .profile-input input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-size: inherit;
    user-select: text;
  }

  .profile-input::placeholder,
  .profile-input input::placeholder {
    color: var(--primary-text);
    opacity: 0.55;
  }

  .profile-handle,
  .profile-link-name {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }

  .profile-handle span {
    opacity: 0.7;
  }

  .profile-textarea {
    height: auto;
    min-height: 7rem;
    padding: 0.6rem 0.8rem;
    line-height: 1.4;
    resize: vertical;
    font-family: inherit;
    user-select: text;
  }

  .profile-problem {
    padding: 0.3rem 0.6rem;
    border-left: 0.25rem solid var(--red);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.95rem;
  }

  .profile-text-button {
    padding: 0;
    border: none;
    background-color: transparent;
    color: inherit;
    font-size: 0.95rem;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .profile-pictures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .profile-picture-choice {
    position: relative;
    display: flex;
    padding: 0.15rem;
    border-radius: 50%;
    cursor: pointer;
  }

  /* The radio itself is not drawn: its picture is, and takes its clicks through the label. */
  .profile-picture-input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    opacity: 0;
    pointer-events: none;
  }

  /* Chosen: a ring in the accent, close around the picture. */
  .profile-picture-choice.chosen {
    box-shadow: 0 0 0 0.2rem var(--accent);
  }

  .profile-picture-choice:not(.chosen) {
    opacity: 0.75;
  }

  /* The keyboard's focus: a dashed ring in the text's colour, further out, so that it shows apart
     from the chosen one, and with it. */
  .profile-picture-choice:has(.profile-picture-input:focus-visible) {
    outline: dashed 0.15rem var(--primary-text);
    outline-offset: 0.35rem;
    opacity: 1;
  }

  .profile-picture-choice:has(.profile-picture-input:disabled) {
    cursor: not-allowed;
  }

  /* The description's name on the left, its marks and Preview on the right, also when they wrap. */
  .profile-marks {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .profile-marks-end {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  .profile-links-part {
    padding-top: 0.8rem;
    border-top: solid 0.1rem var(--secondary);
  }

  .profile-marks-buttons {
    display: flex;
    gap: 0.3rem;
  }

  .profile-mark,
  .profile-link-remove {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 2.2rem;
    height: 2.2rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
    cursor: pointer;
  }

  .profile-mark:disabled,
  .profile-link-remove:disabled,
  .profile-text-button:disabled,
  .profile-link-service:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .profile-input:has(input[readonly]),
  .profile-input[readonly] {
    opacity: 0.7;
  }

  .profile-hidden-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .profile-preview {
    min-height: 3rem;
    padding: 0.6rem 0.8rem;
    border: dashed 0.1rem var(--secondary);
    border-radius: 0.4rem;
  }

  .profile-left {
    align-self: flex-end;
    font-size: 0.9rem;
    font-variant-numeric: tabular-nums;
  }

  .profile-over {
    color: var(--red);
    opacity: 1;
  }

  .profile-links {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .profile-link-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .profile-link-icon {
    display: flex;
    justify-content: center;
    width: 1.4rem;
    font-size: 1.1rem;
  }

  .profile-link-service {
    height: 2.3rem;
    padding: 0 0.4rem;
    border: none;
    border-radius: 0.4rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .profile-link-name {
    flex: 1 1 12rem;
  }

  .profile-link-prefix {
    flex-shrink: 0;
    font-size: 0.85rem;
    opacity: 0.65;
  }

  /* On the right, also when it wraps under the line beside it. */
  .profile-add {
    min-width: unset;
    margin-left: auto;
  }

  /* The foot that stays in view at the bottom of the window while the page scrolls, over the page's
     own background; in portrait, above the rail's bar along the bottom. */
  .profile-bar {
    position: sticky;
    bottom: 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.6rem 0;
    border-top: solid 0.15rem var(--secondary);
    background-color: var(--html-background);
    color: var(--background-text);
  }

  .profile-bar-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem 1rem;
  }

  .profile-bar-state {
    flex: 1 1 14rem;
    min-width: 0;
    font-size: 0.9rem;
  }

  .profile-save {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* A phone held sideways: height runs out first, so the names, the hints under the fields and the
     description's box take less of it, and more of the form is on the first screen. */
  @media screen and (max-height: 500px) {
    .profile-editor {
      gap: 0.6rem;
    }

    .profile-field {
      gap: 0.3rem;
    }

    .profile-label {
      font-size: 0.95rem;
    }

    .profile-hint {
      font-size: 0.8rem;
      line-height: 1.3;
    }

    .profile-textarea {
      min-height: 4.6rem;
    }

    .profile-bar {
      padding: 0.45rem 0;
    }
  }

  @media screen and (orientation: portrait) {
    .profile-bar {
      bottom: var(--menu-size);
    }

    .profile-editor {
      --profile-room: calc(var(--profile-bar, 4.5rem) + var(--menu-size) + 0.8rem);
    }
  }

  .profile-offline {
    padding: 0.5rem 0.7rem;
    border-radius: 0.3rem;
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  .profile-warning {
    padding: 0.5rem 0.7rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .profile-mark:focus-visible,
  .profile-link-remove:focus-visible,
  .profile-text-button:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .profile-mark:not(:disabled):hover,
    .profile-link-remove:not(:disabled):hover,
    .profile-picture-choice:hover {
      filter: brightness(1.1);
    }
  }

  :global(.profile-spinner) {
    animation: profile-spinner-turn 1.2s linear infinite;
  }

  @keyframes profile-spinner-turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.profile-spinner) {
      animation: none;
    }
  }
</style>
