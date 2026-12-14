# Genshin/Sky Music

A web app for composing, recording, and practicing songs played on the in-game instruments of Genshin Impact and Sky: Children of the Light (and future games), built around on-screen button keyboards that mirror each game's instrument layout.

## Language

### Notes

**Note Number**:
The universal identity of a note in a song: an absolute MIDI number on one shared axis, stored Basepoint-included. For a Pitched Button it is the Sounding Pitch the listener hears; for an Assigned Button it is the button's Nominal Id carried onto the axis by its instrument's register and the Basepoint.
_Avoid_: note id (the retired nominal storage identity), note index, midi note (ambiguous with MIDI-file events)

**Nominal Id**:
The nominal MIDI number an instrument declares for a button — a name in the game's grid namespace, not a promise about sound. The currency of button correspondence: instrument swaps, Song-Grid rows, MIDI-import snapping and legacy-format decoding speak Nominal Ids. Songs never store them.
_Avoid_: note id (retired), button number

**Button**:
One key slot of an instrument: the position of a note (with its Nominal Id) in the instrument's authored (ordered) note list. Keybinds and Label Sets attach to Buttons; where a Button appears on screen is its Shape's decision. Songs never store buttons.
_Avoid_: note position, key (ambiguous with keybind and musical key), index

**Pitched Button**:
A button that plays one single pitch. Pressing it stores that Sounding Pitch, so an instrument's real tuning — Vintage-Lyre's flats included — is visible in the song itself.

**Assigned Button**:
A button with no single sounding pitch: percussion, SFX, chord strums (Ukulele's whole top row, C through G7). Declared in config, never inferred; pressing it stores its Nominal Id carried by its instrument's register and the Basepoint, so two Assigned Buttons never collapse however alike they sound. It has no pitch to place, but it moves with its instrument's register anyway: the number is an identity, and translating an instrument rigidly is what keeps every identity on it collision-free.
_Avoid_: unpitched note (a chord is pitched — just not singly)

**Sounding Pitch**:
The actual pitch a Pitched Button plays, derived per button: the authored base note names the pitch class (nearest chromatic match to the Nominal Id), and the instrument's authored `register` ("C1"-style anchor of its lowest Pitched Button, ADR-0007 addendum) names the octave — Sky's Contrabass keyboard is the nominal 60–84 grid but sounds C1–C3. It is what a Pitched Button's Note Numbers record; an Assigned Button has none.
_Avoid_: base note (the authored label it derives from), real pitch

**Basepoint**:
The pitch a track's view starts at (C, Db, … B; song-level default, per-track override). Buttons enter and display notes relative to it, and changing it rewrites every Note Number in the affected tracks by the same interval — a real, undoable edit, stranded notes included. Applied to audio as a playback-rate shift at play time.
_Avoid_: transposition (the retired play-time-only meaning), pitch (alone — overloaded with Sounding Pitch)

**Addressable Span**:
The band of Note Numbers the game can address at all: from the lowest Sounding Pitch any instrument has at Basepoint C, up to the highest lifted by the highest Basepoint. A number outside it can be voiced by no instrument at any Basepoint, whatever the track is later swapped to — the one thing no edit can rescue, and the floor MIDI import refuses to cross. A song may still hold numbers beyond it; surfaces draw them and nothing sounds them.
_Avoid_: range (overloaded — see Editable Zone), instrument range (that is one instrument's, at one Basepoint), MIDI bounds (the Song Grid's own extent, a narrower thing)

### Instruments

**Shape**:
The named on-screen arrangement of an instrument's buttons (`genshin-3x7`, `sky-2x4`, …). Every instrument declares exactly one, explicitly — never inferred from its note count. A Shape owns the button placement (free-form, not necessarily a grid — it receives the instrument's notes and may place them by note content rather than authored order), the interaction/rendering behavior, and the default Label Sets; a game can give the same geometry a different Shape when its behavior differs. What flows out of a keyboard is a note, never a Button.
_Avoid_: layout (overloaded with Label Set), keyboard size

**Label Set**:
The per-button display texts a Shape provides for one naming mode (default key bindings, ABC, numbers, PlayStation, Switch). A property of the Shape, never of the instrument or the song.
_Avoid_: keyboard layout (ambiguous with Shape and with user-rebound keys)

**Note Preset**:
A game-scoped, named note list (per button: Nominal Id, base note, glyph) that instruments reference instead of restating shared tables; an instrument may instead declare its notes inline. Authoring vocabulary only — resolved away into each instrument before the app runs.
_Avoid_: kind (the retired term)

**Song Grid**:
The game-canonical rows×columns note grid that song-wide surfaces (composer canvas, sheet visualizer) render, regardless of which instruments the song's tracks use. Every Nominal Id has exactly one Song-Grid position, fixed by the game itself — never by any instrument; the grid doubles as the game's scale, the axis MIDI import snaps onto. Distinct from any single instrument's Shape.

**Unlisted Instrument**:
An instrument a game ships (fully loadable by songs and the engine) but hides from its instrument menus.

**Take**:
One distinct recording of one Button's note. The game may hold several Takes for a Button and pick among them at random on each press; the app never does — it plays the Take its Variant names.
_Avoid_: variation (ambiguous with Variant), sample (says nothing about which recording)

**Variant**:
A named choice of exactly one Take per Button, declared by an instrument that has alternative recordings — Aurora's sung vowels Ah (its default), Eh and Oo. A Variant is a setting of its one instrument, never an instrument of its own: the instrument's name stays the same whichever Variant sounds. Its label names the character of the whole set, not a promise about every Button: Takes are picked for how they sound together, so two Variants may share a Take — by necessity where a Button has fewer Takes than there are Variants, or by choice where a shared Take blends better. It is chosen per Track and saved with the song (ADR-0017); a free-play keyboard keeps its own in the user's settings, and a Track that names none plays the instrument's default.
_Avoid_: variation, voice (ambiguous with the audio engine's voices), sub-instrument

**Instrument Setting**:
A value an instrument declares for itself (its Setting Kind and default live in the instrument's config) that each Track using it stores in the song — Variant is the first. It belongs to its instrument: swapping the Track's instrument resets it to the new instrument's default. Only declared settings qualify: what every Track has whatever its instrument (volume, reverb, Mute, Solo, Basepoint) stays a property of the Track and is not an Instrument Setting.
_Avoid_: track settings (the UI panel shows both kinds side by side), instrument options, preset

**Setting Kind**:
A kind of Instrument Setting the app implements — its control and its effect on the sound — that an instrument opts into by declaring a setting of it, naming the kind by id. Variant is one. Every kind is first-party code: a kind only one instrument uses is still an app kind, never code an instrument brings with it (ADR-0018).
_Avoid_: plugin, custom setting, setting type (ambiguous with a value's data type)

### Songs

**Track**:
One instrument's owned sequence of notes within a song. Every note belongs to exactly one track; doubling a melody on two instruments means two tracks each holding their own notes.
_Avoid_: layer (the legacy bitmask-slot meaning)

**Duration**:
How long a note sounds: an integer column span (≥1) in composed songs, milliseconds from press to release in recorded songs. Stored on every note regardless of whether its instrument can sustain. A composed note's span occupies its Note Number on its track for every covered column — same-number spans on one track never overlap.

**Sustain**:
An instrument's _capability_ to keep sounding while a note is held and to stop sounding on release. Instruments without it always ring out naturally and ignore Duration at playback.
_Avoid_: hold (reserved for the VSRG gameplay mechanic — a scored held lane press, which exists independently of audio sustain)

**Stranded Note**:
A note whose Note Number the track's instrument cannot voice at the current Basepoint — including off-scale numbers that fall between the grid's rows. Skipped at playback, marked in the composer (nearest row, accidental hint), never silently rewritten; Basepoint changes move it with its track — never changing whether it strands, since the view moves with the notes — and instrument swaps treat it by what it stands for: a row strand (a grid row its instrument has no key on, which is what a swap or a legacy file leaves) stays on its row, carried by the registers, and un-strands where the new instrument has a key there; any other strand keeps its pitch, passes through unchanged and may un-strand where the new instrument sounds it. The composer's move tool steps one along the game's scale like any other note, never re-voicing it through the instrument that cannot play it, and creates one by pushing a note past what its instrument reaches. Cross-game imports pass notes through as-is too (the swap to Similar Instruments may strand them, warned at import, never folded); only legacy files still remap, decoding through the frozen historic tables. MIDI import is the one path that REMOVES them rather than passing them through: a note the chosen instrument cannot voice is excluded unless the import is asked to keep it (the importer calls these out-of-range notes), and a note outside the Addressable Span is excluded either way.

**Similar Instrument**:
The target game's curated counterpart for a source game's instrument — the one a track swaps to during cross-game conversion so the song keeps a comparable timbre. Unmapped instruments fall back to the target's default.

**Suggested Instrument**:
The game instrument a MIDI track is offered when imported, derived from the General MIDI identity the track declares and never from the notes it contains — so it cannot move under the user's hand when the import's transposition does. Four tiers, each falling through to the next: the track's GM patch name, its GM family, the nearest family in a fixed General-MIDI adjacency order that this game has any instrument for, and finally the game's default instrument. A proposal only: the importer pre-selects it and the choice is the user's. Distinct from a Similar Instrument, which answers between two of our own games rather than from General MIDI.
_Avoid_: matched instrument (a MIDI file names a General MIDI program, not one of ours), detected instrument, auto-instrument

**Solo**:
A per-track flag that narrows playback to the solo set: while any track is Solo, only Solo tracks sound. Solo flags stack, are saved with the song, and never rewrite other tracks' Mute — audibility is derived fresh from the flags wherever the song plays. A track's own Mute still silences it inside the solo set.
_Avoid_: exclusive solo (soloing one track never un-solos another)

**Track Colour**:
The number a Track stores, 1 to 6, to say which colour of the Track Palette its Note icon is drawn in while it is not the current track: on the composer canvas, on the keyboard under it, and on the track's Note icon in the layer list. The tails of held notes stay grey, so that a tail never hides a line or a circle of its own colour further along its row, and the minimap keeps its two colours. Where two Tracks with the same Note icon share a cell, the one higher in the layer list gives the mark its colour. Colour 1 is the theme's secondary layer colour itself, and a Track that stores none is colour 1. Only the person's own pick changes it: a new Track starts on colour 1. A number and never a colour: what it looks like is the answer of the theme in use, so a song passed to someone else reads in their theme. It joins the Note icon (border, circle, line) and never replaces it.
_Avoid_: layer colour, custom colour (nobody picks a colour, only a number), tint

**Track Palette**:
The colours the Track Colours stand for in the theme in use, worked out by the app from that theme: hues spread round the whole colour wheel from the theme's secondary layer colour, in the theme's own lightness and strength, leaving out hues too close to the current track's colour. Never an entry of a theme's settings and never stored in a song, so a Track Colour's hue differs from theme to theme while its number stays.
_Avoid_: theme colours (the theme's own entries), VSRG track colours (hex values a chart stores)

**Complexity**:
How hard a song is to play by hand on its Shape, derived from its audible Tracks (obeying Mute and Solo, ignoring Stranded Notes, and counting held Duration only on instruments with Sustain) — never authored or stored in the song file. Expressed at a glance as a 1–5 level (Very easy to Very hard) alongside a five-pillar breakdown (Pace & bursts, Chords & holds, Movement & jumps, Two-hand coordination, Rhythm & patterns), hand style (one hand, either, or two hands) and the fingers per hand the song's chords need (1–4). The level is graded for a beginner: one finger per hand, or two when the chords need them, on one hand or both, whichever is easier. Nobody plays with five fingers of a hand; more fingers marks a more advanced player. Distinct from a VSRG chart's 1–10 Rating.
_Avoid_: difficulty (overloaded with VSRG Judgment Difficulty), press rate (the retired placeholder metric)

**Complexity Layout**:
The physical 2D button geometry and hand-comfort rules (positions, comfortable one-hand span, finger spacing, optional grip and travel cost overrides) that teach the Complexity engine how human hands move on a Shape — one per Shape (`genshin-3x7`, `sky-3x5`, `genshin-2x4`, or a future straight piano).
_Avoid_: keyboard layout (overloaded with Label Set and user keybinds)

**Keyboard Fit**:
How much of a song one keyboard can play: the largest share of its counted notes that a single instrument of the game, set to a single Basepoint, has a key for. Derived from the audible Tracks as Complexity is (Mute and Solo obeyed, Stranded Notes left out) — never authored or stored in the song file. A note of a Pitched Button fits wherever a Pitched Button sounds its Note Number, so Tracks on different instruments fit together while their notes stay on keys one keyboard holds, and a song moved whole to another Basepoint fits as it did. A note of an Assigned Button fits only its own Track's instrument at that Track's Basepoint: its number is an identity, never a pitch. A Track on an instrument with no Pitched Button (a drum, an SFX pad) is accompaniment, left uncounted while the song has any other note. A song that fits whole (100%) can be played by one person on one instrument.
_Avoid_: range, playable range (overloaded — see Addressable Span and Editable Zone), coverage

**Last Editor**:
The person a song names as the last to change its notes while signed in: their profile's ID, with the handle and display name their public profile showed then, and the Notes Fingerprint (the Song Library's measure of the same notes) of the notes as they left them. It is unsigned, so always a claim, and it is never cleared: notes that no longer match its fingerprint read as changed since.
_Avoid_: author (the Song Library's word for whoever published a song), creator, owner, edited by (the field's working name)

### Composer Views

**Pro View**:
The composer canvas mode that renders the absolute Note Number axis directly: one row per semitone, every track's notes visible at their true numbers, notes editable by tapping the canvas itself. A per-user choice, never a property of the song — any song opens identically in either view. Surfaced to users as "PRO composer"; Pro View stays the canonical term in code and docs.
_Avoid_: piano roll (no key column; columns, not free time), expanded/pure view

**Compressed View**:
The composer canvas' default mode: the Song Grid's rows only, every note folded onto its grid row (off-scale numbers nearest-row with an accidental hint). The only view that existed before the Pro View. Surfaced to users as "Normal composer"; Compressed View stays the canonical term in code and docs.
_Avoid_: normal/classic view (as internal terms — "Normal composer" is only the label)

**Editable Zone**:
The band of Note Numbers the current track can voice at its effective Basepoint, from lowest to highest addable number. A property of (instrument, Basepoint) — it moves with Basepoint changes and instrument swaps, never with the song's content. Rows inside it that map to no button belong to the zone but accept no notes.
_Avoid_: range (overloaded: MIDI bounds, octave ranges), reach, instrument span

**View Lock**:
The Pro View's vertical framing toggle. Locked (the default) pins the frame to the current track's Editable Zone, centered, with no vertical scrolling; unlocked frees panning over the whole axis, and zooming — which is taking the frame into your own hands — unlocks by itself. An unlocked frame moves only by the user's own hand: a layer switch, instrument swap, or Basepoint change redraws the zone and moves the camera nowhere. Re-locking returns the frame to the zone, zoom reset included. Horizontal scrolling is never its business.
_Avoid_: scroll lock (horizontal scrolling is unaffected)

**Column Ruler**:
The scale across the top of the Pro View canvas: one pressable position per column, labelled at intervals with the timestamp its column begins at. Pressing a position selects that column, sounds it, and brings the canvas to it — the Pro View's only click-to-select surface, since a tap on the notes stage there edits a cell instead. It is addressed in columns and never in time: no press lands between two columns, and on a fast song two adjacent labels may print the same timestamp.
_Avoid_: timeline (the whole-song minimap above it), time ruler (it measures the column axis, not the clock), scrub bar

### Composer Canvas Gestures

**Flick**:
A notes-stage drag released while the hand is still moving fast: release velocity, measured over the gesture's trailing instant, at or above the flick threshold. Launches a Coast; a slower release settles on the nearest column as ever. Exists only while smooth scrolling is on and the song is stopped.
_Avoid_: swipe (any drag), fast drag (the drag itself is not the Flick — the release is)

**Coast**:
The decaying glide a Flick launches. Its landing column is fixed at the moment of release — travel derived from release speed, rounded to a whole column, clamped to the song — and it selects columns as it passes them exactly as the drag it continues, never sounding them.
_Avoid_: momentum/inertia scrolling (say Coast for the glide itself)

**Catch**:
A press on the notes stage while a Coast is running. The press itself is the grab: it halts the Coast where it is and owns the scroll from that instant. Released without movement it is a stop, never a click — it selects-and-sounds nothing.
_Avoid_: tap-to-stop "click" (a Catch never takes the click path)

**Duration Hold**:
The press that opened the duration popover — on a keyboard key, a Pro View cell, a physical note key, or a held MIDI note — for as long as it stays down. While it lasts, sustain length is edited by whole-column increments from the span it opened at: one column per visible column-width of pointer travel, and one column per column the selection moves underneath it, from any source (canvas scroll, a Ruler Scrub, wheel, the < > buttons, shortcuts). Column changes never dismiss the popover while it lasts, and neither does a press outside it — a second finger scrolling the canvas IS such a press, and it is part of the gesture. A layer change still dismisses, and so does playback starting: the transport moves the selection on its own, and a hold it drove would grow the span one column per tick. The Hold ends with the release — the popover outlives it.
_Avoid_: drag-to-resize (suggests grabbing the tail and snapping it to a position — a Duration Hold only ever increments), snap-to-column

**Ruler Scrub**:
A drag along the Column Ruler. The canvas holds still and the selection follows the finger — the Playhead with it, standing on the column under the finger and riding the release's settle back to its anchor — sounding each column it passes, rate-limited, so a fast sweep is a sparse run through the song rather than every column it crossed at once. The exception is the two edge bands, over the < > column buttons: hold the finger in one and the canvas creeps toward the song's start or end — faster the deeper the push, and faster still past the canvas' edge, over the panels beside it, up to one top speed at the window's edge — while the selection rides the column passing under the held finger. The RELEASE is what moves the canvas: it settles on the column the finger landed on. While the song plays it sounds nothing and is a moving seek, like every other manual move.
_Avoid_: scrubbing (alone — the minimap above scrubs silently and never carries the selection under the finger), drag-to-select

**Carried Note**:
A note following a right-button drag across the composer canvas, in either view: a new note, or one of the current track's notes picked up by any cell of its span, keeping its offset from the pointer. It is not part of the song while it is carried — the song stays untouched until the drop, which writes the whole placement or move as one Undo Step. A right press becomes a carry only by moving past the stage's drag slop; one released before that is a toggle, and a carry's release never removes a note. It stands only on rows the current track can voice, and sounds on the press and on each row it reaches regardless of Mute and Solo. It exists only while the song is stopped: right presses do nothing during playback. The wheel scrolls the canvas under it, and holding it near the canvas' left or right edge creeps the canvas that way, as the Ruler Scrub's edge bands do. Its release always drops it where it is drawn, wherever the pointer is; it is abandoned, writing nothing, only by Escape, the system cancelling the pointer, or the composer changing under it (playback starting, a layer switch, the song locking).
_Avoid_: dragged note, ghost note (the add-page button's ghost page), preview note

**End Drag**:
A drag that starts on a note's end handle — the right third of its last column, a one-column note included, on instruments with Sustain only — with either mouse button, and sets its Duration so the note ends at the column under the pointer. A left press on the handle stays an ordinary press until it moves past the drag slop. Distinct from the Duration Hold, which grows a span by how far the pointer travels; an End Drag snaps the end to a position, and like a Carried Note leaves the song untouched until the release writes the new Duration as one Undo Step, scrolls the canvas the same way, and is abandoned the same way. A mouse on a resizable note is shown a grip on its end, and over the end handle itself a horizontal resize cursor.
_Avoid_: tail drag (a right press on the rest of the tail picks the note up instead), resize hold

### Composer Editing

**Undo Step**:
One user-meaningful unit of reversal in the composer's history. Everything the song file records — notes, spans, tempo changers, breakpoints, columns, Basepoints, bpm, reverb, the track roster and every per-track field, the song's name — changes inside some Step; cursor state (selected column, active layer, view framing, tools selection) never makes one, the selected column being persisted notwithstanding. A gesture is one Step however many edits it performs — a Duration Hold's whole life is a single Step, and so is a run of instrument picks in the layer panel, each made from the instrument the run started on (picking the original back leaves no Step at all). Undoing or redoing a Step also returns the selection to the column the edit was made at, without sounding it. The VSRG Composer has its own history of the same Steps over a chart: Hit Objects, tracks, length, bpm, keys, the Basepoint, Judgment Difficulty, breakpoints and the background song with its hide and mute switches each change in some Step; the snap and the chart's name never do. A dragged Hit Object, a key held while stopped, a slider drag in a track's settings and a Take are each one Step, and undoing one brings the canvas to where the edit was only when that place is off screen.
_Avoid_: history entry (implementation-flavored), snapshot (the retired whole-song-copy mechanism)

**Cut**:
The tools panel's way to move notes. It marks the notes of the selected columns (every layer's, or the current layer's) and changes nothing in the song: the marked columns keep sounding under a dashed band. The paste that follows moves them, taking them out where they were in the same Undo Step that puts them where it lands, so one undo puts them back. Given up before a paste — Clear selection, or the tools closing — it has changed nothing and leaves nothing to undo. It follows its notes, never their column numbers: edits made in between, undo included, leave it aimed at the same notes, and the paste takes out those still in the song. What it pastes is the notes as they were cut. It moves once: after its paste, and in any other song, the clipboard pastes as a copy.
_Avoid_: move (the tools' up/down buttons move notes between rows), drag (a Carried Note), erase (takes notes out with no paste)

**Savepoint**:
The position in the composer's undo history that equals the saved file. Whether the song has unsaved changes is derived from it: the song is dirty exactly when it does not sit at the Savepoint — so undoing back to it makes the song clean, and nothing prompts about changes that were undone. A Savepoint can become unreachable (evicted past the history's cap, stranded in a redo branch a new edit cleared, or taken mid-gesture — an autosave landing inside a Duration Hold writes a file no Step boundary describes), which correctly leaves the song dirty until the next save. The VSRG Composer keeps a Savepoint on its chart's history the same way; a chart whose background song changed it as it opened (the song is gone, or the chart grew to its length) opens with its Savepoint unreachable, dirty with nothing to undo.
_Avoid_: changes counter (the retired increment-only dirtiness), save flag

### Player

**Player**:
The page that plays the person's songs and lets them practice them, in three modes: Play, Practice and Approach. The code, its address (`/player`) and this glossary call it the Player; the interface calls it **Play & Practice**, and each language names it the same way, by what the person does there ("Tocar y practicar", "演奏与练习"), never as a music player.
_Avoid_: Player in interface text (it reads as a music player, and the Listen mini player is one), Play & Learn (it promises lessons the page does not give)

**Section**:
The contiguous stretch of Sheet Frames a player run performs — play, practice and approaching all share its frame-snapped bounds. It is independent of Loop, which only auto-restarts the Section when a run finishes.
_Avoid_: loop range (Loop is the repeat toggle, not the bounds), range (overloaded — see Editable Zone), selection

**Chunk**:
One playable instant of a song in the player: the near-simultaneous notes merged into a single group. The unit practice advances by and the unit the sheet draws by.
_Avoid_: column (composer-side), chord (a Chunk may hold one note)

**Sheet Frame**:
One Chunk drawn as a tile of the player's visual sheet. The frame-granular handle for the Section: a frame can start it, end it, or be sought to. Exactly one frame is marked as the run's own: while the player performs it is the frame being HEARD, which keeps the mark until the next frame is heard to begin; while the user performs it is the frame being asked for, which keeps the mark until every note in it has been played.
_Avoid_: frame (alone, ambiguous with animation frames), sheet tile

**Sheet Card**:
The card holding the Sheet Frames above the player keyboard — the current page inline, the whole song when fullscreen. Section bounds render on it as brackets; frames outside the Section stay visible, dimmed.
_Avoid_: visual sheet (the setting's name for the feature, not the surface)

**Retargeted Run**:
A player run of a song moved onto the user's own instrument, Instrument Settings, Basepoint and reverb, which the "don't sync the song's instrument and pitch" setting asks for. Every track moves by button, as an instrument swap plus a Basepoint change: notes keep their keys, and one the user's instrument has no key for strands. Tracks keep their volume, Mute and Solo, and the stored song never changes.
_Avoid_: transposed song (the notes move by button, not by one interval), unsynced song

### Composer Playback

**Transport**:
The engine that turns a song's columns into committed audio and advances the Sounding Column. Owns playback time; knows nothing about which notes sound — that stays with the composer.

**Playhead**:
The mark standing on the column the composer is on — the Sounding Column while the transport runs, the selected column at rest. A column's mark and not a place on the canvas: it normally stands at its anchor (the canvas' centre in the Compressed View, a quarter across in the Pro View) and the columns move under it, but a Ruler Scrub takes the selection off that anchor and the playhead goes with it. Absent entirely when smooth scrolling is off, where the selected column's own overlay marks it instead.
_Avoid_: cursor (the ruler's hover mark), scroll position (the fractional coordinate under it)

**Sounding Column**:
The column whose notes the listener is hearing right now — what the selected column _means_ while the song plays. Every playback surface (keyboard flash, playhead, sustain recording, end-of-song) agrees on it by definition.
_Avoid_: current column (ambiguous with edit-time selection), playhead column

**Committed**:
Audio already handed to the audio clock ahead of being heard. Committed audio is retractable until the moment it starts sounding; once started it always rings out — deleting a note never silences its in-flight sound.
_Avoid_: scheduled (says when it was decided, not whether it can still be taken back)

**Audition**:
Pressing or selecting a track sounds that track's notes in the selected column, as taps — regardless of Mute and Solo, and silent while the song is playing.
_Avoid_: preview (the column's own, which is every track at once and obeys Mute/Solo)

### VSRG

**Lane**:
One of a VSRG chart's 4 or 6 vertical columns — the thing a key is bound to and a hit object falls down. A hit object's lane is stored as its `index`. A Lane is a position on the screen and nothing else: it carries no fixed pitch, no instrument, and no meaning that survives from one chart to the next.
_Avoid_: key (that's the physical/on-screen key bound to a Lane), column (reserved for the composer's time grid), track (a VSRG track is an instrument, not a Lane)

**Hit Object**:
One scored press in a chart: a Lane, a timestamp, the Note Numbers it sounds when hit, and a hold duration (0 = a tap). Its notes are a set, so one press can sound a whole chord.

**Backing**:
What the audio song still sounds while the chart is played — every background track that is not muted. The listener hears the Backing whatever the player does; it is the part of the song the chart is not responsible for.

**Performed Track**:
A background track the chart has taken over: muted, so it makes no sound of its own, with every one of its notes carried by some Hit Object. Muting is _earned by coverage_ — a track whose notes the chart does not fully cover is never muted; it stays in the Backing and the chart doubles it instead. So a note is either performed by the player or sounded by the Backing, never neither. Coverage counts a note's sustain too, but only where the sustain is audible: turning a held note into a tap breaks coverage on an instrument whose config declares `sustain`, and costs nothing on one whose sound is a one-shot anyway.
_Avoid_: muted track (states the mechanism, not the contract — a hand-muted track with no chart over it is silence, not a Performed Track)

**Doubling**:
What a chart does to a track it could not fully cover: the track keeps playing in the Backing and the Hit Objects sound the same notes in unison with it, so a press accents the music and a miss costs only score. The fallback whenever coverage is not earned — and, because nothing is riding on it, the mode in which the chart is free to be as sparse as it likes.
_Avoid_: decoration (understates it — a Doubling still sounds the right notes at the right time)

**Chart Level**:
The generator's input knob: Easy, Normal, or Hard. It says how demanding a chart to aim for, not how hard the result turned out — that is the Rating. Its top end is deliberately short of the scale's top: the generator aims at charts that stay doable, and leaves the hardest band to hand authoring.

**Rating**:
How hard a chart actually is, 1–10, computed from its Hit Objects by the hardness metrics. A property of any chart, hand-made or generated, derived rather than authored — so it can never disagree with the notes it describes. Distinct from Judgment Difficulty: Rating says how hard the chart is to play, Judgment Difficulty says how forgiving the scoring is.
_Avoid_: difficulty (taken — see Judgment Difficulty), star rating (another rhythm game's name for the same idea, not ours)

**Strain**:
The running load one Lane is under: it spikes when that Lane is pressed and decays with time, so repeated presses in one Lane pile up while the same count spread across Lanes does not. It is what makes Rating measure difficulty rather than note count, and it is per-Lane by definition — a chart's hardest moment is a moment some Lane is hot, not a moment the whole chart is busy.

**Judgment Difficulty**:
The 1–10 song setting that scales the judgment windows — how far off a press may land and still earn each rating. It is authored, saved with the song, and independent of both Chart Level and Rating: a hard chart may be scored leniently and an easy one strictly.
_Avoid_: accuracy (that's the achieved result, not the setting)

**Take**:
Everything tapped in from the keyboard in the VSRG Composer between starting and stopping playback: one Undo Step, however many Hit Objects it placed and held. It begins with the first key tapped while the chart plays and ends when playback stops, or when the last held key comes up if that is later. Undo and redo wait while a Take is open.
_Avoid_: recording (the Player's Record is another thing), session

### Songs Panel

**Songs Panel**:
A page's list of the person's own songs, grouped by folder, with its search and filters: the Player, the Composer, the VSRG Player, the VSRG Composer and the Sheet Visualizer each have one. Each row is the page's own: on most pages it carries that page's actions for one song, on the Sheet Visualizer it only opens the song. A list that only picks a song for something else (the error page's, the VSRG Composer's audio-song picker) is not one.
_Avoid_: song menu (that is the "⋯" of one row), song list, library (the Song Library is the published catalogue)

**Selection**:
The set of songs ticked in one Songs Panel, and the panel's state while that set is open: every row is a tick row, every folder header a tick for its songs, and the panel offers only the actions that apply to many songs at once (move to a folder, move to the account, keep on this device, download, delete). Only a panel whose rows carry a song's actions has one, so the Sheet Visualizer's does not. It belongs to the panel and is never stored: it ends when one of its actions finishes, when it is closed, or when the page is left, and it outlives the menu closing. A ticked song stays listed whatever the search and the filters say, and a closed folder counts its ticked songs on its header, so no ticked song is ever unaccounted for.
_Avoid_: select mode, multi-select (the Selection is both the set and the state), chosen songs (the Account move list's word, a choice capped by the Allowance's room)

### Shell

**Home**:
The app's front door: the screen listing every page (the big Composer and Player cards, the smaller page links, first-visit welcome). It lives at the site root and is where the home button leads; it works in any orientation. It was an overlay popup before it became a page — "Home popup" names that dormant variant.
_Avoid_: main page (the player was historically the "Main" page; Home is not the player), home menu (it no longer opens over a page)
