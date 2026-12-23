/**
 * Marks the document (`data-tabbing`) from a press of Tab until the next press of a pointer, for the
 * focus ring of App.css. `:focus-visible` alone would not do here: after a click on Record, the first
 * note played on the computer's keyboard would draw a ring around it.
 */
export function markTabbing(): () => void {
  const root = document.documentElement;
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Tab') root.dataset.tabbing = '';
  };
  const onPointer = () => {
    delete root.dataset.tabbing;
  };
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', onPointer, true);
  return () => {
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', onPointer, true);
    onPointer();
  };
}
