<script lang="ts">
  /**
   * VECTOR HOME-CARD ART FOR THE SONG LIBRARY: a row of small song pictures drawn in SVG with the
   * App's live theme variables, three kinds taking turns so the row reads as many songs:
   * - the library's song card in small, laid out as SongCard lays it: the round Listen button, a
   *   title and an author, Download in the corner, and under them the darker strip of facts (the
   *   Reviews' star, the Downloads, the Complexity's diamonds);
   * - a record sleeve, its record sliding out to the right, the title and author under it;
   * - a listen card: title and author, the Listen button and a waveform played up to some point.
   * It fills the card's height and is anchored to its right edge, the pictures past the left edge
   * cut off; how faint it is and how it fades out under the text is the host's (HomeContent's
   * `.library-home-art`).
   */
  const CARDS = 9;
  const CARD_W = 92;
  const CARD_H = 70;
  const GAP = 12;
  const PAD_Y = 11;
  const VIEW_W = CARDS * (CARD_W + GAP) + GAP;
  const VIEW_H = CARD_H + PAD_Y * 2;
  const KINDS = ['library', 'sleeve', 'listen'] as const;
  /** Where the facts strip starts, and its corners: the card's own at the bottom. */
  const STRIP_Y = 44;
  const STRIP = `M1 ${STRIP_Y}h${CARD_W - 2}v${CARD_H - STRIP_Y - 7}a6 6 0 0 1-6 6H7a6 6 0 0 1-6-6z`;
  const DIAMONDS = [0, 1, 2, 3];
  const WAVE_BARS = 14;

  /** The same picture every visit: a small seeded generator, not Math.random. */
  function seeded(seed: number) {
    let s = seed;
    return () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
  }

  const random = seeded(11);
  const cards = Array.from({ length: CARDS }, (_, i) => {
    const played = 0.3 + random() * 0.5;
    const phase = random() * 2;
    return {
      i,
      kind: KINDS[i % KINDS.length],
      x: GAP + i * (CARD_W + GAP),
      title: 30 + random() * 25,
      author: 18 + random() * 12,
      complexity: 1 + Math.floor(random() * 3),
      /** The sleeve's record: how far out it has slid, and which of the three covers. */
      recordX: 56 + random() * 10,
      cover: Math.floor(random() * 3),
      wave: Array.from({ length: WAVE_BARS }, (_, b) => ({
        b,
        x: 30 + b * 4.2,
        height: 4 + Math.abs(Math.sin(b * 1.3 + phase)) * 16,
        played: b / WAVE_BARS < played,
      })),
    };
  });

  /** Download's arrow into its line, its top at (x, y). */
  const arrow = (x: number, y: number) => `M${x} ${y}v8m-3.5 -3.5 3.5 3.5 3.5 -3.5`;
  /** Listen's play triangle in a circle of radius r at (cx, cy). */
  const playMark = (cx: number, cy: number, r: number) =>
    `M${cx - r * 0.3} ${cy - r * 0.45}l${r * 0.8} ${r * 0.45} ${-r * 0.8} ${r * 0.45}z`;
</script>

{#snippet card(x: number, y: number)}
  <rect
    {x}
    {y}
    width={CARD_W}
    height={CARD_H}
    rx="7"
    fill="var(--primary)"
    stroke="var(--secondary)"
    stroke-opacity="0.5"
    stroke-width="1.2"
  />
{/snippet}

{#snippet line(x: number, y: number, width: number, height: number, opacity: number)}
  <rect
    {x}
    {y}
    {width}
    {height}
    rx={height / 2}
    fill="var(--primary-text)"
    fill-opacity={opacity}
  />
{/snippet}

{#snippet downloadArrow(x: number, y: number)}
  <path
    d={arrow(x, y)}
    fill="none"
    stroke="var(--accent)"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
{/snippet}

<div class="card-art" aria-hidden="true">
  <svg
    class="card-art-svg"
    viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
    style:aspect-ratio={`${VIEW_W} / ${VIEW_H}`}
    xmlns="http://www.w3.org/2000/svg"
  >
    {#each cards as c (c.i)}
      <g transform={`translate(${c.x} ${PAD_Y})`}>
        {#if c.kind === 'library'}
          {@render card(0, 0)}
          <!-- Listen -->
          <circle cx="15" cy="17" r="9" fill="var(--accent)" />
          <path d={playMark(15, 17, 9)} fill="var(--accent-text)" />
          <!-- Title, author, Download -->
          {@render line(29, 11, c.title, 5, 1)}
          {@render line(29, 20, c.author, 3.5, 0.5)}
          {@render downloadArrow(CARD_W - 11, 10)}
          <!-- The facts strip: the Reviews' star, the Downloads, the Complexity -->
          <path d={STRIP} fill="var(--inner-tile)" fill-opacity="0.5" />
          <path
            d="M10 51.5l1.6 3.2 3.5.5-2.5 2.4.6 3.5-3.2-1.7-3.1 1.7.6-3.5-2.5-2.4 3.5-.5z"
            fill="var(--accent)"
          />
          {@render line(18, 55, 10, 3, 0.6)}
          {@render downloadArrow(36, 52)}
          {@render line(42, 55, 10, 3, 0.6)}
          {#each DIAMONDS as d (d)}
            <rect
              x={61.75 + d * 7}
              y="54.75"
              width="4.5"
              height="4.5"
              rx="1"
              transform={`rotate(45 ${64 + d * 7} 57)`}
              fill={d < c.complexity ? 'var(--accent)' : 'var(--primary-text)'}
              fill-opacity={d < c.complexity ? 1 : 0.25}
            />
          {/each}
        {:else if c.kind === 'sleeve'}
          <!-- The record, behind the sleeve -->
          <circle
            cx={c.recordX}
            cy="28"
            r="25"
            fill="var(--inner-tile)"
            stroke="var(--secondary)"
            stroke-opacity="0.5"
          />
          <circle
            cx={c.recordX}
            cy="28"
            r="17"
            fill="none"
            stroke="var(--primary-text)"
            stroke-opacity="0.15"
          />
          <circle cx={c.recordX} cy="28" r="7" fill="var(--accent)" />
          <circle cx={c.recordX} cy="28" r="1.6" fill="var(--inner-tile)" />
          <!-- The sleeve and its cover -->
          <rect
            x="4"
            y="3"
            width="50"
            height="50"
            rx="5"
            fill="var(--primary)"
            stroke="var(--secondary)"
            stroke-opacity="0.5"
            stroke-width="1.2"
          />
          {#if c.cover === 0}
            <circle cx="22" cy="22" r="8" fill="var(--accent)" fill-opacity="0.85" />
            <path
              d="M5 46l13-14 10 9 10-12 15 17v2a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"
              fill="var(--primary-text)"
              fill-opacity="0.25"
            />
          {:else if c.cover === 1}
            <path d="M16 38V16l22-4v22" fill="none" stroke="var(--accent)" stroke-width="2.4" />
            <circle cx="13" cy="38" r="4" fill="var(--accent)" />
            <circle cx="35" cy="34" r="4" fill="var(--accent)" />
          {:else}
            <rect
              x="20"
              y="19"
              width="18"
              height="18"
              rx="1"
              transform="rotate(45 29 28)"
              fill="var(--accent)"
            />
            <rect
              x="24.5"
              y="23.5"
              width="9"
              height="9"
              rx="1"
              transform="rotate(45 29 28)"
              fill="var(--primary)"
            />
          {/if}
          <!-- Title, author -->
          {@render line(5, 58, c.title, 5, 1)}
          {@render line(5, 66, c.author, 3.5, 0.5)}
        {:else}
          {@render card(0, 0)}
          <!-- Title, author -->
          {@render line(8, 9, c.title + 10, 5, 1)}
          {@render line(8, 18, c.author, 3.5, 0.5)}
          <!-- Listen and the waveform, played up to some point -->
          <circle cx="16" cy="46" r="9" fill="var(--accent)" />
          <path d={playMark(16, 46, 9)} fill="var(--accent-text)" />
          {#each c.wave as bar (bar.b)}
            <rect
              x={bar.x}
              y={46 - bar.height / 2}
              width="2.6"
              height={bar.height}
              rx="1.3"
              fill={bar.played ? 'var(--accent)' : 'var(--primary-text)'}
              fill-opacity={bar.played ? 1 : 0.3}
            />
          {/each}
        {/if}
      </g>
    {/each}
  </svg>
</div>

<style>
  .card-art {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
  }

  /* As tall as the card, as wide as that makes it, from the right edge; the left is cut off. */
  .card-art-svg {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    display: block;
  }
</style>
