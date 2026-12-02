import { getContext, setContext } from 'svelte';

/**
 * What a row inside a FloatingDropdown may ask of the menu it is in: to close it, as a row whose
 * action goes on elsewhere does once pressed. A row outside any menu gets null.
 */
export interface FloatingDropdownMenu {
  close(): void;
}

const MENU = Symbol('floating-dropdown');

export function provideFloatingDropdown(menu: FloatingDropdownMenu): void {
  setContext(MENU, menu);
}

export function floatingDropdown(): FloatingDropdownMenu | null {
  return getContext<FloatingDropdownMenu | undefined>(MENU) ?? null;
}
