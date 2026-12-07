<script lang="ts">
  /**
   * VECTOR HOME-CARD ART FOR THE PLAYER: a crisp miniature of the Player page drawn directly in
   * SVG with the App's live theme variables (and the theme's background image behind it when set).
   * Driven by `$game` so it renders each game's real key grid, frame, glyphs, and labels.
   */
  import { game } from '$game';
  import GenshinNoteBorder from '$cmp/GenshinNoteBorder.svelte';
  import SvgNote from '$cmp/SvgNote.svelte';
  import type { NoteImage } from '$lib/games/types';

  let {
    backgroundImage = '',
  }: {
    /** The theme's background image for the Player (`backgroundImageMain`), or '' for none. */
    backgroundImage?: string;
  } = $props();

  type KeyRole = 'normal' | 'main' | 'other' | 'next';

  const hasNoteFrame = game.features.hasNoteFrame;
  const defaultInstrument = game.instruments.data[game.instruments.list[0]];
  const shape = game.shapes[defaultInstrument.shape];
  const cols = shape.columns;
  const notes = defaultInstrument.notes;

  // Showcase practice states matching a live two-hand practice chord + upcoming next-note rings.
  // Keep at least one active key in the top row so the highlight sits above the card's bottom fade.
  const roles: Readonly<Record<number, KeyRole>> = hasNoteFrame
    ? { 1: 'next', 4: 'other', 5: 'main', 11: 'other', 12: 'main', 18: 'other', 19: 'next' }
    : { 4: 'other', 6: 'other', 8: 'other', 11: 'next', 12: 'main' };

  // Keyboard geometry inside the 1440x610 viewport (rows 290..900 of a 1440x900 desktop screen).
  const keySize = hasNoteFrame ? 86 : 88;
  const keyGap = hasNoteFrame ? 14 : 12;
  const gridWidth = cols * keySize + (cols - 1) * keyGap;
  const gridX = (1440 - gridWidth) / 2;
  const gridY = hasNoteFrame ? 286 : 284;

  const keys = notes.map((note, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const role: KeyRole = roles[index] ?? 'normal';
    const label = hasNoteFrame ? (shape.labels.keyboard[index] ?? note.baseNote) : note.baseNote;
    return {
      index,
      x: gridX + col * (keySize + keyGap),
      y: gridY + row * (keySize + keyGap),
      icon: (note.icon ?? game.notes.defaultIcon) as NoteImage,
      label,
      role,
    };
  });

  function keyFill(role: KeyRole): string {
    if (role === 'main') return 'var(--layer-main-to-click)';
    if (role === 'other') return 'var(--layer-other-to-click)';
    return 'var(--note-background)';
  }

  function keyStroke(role: KeyRole): string {
    if (role === 'main') return 'var(--layer-main-to-click-border)';
    if (role === 'other') return 'var(--layer-other-to-click-border)';
    if (role === 'next') return 'var(--next-ring)';
    return 'var(--note-border-fill)';
  }

  function glyphColor(role: KeyRole): string {
    return role === 'main' || role === 'other' ? '#ffffff' : 'var(--icon-color)';
  }

  function labelColor(role: KeyRole): string {
    return role === 'main' || role === 'other' ? '#ffffff' : 'var(--note-background-text)';
  }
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

      <!-- Bottom rail icons (Help, Sheets, Songs, Settings, Home) -->
      <g fill="var(--icon-color)">
        <!-- Help (?) -->
        <text
          x="32"
          y="379"
          text-anchor="middle"
          font-size="25"
          font-weight="700"
          font-family="var(--font-controls, sans-serif)">?</text
        >
        <!-- Sheets (lines + note) -->
        <rect x="20" y="416" width="17" height="3" rx="1.5" />
        <rect x="20" y="423" width="17" height="3" rx="1.5" />
        <rect x="20" y="430" width="11" height="3" rx="1.5" />
        <circle cx="40" cy="432" r="3.2" />
        <rect x="41.5" y="420" width="2.2" height="12" />
        <!-- Songs (beamed eighth notes) -->
        <circle cx="24" cy="481" r="4.2" />
        <circle cx="38" cy="478" r="4.2" />
        <rect x="27" y="463" width="2.6" height="18" />
        <rect x="41" y="460" width="2.6" height="18" />
        <polygon points="27,463 43.6,460 43.6,465 27,468" />
        <!-- Settings (gear) -->
        <g transform="translate(32, 524)">
          <circle r="7.5" fill="none" stroke="var(--icon-color)" stroke-width="4" />
          {#each [0, 45, 90, 135] as deg (deg)}
            <rect x="-2.2" y="-12" width="4.4" height="24" rx="1.5" transform={`rotate(${deg})`} />
          {/each}
          <circle r="4.2" fill="var(--primary)" />
        </g>
        <!-- Home button box + house -->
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

      <!-- Right practice slider and controls -->
      <g>
        <!-- Eye button -->
        <rect x="1313" y="4" width="42" height="34" rx="6" fill="var(--primary)" />
        <path
          d="M1324 21 C1327.5 15.5 1340.5 15.5 1344 21 C1340.5 26.5 1327.5 26.5 1324 21 Z"
          fill="var(--primary-text)"
        />
        <circle cx="1334" cy="21" r="3" fill="var(--primary)" />
        <!-- Stop button -->
        <rect x="1361" y="4" width="63" height="34" rx="6" fill="var(--primary)" />
        <rect x="1386" y="15" width="12" height="12" rx="1.5" fill="var(--primary-text)" />

        <!-- Vertical progress slider track + accent fill -->
        <rect x="1362" y="54" width="16" height="338" rx="8" fill="var(--primary)" />
        <rect x="1362" y="216" width="16" height="176" rx="8" fill="var(--accent)" />
        <!-- Loop / current position markers -->
        <polygon points="1346,44 1360,52 1346,60" fill="var(--accent)" />
        <polygon points="1346,208 1360,216 1346,224" fill="var(--accent)" />

        <!-- Reset button -->
        <rect x="1354" y="402" width="32" height="30" rx="6" fill="var(--primary)" />
        <path
          d="M1370 411 A6 6 0 1 1 1364.5 419.5"
          fill="none"
          stroke="var(--primary-text)"
          stroke-width="2.2"
          stroke-linecap="round"
        />
        <polygon points="1368,408 1374,411 1369,415" fill="var(--primary-text)" />

        <!-- Metronome button (bottom-right) -->
        <rect x="1392" y="556" width="34" height="36" rx="6" fill="var(--primary)" />
        <polygon points="1409,563 1417,584 1401,584" fill="var(--primary-text)" />
        <line
          x1="1409"
          y1="581"
          x2="1416"
          y2="567"
          stroke="var(--primary)"
          stroke-width="2"
          stroke-linecap="round"
        />
      </g>

      <!-- Keyboard -->
      <g>
        {#each keys as k (k.index)}
          {@const bg = keyFill(k.role)}
          {@const gColor = glyphColor(k.role)}
          {@const lColor = labelColor(k.role)}
          {#if hasNoteFrame}
            <!-- Framed circular key (Genshin) -->
            <circle cx={k.x + keySize / 2} cy={k.y + keySize / 2} r={keySize * 0.455} fill={bg} />
            <svg x={k.x} y={k.y} width={keySize} height={keySize}>
              <GenshinNoteBorder class="genshin-border" fill={keyStroke(k.role)} />
            </svg>
            <svg
              x={k.x + keySize * 0.14}
              y={k.y + keySize * 0.06}
              width={keySize * 0.72}
              height={keySize * 0.72}
            >
              <SvgNote name={k.icon} color={gColor} background={bg} />
            </svg>
            <text
              x={k.x + keySize / 2}
              y={k.y + keySize - 13}
              text-anchor="middle"
              fill={lColor}
              font-size="13"
              font-weight="700"
              font-family="var(--font-controls, sans-serif)"
            >
              {k.label}
            </text>
          {:else}
            <!-- Rounded-square key (Sky) -->
            <rect
              x={k.x}
              y={k.y}
              width={keySize}
              height={keySize}
              rx="16"
              fill={bg}
              stroke={k.role === 'main' || k.role === 'other' ? keyStroke(k.role) : 'none'}
              stroke-width={k.role === 'main' || k.role === 'other' ? 3 : 0}
            />
            {#if k.role === 'next'}
              <rect
                x={k.x + 7}
                y={k.y + 7}
                width={keySize - 14}
                height={keySize - 14}
                rx="11"
                fill="none"
                stroke="var(--next-ring)"
                stroke-width="4.5"
              />
            {/if}
            <svg
              x={k.x + keySize * 0.12}
              y={k.y + keySize * 0.12}
              width={keySize * 0.76}
              height={keySize * 0.76}
            >
              <SvgNote name={k.icon} color={gColor} background={bg} />
            </svg>
            <text
              x={k.x + keySize / 2}
              y={k.y + keySize / 2 + 6}
              text-anchor="middle"
              fill={lColor}
              font-size="17"
              font-weight="700"
              font-family="var(--font-controls, sans-serif)"
            >
              {k.label}
            </text>
          {/if}
        {/each}
      </g>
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

  /* Anchored to the bottom and sized to cover, matching the 1440x610 bottom crop of a 1440x900 screen. */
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
