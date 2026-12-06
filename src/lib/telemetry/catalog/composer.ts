/** The Composer. Each name's comment says when it fires and what its detail and numbers hold. */
export const COMPOSER_EVENTS = [
  /** A new song is made in the Composer; detail = how (blank, midi). */
  'composer.song.created',
  /** A song is deleted from the Composer's song list. */
  'composer.song.deleted',
  /** A song is downloaded as a sheet file from the Composer. */
  'composer.song.downloaded',
] as const;
