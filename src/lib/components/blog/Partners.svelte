<script lang="ts">
  import Grid from '$cmp/layout/Grid.svelte';
  import windSongDb from '$lib/assets/images/partners/windsong-db.jpg';
  import skyMusicianNetwork from '$lib/assets/images/partners/sky-musician-network.jpg';
  import skyMemories from '$lib/assets/images/partners/theskymemories.jpg';
  import specyYoutube from '$lib/assets/images/partners/specy-youtube.jpg';
  import umaYoutube from '$lib/assets/images/partners/uma-youtube.jpg';
  import IconYoutube from '~icons/fa6-brands/youtube';
  import IconDiscord from '~icons/fa6-brands/discord';
  import IconGlobe from '~icons/fa6-solid/globe';
  import IconPlay from '~icons/fa6-solid/play';
  import IconExternal from '~icons/fa6-solid/arrow-up-right-from-square';
  import type { Component } from 'svelte';

  type Partner = {
    name: string;
    description: string;
    /** Where the card leads, said under the description: a brand or a site's name. */
    place: string;
    placeIcon: Component;
    href: string;
    image: string;
    /** The card leads to a video: a play mark over its picture. */
    video?: boolean;
  };

  /** A YouTube video's card: its page, and its thumbnail as the picture. The thumbnail is a copy
   *  kept in the App (the video's hqdefault, cut to its 16:9 frame), so that opening the blog asks
   *  YouTube for nothing: only following the link does. */
  function youtube(id: string, image: string) {
    return {
      href: `https://www.youtube.com/watch?v=${id}`,
      image,
      place: 'YouTube',
      placeIcon: IconYoutube,
      video: true,
    };
  }

  const partners: Partner[] = [
    {
      name: 'Specy',
      description: 'The youtube channel that collects videos created by users of this app',
      ...youtube('Sh7kqYVMjwM', specyYoutube),
    },
    {
      name: 'Sky Musician Network',
      description: 'A community discord server focused on music in Sky Cotl',
      place: 'Discord',
      placeIcon: IconDiscord,
      href: 'https://discord.gg/qW7uQgUfj9',
      image: skyMusicianNetwork,
    },
    {
      name: 'uma✿',
      description: 'Arranges music, primarily from anime and games for Sky and Genshin.',
      ...youtube('7aIkAGvp9Y0', umaYoutube),
    },
    {
      name: 'Windsong DB',
      description: 'A Genshin Impact Database for Instrument Gadget Keymaps',
      place: 'Notion',
      placeIcon: IconGlobe,
      href: 'https://genshin-lyre.notion.site/genshin-lyre/Windsong-DB-8012b5f6939b486d857552c7b60e917f',
      image: windSongDb,
    },
    {
      name: 'The Sky Memories',
      description: 'An unofficial sanctuary to preserve all your sky memories',
      place: 'theskymemories.com',
      placeIcon: IconGlobe,
      href: 'https://theskymemories.com/',
      image: skyMemories,
    },
  ];
</script>

<!-- The partners, at the bottom of the blog index. THE GRID IS THE POSTS GRID'S OWN STATEMENT
     (user revision 2026-08-22): the two sections sit on one page, so they share the same columns
     and the same left edge. Each card is drawn like a post's, a link as a whole on the App's glass
     with the buttons' bevel; unlike a post's, the picture stays sharp and fades out into the card
     from the top down, with the name and text pulled up onto its faded end. A video is its
     thumbnail and leads to its page: an embedded player inside a link could not be clicked. -->
<Grid columns="repeat(auto-fit, minmax(min(20rem, 100%), 1fr))" gap="1rem">
  {#each partners as partner (partner.name)}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- another site's address, not a route of this app -->
    <a class="partner glass-fill" href={partner.href} target="_blank" rel="noreferrer">
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <div class="partner-media">
        <img class="partner-image" src={partner.image} alt="" loading="lazy" />
        {#if partner.video}
          <span class="partner-play" aria-hidden="true"><IconPlay /></span>
        {/if}
      </div>
      <div class="partner-body">
        <h3 class="partner-name">{partner.name}</h3>
        <p class="partner-description">{partner.description}</p>
        <span class="partner-place">
          <partner.placeIcon aria-hidden="true" />
          {partner.place}
          <IconExternal class="partner-external" aria-hidden="true" />
        </span>
      </div>
    </a>
  {/each}
</Grid>

<style>
  /* Fluid in its grid cell: the CELL, not the card, carries the posts' 20rem minimum, and the
     cards of a row stretch to the tallest so their bottom lines meet. */
  .partner {
    /* How far the text climbs onto the picture's faded end. */
    --partner-overlap: 4rem;
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    border-radius: var(--control-radius);
    color: var(--primary-text);
    text-decoration: none;
    box-shadow: 0 0.25rem 0.5rem rgba(0, 0, 0, 0.05);
    transition:
      transform 0.3s,
      box-shadow 0.3s;
  }

  /* The App's bevel (App.css's `--bevel`) round the card, drawn over the picture along its top,
     which would cover an inset shadow on the card itself (as PromotionCard does). */
  .partner::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 2;
    border-radius: inherit;
    box-shadow: var(--bevel);
    pointer-events: none;
  }

  .partner:hover {
    transform: translateY(-0.05rem);
    box-shadow: 0 0.5rem 1rem rgba(0, 0, 0, 0.15);
  }

  .partner-media {
    position: relative;
    aspect-ratio: 16 / 9;
    overflow: hidden;
  }

  /* The caption's gradient fades this image at the actual overlap with the text. */
  .partner-image {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 0.3s;
  }

  .partner:hover .partner-image {
    transform: scale(1.03);
  }

  /* Over the picture's clear part, above where the text climbs onto it. */
  .partner-play {
    position: absolute;
    top: calc(50% - var(--partner-overlap) / 2);
    left: 50%;
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    padding-left: 0.2rem;
    border-radius: 50%;
    background-color: rgb(0 0 0 / 0.55);
    color: white;
    font-size: 1.1rem;
    transform: translate(-50%, -50%);
    transition: background-color 0.3s;
  }

  .partner:hover .partner-play {
    background-color: rgb(0 0 0 / 0.7);
  }

  .partner-body {
    position: relative;
    z-index: 1;
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.35rem;
    margin-top: calc(-1 * var(--partner-overlap));
    padding: 0 1rem 0.875rem;
    background-color: var(--primary-caption-fill);
  }

  .partner-body::before {
    content: '';
    position: absolute;
    inset: -1.5rem 0 100%;
    background: linear-gradient(transparent, var(--primary-caption-fill));
    pointer-events: none;
  }

  .partner-name {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .partner-description {
    margin: 0;
    color: var(--text-quiet);
    font-size: 0.9rem;
    line-height: 1.35;
  }

  /* Where the card leads, last and pushed to the bottom so it sits on the same line across a row. */
  .partner-place {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: auto;
    padding-top: 0.5rem;
    color: var(--text-quiet);
    font-family: var(--font-controls);
    font-size: 0.8rem;
    font-weight: 600;
  }

  .partner-place :global(.partner-external) {
    font-size: 0.65rem;
    opacity: 0.8;
  }

  @media (prefers-reduced-motion: reduce) {
    .partner,
    .partner-image,
    .partner-play {
      transition: none;
    }

    .partner:hover,
    .partner:hover .partner-image {
      transform: none;
    }
  }
</style>
