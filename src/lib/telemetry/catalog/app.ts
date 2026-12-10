/** The App as a whole: starting, installing, updating, the blog, the storage survey, the storage message. Each name's comment says when it fires and what its detail and numbers hold. */
export const APP_EVENTS = [
  /**
   * The App starts, once per page load as its shell mounts; detail = cold or warm
   * ($lib/appStart.ts: warm when the App's service worker served the page, and again, warm, each
   * time the page comes back from the back-forward cache), from appStartKind() and followRestores()
   * ($lib/appStart.ts), which ../start.ts calls.
   */
  'app.started',
  /** The browser's prompt to install the App is shown, at a press of Install. */
  'pwa.install.prompted',
  /** The person installs the App from that prompt. */
  'pwa.install.accepted',
  /** The person closes that prompt without installing. */
  'pwa.install.dismissed',
  /** A new version of the App is installed and waiting; detail = prompt (the person is asked to reload) or silent (this tab already runs it, so it starts without asking). */
  'app.update.available',
  /** That new version takes control of the page; detail = prompt or silent, as it was available. */
  'app.update.applied',
  /** A blog post is shown; detail = its slug (add-to-home-screen), fixed in code. */
  'blog.post.viewed',
  /*
   * The storage survey ($core/Services/storageSurvey.ts, plan task 1.9): what the library on this
   * device holds, read without writing, sent once per device as one batch of the events below, in
   * idle time after start, to design the move to the new storage against facts. Counts and bands
   * only: never a song's name, id, folder or notes. Bands are its COUNT_BANDS, ODD_BANDS and
   * SIZE_BANDS:
   * - a count of songs, folders or themes: none, upto10, upto50, upto100, upto250, upto500, over500;
   * - a count of odd records: none, one, few (2 to 9), many (10 or more);
   * - a size, the length of the songs' JSON in characters: none, upto1k, upto3k, upto10k, upto30k,
   *   upto100k, upto300k, upto1m, upto3m, upto10m, upto30m, upto100m, over100m.
   */
  /** The songs on the device; detail = their count band, value = how many. */
  'app.storage.survey.songs',
  /** The folders on the device; detail = their count band, value = how many. */
  'app.storage.survey.folders',
  /** The themes on the device; detail = their count band, value = how many. */
  'app.storage.survey.themes',
  /** Every song together; detail = the size band. No number. */
  'app.storage.survey.size',
  /** The largest song; detail = its size band. No number. */
  'app.storage.survey.largest',
  /** Songs with no `id` (missing or null); detail = odd band, value = how many. */
  'app.storage.survey.id.missing',
  /** Songs whose `id` is there but not a non-empty string; detail = odd band, value = how many. */
  'app.storage.survey.id.invalid',
  /** Ids that more than one song carries; detail = odd band, value = how many ids, value2 = the songs that carry them. */
  'app.storage.survey.id.shared',
  /** Records whose store key (`_id`) is not a number; detail = odd band of all three, value = songs, value2 = folders, value3 = themes. */
  'app.storage.survey.key.odd',
  /** Songs that splitting into details and notes and joining again does not give back unchanged; detail = odd band, value = how many. */
  'app.storage.survey.split.unequal',
  /** Songs stored with a stray `_light` mark; detail = odd band, value = how many. */
  'app.storage.survey.light',
  /** Songs the App cannot read; detail = odd band, value = how many. */
  'app.storage.survey.unreadable',
  /** Songs that keep note fields of an older format beside their own; detail = odd band, value = how many. */
  'app.storage.survey.leftover',
  /** Songs (but the oldest format, Sky's by definition) with no `data.appName`; detail = odd band, value = how many. */
  'app.storage.survey.appname.missing',
  /** Songs whose `data.appName` is no known game; detail = odd band, value = how many. */
  'app.storage.survey.appname.unknown',
  /** Songs whose `data.appName` is another known game; detail = odd band, value = how many. */
  'app.storage.survey.appname.other',
  /** The survey is over, the last of its batch; value = ms of work, value2 = ms of its longest step (one song's parse, as a rule), value3 = ms from start to end with the idle waits. */
  'app.storage.survey.took',
  /** The survey could not read the library and sent nothing else; detail = the error's name as a word (unknown without one), value = which try it was (at most 3, one per start). */
  'app.storage.survey.failed',
  /*
   * What the shell's storage message shows ($stores/StorageStore.svelte.ts, StorageGate.svelte;
   * plan task 1.8), each sent at most once a page load, as the state first becomes it:
   */
  /** A newer version of the App has changed the songs' database, so this tab can neither read nor write it and asks the person to update. No detail. */
  'app.storage.newer',
  /** The songs, folders or themes could not be read for another reason; detail = the error's name as a word (unknown without one). */
  'app.storage.failed',
] as const;
