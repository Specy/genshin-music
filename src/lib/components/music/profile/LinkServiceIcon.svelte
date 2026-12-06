<script lang="ts">
  /** The icon of a site a profile links to: Font Awesome's brands, and a screen for niconico, which has none there. */
  import type { Component } from 'svelte';
  import IconYoutube from '~icons/fa6-brands/youtube';
  import IconBilibili from '~icons/fa6-brands/bilibili';
  import IconDiscord from '~icons/fa6-brands/discord';
  import IconX from '~icons/fa6-brands/x-twitter';
  import IconTiktok from '~icons/fa6-brands/tiktok';
  import IconTwitch from '~icons/fa6-brands/twitch';
  import IconWeibo from '~icons/fa6-brands/weibo';
  import IconPixiv from '~icons/fa6-brands/pixiv';
  import IconInstagram from '~icons/fa6-brands/instagram';
  import IconSoundcloud from '~icons/fa6-brands/soundcloud';
  import IconTv from '~icons/fa6-solid/tv';
  import type { LinkService } from '$lib/music/contract';

  let { service }: { service: LinkService } = $props();

  const ICONS = {
    youtube: IconYoutube,
    bilibili: IconBilibili,
    discord: IconDiscord,
    x: IconX,
    tiktok: IconTiktok,
    twitch: IconTwitch,
    weibo: IconWeibo,
    niconico: IconTv,
    pixiv: IconPixiv,
    instagram: IconInstagram,
    soundcloud: IconSoundcloud,
  } as const satisfies Record<LinkService, Component>;

  const Icon = $derived(ICONS[service]);
</script>

<Icon aria-hidden="true" />
