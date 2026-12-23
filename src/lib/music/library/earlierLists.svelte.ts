/**
 * The Song Library's lists kept on the device, as its page shows them when the service gives no
 * answer (LibraryEarlier): read for one person and one request of the page at a time, and given only
 * for those, so that what another saw, or a read for an older request, is never shown. The page
 * reads them, so that its filters' tray can say how many of the songs shown were seen earlier.
 */
import { libraryKeeper, type KeptList, type Owner } from './kept';

export class EarlierLists {
  #found = $state.raw<{
    readonly owner: Owner | undefined;
    readonly request: number;
    readonly lists: readonly KeptList[];
  } | null>(null);

  /** Reads the lists kept for `owner`, for the page's `request`; the answer calls the read off. */
  read(owner: Owner | undefined, request: number): () => void {
    let alive = true;
    void libraryKeeper.lists(owner).then((lists) => {
      if (alive) this.#found = { owner, request, lists };
    });
    return () => {
      alive = false;
    };
  }

  /** The lists read for `owner` at `request`; none until they are. */
  of(owner: Owner | undefined, request: number): readonly KeptList[] {
    const found = this.#found;
    return found === null || found.owner !== owner || found.request !== request ? [] : found.lists;
  }
}

/**
 * Of the lists kept, those offered for the view `key` (an empty one only for its own view, as it
 * was seen) and the one shown: the view's own when it is kept, else the first with songs.
 */
export function earlierFor(
  lists: readonly KeptList[],
  key: string
): { readonly lists: readonly KeptList[]; readonly shown: KeptList | null } {
  const offered = lists.filter((list) => list.songs.length > 0 || list.view === key);
  return {
    lists: offered,
    shown:
      offered.find((list) => list.view === key) ??
      offered.find((list) => list.songs.length > 0) ??
      null,
  };
}
