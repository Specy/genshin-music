import type { Query } from '$core/Services/Database/Collection';
import { _themeService } from '$core/Services/ThemeService';
import type { SerializedTheme } from '$core/theme/ThemeProvider.svelte';
import { baseThemes } from '$core/theme/defaultThemes';
import { emit } from '$lib/telemetry';

/**
 * How `theme.changed` names the theme `id`: the App's first theme (no id) `default`, another
 * built-in theme by its id, lower-cased with its spaces as dashes (`snowy-night`), and `custom` for
 * one of the person's own (its name is typed text).
 */
export function themeWord(id: string | null, builtIn: readonly { id: string | null }[]): string {
  if (id === null || id === '') return 'default';
  if (!builtIn.some((theme) => theme.id === id)) return 'custom';
  const word = id.toLowerCase().replace(/\s+/g, '-');
  return /^[a-z][a-z0-9]*([._-][a-z0-9]+)*$/.test(word) && word.length <= 48 ? word : 'custom';
}

class ThemeStore {
  themes: SerializedTheme[] = $state([]);

  async sync() {
    const themes = await _themeService.getThemes();
    this.themes.splice(0, this.themes.length, ...themes);
  }

  async addTheme(theme: SerializedTheme) {
    const id = await _themeService.addTheme(theme);
    await this.sync();
    return id;
  }

  async updateTheme(id: string, data: SerializedTheme) {
    await _themeService.updateTheme(id, data);
    await this.sync();
  }

  async removeTheme(query: Query<SerializedTheme>) {
    await _themeService.removeTheme(query);
    await this.sync();
  }

  async removeThemeById(id: string) {
    await _themeService.removeThemeById(id);
    await this.sync();
  }

  async _DANGEROUS_CLEAR_ALL_THEMES() {
    await _themeService._clearAll();
    await this.sync();
  }

  getCurrentThemeId() {
    return _themeService.getCurrentThemeId();
  }

  /** Keeps `id` as the theme in use; counted (`theme.changed`) when it is another than the one kept. */
  setCurrentThemeId(id: string | null) {
    const before = _themeService.getCurrentThemeId() ?? '';
    _themeService.setCurrentThemeId(id);
    if ((id ?? '') !== before) emit('theme.changed', { detail: themeWord(id, baseThemes) });
  }
}

export const themeStore = new ThemeStore();
