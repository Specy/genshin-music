<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's Downloads for each of the days the service gives, the oldest first, as a
   * small chart of bars drawn in plain SVG with the theme's colours: one bar for each day, as tall
   * as its share of the most, on a baseline, with the most of one day written at the left of its
   * top. On the right of the line above it, beside the caller's `head`, a mark says the Downloads
   * of these days in all; a mouse pointing at a day says its date and its Downloads there instead,
   * and a tap or a click chooses a day, which stays chosen, brighter than the others, until the
   * next. A day is chosen as the press ends, by the main button or a finger that did not move: a
   * finger scrolling the page over the chart chooses nothing. The chart itself is hidden from
   * screen readers, which read the same in a table of the days instead: each day's date, and its
   * Downloads with and without a sign-in and in all. "Show as a table" shows that table to anyone,
   * which is also the keyboard's way to every day. With no Downloads in these days, one quiet line
   * says so, and which days, in place of an empty chart.
   */
  import type { Snippet } from 'svelte';
  import { barPath, barsOf, chartOf, dayWords } from '$lib/music/library/figures.svelte';
  import type { DayDownloads } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let { days, title, head }: { days: readonly DayDownloads[]; title: string; head?: Snippet } =
    $props();

  const id = $props.id();
  const HEIGHT = 48;
  const chart = $derived(chartOf(days));
  let width = $state(0);
  const bars = $derived(barsOf(chart.days, width, HEIGHT));
  /** How far a press may move and still choose a day, in CSS pixels. */
  const TAP_SLOP = 10;
  /** The day a mouse points at, apart from the day chosen, which a pointer leaving keeps. */
  let hovered = $state<number | null>(null);
  /** The day chosen, by its date: the same day stays chosen when the figures are read again. */
  let chosenDay = $state<string | null>(null);
  const chosen = $derived.by(() => {
    const at = chart.days.findIndex((one) => one.day === chosenDay);
    return at < 0 ? null : at;
  });
  const active = $derived(hovered !== null && hovered < chart.days.length ? hovered : chosen);
  /** Where the main button or a finger went down on the chart, until it is let go or cancelled. */
  let press: { readonly pointer: number; readonly x: number; readonly y: number } | null = null;
  let tableShown = $state(false);
  const numbers = $derived(new Intl.NumberFormat(language()));
  const first = $derived(chart.days.length > 0 ? dayWords(chart.days[0].day, language()) : '');
  const last = $derived(
    chart.days.length > 0 ? dayWords(chart.days[chart.days.length - 1].day, language()) : ''
  );
  /** What the mark above the chart can say: the Downloads of these days in all, then each day's. */
  const marks = $derived([
    {
      key: 'total',
      text: t('own_songs:days_downloads', {
        count: chart.total,
        number: numbers.format(chart.total),
      }),
    },
    ...chart.days.map((one) => ({
      key: one.day,
      text: t('own_songs:day_downloads', {
        day: dayWords(one.day, language()),
        count: one.total,
        number: numbers.format(one.total),
      }),
    })),
  ]);
  /** The total of the days, and the busiest of them: two sentences, each counted on its own. */
  const summary = $derived(
    chart.most === null
      ? chart.days.length === 0
        ? t('own_songs:no_downloads_these_days')
        : t('own_songs:no_downloads_from_to', { from: first, to: last })
      : `${t('own_songs:chart_total', { count: chart.total, number: numbers.format(chart.total) })} ${t(
          'own_songs:chart_most',
          {
            count: chart.most.total,
            number: numbers.format(chart.most.total),
            day: dayWords(chart.most.day, language()),
          }
        )}`
  );

  /** The day under the pointer of `event`, or null when the chart has no width or no day. */
  function dayAt(event: PointerEvent): number | null {
    const box =
      event.currentTarget instanceof Element ? event.currentTarget.getBoundingClientRect() : null;
    if (box === null || box.width <= 0 || chart.days.length === 0) return null;
    const at = Math.floor(((event.clientX - box.left) / box.width) * chart.days.length);
    return Math.min(chart.days.length - 1, Math.max(0, at));
  }
</script>

<div class="downloads-chart">
  {#if head !== undefined || chart.most !== null}
    <div class="downloads-chart-top">
      <div class="downloads-chart-head">
        {#if head !== undefined}{@render head()}{/if}
      </div>
      {#if chart.most !== null}
        <!-- Every text the mark can say, laid over each other at the right with one shown, as wide
             as what it says: the room keeps the width of the longest, so that nothing moves as a
             day is chosen. -->
        <div class="downloads-chart-line" aria-hidden="true">
          {#each marks as mark, index (mark.key)}
            <span
              class={[
                'downloads-chart-mark',
                { 'downloads-chart-mark-shown': index === (active === null ? 0 : active + 1) },
              ]}
            >
              {mark.text}
            </span>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
  {#if chart.most === null}
    <div class="downloads-chart-none">{summary}</div>
  {:else}
    <div class="downloads-chart-grid">
      <span class="downloads-chart-most" aria-hidden="true">{numbers.format(chart.most.total)}</span
      >
      <div class="downloads-chart-plot" bind:clientWidth={width} aria-hidden="true">
        <svg
          role="presentation"
          class={['downloads-chart-svg', { 'downloads-chart-svg-chosen': active !== null }]}
          width={Math.max(0, width)}
          height={HEIGHT}
          viewBox="0 0 {Math.max(1, width)} {HEIGHT}"
          onpointermove={(event) => {
            // Only a mouse points without touching; a finger's day is the one it taps.
            if (event.pointerType === 'mouse') hovered = dayAt(event);
          }}
          onpointerdown={(event) => {
            press =
              event.button === 0 && event.isPrimary !== false
                ? { pointer: event.pointerId, x: event.clientX, y: event.clientY }
                : null;
          }}
          onpointerup={(event) => {
            const start = press;
            press = null;
            if (start === null || start.pointer !== event.pointerId || event.button !== 0) return;
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP) return;
            const at = dayAt(event);
            const day = at === null ? undefined : chart.days[at]?.day;
            if (day !== undefined) chosenDay = day === chosenDay ? null : day;
          }}
          onpointercancel={() => (press = null)}
          onpointerleave={() => (hovered = null)}
        >
          <line class="downloads-chart-top-line" x1="0" x2={width} y1="0.5" y2="0.5" />
          {#if active !== null && bars[active] !== undefined}
            {@const bar = bars[active]}
            <rect
              class="downloads-chart-hover"
              x={bar.x - 1}
              y="0"
              width={bar.width + 2}
              height={HEIGHT}
            />
          {/if}
          {#each bars as bar, index (chart.days[index]?.day ?? index)}
            {#if bar.height > 0}
              <path
                class={['downloads-chart-bar', { 'downloads-chart-bar-active': index === active }]}
                d={barPath(bar)}
              />
            {/if}
          {/each}
          <line
            class="downloads-chart-base"
            x1="0"
            x2={width}
            y1={HEIGHT - 0.5}
            y2={HEIGHT - 0.5}
          />
        </svg>
      </div>
      <div class="downloads-chart-axis">
        <span class="downloads-chart-day" aria-hidden="true">{first}</span>
        <button
          type="button"
          class="downloads-chart-toggle"
          aria-expanded={tableShown}
          aria-controls="{id}-table"
          onclick={() => (tableShown = !tableShown)}
        >
          {tableShown ? t('own_songs:hide_table') : t('own_songs:show_table')}
        </button>
        <span class="downloads-chart-day" aria-hidden="true">{last}</span>
      </div>
    </div>
    <!-- Hidden but for screen readers until it is asked for: a box that clips it, as a table does
         not clip what it holds. -->
    <div id="{id}-table" class={{ 'downloads-chart-reader': !tableShown }}>
      <table class="downloads-chart-table">
        <caption>
          {t('own_songs:chart_caption', { title, from: first, to: last })}
          {summary}
        </caption>
        <thead>
          <tr>
            <th scope="col">{t('own_songs:day')}</th>
            <th scope="col">{t('own_songs:with_sign_in')}</th>
            <th scope="col">{t('own_songs:without_sign_in')}</th>
            <th scope="col">{t('own_songs:in_all')}</th>
          </tr>
        </thead>
        <tbody>
          {#each chart.days as day (day.day)}
            <tr>
              <th scope="row">{dayWords(day.day, language())}</th>
              <td>{numbers.format(day.signedIn)}</td>
              <td>{numbers.format(day.signedOut)}</td>
              <td>{numbers.format(day.total)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .downloads-chart {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
  }

  /* The caller's head on the left and the mark on the right, on one line above the chart while
     the head keeps room enough; the mark under it on the right where it does not. */
  .downloads-chart-top {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.3rem 0.6rem;
  }

  .downloads-chart-head {
    flex: 1 1 10rem;
    min-width: 0;
  }

  .downloads-chart-line {
    display: grid;
    justify-items: end;
    min-width: 0;
    max-width: 100%;
    margin-left: auto;
    padding-top: 0.2rem;
    font-size: 0.8rem;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .downloads-chart-mark {
    grid-area: 1 / 1;
    max-width: 100%;
    padding: 0.1rem 0.6rem;
    border-radius: 1rem;
    background-color: var(--inner-tile);
    box-shadow: inset 0 0 0 0.1rem var(--accent);
    color: var(--primary-text);
    overflow: hidden;
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    visibility: hidden;
  }

  .downloads-chart-mark-shown {
    visibility: visible;
  }

  .downloads-chart-none {
    font-size: 0.85rem;
    opacity: 0.8;
  }

  /* The most of one day at the left of the chart's top line, as an axis has it; the days under the
     chart. */
  .downloads-chart-grid {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 0.4rem;
    margin-top: 0.3rem;
  }

  .downloads-chart-plot {
    grid-column: 2;
    min-width: 0;
  }

  .downloads-chart-svg {
    display: block;
    overflow: visible;
    touch-action: pan-y;
  }

  .downloads-chart-most {
    grid-row: 1;
    grid-column: 1;
    align-self: start;
    font-size: 0.7rem;
    line-height: 1;
    font-variant-numeric: lining-nums tabular-nums;
    opacity: 0.75;
    transform: translateY(-40%);
  }

  .downloads-chart-top-line {
    stroke: var(--primary-layer-20);
    stroke-dasharray: 2 3;
    stroke-width: 1;
  }

  .downloads-chart-base {
    stroke: var(--primary-layer-20);
    stroke-width: 1;
  }

  .downloads-chart-bar {
    fill: var(--accent);
    opacity: 0.85;
  }

  /* While a day is chosen or pointed at, the others step back a little and that day stands out:
     at its full colour, brighter, and outlined in the page's own text colour. */
  .downloads-chart-svg-chosen .downloads-chart-bar {
    opacity: 0.6;
  }

  .downloads-chart-svg-chosen .downloads-chart-bar-active {
    opacity: 1;
    filter: brightness(1.2);
    stroke: var(--background-text);
    stroke-width: 1.5;
  }

  .downloads-chart-hover {
    fill: var(--primary-layer-20);
    opacity: 0.35;
    pointer-events: none;
  }

  .downloads-chart-axis {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 0.6rem;
    font-size: 0.75rem;
  }

  .downloads-chart-day {
    opacity: 0.75;
    white-space: nowrap;
  }

  .downloads-chart-toggle {
    min-height: 2.75rem;
    padding: 0.2rem 0.5rem;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .downloads-chart-toggle:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .downloads-chart-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .downloads-chart-table caption {
    padding-bottom: 0.3rem;
    text-align: start;
  }

  .downloads-chart-table th,
  .downloads-chart-table td {
    padding: 0.15rem 0.4rem;
    border-bottom: solid 0.05rem var(--primary-layer-20);
    text-align: end;
  }

  .downloads-chart-table th:first-child {
    text-align: start;
  }

  .downloads-chart-reader {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
