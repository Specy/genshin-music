/**
 * Accounts, signing in, sync and the songs Selection. Each name's comment says when it fires and
 * what its detail and numbers hold.
 *
 * The App never learns which sign-in provider a person chose: the accounts site asks, and its
 * return names only the result. So the sign-in events carry no provider.
 */
export const ACCOUNT_EVENTS = [
  /** A sign-in starts: the App leaves for the accounts site. */
  'account.sign-in.started',
  /** The App opens at the return of a sign-in that signed in; value = 1 when it was the Account's first sign-in. */
  'account.sign-in.finished',
  /** A sign-in did not sign in; detail = its reason (the return's: expired, cancelled, platform_error, suspended, unreadable...; or the refusal of its start lower-cased: no_answer, rate_limited, return_not_allowed, input_refused), value = 1 when it failed before leaving the App. */
  'account.sign-in.failed',
  /** The person's sign-out ends with them signed out; detail = direct (nothing waited to be sent), kept or dropped (the songs not sent kept on this device or not, as they answered). */
  'account.signed-out',
  /** A song is moved to the Account from its own menu (Move to account); value = the songs moved with it, saved or on their way. */
  'sync.enabled',
  /** A Synced Song is kept only on this device from its own menu, once the person said so; value = the songs moved with it. */
  'sync.disabled',
  /** The choice between the two versions of a song changed on another device opens. */
  'sync.conflict.shown',
  /** That choice is made and done; detail = the version kept: device, account or both. */
  'sync.conflict.resolved',
  /** "Move songs to your account" moves the songs chosen in its list; value = the songs moved (saved or on their way), value2 = the songs the Account refused. */
  'sync.move-songs.finished',
  /** A Songs Panel's Selection opens; detail = how: long-press (a song held), menu (a song's "Select") or folder (a folder's "Select songs"). */
  'selection.started',
  /** One of the Selection's five actions finishes; detail = which (folder, account, device, download, delete), value = the songs it acted on. */
  'selection.action',
] as const;
