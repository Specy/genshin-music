import { game } from '$game';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

const override: unknown = import.meta.env.PUBLIC_FEEDBACK_ORIGIN;

/** No external requests in a standalone build. Local services move together by lane. */
export function feedbackOrigin(music: string): string {
  if (music === 'https://nightchime-api.specy.app') return 'https://feedback.specy.app';
  if (music === 'https://beta.nightchime-api.specy.app') return 'https://beta.feedback.specy.app';
  const local = /^http:\/\/nightchime-api\.specy\.localhost:(86\d1)$/.exec(music);
  return local ? `http://feedback.specy.localhost:${Number(local[1]) + 106}` : '';
}

export const FEEDBACK_ORIGIN =
  typeof override === 'string' ? override : feedbackOrigin(MUSIC_SERVICE_ORIGIN);
export const feedbackEnabled = game.features.feedback && FEEDBACK_ORIGIN !== '';
