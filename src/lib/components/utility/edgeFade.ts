import { lengthPx } from './joinedShape';

/** How far a list's edge fade reaches into it, in rem: its mask's gradient (its CSS's). */
export const EDGE_FADE_REM = 2.25;

/**
 * THE EDGE FADES of a list that scrolls, a select's options (AppSelect) and a "…" menu's rows
 * (FloatingDropdown): how strong each is, from 0 to 1, by how much of the list lies past that edge,
 * full once a whole fade's reach does (user, 2026-12-10). Scrolled slowly off its top, the top's
 * fade comes in as the first row goes under it, instead of all at once at the first pixel, and goes
 * the same way. Written on the list as `--fade-top` and `--fade-bottom`, which its mask reads; an
 * edge that may not fade (`may`) is 0. Whether each fades at all: its mask is drawn only then.
 */
export function edgeFades(
  list: HTMLElement,
  may: { top: boolean; bottom: boolean } = { top: true, bottom: true }
): { top: boolean; bottom: boolean } {
  const reach = lengthPx(`${EDGE_FADE_REM}rem`) || 36;
  // A pixel or less past an edge is none: a list's height in fractions of a pixel leaves that.
  const strength = (past: number) =>
    past <= 1 ? 0 : Math.round(Math.min(1, (past - 1) / reach) * 1000) / 1000;
  const top = may.top ? strength(list.scrollTop) : 0;
  const bottom = may.bottom ? strength(list.scrollHeight - list.clientHeight - list.scrollTop) : 0;
  for (const [name, value] of [
    ['--fade-top', top],
    ['--fade-bottom', bottom],
  ] as const) {
    if (list.style.getPropertyValue(name) !== String(value))
      list.style.setProperty(name, String(value));
  }
  return { top: top > 0, bottom: bottom > 0 };
}
