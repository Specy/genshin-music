<script lang="ts">
  import { documentTitle } from '$lib/seo';
  import { game } from '$game';
  import { onMount } from 'svelte';
  import cloneDeep from 'lodash.clonedeep';
  import Color from 'color';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import Header from '$cmp/header/Header.svelte';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import Player from '$cmp/pages/Player/Player.svelte';
  import Composer from '$cmp/pages/Composer/Composer.svelte';
  import ThemePropriety from '$cmp/pages/theme/ThemePropriety.svelte';
  import ThemeInput from '$cmp/pages/theme/ThemeInput.svelte';
  import ThemePreview from '$cmp/pages/theme/ThemePreview.svelte';
  import {
    BaseTheme,
    ThemeProvider as theme,
    defaultThemes,
    type SerializedTheme,
    type ThemeKeys,
  } from '$core/theme/ThemeProvider.svelte';
  import { retiredThemes } from '$core/theme/defaultThemes';
  import { asyncConfirm, asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { themeStore } from '$stores/ThemeStore.svelte';
  import { fileService } from '$core/Services/FileService';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import IconPlus from '~icons/fa6-solid/plus';
  import FoldPill from '$cmp/inputs/FoldPill.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import { tabChosen } from '$lib/telemetry/surfaces';
  import { emit } from '$lib/telemetry';

  /** The preset no longer offered that this person came to the page with, if any. */
  let retiredInUse = $state.raw<SerializedTheme[]>([]);

  onMount(() => {
    setPageVisited('theme');
    const current = themeStore.getCurrentThemeId();
    retiredInUse = retiredThemes.filter((retired) => retired.id === current);
  });

  let selectedProp = $state<ThemeKeys | ''>('');
  /** Folded, the editor shows its first rows, fading out; open, all of it. */
  let showAllSettings = $state(false);
  let selectedPagePreview = $state<'player' | 'composer'>('player');
  /**
   * THE PREVIEW CARD'S OWN HEIGHT, and the composer preview is the only thing that needs it: the
   * Pro View sizes its canvas to the box the composer is laid out in, which is the WINDOW on
   * /composer and this card here (Composer.svelte's `previewHeight`). Nothing inside that component
   * can measure a box it does not own, so this page - which does - states it.
   *
   * `clientHeight` and not the border box: the card's 4px dashed border is outside `.app`, which is
   * what `.theme-app-preview :global(.app) { height: 100% }` below sizes the composer against.
   */
  let previewHeight = $state(0);
  /** ...and its width, which the composer preview's canvas fills (`previewWidth`). */
  let previewWidth = $state(0);

  /** Whether a colour of the editor was opened on this visit (theme.editor.opened, once). */
  let editorOpened = false;
  /** Whether the theme's name was typed in since its field was last left (theme.editor.saved). */
  let nameTyped = false;

  /** A colour on the theme for a look while it is picked: not saved (ThemePropriety). */
  function previewColor(name: ThemeKeys, value: string) {
    theme.set(name, value);
  }

  async function handleChange(name: ThemeKeys, value: string, original: string) {
    if (!theme.isEditable()) {
      // The picked colour is already on the theme as a preview, so compare with the opening one.
      if (Color(value).hexa() === Color(original).hexa()) return;
      const themeName = await asyncPrompt(
        'Creating a new theme from this default theme, write the name:',
        true,
        { placeholder: t('question:theme_name_placeholder') }
      );
      if (themeName === null) {
        // No new theme: the default theme goes back to its own colour.
        theme.set(name, original);
        return;
      }
      await cloneTheme(themeName);
    }
    theme.set(name, value);
    await theme.save();
    emit('theme.editor.saved', { detail: 'color' });
  }

  async function handlePropReset(key: ThemeKeys) {
    theme.reset(key);
    await theme.save();
    emit('theme.editor.saved', { detail: 'reset' });
  }

  async function handleImport(files: FileElement<SerializedTheme>[]) {
    for (const file of files) {
      const importedTheme = file.data;
      try {
        await fileService.importAndLog(importedTheme);
      } catch (e) {
        logImportError(e);
      }
    }
  }

  function logImportError(error?: unknown) {
    if (error) console.warn(error);
    logger.error(t('toast:theme_not_imported'), t('theme:error_importing_theme'));
  }

  async function cloneTheme(name: string) {
    const newTheme = new BaseTheme(name);
    newTheme.state = cloneDeep(theme.state);
    newTheme.state.other.name = name;
    newTheme.state.editable = true;
    await addNewTheme(newTheme);
    emit('theme.created', { detail: 'copy' });
  }

  async function handleNewThemeClick() {
    const name = await asyncPrompt(t('theme:choose_theme_name'), true, {
      placeholder: t('question:theme_name_placeholder'),
    });
    if (name !== null && name !== undefined) {
      const newTheme = new BaseTheme(name);
      await addNewTheme(newTheme);
      emit('theme.created', { detail: 'new' });
    }
  }

  async function addNewTheme(newTheme: BaseTheme) {
    const serialized = newTheme.serialize();
    const id = await themeStore.addTheme(serialized);
    serialized.id = id;
    theme.loadFromJson(serialized, id);
    theme.save();
    return id;
  }

  async function handleThemeDelete(savedTheme: SerializedTheme) {
    if (
      await asyncConfirm(t('theme:confirm_delete_theme', { theme_name: savedTheme.other.name }))
    ) {
      if (theme.getId() === savedTheme.id) {
        theme.wipe();
      }
      await themeStore.removeThemeById(savedTheme.id!);
    }
  }

  function loadSavedTheme(savedTheme: SerializedTheme) {
    theme.loadFromTheme(savedTheme);
    theme.save();
  }
</script>

<DefaultPage>
  <PageMetadata
    text={documentTitle(t('home:themes_title', { APP_NAME: game.display.name }))}
    description="Change the theme of the app, set all colors and backgrounds, make elements translucent and share/import themes"
  />
  <PageHeading text={t('home:themes_name')} />
  <Column gap="1rem" style="padding-bottom:1rem">
    <div>
      <Header type="h2">
        {t('theme:default_themes')}
      </Header>
      <div class="theme-preview-wrapper">
        {#each [...defaultThemes, ...retiredInUse] as savedTheme (savedTheme.id)}
          <ThemePreview
            theme={savedTheme}
            current={savedTheme.id === theme.getId()}
            onClick={loadSavedTheme}
          />
        {/each}
      </div>
    </div>

    <PanelCard title={t('theme:your_themes')}>
      {#snippet actions()}
        <FilePicker onPick={handleImport} as="json" onError={logImportError}>
          <AppButton>
            {#snippet icon()}
              <IconUpload aria-hidden="true" />
            {/snippet}
            {t('theme:import_theme')}
          </AppButton>
        </FilePicker>
      {/snippet}
      <div class="theme-preview-wrapper" style="margin-top:0">
        {#each themeStore.themes as savedTheme (savedTheme.id)}
          <ThemePreview
            onDelete={handleThemeDelete}
            current={savedTheme.id === theme.getId()}
            theme={savedTheme}
            downloadable={true}
            onClick={loadSavedTheme}
          />
        {/each}
        <button class="new-theme" onclick={handleNewThemeClick}>
          <IconPlus aria-hidden="true" />
          {t('theme:new_theme')}
        </button>
      </div>
    </PanelCard>

    <!-- The theme being edited is named after the title, so the panel says WHICH theme a change
         lands in. Folded as the Song Library folds a sheet: everything is there, its first rows
         fading out toward the panel's foot under the same pill, so the preview below is one short
         scroll away. -->
    <PanelCard
      title={t('theme:edit_colors')}
      count={theme.getOther('name')}
      class={['theme-editor', { 'theme-editor-cut': !showAllSettings }]}
    >
      <div class="theme-editor-view">
        <div class="theme-settings-grid">
          {#each theme.toArray() as prop (prop.name)}
            <ThemePropriety
              name={prop.name}
              value={prop.value}
              isSelected={selectedProp === prop.name}
              canReset={theme.isEditable()}
              isModified={!theme.isDefault(prop.name)}
              onChange={handleChange}
              onPreview={previewColor}
              setSelectedProp={(name) => {
                selectedProp = name;
                if (name !== '' && !editorOpened) {
                  editorOpened = true;
                  emit('theme.editor.opened');
                }
                // The picker drops below its tile, past the folded panel's edge, which would cut it.
                if (name !== '') showAllSettings = true;
              }}
              {handlePropReset}
            />
          {/each}
        </div>
        <div class="theme-settings-grid theme-settings-grid-wide">
          <ThemeInput
            name={t('theme:theme_prop.theme_name')}
            value={theme.getOther('name')}
            disabled={!theme.isEditable()}
            onChange={(e) => {
              theme.setOther('name', e);
              nameTyped = true;
            }}
            onLeave={() => {
              void theme.save();
              if (nameTyped && theme.isEditable()) emit('theme.editor.saved', { detail: 'name' });
              nameTyped = false;
            }}
          />
          <ThemeInput
            name={t('theme:theme_prop.background_image')}
            value={theme.getOther('backgroundImageMain')}
            disabled={!theme.isEditable()}
            onChange={(e) => theme.setBackground(e, 'Main')}
          />
          <ThemeInput
            name={t('theme:theme_prop.composer_background_image')}
            value={theme.getOther('backgroundImageComposer')}
            disabled={!theme.isEditable()}
            onChange={(e) => theme.setBackground(e, 'Composer')}
          />
        </div>
        <p class="theme-warning">
          <span style="color:var(--red)">{t('common:warning')}</span>: {t(
            'theme:opaque_performance_warning'
          )}
        </p>
      </div>
      {#if !showAllSettings}
        <div class="theme-editor-fade"></div>
      {/if}
      <div class="theme-editor-more">
        <FoldPill
          expanded={showAllSettings}
          onclick={() => {
            showAllSettings = !showAllSettings;
            // A picker open on a colour about to be cut away would close with it unsaved.
            selectedProp = '';
          }}
        >
          {showAllSettings ? t('theme:show_fewer_settings') : t('theme:show_all_settings')}
        </FoldPill>
      </div>
    </PanelCard>

    <div>
      <!-- THE PLAYER/COMPOSER SWITCH STANDS BESIDE THE HEADING, not in the card's corner: the
           composer preview fills the card's width now, and a button pinned over its top-right
           corner covered the first tool. -->
      <div class="preview-heading">
        <Header type="h2">
          {t('theme:preview')}
        </Header>
        <AppButton
          class="box-shadow"
          toggled={true}
          onclick={() => {
            selectedPagePreview = selectedPagePreview === 'composer' ? 'player' : 'composer';
            tabChosen('theme.preview', selectedPagePreview);
          }}
        >
          {selectedPagePreview === 'composer' ? t('theme:view_player') : t('theme:view_composer')}
        </AppButton>
      </div>
      <div
        class="theme-app-preview"
        bind:clientHeight={previewHeight}
        bind:clientWidth={previewWidth}
      >
        {#if selectedPagePreview === 'player'}
          <AppBackground page="Main">
            <Player inPreview />
          </AppBackground>
        {:else}
          <AppBackground page="Composer">
            <Composer inPreview {previewHeight} {previewWidth} />
          </AppBackground>
        {/if}
      </div>
    </div>
  </Column>
  <!-- QUIRK (load-bearing, read before restructuring this page): must stay at the bottom, after
         both preview branches. Svelte compiles a <title> inside <svelte:head> to a plain
         document.title assignment in that component's own mount effect, so when several
         PageMetadata instances mount together, the LAST one to run wins - this trailing instance
         being last is what makes "Themes" the final title on a fresh load.
         That alone isn't enough once toggling `selectedPagePreview` is possible: neither preview
         branch is a stub, so each one has its OWN PageMetadata too. Swapping the {#if} branch
         re-runs the newly-mounted branch's title effect, but this trailing PageMetadata is
         already mounted with an unchanged `text` prop, so its own effect never re-runs - the tab
         title stays stuck on whatever the branch just switched to. {#key selectedPagePreview}
         below forces this PageMetadata to unmount+remount (re-running its title effect) on every
         toggle, strictly after the branch swap in template order, restoring "Themes". -->
  {#key selectedPagePreview}
    <PageMetadata
      text={documentTitle(t('home:themes_title', { APP_NAME: game.display.name }))}
      description="Change the app theme, set the different colors, backgrounds, opacity and customisations"
    />
  {/key}
</DefaultPage>

<style>
  .preview-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.6rem;
  }

  .theme-app-preview {
    position: relative;
    /* The Player and Composer inside carry z-indexes of their own (the menu's 15): isolated, they
       rank only inside this box, so the theme editor's colour picker can be drawn over it. */
    isolation: isolate;
    margin-top: 1.25rem;
    border: dashed 4px var(--accent);
    border-radius: 0.4rem;
    overflow: hidden;
    height: 70vh;
  }

  /* The shipped app sizes the preview's `.app` through the global `.app, .app-content` rule's
     `height: 100%` (main:src/pages/App.css:117), which migration/next16-react19 - this port's blob
     source - had already dropped. Restoring it globally is wrong HERE: see the note in App.css, it
     collapses every full-page route to content height under this port's flex shell. Scoped to the
     preview instead, where `.theme-app-preview` is a definite-height (70vh) block container, so the
     percentage resolves exactly as it does in the live app. Without it the preview's background
     image and keyboard stopped at content height (338px) inside the 504px dashed box; with it the
     preview measures 496x755 with a 211x493 keyboard, matching the live app element for element. */
  .theme-app-preview :global(.app) {
    height: 100%;
  }

  .theme-app-preview :global(.keyboard) {
    transform: scale(0.8) !important;
  }

  .new-theme {
    width: 100%;
    height: 100%;
    border-radius: 0.6rem;
    display: flex;
    /* Icon beside the label, not above it: stacked, the two stood the button a third taller than
       the theme cards it shares a row with. */
    gap: 0.5rem;
    font-size: 1.1rem;
    align-items: center;
    justify-content: center;
    padding: 0 0.6rem;
    border: solid 3px var(--accent);
    cursor: pointer;
    background-color: transparent;
    color: var(--accent);
    /* The theme cards' own min-height, so the button alone on a row stands no taller than them. */
    min-height: 4.5rem;
  }

  .new-theme :global(svg) {
    flex-shrink: 0;
    width: 1.4rem;
    height: 1.4rem;
  }

  /* The editor's tiles as Keybinds lays its shortcuts out: as many columns as the panel holds.
     15rem fits four colours across a desktop panel, so the folded editor is a single row. */
  .theme-settings-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
    gap: 0.5rem;
  }

  /* The name and the two URLs want room for what is typed in them. */
  .theme-settings-grid-wide {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  }

  .theme-warning {
    margin: 0;
    font-size: 0.9rem;
    color: var(--text-quiet);
  }

  /* THE FOLD, as SongSheet's: the panel keeps room under it for the pill's lower half. */
  :global(.panel-card.theme-editor) {
    position: relative;
    margin-bottom: calc(var(--fold-pill-height, 2rem) / 2);
  }

  /* An open colour picker hangs past the panel's foot, over the preview below: the panel is raised
     while the picker is there, its fade out included (the preview is its own stacking context, so
     nothing inside it outranks this), and stays under the app's menus (11 and up). */
  :global(.panel-card.theme-editor:has(.color-picker-wrapper)) {
    z-index: 5;
  }

  /* Folded, the body reaches the panel's foot, so its cut edge lies under the fade's darkest band
     rather than a padding's width above it. */
  :global(.panel-card.theme-editor-cut) {
    --panel-card-body-padding: 1.25rem 1.5rem 0;
  }

  @media only screen and (max-width: 920px) {
    :global(.panel-card.theme-editor-cut) {
      --panel-card-body-padding: 0.75rem 1rem 0;
    }

    /* PanelCard's phone radius */
    .theme-editor-fade {
      border-radius: 0.875rem;
    }
  }

  .theme-editor-view {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    /* open, the warning clears the pill's upper half */
    padding-bottom: 0.5rem;
  }

  /* The first row whole, the second fading out, a sliver of the third under the fade. */
  :global(.theme-editor-cut) .theme-editor-view {
    max-height: 8rem;
    padding-bottom: 0;
    overflow: hidden;
  }

  /* Laid over the cut rows (SongSheet's fade), ending in the panel's own fill at its foot, where
     the pill's upper half covers it. */
  .theme-editor-fade {
    position: absolute;
    inset: 0;
    /* The panel's own radius, stated: `inherit` would take the body's, which has none, and its
       square corners painted over the panel's rounded foot. */
    border-radius: var(--radius-panel);
    background-image: linear-gradient(
      to bottom,
      transparent calc(100% - 5rem),
      rgba(var(--primary-rgb), 0.92)
    );
    pointer-events: none;
  }

  .theme-editor-more {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    transform: translateY(50%);
    justify-content: center;
    pointer-events: none;
  }

  .theme-preview-wrapper {
    display: grid;
    /* auto-fill, not a fixed four: a wide screen fits six, which keeps the default themes to three
       short rows instead of five tall ones. */
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.8rem;
    margin-top: 1rem;
  }

  @media (max-width: 920px) {
    .theme-app-preview {
      height: calc(100vh - 3rem);
    }
  }

  /* PORTRAIT. The page is already a single scrolling column, so nothing here has to be
     un-stacked - what breaks on a phone is density. */
  @media (orientation: portrait) {
    /* Four cards across 361px leaves ~80px each and every name ellipses down to "Rai. . .".
       auto-fill rather than a hard `repeat(2, ...)` so a portrait TABLET, which is wide enough
       for three or four, still fills its row instead of showing two enormous tiles. */
    .theme-preview-wrapper {
      grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    }

    /* Reserving the bar plus the "Preview" heading brings the whole preview into one screen, and the cap
       keeps a tall tablet from turning it into a page of its own. svh, not vh, so a mobile
       browser's collapsing toolbar cannot push the bottom edge back under the bar. */
    .theme-app-preview {
      height: min(calc(100svh - var(--menu-size) - 6rem), 40rem);
    }
  }
</style>
