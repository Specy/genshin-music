<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's Downloads for each of the days the service gives, the oldest first, as a
   * small chart of bars drawn in plain SVG with the theme's colours: one bar for each day, as tall
   * as its share of the most, on a baseline, with the most of one day written at the top. A mouse
   * pointing at a day says its date and its Downloads above the chart; a tap or a click chooses a
   * day, which stays chosen until the next; otherwise that line says the total and the busiest
   * day. The chart itself is hidden from screen readers, which read the same in a table of the
   * days instead: each day's date, and its Downloads with and without a sign-in and in all. "Show
   * as a table" shows that table to anyone, which is also the keyboard's way to every day.
   */
  import { barPath, barsOf, chartOf, dayWords } from '$lib/music/library/figures.svelte';
  import type { DayDownloads } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let { days, title }: { days: readonly DayDownloads[]; title: string } = $props();

  const id = $props.id();
  const HEIGHT = 64;
  const chart = $derived(chartOf(days));
  let width = $state(0);
  const bars = $derived(barsOf(chart.days, width, HEIGHT));
  /** The day a mouse points at, apart from the day chosen, which a pointer leaving keeps. */
  let hovered = $state<number | null>(null);
  let chosen = $state<number | null>(null);
  const active = $derived(hovered ?? chosen);
  let tableShown = $state(false);
  const numbers = $derived(new Intl.NumberFormat(language()));
  const first = $derived(chart.days.length > 0 ? dayWords(chart.days[0].day, language()) : '');
  const last = $derived(
    chart.days.length > 0 ? dayWords(chart.days[chart.days.length - 1].day, language()) : ''
  );
  const activeDay = $derived(active === null ? null : (chart.days[active] ?? null));
  /** The total of the days, and the busiest of them: two sentences, each counted on its own. */
  const summary = $derived(
    chart.most === null
      ? t('own_songs:no_downloads_these_days')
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
  <div class="downloads-chart-line" aria-hidden="true">
    {#if activeDay !== null}
      {t('own_songs:day_downloads', {
        day: dayWords(activeDay.day, language()),
        count: activeDay.total,
        number: numbers.format(activeDay.total),
      })}
    {:else}
      {summary}
    {/if}
  </div>
  <div class="downloads-chart-plot" bind:clientWidth={width} aria-hidden="true">
    {#if chart.most !== null}
      <span class="downloads-chart-most">{numbers.format(chart.most.total)}</span>
    {/if}
    <svg
      role="presentation"
      class="downloads-chart-svg"
      width={Math.max(0, width)}
      height={HEIGHT}
      viewBox="0 0 {Math.max(1, width)} {HEIGHT}"
      onpointermove={(event) => {
        // Only a mouse points without touching; a finger's day is the one it taps.
        if (event.pointerType === 'mouse') hovered = dayAt(event);
      }}
      onpointerdown={(event) => {
        const at = dayAt(event);
        if (at !== null) chosen = at === chosen ? null : at;
      }}
      onpointerleave={() => (hovered = null)}
    >
      <line class="downloads-chart-top" x1="0" x2={width} y1="0.5" y2="0.5" />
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
      <line class="downloads-chart-base" x1="0" x2={width} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} />
    </svg>
    <div class="downloads-chart-days">
      <span>{first}</span>
      <span>{last}</span>
    </div>
  </div>
  <button
    type="button"
    class="downloads-chart-toggle"
    aria-expanded={tableShown}
    aria-controls="{id}-table"
    onclick={() => (tableShown = !tableShown)}
  >
    {tableShown ? t('own_songs:hide_table') : t('own_songs:show_table')}
  </button>
  <table
    id="{id}-table"
    class={['downloads-chart-table', { 'downloads-chart-reader': !tableShown }]}
  >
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

<style>
  .downloads-chart {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
  }

  .downloads-chart-line {
    /* Two lines kept, as the sentences under the chart take: the chart does not move as a day is shown. */
    min-height: 2.6em;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.9;
  }

  .downloads-chart-plot {
    position: relative;
    min-width: 0;
    padding-top: 0.9rem;
  }

  .downloads-chart-svg {
    display: block;
    overflow: visible;
    touch-action: pan-y;
  }

  .downloads-chart-most {
    position: absolute;
    top: 0;
    left: 0;
    font-size: 0.7rem;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    opacity: 0.75;
  }

  .downloads-chart-top {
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
  }

  .downloads-chart-bar-active {
    fill: var(--accent);
    opacity: 0.75;
  }

  .downloads-chart-hover {
    fill: var(--primary-layer-20);
    opacity: 0.35;
    pointer-events: none;
  }

  .downloads-chart-days {
    display: flex;
    justify-content: space-between;
    margin-top: 0.2rem;
    font-size: 0.75rem;
    opacity: 0.75;
  }

  .downloads-chart-toggle {
    align-self: flex-start;
    padding: 0.2rem 0;
    border: none;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 0.8rem;
    text-decoration: underline;
    cursor: pointer;
  }

  .downloads-chart-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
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
