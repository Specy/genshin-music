<svelte:options css="injected" />

<script module lang="ts">
  import type { ProfilePicture } from '$lib/music/contract';
  import { t } from '$i18n/binding.svelte';

  /** A picture's name, for a screen reader and its tooltip: what its drawing shows. */
  export function pictureName(picture: ProfilePicture): string {
    return t(`profile:picture_name.${picture}`);
  }
</script>

<script lang="ts">
  /**
   * A music profile's picture, chosen from the Contract's set; with none chosen, the first letter
   * of the name. This file decides everything about a picture: its drawing (./pictures/, each in
   * currentColor in a 96 by 96 frame, kept inside a circle of radius 40, so it fills the circle and
   * leaves a rim), its colours, and its name (pictureName).
   */
  import type { Component } from 'svelte';
  import IconUser from '~icons/fa6-solid/user';
  import Lyre from './pictures/Lyre.svelte';
  import Harp from './pictures/Harp.svelte';
  import Flute from './pictures/Flute.svelte';
  import Horn from './pictures/Horn.svelte';
  import Drum from './pictures/Drum.svelte';
  import Bell from './pictures/Bell.svelte';
  import Piano from './pictures/Piano.svelte';
  import Violin from './pictures/Violin.svelte';
  import Star from './pictures/Star.svelte';
  import Moon from './pictures/Moon.svelte';
  import Sun from './pictures/Sun.svelte';
  import Cloud from './pictures/Cloud.svelte';
  import Lantern from './pictures/Lantern.svelte';
  import Bird from './pictures/Bird.svelte';
  import Candle from './pictures/Candle.svelte';
  import Compass from './pictures/Compass.svelte';
  import Lute from './pictures/Lute.svelte';
  import Boat from './pictures/Boat.svelte';

  let {
    picture,
    name,
    size = '2.4rem',
  }: { picture: ProfilePicture | null; name: string | null; size?: string } = $props();

  const DRAWINGS = {
    lyre: Lyre,
    harp: Harp,
    flute: Flute,
    horn: Horn,
    drum: Drum,
    bell: Bell,
    piano: Piano,
    violin: Violin,
    star: Star,
    moon: Moon,
    sun: Sun,
    cloud: Cloud,
    lantern: Lantern,
    bird: Bird,
    candle: Candle,
    compass: Compass,
    lute: Lute,
    boat: Boat,
  } as const satisfies Record<ProfilePicture, Component>;

  const Drawing = $derived(picture === null ? null : DRAWINGS[picture]);
  // The first character as a person reads it, not the first UTF-16 unit of it.
  const initial = $derived(Array.from(name?.trim() ?? '')[0]?.toLocaleUpperCase() ?? '');
</script>

<span class="profile-picture" style="--picture-size:{size}" aria-hidden="true">
  {#if Drawing !== null}
    <Drawing />
  {:else if initial !== ''}
    {initial}
  {:else}
    <IconUser />
  {/if}
</span>

<style>
  .profile-picture {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--picture-size);
    height: var(--picture-size);
    border-radius: 50%;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: calc(var(--picture-size) * 0.46);
    font-weight: bold;
    line-height: 1;
    overflow: hidden;
  }

  /* A drawing fills the circle: its frame keeps its own rim. */
  .profile-picture :global(.profile-drawing) {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
