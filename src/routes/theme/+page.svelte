<script lang="ts">
  import { documentTitle } from '$lib/seo';
  import { game } from '$game';
  import { onMount } from 'svelte';
  import cloneDeep from 'lodash.clonedeep';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import Row from '$cmp/layout/Row.svelte';
  import Card from '$cmp/layout/Card.svelte';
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
  import { asyncConfirm, asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { themeStore } from '$stores/ThemeStore.svelte';
  import { fileService } from '$core/Services/FileService';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';

  onMount(() => {
    setPageVisited('theme');
  });

  let selectedProp = $state<ThemeKeys | ''>('');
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

  async function handleChange(name: ThemeKeys, value: string) {
    if (!theme.isEditable()) {
      if (value === theme.get(name).toString()) return;
      const themeName = await asyncPrompt(
        'Creating a new theme from this default theme, write the name:'
      );
      if (themeName === null) return;
      await cloneTheme(themeName);
    }
    theme.set(name, value);
    await theme.save();
  }

  async function handlePropReset(key: ThemeKeys) {
    theme.reset(key);
    await theme.save();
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
    if (error) console.error(error);
    logger.error(t('theme:error_importing_theme'), 4000);
  }

  async function cloneTheme(name: string) {
    const newTheme = new BaseTheme(name);
    newTheme.state = cloneDeep(theme.state);
    newTheme.state.other.name = name;
    newTheme.state.editable = true;
    await addNewTheme(newTheme);
  }

  async function handleNewThemeClick() {
    const name = await asyncPrompt(t('theme:choose_theme_name'));
    if (name !== null && name !== undefined) {
      const newTheme = new BaseTheme(name);
      await addNewTheme(newTheme);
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
        {#each defaultThemes as savedTheme (savedTheme.id)}
          <ThemePreview
            theme={savedTheme}
            current={savedTheme.id === theme.getId()}
            onClick={loadSavedTheme}
          />
        {/each}
      </div>
    </div>

    <!-- One card for both: the saved themes and the color keys act on the SAME selected theme,
         so they share an outline. The import picker rides the header row because an import lands
         in the saved themes right below it. -->
    <Card background="none" border="secondary" gap="0.8rem">
      <Row justify="between" align="center" gap="1rem" style="flex-wrap:wrap">
        <Header type="h2">
          {t('theme:your_themes')}
        </Header>
        <FilePicker onPick={handleImport} as="json" onError={logImportError}>
          <AppButton>
            {t('theme:import_theme')}
          </AppButton>
        </FilePicker>
      </Row>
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
          <svg
            stroke="currentColor"
            fill="currentColor"
            stroke-width="0"
            viewBox="0 0 448 512"
            height="30"
            width="30"
            xmlns="http://www.w3.org/2000/svg"
            ><path
              d="M416 208H272V64c0-17.67-14.33-32-32-32h-32c-17.67 0-32 14.33-32 32v144H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h144v144c0 17.67 14.33 32 32 32h32c17.67 0 32-14.33 32-32V304h144c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
            /></svg
          >
          {t('theme:new_theme')}
        </button>
      </div>
      <!-- h3 under the card's own h2: the color keys are a section INSIDE "Your Themes", not a
           sibling card. -->
      <Header type="h3" margin="0.4rem 0 0 0">
        {t('theme:edit_colors')}
      </Header>
      <div>
        {theme.getOther('name')}
      </div>
      {#each theme.toArray() as prop (prop.name)}
        <ThemePropriety
          name={prop.name}
          value={prop.value}
          isSelected={selectedProp === prop.name}
          canReset={theme.isEditable()}
          isModified={!theme.isDefault(prop.name)}
          onChange={handleChange}
          setSelectedProp={(name) => (selectedProp = name)}
          {handlePropReset}
        />
      {/each}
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
      <ThemeInput
        name={t('theme:theme_prop.theme_name')}
        value={theme.getOther('name')}
        disabled={!theme.isEditable()}
        onChange={(e) => theme.setOther('name', e)}
        onLeave={() => theme.save()}
      />
      <div style="text-align:center">
        <span style="color:var(--red)">{t('common:warning')}</span>: {t(
          'theme:opaque_performance_warning'
        )}
      </div>
    </Card>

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
          onclick={() =>
            (selectedPagePreview = selectedPagePreview === 'composer' ? 'player' : 'composer')}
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
    flex-direction: column;
    font-size: 1.1rem;
    align-items: center;
    justify-content: center;
    border: solid 3px var(--accent);
    cursor: pointer;
    background-color: transparent;
    color: var(--accent);
    min-height: 6rem;
  }

  .theme-preview-wrapper {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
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
