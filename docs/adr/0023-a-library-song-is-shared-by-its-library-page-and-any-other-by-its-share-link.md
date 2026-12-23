# A Library song is shared by its Library page, and any other song by its Share Link

A person can share any of their songs from its "⋯" menu (specy-services, decision 0047, for the server's half). A song in their account is shared by its Share Link, `/shared/<linkId>/<slug>`, which opens a page of its own with Play, "Add to my songs" and Report. A Download of a Published Song that they have not edited needs no Share Link, because the Song Library already serves it, with no account.

We decided (`2026-12-07`): **an unedited Download is shared by its Library page's own address with `?from=share`**, `/library/song/<publishedId>/<slug>?from=share`, and so is a song from the Library page's own Share button. Every share of a Library song is then the one address of that song that search engines index, so each link posted counts for the Library page, which is how new players find the Library. The page's canonical address is its path alone (RootMetadata), so the query never makes a second address in search. `?from=share` lets the Library page tell a shared visit apart: for usage figures now, and for a behaviour of its own later, such as opening the Player with a question, decided in the Library page's code.

A Published Song is shared as the song in general, not as the version the person Downloaded: the Library page shows its current version, even when the person's unedited Download is older (the owner's answer). When the Published Song is taken down, the address stops working, and that is accepted.

## Considered Options

- **One Share Address for both kinds, resolved by the App**, `/shared/<linkId>` and `/shared/library/<publishedId>`, the second rendering a share page of its own, like a QR code's redirect (decided first the same day, then replaced) - rejected: a share page of its own is a second address for the song, so links posted to it count for nothing toward the Library page in search. Redirecting it to the Library page with a 302 kept those links, and was the second answer; the owner then chose the Library page's own address, so that a Library song has one address however it is shared, and the freedom the redirect gave is kept by `?from=share` instead.
- **One opaque ID that the server resolves** (`/shared/<id>` for both kinds) - rejected: the server would take part in every share of a Library song, the two kinds of ID would have to be kept from colliding, and the Library page would lose the links as above.
- **A Share Link only for a Download that is still the Library's current version** - rejected: you share the song, not a version of it, and it would put old Downloads in the person's account just to share them.

## Consequences

- Sharing a Library song needs no account, no server row and no upload, and works in the stand-in.
- "Add to my songs" from a Share Link, and **every Download from the Song Library**, wherever it is pressed, makes a song only on this device, and leaves the person's last choice as it was (the owner's answer): someone taking a song they were sent or found has not chosen to spend their account's room on it, and moves it there themselves if they want it synced. This replaces, for these songs, decision 0037 of specy-services, where a Download with no prompt follows the person's last choice.
- A song added from a Share Link remembers it on this device only, outside the song file: the link, the version added and the song's ID. Opening the link again offers to open that song or to add the link's newer version, as a Download's "again / new version" does. The song file never carries a Share Link, which is private and can be ended, and travels in exports and sync; losing the note loses only that offer.
- A Share Link's page may be indexed for now (decision 0047), and is in no sitemap. Once the link has ended, its address answers 410 with a page that offers to search the Song Library for the words of its slug.
