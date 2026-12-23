/**
 * THE CATALOGUE of Usage Events (ADR-0022): every name `emit()` accepts, one file per domain. A
 * feature adds its names to its own domain's file, each with a one-line comment saying when it
 * fires and what its detail and numbers hold; nothing else needs to change.
 *
 * The rules a name follows (test/telemetryCatalog.test.ts checks the first three):
 * - `domain.object.verb`, of the Collector's word shape (EVENT_WORD_PATTERN in
 *   @specy/specy-client/events), at most 48 characters;
 * - no two domains share a name;
 * - a detail is a word from a fixed set in code, never text a person typed;
 * - never one event per note, key press, frame or slider tick: summarise into one event when the
 *   person leaves the thing (`player.session.ended`).
 */
import { ACCOUNT_EVENTS } from './account';
import { APP_EVENTS } from './app';
import { COMPOSER_EVENTS } from './composer';
import { LIBRARY_EVENTS } from './library';
import { MIDI_EVENTS } from './midi';
import { MONEY_EVENTS } from './money';
import { PLAYER_EVENTS } from './player';
import { SETTINGS_EVENTS } from './settings';
import { UI_EVENTS } from './ui';
import { VSRG_EVENTS } from './vsrg';
import { ZEN_EVENTS } from './zen';

/** Each domain's list, by the domain's name, for the catalogue's test. */
export const CATALOG = {
  ui: UI_EVENTS,
  player: PLAYER_EVENTS,
  composer: COMPOSER_EVENTS,
  midi: MIDI_EVENTS,
  vsrg: VSRG_EVENTS,
  zen: ZEN_EVENTS,
  library: LIBRARY_EVENTS,
  account: ACCOUNT_EVENTS,
  settings: SETTINGS_EVENTS,
  app: APP_EVENTS,
  money: MONEY_EVENTS,
} as const;

/** Every name of the catalogue, as the Collector's client is given them (`names`). */
export const EVENT_NAMES = [
  ...UI_EVENTS,
  ...PLAYER_EVENTS,
  ...COMPOSER_EVENTS,
  ...MIDI_EVENTS,
  ...VSRG_EVENTS,
  ...ZEN_EVENTS,
  ...LIBRARY_EVENTS,
  ...ACCOUNT_EVENTS,
  ...SETTINGS_EVENTS,
  ...APP_EVENTS,
  ...MONEY_EVENTS,
] as const;

/** A name of the catalogue: what `emit()` and `span()` take. */
export type EventName = (typeof EVENT_NAMES)[number];
