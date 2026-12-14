<svelte:options css="injected" />

<script lang="ts">
  /**
   * The line under the name on a row of the person's own songs, in words, of who the song is by
   * and who edited it (songCredits.ts):
   *
   * - a Download: a book, then its author as the Library Receipt names them, or that it is from the
   *   Song Library while it has no receipt; then a pen and who changed it since, when anyone did
   *   (the person, another person, or someone not known); and, once its author published a newer
   *   version, a button that downloads it as a new song (the interface study, the addition A6), as
   *   the row's "⋯" does (DownloadMenuRows);
   * - a song the person published: the profile glyph, "Published by you", and nothing of its
   *   author, who is them, even when it is also a Download of their own Published Song; then a pen
   *   and who changed it last, when the song or the device knows;
   * - any other song last edited by the person: a pen and "Edited by you";
   * - any other song last edited by another person: a pen and who that is.
   *
   * Each of these is a pill of its own, the button one that reads as a button. Any other song has
   * no line, and its row stays one line. The words are plain text, read without a hover. A person is named by their name, or by their handle where they have none, as the Song
   * Library's cards name them.
   *
   * A row may add pills of its own after these (`details`): the lane game's level, keys, length and
   * best (VsrgPlayerSongRow). The strip is drawn for them alone too, with no song credited (`id`
   * null), as the Song Library card draws its facts.
   *
   * It asks nothing: the panel read every song once (OriginFilter, readOwnDownloads). MusicPart
   * places it only while the music switch is on, as the second row of its song's card
   * (SavedSongRow), which gives it the room before it through `--song-credits-indent` and how a press
   * on it opens the song (`onPress`).
   */
  import type { Component, Snippet } from 'svelte';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconCircleArrowUp from '~icons/fa6-solid/circle-arrow-up';
  import IconPen from '~icons/fa6-solid/pen';
  import IconUser from '~icons/fa6-solid/user';
  import { inkScale, type Ink } from '../../utility/inkFit';
  import { creditsOf, newerVersionOf } from '$lib/music/library/ownDownloads.svelte';
  import { downloadingNewer, downloadNewerVersion } from '$lib/music/library/newerVersion.svelte';
  import { creditsLine, shownName, type EditedBy } from '$lib/music/songCredits';
  import { t } from '$i18n/binding.svelte';

  let {
    id,
    onPress,
    details,
  }: {
    id: string | null;
    /** What a press on the pills that only say something, or between them, does: the row's open. */
    onPress?: (event: MouseEvent) => void;
    /** The row's own pills, after the credits, each drawn with `song-credits-pill`. */
    details?: Snippet;
  } = $props();

  /** What each glyph draws, measured (inkFit.ts), so that the line's glyphs read as one size. */
  const INK = {
    library: [1.125, 0.86],
    published: [0.875, 1],
    edited: [1, 1],
    newer: [1, 1],
  } as const satisfies Record<string, Ink>;
  const ICONS: Record<'library' | 'published' | 'edited', Component> = {
    library: IconBookOpen,
    published: IconUser,
    edited: IconPen,
  };
  const sizedBy = (ink: Ink) =>
    `height:calc(var(--song-credits-side) * ${inkScale(ink).toFixed(3)});width:auto`;

  const credits = $derived(creditsOf(id));
  const newer = $derived(credits.from === null ? null : newerVersionOf(id));

  /** The words in the pill after a Download's author: who changed it since it was downloaded. */
  function editedText(edited: EditedBy | null): string | null {
    if (edited === null) return null;
    if (edited.kind === 'you') return t('library_song:edited_by_you');
    if (edited.kind === 'unknown') return t('library_song:edited');
    const name = shownName(edited);
    return name === null
      ? t('library_song:edited_by_someone_else')
      : t('library_song:edited_by', { name });
  }

  const line = $derived.by(() => {
    const { from, edited } = credits;
    const kind = creditsLine(credits);
    if (kind === 'published')
      return {
        icon: 'published',
        text: t('library_song:published_by_you'),
        pill: editedText(edited),
      } as const;
    if (kind === 'library' && from !== null) {
      const author = from.author === null ? null : shownName(from.author);
      return {
        icon: 'library',
        text:
          author === null
            ? t('library_song:from_library')
            : t('library_song:by_author', { name: author }),
        pill: editedText(edited),
      } as const;
    }
    if (kind === 'edited' && edited?.kind === 'you')
      return { icon: 'edited', text: t('library_song:edited_by_you'), pill: null } as const;
    if (kind === 'edited' && edited?.kind === 'other') {
      const name = shownName(edited);
      return {
        icon: 'edited',
        text:
          name === null
            ? t('library_song:last_edited_by_someone_else')
            : t('library_song:last_edited_by', { name }),
        pill: null,
      } as const;
    }
    return null;
  });
</script>

{#if line !== null || details}
  <!-- No control of its own: a press anywhere but on its button does what one on the song's name
       does, and the name's button is how the keyboard and a screen reader reach the same. -->
  <div
    role="presentation"
    class={['song-credits', onPress && 'song-credits-pressable']}
    data-song-credits={id}
    data-credits-kind={line?.icon}
    onclick={onPress}
  >
    {#if line !== null}
      {@const Icon = ICONS[line.icon]}
      <span class="song-credits-pill song-credits-source">
        <span class="song-credits-glyph">
          <Icon style={sizedBy(INK[line.icon])} aria-hidden="true" />
        </span>
        <span class="song-credits-text">{line.text}</span>
      </span>
    {/if}
    {#if line !== null && line.pill !== null}
      <span class="song-credits-pill song-credits-edited" data-edited={credits.edited?.kind}>
        <span class="song-credits-glyph">
          <IconPen style={sizedBy(INK.edited)} aria-hidden="true" />
        </span>
        <span class="song-credits-text">{line.pill}</span>
      </span>
    {/if}
    {#if newer !== null}
      {@const publishedId = newer.id}
      <button
        type="button"
        class="song-credits-pill song-credits-newer"
        data-newer-version={id}
        disabled={downloadingNewer(publishedId)}
        onclick={(event) => {
          // Its own press: the song is not opened.
          event.stopPropagation();
          void downloadNewerVersion(publishedId);
        }}
      >
        <span class="song-credits-glyph">
          <IconCircleArrowUp style={sizedBy(INK.newer)} aria-hidden="true" />
        </span>
        <span class="song-credits-text">{t('library_song:download_new_version')}</span>
      </button>
    {/if}
    {@render details?.()}
  </div>
{/if}

<style>
  /* A row of pills, one for each thing the row says, wrapping to the next line where the card is
     narrow: the card's second row, as wide as all of it (its host lays it out on a line of its
     own). Every pill is drawn in the row's own colours, the row being what it inherits them from,
     so it reads on every row, the song open included (`.song-row-current`), in every theme.
     It is drawn as the Song Library card's strip of facts is (LibrarySongRow): a darker band
     under the bevel's dark line, out to the card's edges and its bottom corners. Its host says how
     far past its own content box that is, through its variables: `--song-credits-indent` (the
     start, negative to reach into the card's padding), `--song-credits-bleed` (the end and the
     bottom), `--song-credits-pad` (the room round the pills), `--song-credits-radius` (the card's
     corners) and `--song-credits-fill` (the band's colour, a step darker than the card's). */
  .song-credits {
    --song-credits-side: 0.9em;
    display: flex;
    /* All of the card's line, and what the indent and the bleed move its ends by: negative
       margins reach into the card's own padding, out to its edges. */
    flex: 1 0 calc(100% - var(--song-credits-indent, 0rem) + var(--song-credits-bleed, 0rem));
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    box-sizing: border-box;
    margin: 0 calc(-1 * var(--song-credits-bleed, 0rem)) calc(-1 * var(--song-credits-bleed, 0rem))
      var(--song-credits-indent, 0rem);
    padding: var(--song-credits-pad, 0rem);
    border-top: 1px solid var(--bevel-dark);
    border-radius: 0 0 var(--song-credits-radius, 0) var(--song-credits-radius, 0);
    background-color: var(
      --song-credits-fill,
      color-mix(in srgb, var(--inner-tile) 50%, transparent)
    );
    /* Its width is the row's to give, never asked of its words: a long name, kept on one line in
       its pill, would otherwise widen the folder past a phone's screen, rows and all. */
    contain: inline-size;
  }

  .song-credits-pressable {
    cursor: pointer;
  }

  /* One shape for every pill, the button included: 1.375rem tall with its 1px edge, slightly
     rounded corners, an icon before the words, small regular text, so that six rows of them stay
     quiet beside the names. One that only says something is a faint fill of the row's text colour
     with an edge a step stronger; its words a little quieter than the name. Global, so that the
     host's own pills (`details`) take the same shape. */
  .song-credits :global(.song-credits-pill) {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    height: 1.375rem;
    /* A host's pill (`details`) says its own room and colour through these. */
    padding: var(--song-credits-pill-pad, 0 0.5rem 0 0.375rem);
    border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    border-radius: 0.3rem;
    background-color: color-mix(in srgb, currentColor 5%, transparent);
    color: var(--song-credits-pill-color, color-mix(in srgb, currentColor 85%, transparent));
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 400;
    line-height: 1;
  }

  /* As wide as the widest glyph (the book), so that the words start in line from row to row. */
  .song-credits-glyph {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: calc(var(--song-credits-side) * 1.15);
  }

  /* A glyph whose ink fills its drawing to the edge (the arrow's circle) is drawn at a fraction
     of a pixel: its edge's last, partly covered pixels fall outside the drawing's box, which would
     cut them off. */
  .song-credits-glyph :global(svg) {
    overflow: visible;
  }

  /* Cut with an ellipsis inside its pill, as the name is, rather than pushing the row's buttons
     out. */
  .song-credits-text {
    min-width: 0;
    /* Tall enough for the letters' tails (g, y), which the clip would cut at the pill's own line
       height of 1. */
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The words of a pill that only says something, muted as the Song Library row's facts under
     its title are (`--text-quiet`), its glyph, edge and fill as they were (user, 2026-12-11). */
  .song-credits-pill:not(.song-credits-newer) .song-credits-text {
    color: var(--text-quiet);
  }

  /* The one pill that does something: the same shape, told apart as the row's own buttons are, by
     an outline of the row's text colour and no fill, its words in that colour and a step bolder.
     Its press is its own, never the row's open, and reaches over 2rem of height. */
  .song-credits-newer {
    position: relative;
    border-color: color-mix(in srgb, currentColor 45%, transparent);
    background-color: transparent;
    color: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .song-credits-newer::before {
    content: '';
    position: absolute;
    inset: -0.3125rem 0;
  }

  .song-credits-newer:disabled {
    cursor: default;
    opacity: 0.55;
  }

  .song-credits-newer:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-credits-newer:not(:disabled):hover {
      border-color: currentColor;
      background-color: color-mix(in srgb, currentColor 12%, transparent);
    }
  }
</style>
