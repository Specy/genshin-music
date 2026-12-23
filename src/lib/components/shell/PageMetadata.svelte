<script lang="ts">
  import type { Snippet } from 'svelte';
  import { game } from '$game';
  import { absoluteUrl, DEFAULT_SOCIAL_IMAGE } from '$lib/seo';
  import { isSharePicture, SHARE_PICTURE } from '$lib/music/library/previewPicture';

  // Everything below, including `children`, must be inside <svelte:head>
  // explicitly - unlike React, Svelte doesn't auto-hoist head elements.
  //
  // Social tags (og:*, twitter:*) are emitted here, per page, because each page owns its own
  // title, description and preview image. Images are always absolute on the canonical origin
  // (absoluteUrl), since a crawler cannot resolve a root-relative src; one a page gives as a whole
  // address, as the Song Library's pages give the picture drawn for them
  // ($lib/music/library/previewPicture.ts), is named as it is. A page with no image of its own gets
  // the active game's default preview; a page with no description gets the game's.
  //
  // A picture of the App's own, drawn or not, states its size and format, so that a platform lays
  // out the large preview before it has fetched the picture; a blog post's header, of another size,
  // states none. Every image is described by the page's title, for whoever does not see it.
  let {
    text,
    description,
    image,
    type = 'website',
    children,
  }: {
    text: string;
    description?: string;
    image?: string;
    type?: 'website' | 'article' | 'music.song' | 'profile';
    children?: Snippet;
  } = $props();

  const socialDescription = $derived(description ?? game.meta.description);
  const socialImage = $derived(absoluteUrl(image ?? DEFAULT_SOCIAL_IMAGE));
  const ownPicture = $derived(image === undefined || isSharePicture(image));
</script>

<svelte:head>
  <title>{text}</title>
  <meta property="og:title" content={text} />
  <meta property="og:type" content={type} />
  {#if description}
    <meta name="description" content={description} />
  {/if}
  <meta property="og:description" content={socialDescription} />
  <meta name="image" content={socialImage} />
  <meta property="og:image" content={socialImage} />
  {#if ownPicture}
    <meta property="og:image:type" content={SHARE_PICTURE.type} />
    <meta property="og:image:width" content={String(SHARE_PICTURE.width)} />
    <meta property="og:image:height" content={String(SHARE_PICTURE.height)} />
  {/if}
  <meta property="og:image:alt" content={text} />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content={text} />
  <meta name="twitter:description" content={socialDescription} />
  <meta name="twitter:image" content={socialImage} />
  <meta name="twitter:image:alt" content={text} />
  {@render children?.()}
</svelte:head>
