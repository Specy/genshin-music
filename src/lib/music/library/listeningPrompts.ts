/**
 * What the person is told when the Listening Limit [0042] refuses a song's file, in the App's own
 * question (the general modal, AsyncPrompt.svelte), with signing in as the main answer where it
 * helps: a pass that could not be had or did not pass the check, the songs a reader with no
 * sign-in may open used up, or the different songs an Account may open in a day. One question at a
 * time: refusals met while one is open (a listen and a sheet read together) say nothing more.
 */
import { language, t } from '$i18n/binding.svelte';
import { asyncSelect } from '$stores/AsyncPromptStore.svelte';
import { signIn } from '../account';
import type { ListeningRefusal } from './readerPass';

const MINUTE_S = 60;
const HOUR_S = 60 * MINUTE_S;

/**
 * A wait as "20 minutes" or "5 hours", for "about {{time}}": minutes rounded up to five under an
 * hour, hours rounded beyond it, so that the App never says a time much sooner than the service.
 */
export function aboutWait(seconds: number, locale: string = language()): string {
  if (seconds < HOUR_S - 5 * MINUTE_S) {
    const minutes = Math.max(5, Math.ceil(seconds / (5 * MINUTE_S)) * 5);
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'minute',
      unitDisplay: 'long',
    }).format(minutes);
  }
  const hours = Math.max(1, Math.round(seconds / HOUR_S));
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(
    hours
  );
}

/**
 * When a new song may be opened, in the person's own time zone: the time alone today, and with its
 * day of the week on another day (the UTC day ends at 08:00 in China, 09:00 in Japan).
 */
export function localTimeOf(at: Date, now: Date = new Date(), locale: string = language()): string {
  const sameDay = at.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(
    locale,
    sameDay
      ? { hour: 'numeric', minute: '2-digit' }
      : { weekday: 'long', hour: 'numeric', minute: '2-digit' }
  ).format(at);
}

/** What a refusal says, and whether signing in is offered for it. */
export function listeningRefusalText(
  refusal: ListeningRefusal,
  now: Date = new Date(),
  locale: string = language()
): { readonly text: string; readonly signIn: boolean } {
  if (refusal.code !== 'LISTENING_LIMIT_REACHED')
    return { text: t('listen:limit_sign_in'), signIn: true };
  if (!refusal.signedIn)
    return {
      text: t('listen:limit_signed_out', { time: aboutWait(refusal.retryAfterSeconds, locale) }),
      signIn: true,
    };
  if (refusal.per === 'day')
    return {
      text: t('listen:limit_signed_in', {
        limit: new Intl.NumberFormat(locale).format(refusal.limit),
        time: localTimeOf(new Date(now.getTime() + refusal.retryAfterSeconds * 1000), now, locale),
      }),
      signIn: false,
    };
  return {
    text: t('listen:limit_wait', { time: aboutWait(refusal.retryAfterSeconds, locale) }),
    signIn: false,
  };
}

let asking = false;

/** Asks the question of a refusal, unless one is open; signs in when the person chooses to. */
export async function sayListeningRefusal(refusal: ListeningRefusal): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    const said = listeningRefusalText(refusal);
    if (!said.signIn) {
      await asyncSelect(said.text, [{ value: 'ok', text: t('common:ok'), tone: 'main' }], true, {
        focus: 'ok',
      });
      return;
    }
    const answer = await asyncSelect<'sign-in' | 'not-now'>(
      said.text,
      [
        { value: 'sign-in', text: t('music:sign_in'), tone: 'main' },
        { value: 'not-now', text: t('listen:not_now'), tone: 'quiet' },
      ],
      true,
      { focus: 'sign-in' }
    );
    if (answer === 'sign-in') await signIn();
  } finally {
    asking = false;
  }
}
