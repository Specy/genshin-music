# A VSRG player that is easier to use

Status: chosen
Started 2026-12-08.

## The spark

"Let's plan a redesign of the thing in general to make it be easier to use, bringing in design and
functionality things from how similar rhythm games are usually." Said right after the player was
made playable upright on phones (keys always in the columns) and the user asked whether a whole
column can be tapped. It can't: only the bottom strip of each column (about 68px) takes taps.

What they seem to be reaching for: the player should feel like a proper rhythm game that people
already know how to play, on a phone held upright or at a keyboard, by borrowing what players expect
from other games of the kind.

## Where it stands

Chosen: A, built as below. Four directions were offered as sketches. Today's player, for reference:
notes are coloured rings falling down a plain dark column with no lanes or hit line drawn; the keys
at the bottom are the target; a hit plays the note's own sound over the song's backing; judgment
word in the middle, combo top left, score top right, stop and restart top right; no pause; results
panel with a grade letter, accuracy, counts, max combo and retry; speed is set as "approaching time"
in milliseconds; songs are picked from a plain list in the menu.

## Sketches

- **A. Tidy what's there** (does less than imagined): draw lanes and a hit line, light the lane you
  press, let the whole lane take taps, add pause with a 3-2-1 resume. Reaction: drawn to it first;
  asked where exactly the press is meant to land (circle touching the line, or inside the circle).
- **Where the moment is** (follow-up on A): today the exact moment is the falling circle sitting
  fully on the key circle (same size, bottom edges aligned). A circle is big in time: about 140ms of
  travel on a 390x844 phone and about 190ms on a 900px-tall desktop at the default 2000ms approach,
  against an Amazing window of ±46ms (difficulty 1) to ±25ms (difficulty 10). So pressing when it
  first touches the key is a Great, not an Amazing. Three models offered: (1) covers a target
  (StepMania, today), (2) thin bar on a line (osu!mania, Quaver, Project Sekai, DJMAX), where
  touching and on-the-line are nearly the same moment, (3) circle plus a line, which is ambiguous
  (touching vs centred about 70ms apart on a phone) and is what sketch A accidentally drew.
  Reaction: chose circles on target rings.
- **B. Mobile lane game** (Project Sekai, Deemo, Cytus): a tilted highway, flat bar notes, a thick
  hit line raised above the thumbs, tap anywhere in the lane, big combo in the middle, early/late
  under the judgment. Reaction: left behind when A was chosen.
- **C. PC rhythm toolkit** (osu!mania, Quaver, Etterna): bar notes and receptors, a hit-error bar,
  judgment counters, scroll speed as a plain multiplier, mods (rate, no fail, mirror, random),
  offset calibration. Reaction: left behind when A was chosen.
- **D. Learn the song** (Claude's angle, tied to what the app is for): slow down, loop a section,
  note names on the notes, a "next" hint, no fail; the rhythm game as a way to learn a song for the
  in-game instrument. Reaction: left behind when A was chosen.
- **Beyond the play field** (Claude's additions): song select with a preview playing, the chart's
  level and your best grade on each row, Full Combo / All Perfect marks; a "tap to the beat" offset
  wizard; results with "again" and "next song"; a first-run tutorial chart; an autoplay demo before
  you try; any song in the library playable with a chart made for it on the spot (goes further than
  they would dare). Reaction: left for later.

## Outcome

A, "tidy what's there", chosen 2026-12-08 with three calls the user made:

- **Notes stay circles, on target rings.** The moment to press is the note covering its lane's
  ring, as today, but the ring is drawn where the note lands and the note is no longer hidden
  behind the key at that moment.
- **The whole lane takes taps** on touch screens; the menu, pause and score stay tappable above it.
- **One pause button with a menu**: today's stop and restart become a single pause button; paused,
  a panel offers Resume (3-2-1 countdown), Restart and Quit.

Plus the rest of A as sketched: lanes drawn, the lane you press lights up.

Left behind for now: B (tilted highway, bar notes), C (hit-error bar, mods, counters), D (practice
tools), and the ideas beyond the play field (song select with preview and best grades, offset
helper, tutorial, autoplay demo, charts made on the spot).

## Open questions

- Is the phone upright the main place this is played, or one of several?
- Which of the left-behind ideas come next, if any?

## Next

- A built in the working tree the same day (uncommitted).
- Then, the same day, at the user's "do all those" on Claude's recommendation of what next (all
  uncommitted): any library song is playable through a chart made from it (level and lane count
  chosen, one fixed seed); the song list shows each chart's level, lanes, length and personal best
  (FC/AP marks), with bests kept on the device and a "New best" on the results; Early/Late under the
  judgments, the results' "you pressed N ms late, Adjust timing", a new Timing offset setting and a
  tap-along timing helper; speed as a multiplier (Scroll speed 0.5x-4x, replacing the approach time
  in ms); lane letters only when a keyboard is in use. B, C and D are still left for later.
