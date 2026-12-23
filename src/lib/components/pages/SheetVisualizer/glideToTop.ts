/**
 * THE PAGE GLIDES UP TO ITS TOP from where it was when what it shows is replaced by something to be
 * read from its start: the Sheet Visualizer's song picked from its menu (the owner, 2026-12-09), so
 * the new sheet is seen from its first row and seen to be come to. Called before the new content is
 * drawn. That content may be shorter than the place the page starts from, and the browser would put
 * the page as far down as it then goes at once, a short sheet gliding from nowhere: the document is
 * held at least as tall as that place until the glide is at the top, or a while has gone by (the
 * person scrolled it elsewhere). At once for a person who asks for less motion.
 */

/** How long the document may be held tall, in ms, should the glide not reach the top. */
const HOLD_MAX_MS = 2000;

let release = () => {};

export function glideToTop(): void {
  release();
  const from = window.scrollY;
  if (from <= 0) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }
  const root = document.documentElement;
  root.style.minHeight = `${from + window.innerHeight}px`;
  const atTop = () => {
    if (window.scrollY <= 0) release();
  };
  const fallback = setTimeout(() => release(), HOLD_MAX_MS);
  release = () => {
    root.style.removeProperty('min-height');
    window.removeEventListener('scroll', atTop);
    clearTimeout(fallback);
    release = () => {};
  };
  window.addEventListener('scroll', atTop, { passive: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
