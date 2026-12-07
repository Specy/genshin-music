<svelte:options css="injected" />

<script lang="ts">
  /**
   * Edit profile while it loads: the editor's three panels with their titles, and pale shapes of
   * what is in them (the labels, the fields, the pictures, the description's buttons and box, the
   * links' line) and of the bar at the foot, laid out and sized as ProfileEditor lays them out, so
   * that nothing jumps when the profile comes. The words the editor will show are written in the
   * shapes in a clear colour, so that each takes the room its words will. Shown by the route until
   * the start ends and by ProfileEditor until the profile is read, so the two show one shape.
   */
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import StickyActionBar from '../library/StickyActionBar.svelte';
  import { t } from '$i18n/binding.svelte';
  import {
    PROFILE_DESCRIPTION_MAX,
    PROFILE_LINKS_MAX,
    PROFILE_PICTURES,
  } from '$lib/music/contract';
  import { HANDLE_RULES_MESSAGE, musicText } from '$lib/music/messages';

  // The editor's marks, as many as its own, before its Preview.
  const MARKS = ['bold', 'italic', 'heading', 'list', 'quote'];
</script>

{#snippet words(text: string)}
  <span class="placeholder-words">{text}</span>
{/snippet}

<div class="profile-placeholder" aria-busy="true">
  <div class="placeholder-shapes" aria-hidden="true">
    <div class="placeholder-standing"><span class="placeholder-block"></span></div>

    <PanelCard title={t('profile:name_and_picture')}>
      <div class="placeholder-pair">
        <div class="placeholder-field">
          <div class="placeholder-label">{@render words(t('profile:name'))}</div>
          <div class="placeholder-input"></div>
          <div class="placeholder-hint">{@render words(t('profile:name_follows_account'))}</div>
        </div>
        <div class="placeholder-field">
          <div class="placeholder-label">{@render words(t('profile:handle'))}</div>
          <div class="placeholder-input"></div>
          <div class={['placeholder-hint', 'placeholder-handle-hint']}>
            {@render words(musicText(HANDLE_RULES_MESSAGE))}
          </div>
        </div>
      </div>
      <div class={['placeholder-field', 'placeholder-picture-field']}>
        <div class="placeholder-label">{@render words(t('profile:picture'))}</div>
        <div class="placeholder-pictures">
          {#each [null, ...PROFILE_PICTURES] as picture (picture ?? 'none')}
            <span class="placeholder-picture"></span>
          {/each}
        </div>
      </div>
    </PanelCard>

    <PanelCard title={t('profile:description')}>
      {#snippet actions()}
        <div class="placeholder-marks">
          {#each MARKS as mark (mark)}
            <span class="placeholder-tile"></span>
          {/each}
        </div>
        <span class="placeholder-tile">{t('profile:preview')}</span>
      {/snippet}
      <div class="placeholder-textarea"></div>
      <div class="placeholder-left">
        {@render words(
          t('profile:characters_left', {
            count: PROFILE_DESCRIPTION_MAX,
            number: String(PROFILE_DESCRIPTION_MAX),
          })
        )}
      </div>
    </PanelCard>

    <PanelCard title={t('profile:links')}>
      {#snippet actions()}
        <span class={['placeholder-tile', 'placeholder-add']}>{t('profile:add_link')}</span>
      {/snippet}
      <p class="placeholder-links-max">
        {@render words(
          t('profile:links_max', { count: PROFILE_LINKS_MAX, max: String(PROFILE_LINKS_MAX) })
        )}
      </p>
    </PanelCard>

    <StickyActionBar label={t('common:save')}>
      {#snippet status()}
        <span class={['placeholder-block', 'placeholder-status']}></span>
      {/snippet}
      <span class={['placeholder-button', 'placeholder-view']}>{t('profile:view')}</span>
      <span class={['placeholder-button', 'placeholder-save']}>{t('common:save')}</span>
    </StickyActionBar>
  </div>
</div>

<style>
  /* As ProfileEditor's column: as tall as the window's room, so that the bar stands at its foot,
     and its gaps. */
  .profile-placeholder,
  .placeholder-shapes {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1.25rem;
    --placeholder-choice: 3rem;
  }

  .placeholder-shapes {
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-block,
  .placeholder-words,
  .placeholder-input,
  .placeholder-picture,
  .placeholder-tile,
  .placeholder-textarea,
  .placeholder-button {
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
  }

  /* The editor's words, each line a bar of its length: kept for their room, never seen. */
  .placeholder-words,
  .placeholder-tile,
  .placeholder-button {
    color: transparent;
  }

  .placeholder-words {
    border-radius: 0.375rem;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }

  /* The line under the title, only on a phone (the bar's status takes it elsewhere). */
  .placeholder-standing {
    display: none;
  }

  .placeholder-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(16.25rem, 100%), 1fr));
    gap: 0.875rem 1.125rem;
    align-items: start;
  }

  .placeholder-field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .placeholder-label {
    font-size: 1rem;
    font-weight: 700;
  }

  .placeholder-input {
    height: 3rem;
    border-radius: 0.625rem;
  }

  .placeholder-hint {
    font-size: 0.90625rem;
    font-weight: 500;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  /* The handle's rules as the editor sets them: in the box its problems take, two lines at least. */
  .placeholder-handle-hint {
    min-block-size: calc(2lh + 0.75rem);
    padding: 0.375rem 0.75rem;
    border-inline-start: 0.25rem solid transparent;
    font-size: 0.9375rem;
    box-sizing: border-box;
  }

  .placeholder-picture-field {
    gap: 0.25rem;
  }

  .placeholder-pictures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.875rem;
    padding: 0.375rem;
  }

  .placeholder-picture {
    width: var(--placeholder-choice);
    height: var(--placeholder-choice);
    border-radius: 50%;
  }

  .placeholder-marks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }

  .placeholder-tile {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    min-width: 2.75rem;
    height: 2.75rem;
    padding: 0 1rem;
    box-sizing: border-box;
    border-radius: 0.625rem;
    font-size: 1rem;
    font-weight: 700;
  }

  /* Room for the plus before "Add a link". */
  .placeholder-add {
    padding-left: 2.5rem;
  }

  /* The box of five lines (rows="5"), its padding and its border. */
  .placeholder-textarea {
    height: calc(5 * 1.4 * 1.0625rem + 1.5rem + 2px);
    border-radius: 0.625rem;
  }

  .placeholder-left {
    align-self: flex-end;
    margin-top: -0.5rem;
    font-size: 0.90625rem;
    font-weight: 600;
  }

  .placeholder-links-max {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }

  .placeholder-status {
    width: 12rem;
    height: 1rem;
  }

  .placeholder-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 1.125rem;
    font-size: 1rem;
    font-weight: 700;
  }

  .placeholder-save {
    padding: 0 1.5rem;
    font-size: 1.0625rem;
    font-weight: 800;
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.7;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-shapes {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .profile-placeholder,
    .placeholder-shapes {
      gap: 0.75rem;
      --placeholder-choice: 2.75rem;
    }

    .placeholder-standing {
      display: flex;
      align-items: center;
      height: calc(0.90625rem * 1.2);
      margin-top: -0.5rem;
    }

    .placeholder-standing .placeholder-block {
      width: 10rem;
      height: 0.875rem;
    }

    .placeholder-button {
      padding: 0 0.875rem;
      font-size: 0.9375rem;
    }

    .placeholder-save {
      padding: 0 0.875rem;
      font-size: 1rem;
    }
  }
</style>
