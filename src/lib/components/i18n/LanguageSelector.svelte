<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import { AVAILABLE_LANGUAGES, setI18nLanguage, i18n, type AppLanguage } from '$i18n/i18n';
  import { t, language } from '$i18n/binding.svelte';
  import { capitalize } from '$core/utils/Utilities';
  import { LANG_PREFERENCE_KEY_NAME } from '$core/legacyConfig';
  import { logger } from '$stores/LoggerStore.svelte';
  import { emit } from '$lib/telemetry';
  import AppSelect from '$cmp/inputs/AppSelect.svelte';
  import type { Component } from 'svelte';
  import IconFlagGb from '~icons/circle-flags/gb';
  import IconFlagEs from '~icons/circle-flags/es';
  import IconFlagCn from '~icons/circle-flags/cn';
  import IconFlagHk from '~icons/circle-flags/hk';
  import IconFlagTw from '~icons/circle-flags/tw';
  import IconFlagId from '~icons/circle-flags/id';
  import IconFlagIt from '~icons/circle-flags/it';
  import IconFlagBr from '~icons/circle-flags/br';
  import IconFlagRu from '~icons/circle-flags/ru';
  import IconFlagTr from '~icons/circle-flags/tr';
  import IconFlagJp from '~icons/circle-flags/jp';
  import IconFlagKr from '~icons/circle-flags/kr';

  // All three props below are optional: a bare `<LanguageSelector/>` is a
  // fully self-contained selector (AVAILABLE_LANGUAGES, the current i18n
  // language, and a pill-feedback onChange), but a caller can override any
  // of languages/currentLanguage/onChange to fully control it instead.
  // Each language's flag as an icon (round, so every one has the same ink), not an emoji: emoji
  // flags are letters on Windows and differ between systems.
  const flagsMap: Record<AppLanguage, Component> = {
    en: IconFlagGb,
    es: IconFlagEs,
    zh: IconFlagCn,
    'zh-HK': IconFlagHk,
    'zh-TW': IconFlagTw,
    id: IconFlagId,
    it: IconFlagIt,
    pt: IconFlagBr,
    ru: IconFlagRu,
    tr: IconFlagTr,
    ja: IconFlagJp,
    ko: IconFlagKr,
  };

  const namesMap: Record<AppLanguage, string> = {
    en: 'English',
    es: 'Español',
    zh: '中文',
    'zh-HK': '中文（香港）',
    'zh-TW': '中文（台灣）',
    id: 'Indonesia',
    it: 'Italiano',
    pt: 'Brasileiro',
    ru: 'русский',
    tr: 'Türkçe',
    ja: '日本語',
    ko: '한국어',
  };

  function getNameOfLocale(locale: AppLanguage): string {
    // some browsers don't support Intl.DisplayNames
    try {
      if (Intl?.DisplayNames) {
        const nameGenerator = new Intl.DisplayNames(locale, { type: 'language' });
        return nameGenerator.of(locale) ?? namesMap[locale];
      }
    } catch (e) {
      console.error(e);
    }
    return namesMap[locale];
  }

  async function defaultOnChange(lang: AppLanguage) {
    logger.showPill(t('logs:changing_language'), { spinner: true });
    const success = await setI18nLanguage(i18n, lang);
    logger.hidePill();
    if (!success) {
      logger.error(t('logs:error_changing_language'));
      return;
    }
    localStorage.setItem(LANG_PREFERENCE_KEY_NAME, lang);
    emit('language.changed', { detail: lang.toLowerCase() });
  }

  let {
    languages = AVAILABLE_LANGUAGES,
    currentLanguage,
    onChange = defaultOnChange,
    align = 'center',
    style = '',
    class: cls = '',
  }: {
    languages?: readonly AppLanguage[];
    currentLanguage?: string;
    onChange?: (language: AppLanguage) => void;
    /** Which of the select's sides its list, wider than it, lines up with (AppSelect's align). */
    align?: 'center' | 'start' | 'end';
    style?: string;
    class?: ClassValue;
  } = $props();

  // `language()` (not raw `i18n.language`) so this stays reactive to
  // language changes made elsewhere when no `currentLanguage` override is
  // passed.
  const resolvedCurrentLanguage = $derived(currentLanguage ?? language());

  // Each language by its own name, its flag before it (on the select too while picked).
  const options = $derived(
    languages.map((lang) => ({
      value: lang,
      label: capitalize(getNameOfLocale(lang)),
      icon: flagsMap[lang],
    }))
  );
</script>

<AppSelect
  value={resolvedCurrentLanguage as AppLanguage}
  {options}
  {onChange}
  label={t('settings:select_language')}
  surface="app.language"
  class={['i18n-selector', cls]}
  {style}
  {align}
  fitContent
/>

<style>
  /* As wide as the language picked, its flag and its chevron, and no wider: it stood at the width
     of the longest name, "中文（香港）", which took a lot of the home page's last row for
     "English". Its list grows past it to the longest name, joined to it by the neck (fitContent). */
  :global(.app-select.i18n-selector) {
    width: auto;
    max-width: 100%;
    min-width: unset;
    font-size: 0.8rem;
  }
</style>
