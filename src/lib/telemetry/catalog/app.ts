/** The App as a whole: starting, installing, updating, the blog. Each name's comment says when it fires and what its detail and numbers hold. */
export const APP_EVENTS = [
  /**
   * The App starts, once per page load as its shell mounts. Its detail is to be cold or warm
   * ($lib/appStart.ts: warm when the App's service worker served the page, and again, warm, each
   * time the page comes back from the back-forward cache) once ../start.ts passes appStartKind()
   * and calls followRestores(); until then it has none.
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
] as const;
