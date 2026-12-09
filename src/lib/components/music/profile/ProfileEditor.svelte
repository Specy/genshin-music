<svelte:options css="injected" />

<script lang="ts">
  import TextCheckReview from '$cmp/music/TextCheckReview.svelte';
  /**
   * Editing one's own profile (the interface study, 3.11, 3.14 and 3.16; drawn as the Song
   * Library's redesign draws it): three see-through panels, the name, the handle and the picture,
   * the description with its marks and Preview in its header, and the links with "Add a link" in
   * theirs; then the action bar that stays in view at the foot of the column, with what a save
   * would do on the left and View and Save on the right. The App checks what it can before
   * sending; the service answers the rest when it is saved, and each refusal goes under its
   * field, which keeps what was typed and takes the focus. Signed out, the address goes to the
   * account page. The route draws the way back and the title above it. Loaded only while the music
   * switch is on (MusicOnly, in src/routes/[account=account]/profile).
   */
  import { onMount, tick, untrack, type Component } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { authorRoute } from '$lib/music/library/addresses';
  import IconBold from '~icons/fa6-solid/bold';
  import IconItalic from '~icons/fa6-solid/italic';
  import IconHeading from '~icons/fa6-solid/heading';
  import IconList from '~icons/fa6-solid/list-ul';
  import IconQuote from '~icons/fa6-solid/quote-left';
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconPlus from '~icons/fa6-solid/plus';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconGlobe from '~icons/lucide/globe';
  import IconPencil from '~icons/lucide/pencil-line';
  import IconEyeOff from '~icons/lucide/eye-off';
  import IconWarning from '~icons/lucide/triangle-alert';
  import IconOffline from '~icons/lucide/wifi-off';
  import Card from '../../layout/Card.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import StickyActionBar from '../library/StickyActionBar.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import ProfilePicture, { pictureName } from '../ProfilePicture.svelte';
  import ProfilePlaceholder from './ProfilePlaceholder.svelte';
  import { LINK_SERVICE_ICONS } from './LinkServiceIcon.svelte';
  import AppSelect from '$cmp/inputs/AppSelect.svelte';
  import ProfileDescription from './ProfileDescription.svelte';
  import { ACCOUNT_PAGE_FRESH_MS, accountStore } from '$stores/AccountStore.svelte';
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
  import { emit } from '$lib/telemetry';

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
  /** What the service refused the fields for when last sent, until each field changes. */
  let problems = $state.raw<readonly ProfileProblem[]>([]);
  let saving = $state(false);
  let preview = $state(false);
  /**
   * How tall the description's field was as Preview was pressed, in pixels: the preview is at
   * least as tall, so that switching between the two moves nothing under them, whether the field
   * kept its own height or was made taller.
   */
  let fieldHeight = $state<number | null>(null);
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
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
  /**
   * What the form would be refused for as it is now, known before anything is sent: each shows
   * under its field as it is typed, and Save cannot be pressed while there is any.
   */
  const found = $derived(form === null ? [] : formProblems(form));
  const handleProblem = $derived(problemOf('handle'));
  /**
   * The link rows the person has left at least once, by key: a row's empty name is said only then,
   * so that a row just added is not refused before anything is typed in it. Save waits all the same.
   */
  const leftLinks = new SvelteSet<number>();
  /** What a save would do, or else what the profile is: beside Save, and under the title on a phone. */
  const standing = $derived(
    own === null
      ? null
      : !own.public
        ? 'becomes_public'
        : dirty
          ? 'unsaved_changes'
          : own.hiddenFor !== null
            ? 'state_hidden'
            : 'state_public'
  );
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
      () => void goto(resolve('/[account=account]', { account: 'account' }), { replace: true })
    );
  });

  // The profile read again on opening, for whoever is signed in, unless read less than a minute ago;
  // and at once when the person asks.
  $effect(() => {
    const asked = rereads;
    const reading = signedInId;
    if (!music.ready || reading === null) return;
    untrack(() => {
      void accountStore.load(asked > 0 ? 0 : ACCOUNT_PAGE_FRESH_MS).then(() => {
        if (alive) readFor = reading;
      });
    });
  });

  function problemOf(field: Field): ProfileProblem | undefined {
    const of = (problem: ProfileProblem) => problem.field === field;
    return problems.find(of) ?? found.find(of);
  }

  /** The description's problem said under it: too long, the count under it says so instead. */
  function descriptionLine(): ProfileProblem | undefined {
    const problem = problemOf('description');
    return problem?.kind === 'too-long' ? undefined : problem;
  }

  function linkProblem(index: number): ProfileProblem | undefined {
    const of = (problem: ProfileProblem) => problem.field === 'link' && problem.index === index;
    const left = form !== null && leftLinks.has(form.links[index]?.key ?? -1);
    return (
      problems.find(of) ??
      found.find((problem) => of(problem) && (problem.kind !== 'empty' || left))
    );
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
    // itself is the form's last line, brought into view over the bar, whose Save has the focus.
    const line =
      problem.field === 'link' ? (form?.links[problem.index]?.key ?? null) : problem.field;
    if (line !== null)
      document
        .getElementById(problemId(typeof line === 'number' ? `link-${line}` : line))
        ?.scrollIntoView({ block: 'nearest' });
  }

  async function save() {
    const saved = start;
    const typed = form;
    if (saving || saved === null || typed === null || !online || !canSave) return;
    if (found.length > 0) {
      await focusOn(found[0]);
      return;
    }
    saving = true;
    problems = [];
    const change = changeOf(saved, typed);
    const answer = await accountStore.updateProfile(change);
    saving = false;
    // Kept only while the page is open and the person is the one it was asked for.
    if (!alive || answer === null || signedInId !== saved.id) return;
    if (answer.ok) {
      saves += 1;
      emit('library.profile.edited', { value: Object.keys(change).length });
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
    logger.error(t('toast:profile_not_saved'), musicText(message ?? { key: 'no_answer' }));
  }

  function view(profileId: string) {
    void goto(resolve('/[library=library]/author/[id]/[[slug]]', authorRoute(profileId)));
  }

  /** Measures the bar as it is drawn: its buttons wrap under its status where the column is narrow. */
  function measureBar(node: HTMLElement) {
    const bar = node.querySelector<HTMLElement>('.profile-bar');
    if (bar === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => (barHeight = bar.offsetHeight));
    observer.observe(bar);
    return () => observer.disconnect();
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
    {#if problem === problems.find((item) => item.kind === 'refused')}
      <TextCheckReview />
    {/if}
  {/if}
{/snippet}

{#snippet standingLine()}
  {#if standing === 'unsaved_changes'}
    <IconPencil aria-hidden="true" />
  {:else if standing === 'state_hidden'}
    <IconEyeOff aria-hidden="true" />
  {:else}
    <IconGlobe aria-hidden="true" />
  {/if}
  <span>{standing === null ? '' : t(`profile:${standing}`)}</span>
{/snippet}

{#if music.failed}
  <div class="profile-editor">
    <Card glass padding="1.25rem 1.5rem" gap="0.8rem">
      <div class="profile-line">
        <div class="profile-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else if !music.ready || signedInId === null || (own === null && readFor !== signedInId)}
  <ProfilePlaceholder />
{:else if own === null || form === null}
  <div class="profile-editor">
    <Card glass padding="1.25rem 1.5rem" gap="0.8rem">
      <div class="profile-line">
        <div class="profile-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => (rereads += 1)}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else}
  <div
    class="profile-editor"
    {@attach measureBar}
    style:--profile-bar={barHeight > 0 ? `${barHeight}px` : undefined}
  >
    <!-- On a phone the bar gives its status's room to its buttons: the same line shows under the
         title instead. A screen reader hears the bar's. -->
    <div class="profile-standing" aria-hidden="true">{@render standingLine()}</div>
    {#if !online}
      <div class="profile-notice">
        <IconOffline class="profile-notice-icon" aria-hidden="true" />{t('profile:offline')}
      </div>
    {/if}
    {#if own.hiddenFor !== null}
      <div class="profile-notice profile-warning">
        <IconWarning class="profile-notice-icon" aria-hidden="true" />
        {t('account:notice_profile_hidden', {
          reason: t(`account:profile_hidden_reason.${own.hiddenFor}`),
        })}
      </div>
    {/if}

    <PanelCard class="profile-card" title={t('profile:name_and_picture')}>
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
            <div class="profile-hint">{t('profile:name_follows_account')}</div>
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
              aria-invalid={handleProblem !== undefined}
              aria-describedby={handleProblem === undefined
                ? `${id}-handle-rules`
                : problemId('handle')}
              oninput={(event) => change({ handle: event.currentTarget.value }, 'handle')}
            />
          </div>
          <div class="profile-handle-feedback">
            <div
              class={['profile-hint', { covered: handleProblem !== undefined }]}
              id="{id}-handle-rules"
            >
              {musicText(HANDLE_RULES_MESSAGE)}
              {#if own.handle === null}
                {t('profile:handle_made_for_you')}
              {/if}
            </div>
            {@render problemLine(handleProblem, 'handle')}
          </div>
        </div>
      </div>

      <div class="profile-field profile-picture-field">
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
              <ProfilePicture {picture} name={shownName} size="var(--profile-choice)" />
              <!-- Centred under its picture by its margins: the tooltip's animation sets its transform. -->
              <Tooltip style="left:-6rem;right:-6rem;margin-inline:auto;white-space:nowrap">
                {label}
              </Tooltip>
            </label>
          {/each}
        </div>
      </div>
    </PanelCard>

    <PanelCard class="profile-card" title={t('profile:description')} titleId="{id}-description">
      {#snippet actions()}
        <div class="profile-marks" role="group" aria-label={t('profile:marks')}>
          {#each MARKS as { mark, Icon } (mark)}
            <button
              class={['app-button', 'profile-tile', 'profile-mark', hasTooltip(true)]}
              aria-label={t(`profile:mark.${mark}`)}
              disabled={preview || saving}
              onclick={() => void insert(mark)}
            >
              <Icon />
              <Tooltip style="right:0;white-space:nowrap">{t(`profile:mark.${mark}`)}</Tooltip>
            </button>
          {/each}
        </div>
        <button
          class={['app-button', 'profile-tile', { active: preview }]}
          aria-pressed={preview}
          onclick={() => {
            if (!preview) fieldHeight = descriptionArea?.offsetHeight || null;
            preview = !preview;
          }}
        >
          {t('profile:preview')}
        </button>
      {/snippet}
      {#if preview}
        <div
          class="profile-preview"
          style:min-height={fieldHeight === null ? undefined : `${fieldHeight}px`}
        >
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
          class="profile-input profile-textarea"
          rows="5"
          placeholder={t('profile:description_placeholder')}
          readonly={saving}
          value={form.description}
          aria-labelledby="{id}-description"
          aria-invalid={problemOf('description') !== undefined}
          aria-describedby="{id}-left{descriptionLine() !== undefined
            ? ` ${problemId('description')}`
            : ''}"
          oninput={(event) => change({ description: event.currentTarget.value }, 'description')}
        ></textarea>
      {/if}
      {@render problemLine(descriptionLine(), 'description')}
      <div class={['profile-left', { 'profile-over': left < 0 }]} id="{id}-left">
        {left >= 0
          ? t('profile:characters_left', { count: left, number: numbers.format(left) })
          : t('profile:description_too_long', { max: numbers.format(PROFILE_DESCRIPTION_MAX) })}
      </div>
    </PanelCard>

    <PanelCard
      class="profile-card"
      title={t('profile:links')}
      titleId="{id}-links"
      count={t('profile:links_count', {
        number: numbers.format(form.links.length),
        max: numbers.format(PROFILE_LINKS_MAX),
      })}
    >
      {#snippet actions()}
        <button
          bind:this={addButton}
          class="app-button profile-tile profile-add"
          disabled={saving || form === null || !canAddLink(form)}
          onclick={() => void addLink()}
        >
          <IconPlus aria-hidden="true" />{t('profile:add_link')}
        </button>
      {/snippet}
      <div class="profile-links" role="group" aria-labelledby="{id}-links" bind:this={linksCard}>
        {#each form.links as link, index (link.key)}
          {@const problem = linkProblem(index)}
          <div class="profile-link-row">
            <!-- One field, as the address reads: the site, then the name typed after its address. -->
            <div class="profile-input profile-link-field">
              <span class="profile-link-site">
                <!-- AppSelect's bare variant, in the field's own surface and words, the site's icon
                     first, as each option has it. The sites a link already uses are left out of
                     the others' lists. -->
                <AppSelect
                  variant="bare"
                  fitContent
                  class="profile-link-service"
                  label={t('profile:link_service')}
                  surface="profile.link-service"
                  disabled={saving}
                  value={link.service}
                  options={LINK_SERVICES.filter(
                    (service) =>
                      service === link.service ||
                      !form?.links.some((other) => other.service === service)
                  ).map((service) => ({
                    value: service,
                    label: serviceName(service),
                    icon: LINK_SERVICE_ICONS[service],
                  }))}
                  onChange={(service) => setLink(index, { service })}
                />
              </span>
              <span class="profile-link-name">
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
                  onblur={() => leftLinks.add(link.key)}
                />
              </span>
            </div>
            <button
              class={['app-button', 'profile-tile', 'profile-link-remove', hasTooltip(true)]}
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
      <p class="profile-muted profile-links-max">
        {t('profile:links_max', {
          count: PROFILE_LINKS_MAX,
          max: numbers.format(PROFILE_LINKS_MAX),
        })}
      </p>
    </PanelCard>

    <!-- Said to a screen reader while a save is under way, when the fields are read-only. -->
    <div class="profile-hidden-status" role="status">
      {saving ? t('profile:saving') : ''}
    </div>
    <!-- A refusal of the save itself: the form's last line, just over where the bar stands at the
         page's end, and brought into view there (focusOn). In the page's flow, so that it covers no
         field wherever the page is scrolled. -->
    {@render problemLine(problemOf('save'), 'save')}
    <StickyActionBar class="profile-bar" label={t('common:save')}>
      {#snippet status()}
        <span class="profile-bar-state">{@render standingLine()}</span>
      {/snippet}
      {#if own.public && own.handle !== null}
        {@const ownId = own.id}
        <button class="app-button profile-bar-button" onclick={() => view(ownId)}>
          {t('profile:view')}
        </button>
      {/if}
      <button
        bind:this={saveButton}
        class="app-button profile-bar-button profile-bar-save"
        disabled={saving || !online || !canSave || found.length > 0}
        aria-busy={saving}
        aria-describedby={problemOf('save') !== undefined ? problemId('save') : undefined}
        onclick={() => void save()}
      >
        {#if saving}
          <IconSpinner class="profile-spinner" aria-hidden="true" />
        {/if}
        {t('common:save')}
      </button>
    </StickyActionBar>
  </div>
{/if}

<style>
  .profile-editor {
    display: flex;
    /* As tall as the window's room at least, so that the bar stands at its foot (StickyActionBar). */
    flex: 1;
    flex-direction: column;
    gap: 1.25rem;
    /* What the bar stands off the window's bottom edge: nothing, docked on it (StickyActionBar),
       or the rail's height in portrait, where it stands on the rail; for the room below. */
    --profile-bar-offset: 0rem;
    --profile-choice: 3rem;
  }

  /* The room kept clear of the bar that stays in view, as high as the bar is (measured) and as
     far off the bottom edge as it stands: what takes the keyboard's focus, in this page or in a
     component of it, and each refusal brought into view, scroll clear of it. The bar's own controls
     are in view already, and keep none, so that taking the focus does not scroll the page. */
  .profile-editor {
    --profile-room: calc(var(--profile-bar, 3.375rem) + var(--profile-bar-offset) + 0.75rem);
  }

  .profile-editor
    :global(
      :is(input, textarea, select, button, a[href], [tabindex], .profile-problem):not(
        .profile-bar *
      )
    ) {
    scroll-margin-bottom: var(--profile-room);
  }

  /* Only on a phone, where the bar hides its status; tucked under the route's title. */
  .profile-standing {
    display: none;
  }

  .profile-standing,
  .profile-bar-state {
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .profile-bar-state {
    display: inline-flex;
    color: var(--text-quiet);
  }

  .profile-standing :global(svg),
  .profile-bar-state :global(svg) {
    flex-shrink: 0;
  }

  .profile-bar-state span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The name and the handle side by side while each has room, one above the other otherwise. The
     room decides, not the window's width. */
  .profile-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(16.25rem, 100%), 1fr));
    gap: 0.875rem 1.125rem;
    align-items: start;
  }

  .profile-field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    min-width: 0;
  }

  .profile-label {
    font-size: 1rem;
    font-weight: 700;
  }

  .profile-hint {
    color: var(--text-quiet);
    font-size: 0.90625rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .profile-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .profile-muted {
    color: var(--text-quiet);
  }

  /* A field: a dark well in the panel, as the inner tiles are. */
  .profile-input {
    box-sizing: border-box;
    min-width: 0;
    height: 3rem;
    padding: 0 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: 0.625rem;
    background-color: color-mix(in srgb, var(--background-darken-20) 60%, transparent);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 1.0625rem;
    font-weight: 600;
  }

  .profile-input:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .profile-input[aria-invalid='true'],
  .profile-input:has(input[aria-invalid='true']) {
    border-color: var(--red);
    box-shadow: inset 0 0 0 1px var(--red);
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
    font: inherit;
    user-select: text;
  }

  .profile-input::placeholder,
  .profile-input input::placeholder {
    color: var(--primary-text);
    font-weight: 500;
    opacity: 0.55;
  }

  .profile-handle {
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }

  .profile-handle span {
    color: var(--text-quiet);
  }

  /* The rules keep their wrapped height while an error occupies the same space. */
  .profile-handle-feedback {
    display: grid;
    align-items: start;
    overflow-wrap: anywhere;
  }

  .profile-handle-feedback > :is(.profile-hint, .profile-problem) {
    grid-area: 1 / 1;
    padding: 0.375rem 0.75rem;
    font-size: 0.9375rem;
  }

  .profile-handle-feedback > .profile-hint {
    min-block-size: calc(2lh + 0.75rem);
    border: 1px solid transparent;
  }

  .profile-handle-feedback > .covered {
    visibility: hidden;
  }

  .profile-textarea {
    height: auto;
    min-height: 7rem;
    padding: 0.75rem 0.875rem;
    line-height: 1.4;
    resize: vertical;
    user-select: text;
  }

  .profile-problem {
    padding: 0.375rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--red) 65%, transparent);
    border-radius: 0.5rem;
    background-color: color-mix(in srgb, var(--red) 12%, var(--inner-tile));
    color: var(--primary-text);
    font-size: 0.9375rem;
    line-height: 1.35;
  }

  /* Text that reads as a link, with a whole finger's height to take the tap; the margins give
     back what the height adds, so the line sits where the hint would. */
  .profile-text-button {
    min-height: 2.75rem;
    margin-block: -0.5rem;
    padding: 0;
    border: none;
    background-color: transparent;
    color: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .profile-picture-field {
    gap: 0.25rem;
  }

  /* The padding keeps the chosen one's ring inside the panel. */
  .profile-pictures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.875rem;
    padding: 0.375rem;
  }

  .profile-picture-choice {
    position: relative;
    display: flex;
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

  /* Chosen: a light ring, apart from the picture by a gap in the page's colour. */
  .profile-picture-choice.chosen {
    box-shadow:
      0 0 0 0.1875rem var(--background),
      0 0 0 0.375rem var(--accent-lighten-20);
  }

  /* The keyboard's focus: outside the chosen ring, so that the two show apart, and together. */
  .profile-picture-choice:has(.profile-picture-input:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 0.5rem;
  }

  .profile-picture-choice:has(.profile-picture-input:disabled) {
    cursor: not-allowed;
  }

  .profile-marks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }

  /* The small square buttons on the panels' tiles: marks, Preview, Add a link, remove. */
  .profile-tile {
    display: inline-flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    min-width: 2.75rem;
    height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .profile-mark,
  .profile-link-remove {
    width: 2.75rem;
    padding: 0;
    font-size: 1.0625rem;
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
    min-height: 7rem;
    padding: 0.75rem 0.875rem;
    border: 1px dashed var(--secondary);
    border-radius: 0.625rem;
  }

  .profile-left {
    align-self: flex-end;
    margin-top: -0.5rem;
    color: var(--text-quiet);
    font-size: 0.90625rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .profile-over {
    color: var(--red);
  }

  .profile-links {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    container-type: inline-size;
  }

  .profile-links:empty {
    display: none;
  }

  .profile-links-max {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }

  .profile-link-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .profile-link-field {
    display: flex;
    flex: 1;
    align-items: center;
    padding: 0;
  }

  .profile-link-site {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.25rem;
    height: 100%;
    padding-left: 0.875rem;
    border-right: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
  }

  /* AppSelect's bare variant draws it; the field sets its height and room, and the site's icon
     its colour. */
  .profile-link-site :global(.app-select.profile-link-service) {
    height: 100%;
    padding: 0 0.5rem 0 0;
  }

  .profile-link-site :global(.app-select.profile-link-service .app-select-icon) {
    width: 1.25rem;
    color: var(--icon-color);
  }

  .profile-link-name {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.125rem;
    min-width: 0;
    height: 100%;
    padding: 0 0.875rem 0 0.625rem;
  }

  .profile-link-prefix {
    flex-shrink: 0;
    color: var(--text-quiet);
    font-size: 0.9375rem;
    font-weight: 500;
  }

  /* Too narrow for the site, its address and a name on one line: the site above, the address
     under it, still one field. */
  @container (max-width: 28rem) {
    .profile-link-field {
      flex-direction: column;
      align-items: stretch;
      height: auto;
    }

    .profile-link-site,
    .profile-link-name {
      height: 2.75rem;
    }

    .profile-link-site {
      border-right: none;
      border-bottom: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    }

    .profile-link-site :global(.app-select.profile-link-service) {
      flex: 1;
    }

    /* Its own height, not a share of the column's: flex: 1 would read as a basis of 0 here. */
    .profile-link-name {
      flex: none;
      padding-left: 0.875rem;
    }
  }

  .profile-bar-button {
    min-width: unset;
    padding: 0 1.125rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
  }

  .profile-bar-save {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    padding: 0 1.5rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.0625rem;
    font-weight: 800;
  }

  .profile-notice {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
    border: 1px solid var(--secondary);
    border-radius: var(--radius-card);
    background-color: var(--floating-bar);
    color: var(--background-text);
    font-weight: 600;
    line-height: 1.35;
  }

  .profile-warning {
    border-color: var(--orange);
  }

  .profile-notice :global(.profile-notice-icon) {
    flex-shrink: 0;
    font-size: 1.25rem;
    color: var(--icon-color);
  }

  .profile-warning :global(.profile-notice-icon) {
    color: var(--orange);
  }

  .profile-tile:focus-visible,
  .profile-text-button:focus-visible,
  .profile-bar-button:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* A phone: the panels' tighter padding, smaller pictures, and the bar's status under the title. */
  @media only screen and (max-width: 920px) {
    .profile-editor {
      gap: 0.75rem;
      --profile-choice: 2.75rem;
    }

    /* The route's title sits a column gap above: this pulls the line up close under it. */
    .profile-standing {
      display: flex;
      margin-top: -0.5rem;
      color: var(--text-quiet);
      font-size: 0.90625rem;
      font-weight: 600;
    }

    .profile-bar-button {
      padding: 0 0.875rem;
      font-size: 0.9375rem;
    }

    .profile-bar-save {
      padding: 0 0.875rem;
      font-size: 1rem;
    }
  }

  @media screen and (orientation: portrait) {
    .profile-editor {
      --profile-bar-offset: var(--menu-size);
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
