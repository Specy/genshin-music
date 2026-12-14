<script lang="ts">
  import Color from 'color';
  import { onDestroy } from 'svelte';
  import type { VsrgTrack, VsrgTrackPatch } from '$core/Songs/VsrgSong.svelte';
  import type { Pitch } from '$lib/games/types';
  import { t, tInstrument } from '$i18n/binding.svelte';
  import InstrumentSpecificSettings from '$cmp/inputs/InstrumentSpecificSettings.svelte';
  import Row from '$cmp/layout/Row.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import InstrumentSelect from '$cmp/inputs/InstrumentSelect.svelte';
  import PitchSelect from '$cmp/inputs/PitchSelect.svelte';
  import HelpTooltip from '$cmp/utility/HelpTooltip.svelte';
  import ColorPicker from '$cmp/inputs/ColorPicker.svelte';

  // QUIRK: track's type claims non-optional, but the parent (vsrg.tracks[selectedTrack]) can
  // pass it as undefined for one render right after deleting the selected track - keep the
  // {#if track} guard below despite what the type says.
  let {
    track,
    songPitch,
    onSave,
    onDelete,
    onChange,
    onGestureStart,
    onGestureEnd,
  }: {
    track: VsrgTrack;
    /** The song's own Basepoint, named on the option that follows it. */
    songPitch: Pitch;
    onSave: () => void;
    onDelete: () => void;
    /** An edit of this track, as a patch: the page writes it, one Undo Step per call. */
    onChange: (patch: VsrgTrackPatch) => void;
    /** A slider drag begins and ends: the page makes every edit between them one Undo Step. */
    onGestureStart: () => void;
    onGestureEnd: () => void;
  } = $props();

  // EVERY HANDLER BELOW HANDS THE PAGE A PATCH and writes nothing itself (ADR-0030): the page
  // turns it into vsrg.setTrackField(index, patch), which reads the old values before it writes and
  // REPLACES the instrument, so an Undo Step can hold the one it replaced unchanged. That is also
  // where an instrument's new name or Basepoint override rewrites the track's Note Numbers
  // (ADR-0007), from the old values it still has, and where a new name starts on its own default
  // settings (ADR-0018). Writing `track.instrument` or `track` here would edit the live track behind
  // the history's back and leave a Step holding an object that has since changed.
  //
  // The reads in the template are all `track.x` on the PROP, which is what makes them re-render:
  // the prop expression the parent writes (`track={vsrg.tracks[selectedTrack]}`) is a lazy getter,
  // so reading it here subscribes this component's effects to the song's structure signal. Do not
  // hoist `track` into a $derived or a {@const} on either side - see VsrgTop.svelte's header.
  let isColorPickerOpen = $state(false);

  /**
   * THE VOLUME SLIDER'S DRAG, one Undo Step from its press to its release: the window's pointer up
   * or cancel ends it, wherever the pointer is then, and so does the slider's own `change` and this
   * panel going away mid drag, so a group can never be left open. A change made from the keyboard
   * opens none, and each is a Step of its own.
   */
  let sliding = false;
  let typing = false;

  /**
   * One group for whatever of the two gestures is under way (a slider drag, a name being typed),
   * opened by the first and closed when both have ended: pressing the slider while the name field
   * has the focus starts the slide before the field's blur ends the typing.
   */
  function syncGesture(wasOpen: boolean) {
    const isOpen = sliding || typing;
    if (isOpen === wasOpen) return;
    if (isOpen) onGestureStart();
    else onGestureEnd();
  }

  function startSlide() {
    const wasOpen = sliding || typing;
    sliding = true;
    syncGesture(wasOpen);
  }

  function endSlide() {
    const wasOpen = sliding || typing;
    sliding = false;
    syncGesture(wasOpen);
  }

  /**
   * THE NAME IS WRITTEN AS IT IS TYPED, as it always was, so that the track list shows it at once
   * and leaving the page mid-name asks about it; the letters between the field taking the focus and
   * losing it are one Undo Step (the song folds them into one record).
   */
  function startTyping() {
    const wasOpen = sliding || typing;
    typing = true;
    syncGesture(wasOpen);
  }

  function endTyping() {
    const wasOpen = sliding || typing;
    typing = false;
    syncGesture(wasOpen);
  }

  onDestroy(() => {
    const wasOpen = sliding || typing;
    sliding = false;
    typing = false;
    syncGesture(wasOpen);
  });
</script>

<svelte:window onpointerup={endSlide} onpointercancel={endSlide} />

{#snippet faTrashIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    style="color:var(--red);margin-right:0.3rem"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M432 32H312l-9.4-18.7A24 24 0 0 0 281.1 0H166.8a23.72 23.72 0 0 0-21.4 13.3L136 32H16A16 16 0 0 0 0 48v32a16 16 0 0 0 16 16h416a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16zM53.2 467a48 48 0 0 0 47.9 45h245.8a48 48 0 0 0 47.9-45L416 128H32z"
    /></svg
  >
{/snippet}

{#if track}
  <div class="vsrg-floating-settings box-shadow">
    <Row justify="between" align="center">
      {t('vsrg_composer:track_name')}
      <input
        type="text"
        maxlength="50"
        class="input"
        style="width:7.4rem"
        value={track.instrument.alias}
        onfocus={startTyping}
        onblur={endTyping}
        oninput={(e) => onChange({ alias: e.currentTarget.value })}
        placeholder={tInstrument(track.instrument.name)}
      />
    </Row>
    <Row justify="between" align="center" style="margin-top:0.4rem">
      {t('common:instrument')}
      <InstrumentSelect
        style="width:8rem"
        selected={track.instrument.name}
        label={t('common:instrument')}
        surface="vsrg-composer.track-instrument"
        onChange={(name) => {
          //a setting belongs to the instrument that declared it (ADR-0018): a swap starts the new
          //instrument on its own defaults, which setTrackField does for a patch with no settings
          onChange({ name });
        }}
      />
    </Row>
    <Row justify="between" align="center" style="margin-top:0.4rem">
      {t('common:pitch')}
      <PitchSelect
        style="width:8rem"
        selected={track.instrument.pitch as Pitch | ''}
        unsetLabel="{t('instrument_settings:use_song_pitch')} ({songPitch})"
        label={t('common:pitch')}
        surface="vsrg-composer.track-pitch"
        onChange={(pitch) => onChange({ pitch })}
      />
    </Row>
    <Row align="center" style="margin-top:1rem">
      {t('instrument_settings:volume')}
      <!-- old redundantly re-declared margin-left here too (a harmless no-op); dropped to
                 satisfy svelte/no-dupe-style-properties (a lint error) - only the color addition
                 below is the real conditional effect. -->
      <span
        style="margin-left:0.4rem;width:3rem;{track.instrument.volume > 100
          ? `color:hsl(0, ${-40 + track.instrument.volume}%, 61%)`
          : ''}"
      >
        {track.instrument.volume}%
      </span>
      <HelpTooltip buttonStyle="width:1.2rem;height:1.2rem" width={10}>
        {t('instrument_settings:volume_high_warning')}
      </HelpTooltip>
    </Row>
    <Row align="center">
      <input
        type="range"
        style="flex:1"
        min="0"
        max="125"
        value={track.instrument.volume}
        onpointerdown={startSlide}
        onpointerup={(e) => e.currentTarget.blur()}
        oninput={(e) => onChange({ volume: parseInt(e.currentTarget.value) })}
        onchange={endSlide}
      />
    </Row>
    <Column>
      <Row justify="between" align="center">
        {t('common:color')}
        <AppButton
          onclick={() => (isColorPickerOpen = true)}
          ariaLabel="Change color"
          style="background-color:{track.color};color:{Color(track.color).isDark()
            ? '#fff'
            : '#000'}"
        >
          {t('common:change')}
        </AppButton>
      </Row>
    </Column>
    <!-- What only this track's instrument has (ADR-0018), always after the settings every track has.
         Read through the prop on every render, like everything else here (see the header). -->
    <InstrumentSpecificSettings
      style="margin-top:0.4rem"
      instrument={track.instrument.name}
      settings={track.instrument.settings}
      onChange={(settings) => onChange({ settings })}
    />
    <Row justify="between" style="margin-top:0.4rem">
      <AppButton class="row-centered" style="padding:0.4rem;width:fit-content" onclick={onDelete}>
        {@render faTrashIcon()}
        {t('common:delete')}
      </AppButton>
      <AppButton onclick={onSave} style="padding:0.4rem;width:fit-content">
        {t('common:ok')}
      </AppButton>
    </Row>
  </div>
  {#if isColorPickerOpen}
    <ColorPicker
      style="right:0.8rem;top:0.5rem"
      value={track.color}
      onChange={(color) => {
        //the picker answers once, as it closes (its cancel with the colour already there, which
        //records nothing), so a pick is one Undo Step with no group. The canvas bakes one texture
        //set per track colour; the structure bump setTrackField ends in is what makes
        //VsrgComposerRenderer.needsCache() see a new colour and rebuild them
        onChange({ color });
        isColorPickerOpen = false;
      }}
    />
  {/if}
{/if}

<style>
  .vsrg-floating-settings {
    position: absolute;
    right: calc(13.6rem + 0.8rem);
    width: 18rem;
    background-color: var(--menu-background);
    color: var(--menu-background-text);
    border-radius: 0.6rem;
    border: solid 2px var(--secondary);
    top: 0.5rem;
    padding: 0.4rem;
    animation: fadeIn 0.15s ease-in-out forwards;
  }
</style>
