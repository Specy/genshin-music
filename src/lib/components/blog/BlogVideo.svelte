<script lang="ts">
  import IconPlay from '~icons/fa6-solid/play';

  interface BlogVideoProps {
    /** The video's embed address at the site that hosts it. */
    src: string;
    title: string;
    /** The picture shown until the video is asked for: a file of this App. */
    poster: string;
    /** The site that hosts the video, named in the note under the play mark. */
    site: string;
  }

  let { src, title, poster, site }: BlogVideoProps = $props();

  // The player belongs to another site, which sees the reader's address and can set cookies as
  // soon as its frame loads. So the frame is made only once the reader asks for the video, and it
  // starts playing then, so that one press is enough.
  let asked = $state(false);

  const playing = $derived.by(() => {
    const address = new URL(src);
    address.searchParams.set('autoplay', '1');
    return address.href;
  });
</script>

{#if asked}
  <iframe
    src={playing}
    {title}
    class="blog-iframe"
    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
  ></iframe>
{:else}
  <button type="button" class="blog-video" onclick={() => (asked = true)}>
    <img class="blog-video-poster" src={poster} alt="" loading="lazy" />
    <span class="blog-video-play" aria-hidden="true"><IconPlay /></span>
    <span class="blog-video-note">
      Play the video from {site}. {site} then receives your IP address and may set cookies.
    </span>
  </button>
{/if}

<style>
  /* The frame the video will take (.blog-iframe in BlogElements.svelte), so that nothing moves
     when the player replaces the picture. */
  .blog-video {
    position: relative;
    display: block;
    width: 100%;
    height: min(20rem, 70vh);
    margin: 2rem 0;
    padding: 0;
    overflow: hidden;
    border: unset;
    border-radius: 0.5rem;
    background-color: black;
    box-shadow: 0 0 0.5rem 0.5rem rgba(0, 0, 0, 0.1);
    color: white;
    font: inherit;
    cursor: pointer;
  }

  .blog-video-poster {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0.8;
  }

  .blog-video-play {
    position: absolute;
    top: 45%;
    left: 50%;
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    padding-left: 0.2rem;
    border-radius: 50%;
    background-color: rgb(0 0 0 / 0.55);
    font-size: 1.1rem;
    transform: translate(-50%, -50%);
    transition: background-color 0.3s;
  }

  .blog-video:hover .blog-video-play,
  .blog-video:focus-visible .blog-video-play {
    background-color: rgb(0 0 0 / 0.7);
  }

  .blog-video-note {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    padding: 0.6rem 0.8rem;
    background-color: rgb(0 0 0 / 0.65);
    font-size: 0.85rem;
    line-height: 1.3;
    text-align: center;
  }
</style>
