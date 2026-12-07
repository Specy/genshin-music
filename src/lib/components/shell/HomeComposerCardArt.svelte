<script lang="ts">
  /**
   * VECTOR HOME-CARD ART FOR THE COMPOSER: a crisp miniature of the Pro View Composer drawn
   * directly in SVG with the App's live theme variables and `composerGridPalette`, so beat columns,
   * column/bar grooves, inert-row hatches, notes, layers, and background images all match every
   * theme (including near-black, light, and custom themes).
   */
  import { game } from '$game';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { composerGridPalette } from '$cmp/pages/Composer/composerGridPalette';

  let {
    backgroundImage = '',
  }: {
    /** The theme's background image for the Composer (`backgroundImageComposer`), or '' for none. */
    backgroundImage?: string;
  } = $props();

  const uid = $props.id();
  const isFramed = game.features.hasNoteFrame;

  // Live PixiJS grid palette derived from the active theme's primary colour.
  const palette = $derived.by(() => {
    const primary = ThemeProvider.get('primary');
    const grid = composerGridPalette(primary);
    const stripBg = ThemeProvider.layer('primary', 0.12);
    return {
      light: grid.light.hex(),
      dark: grid.dark.hex(),
      lineLight: grid.line(grid.light, false).hex(),
      lineDark: grid.line(grid.dark, false).hex(),
      barLight: grid.line(grid.light, true).hex(),
      barDark: grid.line(grid.dark, true).hex(),
      hatchLight: grid.inertRow(grid.light).hex(),
      hatchDark: grid.inertRow(grid.dark).hex(),
      stripBg: stripBg.hex(),
      stripInert: grid.inertRow(stripBg).hex(),
      stripEdge: grid.line(stripBg).hex(),
      canvasOpacity: Math.max(primary.alpha(), 0.8),
    };
  });

  // Canvas & grid geometry inside viewBox 0 0 1440 610 (rows 290..900 of a 1440x900 desktop screen).
  const canvasX = 172;
  const canvasY = 0;
  const canvasW = 1200;
  const canvasH = 556;
  const stripW = 28;
  const gridX = canvasX + stripW;
  const gridW = canvasW - stripW - 8;
  const colCount = 34;
  const colW = gridW / colCount;
  const beatIndices = Array.from({ length: Math.ceil(colCount / 4) }, (_, i) => i);
  const colIndices = Array.from({ length: colCount }, (_, i) => i);
  const rowCount = 16;
  const rowH = (canvasH - 8) / rowCount;

  const pitchRows: ReadonlyArray<{ label: string; inert?: boolean }> = isFramed
    ? [
        { label: 'Q' },
        { label: 'J' },
        { label: 'C5', inert: true },
        { label: 'H' },
        { label: 'A#4', inert: true },
        { label: 'G' },
        { label: 'G#4', inert: true },
        { label: 'F' },
        { label: 'D' },
        { label: 'F4', inert: true },
        { label: 'S' },
        { label: 'D#4', inert: true },
        { label: 'A' },
        { label: 'M' },
        { label: 'C4', inert: true },
        { label: 'N' },
      ]
    : [
        { label: 'G' },
        { label: 'F#' },
        { label: 'F5', inert: true },
        { label: 'E' },
        { label: 'D#5', inert: true },
        { label: 'D' },
        { label: 'C#' },
        { label: 'C5', inert: true },
        { label: 'B' },
        { label: 'A#4', inert: true },
        { label: 'A' },
        { label: 'G#4', inert: true },
        { label: 'G' },
        { label: 'F#' },
        { label: 'F4', inert: true },
        { label: 'E' },
      ];

  // Flowing arpeggio wave for the main layer (col, row) — concentrated in the visible top & middle.
  const mainNotes: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [2, 5],
    [4, 10],
    [6, 5],
    [7, 3],
    [8, 1],
    [10, 5],
    [12, 8],
    [14, 13],
    [16, 13],
    [18, 8],
    [20, 5],
    [22, 1],
    [24, 1],
    [26, 5],
    [27, 8],
    [28, 10],
    [30, 13],
    [32, 8],
    [33, 1],
  ];

  // Secondary visible-layer notes: [col, row, style ('dot' | 'box' | 'line'), spanCols]
  const secondaryNotes: ReadonlyArray<readonly [number, number, 'dot' | 'box' | 'line', number]> = [
    [1, 0, 'line', 4],
    [2, 8, 'dot', 1],
    [5, 5, 'dot', 1],
    [8, 5, 'dot', 4],
    [10, 6, 'line', 3],
    [11, 10, 'dot', 1],
    [14, 5, 'line', 1],
    [17, 8, 'dot', 4],
    [18, 3, 'line', 3],
    [20, 6, 'dot', 1],
    [23, 5, 'dot', 1],
    [26, 0, 'line', 3],
    [29, 10, 'dot', 1],
    [32, 8, 'box', 1],
  ];

  const layerItems: ReadonlyArray<{
    name: string;
    selected?: boolean;
    icon?: 'dot' | 'box' | 'line';
  }> = isFramed
    ? [
        { name: 'Melody 1', icon: 'box' },
        { name: 'Melody 2', icon: 'dot' },
        { name: 'Melody 3', icon: 'line' },
        { name: 'Melody 4', icon: 'box' },
        { name: 'Melody 5', selected: true },
        { name: 'Melody 6', icon: 'box' },
        { name: 'Leaping Spir...', icon: 'dot' },
        { name: 'Lyre', icon: 'line' },
      ]
    : [
        { name: 'Melody 1', icon: 'dot' },
        { name: 'Melody 2', icon: 'line' },
        { name: 'Melody 3', icon: 'box' },
        { name: 'Melody 4', icon: 'dot' },
        { name: 'Melody 5', selected: true },
        { name: 'Melody 6', icon: 'box' },
        { name: 'Grand Piano', icon: 'dot' },
        { name: 'Piano', icon: 'line' },
      ];

  const layerRows = $derived.by(() => {
    let y = 4;
    return layerItems.map((item) => {
      const h = item.selected ? 112 : 48;
      const entry = { ...item, y, h };
      y += h + 2;
      return entry;
    });
  });

  const tempoChangers = game.composer.tempoChangers;
  const playheadCol = 8;
  const playheadX = gridX + playheadCol * colW;
</script>

<div class="card-art" aria-hidden="true">
  <div class="card-art-stage">
    {#if backgroundImage}
      <div
        class="card-art-image"
        style:background-image={`url(${JSON.stringify(backgroundImage)})`}
      ></div>
    {/if}
    <svg
      class="card-art-svg"
      viewBox="0 0 1440 610"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <clipPath id={`${uid}-canvas`}>
          <rect x={canvasX} y={canvasY} width={canvasW} height={canvasH} rx="6" />
        </clipPath>
        <pattern
          id={`${uid}-hatch-light`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="7" stroke={palette.hatchLight} stroke-width="1.6" />
        </pattern>
        <pattern
          id={`${uid}-hatch-dark`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="7" stroke={palette.hatchDark} stroke-width="1.6" />
        </pattern>
      </defs>

      {#if !backgroundImage}
        <rect width="1440" height="610" fill="var(--html-background)" />
      {/if}

      <!-- Left menu rail -->
      <rect x="0" y="0" width="63" height="610" fill="var(--primary)" fill-opacity="0.9" />
      <line
        x1="63.5"
        y1="0"
        x2="63.5"
        y2="610"
        stroke="var(--secondary)"
        stroke-opacity="0.48"
        stroke-width="1.5"
      />
      <g fill="var(--icon-color)">
        <!-- Save floppy -->
        <rect x="21" y="413" width="22" height="22" rx="3" />
        <rect x="25" y="413" width="11" height="8" fill="var(--primary)" />
        <rect x="25" y="426" width="14" height="9" rx="1" fill="var(--primary)" />
        <!-- Songs -->
        <circle cx="24" cy="481" r="4.2" />
        <circle cx="38" cy="478" r="4.2" />
        <rect x="27" y="463" width="2.6" height="18" />
        <rect x="41" y="460" width="2.6" height="18" />
        <polygon points="27,463 43.6,460 43.6,465 27,468" />
        <!-- Settings gear -->
        <g transform="translate(32, 524)">
          <circle r="7.5" fill="none" stroke="var(--icon-color)" stroke-width="4" />
          {#each [0, 45, 90, 135] as deg (deg)}
            <rect x="-2.2" y="-12" width="4.4" height="24" rx="1.5" transform={`rotate(${deg})`} />
          {/each}
          <circle r="4.2" fill="var(--primary)" />
        </g>
        <!-- Home box -->
        <rect
          x="12"
          y="554"
          width="40"
          height="40"
          rx="8"
          fill="var(--primary-darken-10)"
          stroke="var(--secondary)"
          stroke-opacity="0.55"
          stroke-width="1.5"
        />
        <path d="M32 564 L44 574.5 H40.5 V584 H35 V577.5 H29 V584 H23.5 V574.5 H20 Z" />
      </g>

      <!-- Layer list panel -->
      <g>
        <rect x="68" y="0" width="99" height="556" rx="8" fill="var(--primary-darken-10)" />
        {#each layerRows as row (row.name)}
          {#if row.selected}
            <rect
              x="71"
              y={row.y}
              width="93"
              height={row.h}
              rx="5"
              fill="var(--composer-main-layer)"
            />
            <text
              x="117.5"
              y={row.y + 34}
              text-anchor="middle"
              fill="var(--composer-main-layer-text)"
              font-size="14"
              font-weight="700"
              font-family="var(--font-controls, sans-serif)"
            >
              {row.name}
            </text>
            <!-- Gear & Eye buttons -->
            <rect x="76" y={row.y + 52} width="40" height="24" rx="4" fill="var(--secondary)" />
            <circle cx="96" cy={row.y + 64} r="5" fill="var(--secondary-text)" />
            <rect x="119" y={row.y + 52} width="40" height="24" rx="4" fill="var(--secondary)" />
            <ellipse cx="139" cy={row.y + 64} rx="7" ry="4.5" fill="var(--secondary-text)" />
            <!-- Solo button -->
            <rect x="76" y={row.y + 80} width="83" height="24" rx="4" fill="var(--secondary)" />
            <text
              x="117.5"
              y={row.y + 96}
              text-anchor="middle"
              fill="var(--secondary-text)"
              font-size="12"
              font-weight="700"
              font-family="var(--font-controls, sans-serif)"
            >
              Solo
            </text>
          {:else}
            <text
              x="117.5"
              y={row.y + 29}
              text-anchor="middle"
              fill="var(--primary-text)"
              font-size="13"
              font-weight="600"
              font-family="var(--font-controls, sans-serif)"
            >
              {row.name}
            </text>
            {#if row.icon === 'dot'}
              <circle cx="158" cy={row.y + 10} r="3.5" fill="var(--primary-text)" opacity="0.7" />
            {:else if row.icon === 'box'}
              <rect
                x="154.5"
                y={row.y + 6.5}
                width="7"
                height="7"
                rx="1.2"
                fill="none"
                stroke="var(--primary-text)"
                stroke-width="1.6"
                opacity="0.7"
              />
            {:else if row.icon === 'line'}
              <line
                x1="154"
                y1={row.y + 10}
                x2="162"
                y2={row.y + 10}
                stroke="var(--primary-text)"
                stroke-width="2"
                opacity="0.7"
              />
            {/if}
          {/if}
          <line
            x1="71"
            y1={row.y + row.h + 1}
            x2="164"
            y2={row.y + row.h + 1}
            stroke="var(--secondary)"
            stroke-width="1.5"
          />
        {/each}
        <!-- Bottom '+' add-layer sign -->
        <g stroke="var(--icon-color)" stroke-width="2.5" stroke-linecap="round">
          <line x1="117.5" y1="523" x2="117.5" y2="537" />
          <line x1="110.5" y1="530" x2="124.5" y2="530" />
        </g>
      </g>

      <!-- Main Pro View piano roll canvas -->
      <g clip-path={`url(#${uid}-canvas)`} opacity={palette.canvasOpacity}>
        <!-- Base canvas fill -->
        <rect x={canvasX} y={canvasY} width={canvasW} height={canvasH} fill={palette.dark} />

        <!-- Alternating beat bands (4 columns per beat) -->
        {#each beatIndices as beatIdx (beatIdx)}
          {@const bx = gridX + beatIdx * 4 * colW}
          {@const bw = Math.min(4 * colW, gridX + gridW - bx)}
          {@const isLight = beatIdx % 2 === 1}
          <rect
            x={bx}
            y={canvasY}
            width={bw}
            height={canvasH}
            fill={isLight ? palette.light : palette.dark}
          />
        {/each}

        <!-- Inert chromatic row diagonal hatches -->
        {#each pitchRows as pr, rIdx (rIdx)}
          {#if pr.inert}
            {#each beatIndices as beatIdx (beatIdx)}
              {@const bx = gridX + beatIdx * 4 * colW}
              {@const bw = Math.min(4 * colW, gridX + gridW - bx)}
              {@const isLight = beatIdx % 2 === 1}
              <rect
                x={bx}
                y={canvasY + rIdx * rowH}
                width={bw}
                height={rowH}
                fill={`url(#${uid}-hatch-${isLight ? 'light' : 'dark'})`}
              />
            {/each}
          {/if}
        {/each}

        <!-- Column and bar lines -->
        {#each colIndices as cIdx (cIdx)}
          {@const lx = gridX + (cIdx + 1) * colW}
          {@const isBar = (cIdx + 1) % 4 === 0}
          {@const isLight = Math.floor(cIdx / 4) % 2 === 1}
          <line
            x1={lx}
            y1={canvasY}
            x2={lx}
            y2={canvasH}
            stroke={isBar
              ? isLight
                ? palette.barLight
                : palette.barDark
              : isLight
                ? palette.lineLight
                : palette.lineDark}
            stroke-width={isBar ? 1.8 : 1}
          />
        {/each}

        <!-- Pitch strip on left of canvas -->
        <rect x={canvasX} y={canvasY} width={stripW} height={canvasH} fill={palette.stripBg} />
        {#each pitchRows as pr, rIdx (rIdx)}
          {#if pr.inert}
            <rect
              x={canvasX}
              y={canvasY + rIdx * rowH}
              width={stripW}
              height={rowH}
              fill={palette.stripInert}
              opacity="0.35"
            />
          {/if}
          <text
            x={canvasX + stripW / 2}
            y={canvasY + rIdx * rowH + rowH * 0.65}
            text-anchor="middle"
            fill="var(--primary-text)"
            opacity={pr.inert ? 0.55 : 0.9}
            font-size={pr.inert ? 9.5 : 12}
            font-weight={pr.inert ? 500 : 700}
            font-family="var(--font-controls, sans-serif)"
          >
            {pr.label}
          </text>
        {/each}
        <line
          x1={gridX}
          y1={canvasY}
          x2={gridX}
          y2={canvasH}
          stroke={palette.stripEdge}
          stroke-width="1.2"
        />

        <!-- Bottom editable-zone boundary line -->
        <line
          x1={gridX}
          y1={canvasH - 6}
          x2={gridX + gridW}
          y2={canvasH - 6}
          stroke="var(--composer-main-layer)"
          stroke-width="1.6"
          opacity="0.85"
        />

        <!-- Secondary visible-layer notes and sustain tails -->
        {#each secondaryNotes as [c, r, kind, span], i (i)}
          {@const nx = gridX + c * colW + colW * 0.5}
          {@const ny = canvasY + r * rowH + rowH * 0.5}
          {#if span > 1}
            <rect
              x={nx}
              y={ny - 3.5}
              width={(span - 0.3) * colW}
              height="7"
              rx="3.5"
              fill="var(--composer-secondary-layer)"
              opacity="0.35"
            />
          {/if}
          {#if kind === 'dot'}
            <circle cx={nx} cy={ny} r="8.5" fill="var(--composer-secondary-layer)" />
          {:else if kind === 'box'}
            <rect
              x={nx - colW * 0.38}
              y={ny - rowH * 0.32}
              width={colW * 0.76}
              height={rowH * 0.64}
              rx="4"
              fill="none"
              stroke="var(--composer-secondary-layer)"
              stroke-width="3"
            />
          {:else}
            <rect
              x={nx - colW * 0.38}
              y={ny - 2.5}
              width={colW * 0.76}
              height="5"
              rx="2.5"
              fill="var(--composer-secondary-layer)"
            />
          {/if}
        {/each}

        <!-- Main-layer melody notes -->
        {#each mainNotes as [c, r], i (i)}
          <rect
            x={gridX + c * colW + 3}
            y={canvasY + r * rowH + 5}
            width={colW - 6}
            height={rowH - 10}
            rx="4.5"
            fill="var(--composer-main-layer)"
          />
        {/each}

        <!-- Playhead line -->
        <line
          x1={playheadX}
          y1={canvasY}
          x2={playheadX}
          y2={canvasH}
          stroke="var(--accent)"
          stroke-width="2.6"
        />
        <polygon
          points={`${playheadX},${canvasH - 11} ${playheadX + 5.5},${canvasH} ${playheadX - 5.5},${canvasH}`}
          fill="var(--accent)"
        />

        <!-- Canvas right scrollbar -->
        <rect
          x={canvasX + canvasW - 6}
          y="6"
          width="4.5"
          height="520"
          rx="2.2"
          fill="var(--primary-text)"
          opacity="0.45"
        />
      </g>

      <!-- Right tool column (+, wrench, lock) -->
      <g>
        <!-- + button -->
        <rect x="1378" y="0" width="58" height="82" rx="8" fill="var(--primary)" />
        <g stroke="var(--icon-color)" stroke-width="3" stroke-linecap="round">
          <line x1="1407" y1="22" x2="1407" y2="38" />
          <line x1="1399" y1="30" x2="1415" y2="30" />
        </g>
        <!-- Wrench / tools button -->
        <rect x="1378" y="88" width="58" height="122" rx="8" fill="var(--primary)" />
        <g stroke="var(--icon-color)" stroke-width="3" stroke-linecap="round">
          <line x1="1400" y1="142" x2="1414" y2="156" />
          <line x1="1414" y1="142" x2="1400" y2="156" />
        </g>
        <!-- View lock button (active mix of accent + primary) -->
        <rect
          x="1378"
          y="216"
          width="58"
          height="122"
          rx="8"
          fill="color-mix(in srgb, var(--accent) 50%, var(--primary))"
        />
        <rect x="1399" y="275" width="16" height="13" rx="2.5" fill="var(--icon-color)" />
        <path
          d="M1402.5 275 V270.5 A4.5 4.5 0 0 1 1411.5 270.5 V275"
          fill="none"
          stroke="var(--icon-color)"
          stroke-width="2.5"
        />
      </g>

      <!-- Tempo changers (bottom-right) -->
      <g>
        <text
          x="1407"
          y="446"
          text-anchor="middle"
          fill="var(--background-text)"
          font-size="13"
          font-weight="700"
          font-family="var(--font-controls, sans-serif)"
        >
          Tempo
        </text>
        {#each tempoChangers as tc, i (tc.id)}
          {@const ty = 454 + i * 38}
          <rect
            x="1382"
            y={ty}
            width="50"
            height="32"
            rx="4"
            fill={i === 0 ? 'var(--primary)' : `var(--tempo-changer-${tc.id})`}
            stroke={i === 0 ? 'var(--composer-accent)' : 'none'}
            stroke-width={i === 0 ? 3 : 0}
          />
          <text
            x="1407"
            y={ty + 21}
            text-anchor="middle"
            fill={i === 0 ? 'var(--primary-text)' : '#ffffff'}
            font-size="14"
            font-weight="700"
            font-family="var(--font-controls, sans-serif)"
          >
            {tc.text}
          </text>
        {/each}
      </g>

      <!-- Bottom song title + subtle keyboard peek -->
      <text
        x="76"
        y="591"
        fill="var(--background-text)"
        font-size="16"
        font-weight="700"
        font-family="var(--font-controls, sans-serif)"
      >
        Nature's Crescendo - Stardew Valley 0:18 / 1:00
      </text>
    </svg>
  </div>
</div>

<style>
  .card-art {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
    container-type: size;
  }

  .card-art-stage {
    position: absolute;
    bottom: 0;
    left: 50%;
    width: max(100cqw, 100cqh * (1440 / 610));
    aspect-ratio: 1440 / 610;
    transform: translateX(-50%);
  }

  .card-art-image {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(-290 / 610 * 100%);
    height: calc(900 / 610 * 100%);
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
  }

  .card-art-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
