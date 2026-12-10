<script module lang="ts">
  import type { BlogMetadata } from '$cmp/blog/types';
  import { blogPostsForGame } from '$cmp/blog/allPosts';

  // posts/tags are computed once at module scope, not per-render. Array.prototype.sort is
  // spec-guaranteed stable since ES2019, so the 6 posts sharing the 2024/03/19 createdAt
  // (composer, player, midi-transpose, connect-midi-device, video-audio-transpose,
  // vsrg-composer) keep allBlogPosts' literal order after the descending sort below.
  // Only this game's posts: a post scoped to the other game is neither listed nor linked here.
  const posts: BlogMetadata[] = blogPostsForGame().sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  );

  const tags = Array.from(new Set(posts.flatMap((p) => p.tags)));
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import { breadcrumbLd, jsonLdScriptTag } from '$lib/seo';
  import Header from '$cmp/header/Header.svelte';
  import Card from '$cmp/layout/Card.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import Row from '$cmp/layout/Row.svelte';
  import Grid from '$cmp/layout/Grid.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import PromotionCard from '$cmp/PromotionCard.svelte';
  import Partners from '$cmp/blog/Partners.svelte';
  import FloatingDropdown from '$cmp/utility/FloatingDropdown.svelte';
  import FloatingDropdownRow from '$cmp/utility/FloatingDropdownRow.svelte';
  import TickBox from '$cmp/inputs/TickBox.svelte';
  import IconFilter from '~icons/lucide/funnel';
  import { blogNavbar, hasVisitedBlogPost } from '$cmp/blog/BaseBlogPost.svelte';
  import { blogAuthorRenderer, blogTagsRenderer } from '$cmp/blog/BlogMetadataRenderers.svelte';
  import { game } from '$game';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';

  // Distinct from BaseBlogPost.svelte's own per-post visited map: this call is the page-level
  // visit tracker only.
  //
  // mounted starts false and flips true onMount so prerendered/SSR output and the first client
  // paint both start every card "not visited" (shows "New!"), then correct once real
  // localStorage is available post-hydration.
  let mounted = $state(false);

  onMount(() => {
    setPageVisited('blog');
    mounted = true;
  });

  let selectedTags = $state(tags.map((item) => ({ item, selected: false })));

  const chosenTags = $derived(selectedTags.filter((t) => t.selected).length);

  const filteredPosts = $derived(
    selectedTags.every((t) => !t.selected)
      ? posts
      : posts.filter((p) => selectedTags.some((t) => t.selected && p.tags.includes(t.item)))
  );
</script>

{#snippet indexNavChildren()}
  <AppLink href="/">Home</AppLink>
  <AppLink href="/player">Play & Practice</AppLink>
  <AppLink href="/composer">Composer</AppLink>
{/snippet}

<!-- The tags button's words: how many are ticked, in the gold pill the Songs panel's Filters
     button shows its own count in. -->
{#snippet tagsLabel()}
  Tags
  {#if chosenTags > 0}
    <span class="blog-tags-count">{chosenTags}</span>
  {/if}
{/snippet}

{#snippet blogPostCard(metadata: BlogMetadata)}
  {@const visited = mounted && hasVisitedBlogPost(metadata.relativeUrl)}
  {@const date = new Intl.DateTimeFormat(Intl.DateTimeFormat().resolvedOptions().locale).format(
    metadata.createdAt
  )}
  <AppLink href="/blog/posts/{metadata.relativeUrl}">
    <!-- padding="0": the title strip is edge-to-edge; radius matches .blog-card-title's own.
         A glass button outside (App.css's `.glass-fill` and `.bevel`), and the App's "New!" pill
         (`.non-visited`) until the post is read. -->
    <Card
      background="none"
      radius="var(--control-radius)"
      padding="0"
      class={['blog-card', 'glass-fill', !visited && 'non-visited']}
      style="height:100%"
    >
      <Header type="h2" class="blog-card-title" style="margin-bottom:-1.5rem">
        <div class="blog-card-image" style="background-image:url('{metadata.image}')"></div>
        <div class="blog-card-title-content">
          {metadata.title}
        </div>
        {#if metadata.author}
          <!-- Corner placed from CSS rather than inline: portrait has to move it out from under
               the "New!" pill, which no stylesheet could do against an inline `right`. -->
          <div class="blog-card-author">
            {@render blogAuthorRenderer(metadata.author, '2rem', true)}
          </div>
        {/if}
      </Header>
      <Column padding="1rem" style="padding-top:0.5rem" class="blog-card-description">
        {metadata.description}
      </Column>
      <Row justify="between" align="end" style="padding:0.5rem" flex1>
        <Row style="font-size:0.8rem">
          {@render blogTagsRenderer(metadata.tags)}
        </Row>
        <div>{date}</div>
      </Row>
    </Card>
  </AppLink>
{/snippet}

<!-- The portrait/mobile layout is decided entirely in CSS below. It used to be a $derived over
     globalConfigStore.IS_MOBILE, which only becomes true once AppInit's onMount has run: the
     sidebar was therefore always painted first and then yanked away (the layout shift), and on
     any device whose user agent `is-mobile` doesn't recognise it never went away at all. A
     media query has neither problem - it is right before the first paint, on any device. -->
<DefaultPage class="blog-index" contentStyle="gap:1rem">
  <PageMetadata
    text="{game.meta.title} Blog"
    description="Welcome to {game.meta
      .title} blog! Here there will be written guides, news and info about the app!"
  >
    <!-- Machine-generated from fixed paths (no translated strings); jsonLdScriptTag escapes < > &. -->
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html jsonLdScriptTag(
      breadcrumbLd([
        { name: 'Home', path: '/' },
        { name: 'Blog', path: '/blog' },
      ])
    )}
  </PageMetadata>
  {@render blogNavbar(indexNavChildren, 'border-radius:0.5rem;padding:1rem 1.5rem')}
  <Column gap="2rem">
    <!-- Header writes its size as an inline `font-size`, which no stylesheet can override, so the
         size portrait shrinks travels as a custom property instead (redefined in the portrait
         block at the bottom of this file). -->
    <Header textSize="var(--blog-welcome-size, 2.2rem)" style="text-align:center">
      Welcome to {game.meta.title} blog!
    </Header>
    <PromotionCard alwaysVisible />
    <Column gap="1rem">
      <Row justify="between" align="center" gap="1rem" style="flex-wrap:wrap">
        <Header type="h2" textSize="2rem">Posts</Header>
        <Row align="center" gap="0.5rem">
          <!-- The App's dropdown, its toggle the App's button: the menu stays open while tags are
               ticked (a press inside it is no press outside); Back or a press beside it closes
               it, as every dropdown. -->
          <FloatingDropdown
            surface="blog.tags"
            Icon={IconFilter}
            label={tagsLabel}
            tooltip="Filter the posts by tag"
          >
            {#each selectedTags as tag (tag.item)}
              <FloatingDropdownRow style="padding:0">
                <label class="blog-tag-row">
                  <TickBox
                    checked={tag.selected}
                    ariaLabel={tag.item}
                    onchange={() => (tag.selected = !tag.selected)}
                  />
                  {tag.item}
                </label>
              </FloatingDropdownRow>
            {/each}
            {#if chosenTags > 0}
              <FloatingDropdownRow
                onclick={() => selectedTags.forEach((tag) => (tag.selected = false))}
              >
                {t('library:clear_all')}
              </FloatingDropdownRow>
            {/if}
          </FloatingDropdown>
        </Row>
      </Row>

      <!-- auto-fit rather than a scripted 1fr/2fr swap: it collapses to one column exactly when
           a second one would no longer fit, at any width, with no JS involved -->
      <Grid columns="repeat(auto-fit, minmax(min(20rem, 100%), 1fr))" gap="1rem">
        {#each filteredPosts as metadata (metadata.relativeUrl)}
          {@render blogPostCard(metadata)}
        {/each}
      </Grid>
    </Column>

    <!-- The partners have no page of their own any more; this is where they live. Last on the
         index because the posts are what the page is for. -->
    <Column gap="1rem">
      <Header type="h2" textSize="2rem">{t('home:partners_name')}</Header>
      <Partners />
    </Column>
  </Column>
</DefaultPage>

<style>
  /* .blog-card/.blog-card-title/.blog-card-description are applied via Card/Header/Column's
       class prop (foreign elements), so they need :global() - as do the .blog-card:hover
       rules, rooted at that same foreign class. .blog-card-image/.blog-card-title-content are
       native divs passed as those components' CHILDREN, compiled as part of THIS file's
       template, so plain scoped CSS reaches them - only the base (non-hover) .blog-card-image
       rule can skip :global(). */

  /* .blog-nav lives in BaseBlogPost's snippet - a foreign element, hence :global(), and scoped
     under .blog-index so this page's rules can't reach the blog POSTS (which show .blog-nav at
     every width). */
  :global(.blog-index .blog-nav) {
    display: none;
  }

  /* In portrait the app's menu is a bar along the bottom of the screen (App.css, "PORTRAIT
     SHELL"), which is where this page's own text nav earns its place: the bar is icons only, and
     "Posts / Player / Composer" is what a reader of the index actually wants next. It used to be
     an either/or - the rail was a column down the left that this block hid outright, and the
     page reclaimed its 5rem - but a bottom bar costs the content nothing beyond the padding
     App.css already reserves under every .default-page, so both now show. */
  @media (orientation: portrait) {
    :global(.blog-index .blog-nav) {
      display: flex;
    }
  }

  .blog-tags-count {
    min-width: 1.125rem;
    padding: 0 0.25rem;
    box-sizing: border-box;
    border-radius: 999px;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.75rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.125rem;
    text-align: center;
  }

  /* The button is on the accent while its menu is open: the pill turns over to stay seen. */
  :global(.app-button.active) .blog-tags-count {
    background-color: var(--accent-text);
    color: var(--accent);
  }

  /* A tag's line in the menu: the whole line is the tick box's label, so a press anywhere on it
     ticks the tag. */
  .blog-tag-row {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.75rem 0.4rem 0.5rem;
    cursor: pointer;
  }

  :global(.blog-card) {
    position: relative;
    color: var(--primary-text);
    transition:
      transform 0.3s,
      box-shadow 0.3s;
    box-shadow:
      var(--bevel),
      0 0.25rem 0.5rem rgba(0, 0, 0, 0.05);
    min-height: 8rem;
  }

  :global(.blog-card-title) {
    position: relative;
    padding: 1rem 1.2rem;
    overflow: hidden;
    border-top-left-radius: var(--control-radius);
    border-top-right-radius: var(--control-radius);
    background-color: var(--primary-caption-fill);
  }

  :global(.blog-card-description) {
    font-family: var(--font-reading);
    opacity: 0.9;
  }

  .blog-card-author {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
  }

  .blog-card-title-content {
    z-index: 2;
    padding-bottom: 1.3rem;
    position: relative;
  }

  :global(.blog-card:hover) {
    transform: translateY(-0.05rem);
    box-shadow:
      var(--bevel),
      0 0.5rem 1rem rgba(0, 0, 0, 0.15);
  }

  :global(.blog-card:hover .blog-card-image) {
    transform: scale(1.03);
  }

  .blog-card-image {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-repeat: no-repeat;
    background-size: cover;
    filter: blur(3px);
    opacity: 0.18;
    background-position: center;
    mask-image: linear-gradient(0deg, #00000000, rgba(0, 0, 0, 1));
    transition: transform 0.3s;
  }

  /* ==================================================================================
     PORTRAIT. One column of full-width cards, so the card's right edge IS the page's right edge
     and the two things the wide layout let hang past a card - the "New!" pill and the promo
     button's line - have nowhere to hang any more.
     ================================================================================== */
  @media (orientation: portrait) and (max-width: 920px) {
    /* One column of full-width cards: the card's right edge is the page's, so the "New!" pill
       (App.css's `.non-visited`) sits inside it instead of hanging 0.25rem past it, which would
       push the page sideways. */
    :global(.blog-index .non-visited::after) {
      right: 0.5rem;
    }

    /* Pulled inside the card, the "New!" pill lands on the corner the author's picture sits in, so
       the picture moves to the other end of the same edge - still over the header image, still
       out of the way. Every card, not just the marked ones: one column of cards reads as a
       list, and a picture that hops corners down that list would look like a bug. The 1.9rem
       clears the title strip's own `margin-bottom: -1.5rem`, which pulls the description up
       under the strip's last 1.5rem - measuring from the strip's edge alone would drop the
       picture onto the description's first line. */
    .blog-card-author {
      top: auto;
      bottom: 1.9rem;
    }

    /* The same story from the text's side: at one column the titles are wide enough to run into
       that corner, which they never were inside a 20rem grid cell. */
    .blog-card-title-content {
      padding-right: 2.8rem;
    }

    /* Three lines of 2.2rem for "Welcome to Genshin Music Nightly blog!" is a whole screenful of
       greeting before the first post; the clamp brings it back to two. */
    :global(.blog-index) {
      --blog-welcome-size: clamp(1.5rem, 6.5vw, 2.2rem);
    }

    /* The promo card keeps its two columns - stacking them would push its button below the fold
       of a card that is only there to be tapped - but "Find out more" broke into three stacked
       words to fit the narrow right column. Held on one line it costs the description column
       about 30px, which it spends on one more wrapped line. */
    :global(.blog-index .promotion-card .app-button) {
      white-space: nowrap;
    }
  }
</style>
