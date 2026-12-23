// THE WEB MIDI TYPES ARE lib.dom's NOW, and there is no `@types/webmidi` in this project any more
// (2026-09-18): `MIDIAccess`, `MIDIInput` and `MIDIMessageEvent` are plain global interfaces from
// TypeScript's own DOM library, so MIDIProvider.ts and the two components that name them need no
// reference here and no `WebMidi.` prefix.
//
// DO NOT RE-ADD THE PACKAGE. `@types/webmidi` stopped at 2.1.0; everything published since (3.0.1
// is what a dependency update pulled in) is a STUB with no declarations at all, redirecting to the
// unrelated `webmidi` npm library - installing it does not bring the `WebMidi` namespace back, it
// just makes 15 "Cannot find namespace 'WebMidi'" errors look like a missing dependency.
// One real difference the switch carries, handled at its one call site: lib.dom types
// `MIDIMessageEvent.data` as nullable, where the retired package did not.

// Declares the virtual `~icons/<set>/<name>` modules unplugin-icons resolves at build time as
// Svelte components (see vite.config.ts). It is global-ambient with no importable runtime module,
// so tsc's automatic `@types/*` scan does not pick it up - and a `types` array in tsconfig would
// opt the whole project out of that scan, so this reference is the narrow fix.
/// <reference types="unplugin-icons/types/svelte" />

declare global {
  namespace App {
    interface Error {
      message: string;
      /**
       * Set by the client's handleError (src/hooks.client.ts) on an error that is the page's code
       * not fetched with no connection, and only then: the root error page says the page could not
       * be loaded, and loads it again once the connection is back, also when it is back already as
       * the page mounts.
       */
      notLoaded?: true;
    }
    interface Locals {
      /** The language the page is rendered in (src/hooks.server.ts, $i18n/renderLanguage.ts). */
      lang: import('$i18n/i18n').AppLanguage;
    }
    // interface PageData {}
    interface PageState {
      /**
       * The song the Player opens when this navigation arrives, handed to it by the Song Library
       * (src/lib/stores/PlayerSongRoute.ts); in no other entry: one of the person's songs by its
       * ID, in a mode, a song not theirs by the name it is held under for this navigation, or
       * `reveal` to open its folder in the Songs panel and center it without playing it.
       */
      handedSong?:
        | { readonly id: string; readonly mode?: 'practice' | 'approaching' }
        | { readonly unsaved: string }
        | { readonly reveal: string };
      /**
       * The Published Song just published from this App, as its page opens after the publishing
       * (src/lib/components/music/library/PublishPage.svelte): the page says so, published first or
       * `again`, and offers Share at once.
       */
      justPublished?: { readonly id: string; readonly again: boolean };
      /**
       * On the publish form's own entry when a page of the App opened it (openPublishPage, in
       * src/lib/music/library/publish.svelte.ts), and kept when the form replaces its own address:
       * its Cancel goes back in the history only then, and to the library otherwise.
       */
      publishOpenedInApp?: true;
      /**
       * What is open over the page with an entry of its own, a dialog or a menu, by the token of
       * each opening, in the order they opened: Back takes the last off, and it closes
       * (src/lib/components/shell/closesOnBack.svelte.ts).
       */
      layers?: readonly string[];
    }
  }
}

export {};
