<svelte:options css="injected" />

<script module lang="ts">
  import { PROFILE_PICTURES, type ProfilePicture } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  /**
   * A picture's name, for a screen reader and its tooltip, from this file, which draws the set:
   * while each picture is a stand-in glyph, its place in the set, which says nothing the glyph does
   * not show. Once the set is drawn, a name for what each drawing shows goes here.
   */
  export function pictureName(picture: ProfilePicture): string {
    const numbers = new Intl.NumberFormat(language());
    return t('profile:picture_number', {
      number: numbers.format(PROFILE_PICTURES.indexOf(picture) + 1),
      total: numbers.format(PROFILE_PICTURES.length),
    });
  }
</script>

<script lang="ts">
  /**
   * A music profile's picture, chosen from the Contract's set; with none chosen, the first letter
   * of the name. The set is not drawn yet (the Contract calls it a placeholder for the owner to
   * decide), so each picture is a Font Awesome glyph standing in for its drawing, and is named by
   * its place in the set (pictureName).
   */
  import type { Component } from 'svelte';
  import IconGuitar from '~icons/fa6-solid/guitar';
  import IconMusic from '~icons/fa6-solid/music';
  import IconWind from '~icons/fa6-solid/wind';
  import IconBullhorn from '~icons/fa6-solid/bullhorn';
  import IconDrum from '~icons/fa6-solid/drum';
  import IconBell from '~icons/fa6-solid/bell';
  import IconRecordVinyl from '~icons/fa6-solid/record-vinyl';
  import IconHeadphones from '~icons/fa6-solid/headphones';
  import IconStar from '~icons/fa6-solid/star';
  import IconMoon from '~icons/fa6-solid/moon';
  import IconSun from '~icons/fa6-solid/sun';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconUser from '~icons/fa6-solid/user';

  let {
    picture,
    name,
    size = '2.4rem',
  }: { picture: ProfilePicture | null; name: string | null; size?: string } = $props();

  const GLYPHS = {
    lyre: IconGuitar,
    harp: IconMusic,
    flute: IconWind,
    horn: IconBullhorn,
    drum: IconDrum,
    bell: IconBell,
    piano: IconRecordVinyl,
    violin: IconHeadphones,
    star: IconStar,
    moon: IconMoon,
    sun: IconSun,
    cloud: IconCloud,
  } as const satisfies Record<ProfilePicture, Component>;

  const Glyph = $derived(picture === null ? null : GLYPHS[picture]);
  // The first character as a person reads it, not the first UTF-16 unit of it.
  const initial = $derived(Array.from(name?.trim() ?? '')[0]?.toLocaleUpperCase() ?? '');
</script>

<span class="profile-picture" style="--picture-size:{size}" aria-hidden="true">
  {#if Glyph !== null}
    <Glyph />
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
</style>
