/**
 * The size and the colours of a link preview's picture, for the drawing of its cards
 * (./previewImage.ts) and of the background they are laid over (./previewBackground.ts). The
 * colours are the App's default theme's, Midnight Gold: a picture is the same for everyone, whatever
 * theme the person who shares the link has chosen.
 */
import { ThemeSettings } from '$core/BaseSettings';

export const PREVIEW_WIDTH = 1200;
export const PREVIEW_HEIGHT = 630;

/** `#rrggbb` as an `rgba()` at `alpha`. */
export function faded(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

const THEME = ThemeSettings.data;

export const PREVIEW_COLOURS = {
  background: THEME.background.value,
  text: THEME.background.text,
  dim: faded(THEME.background.text, 0.66),
  accent: THEME.accent.value,
  onAccent: THEME.accent.text,
  icon: THEME.icon_color.value,
} as const;
