<svelte:options css="injected" />

<script module lang="ts">
  import type { Component } from 'svelte';

  /** One way to open a song: a tile with its word and the line under it. */
  export interface OpenWay {
    readonly id: string;
    readonly Icon: Component;
    readonly word: string;
    readonly hint: string;
    /** What a screen reader hears: the word with the song's name, and why it is off when it is. */
    readonly label: string;
    readonly disabled: boolean;
    /** Said under the pointer, as why it is off. */
    readonly tooltip: string | undefined;
    readonly run: () => void;
  }
</script>

<script lang="ts">
  /**
   * The ways to open a song, under "Open song": Play, Practice, Approach and Edit a copy, each a tile
   * with its line, as a Library song's page and a Share Link's page both place them. The page says
   * what each does (OpenWay); the tile of the way under way (`pressing`) turns its icon into a
   * spinner. One under another, two by two or all in one row, as the room they have allows, each
   * with its line, on a phone too (smaller there): one under another on a phone held upright.
   */
  import IconSpinner from '~icons/fa6-solid/spinner';
  import { t } from '$i18n/binding.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';

  let { ways, pressing }: { ways: readonly OpenWay[]; pressing: string | null } = $props();

  const uid = $props.id();
</script>

<section class="song-open" aria-labelledby="{uid}-title">
  <h2 id="{uid}-title" class="song-open-title">{t('library_song:open_in')}</h2>
  <ul class="song-open-tiles" style="--song-ways:{ways.length}">
    {#each ways as way (way.id)}
      <li>
        <button
          type="button"
          class={['song-open-tile', `song-open-${way.id}`, hasTooltip(way.tooltip)]}
          aria-label={way.label}
          disabled={way.disabled}
          onclick={way.run}
        >
          <span class="song-open-icon" aria-hidden="true">
            {#if pressing === way.id}
              <IconSpinner class="listen-spinner" />
            {:else}
              <way.Icon />
            {/if}
          </span>
          <span class="song-open-text">
            <span class="song-open-word">{way.word}</span>
            <span class="song-open-hint">{way.hint}</span>
          </span>
          {#if way.tooltip !== undefined}
            <Tooltip>{way.tooltip}</Tooltip>
          {/if}
        </button>
      </li>
    {/each}
  </ul>
</section>

<style>
  /* Over the banner art of the card that holds it, which is drawn first. Its width, not the
     screen's, says how many tiles go to a row. */
  .song-open {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    container-type: inline-size;
  }

  .song-open-title {
    margin: 0;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  /* One under another, two to a row once two fit, all in one row once they fit: never three over
     one, as filling rows as they fit would leave four. */
  .song-open-tiles {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.625rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  @container (min-width: 35.625rem) {
    .song-open-tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @container (min-width: 60rem) {
    .song-open-tiles {
      grid-template-columns: repeat(var(--song-ways, 4), minmax(0, 1fr));
    }
  }

  .song-open-tile {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    min-height: 2.75rem;
    padding: 0.75rem 0.875rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 10%, transparent);
    border-radius: 0.75rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .song-open-tile:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .song-open-tile:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .song-open-icon {
    display: grid;
    flex: 0 0 2.5rem;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 0.625rem;
    background-color: var(--primary);
    color: var(--accent);
    font-size: 1.125rem;
  }

  .song-open-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .song-open-word {
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .song-open-hint {
    color: var(--text-quiet);
    font-size: 0.84375rem;
    font-weight: 500;
    line-height: 1.3;
  }

  @media (hover: hover) {
    .song-open-tile:not(:disabled):hover {
      filter: brightness(1.12);
    }
  }

  /* A phone: tighter tiles and smaller words, each tile with its line, which says what it does. */
  @media only screen and (max-width: 920px) {
    .song-open-title {
      font-size: 0.8125rem;
    }

    .song-open-tiles {
      gap: 0.5rem;
    }

    .song-open-tile {
      gap: 0.625rem;
      padding: 0.5rem 0.625rem;
      border-radius: 0.625rem;
    }

    .song-open-icon {
      flex-basis: 2rem;
      width: 2rem;
      height: 2rem;
      border-radius: 0.5rem;
      font-size: 1rem;
    }

    .song-open-word {
      font-size: 0.96875rem;
    }

    .song-open-hint {
      font-size: 0.8125rem;
    }
  }
</style>
