/** The Song Library: searching, filtering, viewing, downloading, reviewing and publishing songs. Each name's comment says when it fires and what its detail and numbers hold. */
export const LIBRARY_EVENTS = [
  /** A search of the Song Library (its page, or the Player's Library tab) is answered, once per new search text; value = the songs on its first page (0 for none). Never the text. */
  'library.search',
  /** The person changes the Song Library page's order or a filter (the filters' panel, a chip, Clear filters, All games, the made-from line); detail = the group (order, games, kinds, complexity, lengths, instruments, categories, playable, made-from), one event per group the change touched. */
  'library.filter.changed',
  /** A Published Song's page shows its song, once per song as it first shows; detail = its kind (recorded or composed). */
  'library.song.viewed',
  /** A Published Song is taken into the person's songs, a copy made (not one they had already); detail = first, again (another copy) or new-version. */
  'library.song.downloaded',
  /** A Published Song is opened to use from the library; detail = play (in the Player, kept or not), practice or approaching (the Player's modes), composer (Edit a copy) or sheet (its sheet in the Sheet Visualizer's Library tab). */
  'library.song.opened',
  /** The person's Review of a Published Song is saved; detail = the row pressed (overall, accuracy, playability), value = its score (1 to 5 stars). */
  'library.song.reviewed',
  /** The person's Review of a Published Song is removed. */
  'library.review.removed',
  /** A Published Song's address is copied by its Share. */
  'library.song.shared',
  /** A song's "⋯" Share shows its address (the music Apps' decision 0023); detail = link (a Share Link of a song in the account) or library (an unedited Download, or one's own Published Song, by its Library page). */
  'library.share.created',
  /** A song's Share Link is ended by Stop sharing. */
  'library.share.ended',
  /** A shared song's page opens; detail = link (a Share Link's page), library (a Library page read with ?from=share) or gone (a link that no longer works). */
  'library.share.opened',
  /** A song opened from its Share Link is played, without being kept. */
  'library.share.played',
  /** A song opened from its Share Link is added to the person's songs, only on this device. */
  'library.share.added',
  /** A report of a Share Link is sent from its page; detail = the reason chosen (the Contract's SHARE_LINK_REPORT_REASONS). Never the note. */
  'library.share.reported',
  /** A report of a Published Song is sent; detail = the reason chosen (the Contract's SONG_REPORT_REASONS). Never the note. */
  'library.song.reported',
  /** A report of an author's profile is sent; detail = the reason chosen (the Contract's PROFILE_REPORT_REASONS). Never the note. */
  'library.author.reported',
  /** A song is sent to the Song Library from the publish page; detail = first (a new Published Song) or again (publishing one again). */
  'library.publish.started',
  /** That song is published; detail = first or again. */
  'library.publish.finished',
  /** That song is not published; detail = the refusal's code lower-cased (already_in_library, text_refused, no_answer...). */
  'library.publish.failed',
  /** An author's page shows their profile, once per author as it first shows; detail = own (the person's own profile) or other. */
  'library.author.viewed',
  /** The person's own profile is saved; value = how many of its parts changed (name, handle, picture, description, links). Never what was typed. */
  'library.profile.edited',
] as const;
