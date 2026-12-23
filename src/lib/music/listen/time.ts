/**
 * A time in a song as the mini player shows it, minutes and seconds as on a clock ("3:05"), in the
 * digits of the page's language.
 */
export function songTime(seconds: number, language: string): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = new Intl.NumberFormat(language, { useGrouping: false }).format(
    Math.floor(whole / 60)
  );
  const rest = new Intl.NumberFormat(language, { minimumIntegerDigits: 2 }).format(whole % 60);
  return `${minutes}:${rest}`;
}
