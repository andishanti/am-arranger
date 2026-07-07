# AM Arranger

An Ableton Live 12 extension that turns a short core loop into a full song
structure — without ever duplicating your audio or MIDI.

You build the loop natively in Ableton (select it, hit **Cmd+Shift+D** to duplicate it
across the timeline). AM Arranger then walks you through a wizard to define the song
structure and which tracks play in each part, and applies that structure by muting the
clips that shouldn't play — leaving everything else untouched.

## What it does

- **Setup** — set your loop length and reduction granularity, exclude tracks that
  shouldn't be part of the structure, delete empty tracks.
- **Song structure** — start from a genre-style preset (club track, radio edit, hypnotic
  techno, …) or build your own blocks. Blocks with the same name can be linked so you only
  define their track selection once. Save your own structures as reusable presets, and
  delete any preset — including the ones AM Arranger ships with — you don't need.
- **Define parts** — for each part (or sub-block, for long blocks), choose which tracks
  are active: click a row to toggle it, shift-click to toggle a whole range, or use
  Cmd/Ctrl+A, Cmd/Ctrl+C and Cmd/Ctrl+V to select, copy, and paste a part's selection onto
  another one. Tracks inside a group can be toggled together with one click.
- **Apply** — checks that you've duplicated the loop far enough, mutes the clips that
  shouldn't play in each part (in a single undo step), and optionally trims overflow past
  the end of the structure or drops a cue point at the start of every block.

## Screenshots

**1. Setup** — loop length, sub-block size, and which tracks to exclude.

<img src="docs/screenshot-1-setup.png" width="640" alt="Setup step: loop length, sub-block size, and excluded tracks">

**2. Song structure** — a preset loaded as linked blocks, with a sub-block tile overview.

<img src="docs/screenshot-2-structure.png" width="640" alt="Song structure step: a preset loaded as linked blocks with sub-block tiles">

**3. Define parts** — a group and individual tracks toggled active or muted for one part.

<img src="docs/screenshot-3-parts.png" width="640" alt="Define parts step: a group and individual tracks toggled active or muted">

## Requirements

- Ableton Live 12 with Extensions support and Developer Mode enabled
  (Preferences → Extensions).
- A Live Set open in Arrangement View, with a core loop already built at bar 1.

## How to use

1. Build your core loop (e.g. 8 or 16 bars) at the start of the arrangement, with every
   track that should ever play in the song.
2. Duplicate it across the timeline until it's at least as long as the song structure
   you're planning — the easiest way is to click the loop marker (selects the loop range)
   and duplicate with **Cmd+Shift+D** (macOS) / **Ctrl+Shift+D** (Windows).
3. Right-click any track → **AM Arranger: Arrangement Wizard**.
4. **Setup**: confirm the loop length and sub-block size, exclude any tracks that
   shouldn't be touched (e.g. a sidechain or utility track), optionally delete empty
   tracks.
5. **Song structure**: pick a preset or build your own list of blocks (name, color,
   length in bars). Drag the handle to reorder blocks. Click the link icon on two
   blocks with the same name to share their track selection (handy for two "Drop"
   sections). Optionally save the structure as your own preset.
6. **Define parts**: for each part, mark which tracks are active. Groups appear as a
   single row you can click to toggle all their tracks at once.
7. Click **Apply**. AM Arranger mutes the clips that aren't part of the active
   selection, everything else is left alone.

Nothing happens to your Live Set until you click Apply — closing the wizard or pressing
Cancel just remembers your settings for next time. The whole reduction step is a single
undo (Cmd+Z).

## Development

```sh
npm install
npm run build:dev   # type-check + bundle (dev, with sourcemaps)
npm run build       # production bundle
npm start           # build + launch in Live's Extension Host
npm run package     # production build + .ablx package
```

Only one extension can be connected to Live's Extension Host at a time — stop any other
`npm start` first.

## Why does X work this way? / Known limitations

AM Arranger's design is shaped by what the Ableton Extensions SDK can and can't do.
Understanding these limits explains a few choices that might otherwise look surprising.

**Why doesn't AM Arranger duplicate the loop for me?**
The SDK can't move or resize existing clips, and clips it creates itself don't carry
over every property (gain, pitch, reverse, groove, program change, warp settings). Live's
own duplicate (**Cmd+Shift+D** on macOS, **Ctrl+Shift+D** on Windows) keeps all of that
perfectly. So AM Arranger leans on that: you spread the loop natively, and the extension
only reads what's there and reduces it — nothing is ever recreated from scratch. AM
Arranger also can't read an actual time selection from Live (there's no API for it), so it
always assumes the loop starts at bar 1 — it only asks you for the loop's *length*.

**Why does Apply sometimes say the loop "isn't spread out enough"?**
Before touching anything, AM Arranger checks whether your tracks actually reach as far as
the planned structure. It deliberately ignores a single outlier clip (say, one long pad
that happens to run far past everything else) and looks at the second-farthest track
instead, so one stray clip can't make the check pass when the rest of the arrangement
hasn't been duplicated far enough yet.

**Why can't a group be muted directly — only the tracks inside it?**
Group tracks in Live aren't audio/MIDI tracks themselves; they don't hold clips, so
there's nothing on a group to mute or un-mute. In the "Define parts" step, clicking a
group is a shortcut that toggles all of its child tracks together — it doesn't create a
state of its own.

**Why can't AM Arranger reorder or group tracks?**
The SDK has no API to move, sort, or group tracks. Anything involving track order or
grouping has to be done by hand in Live.

**Why is "trim to structure length" a separate, off-by-default checkbox?**
It deletes content permanently (anything past the end of your structure). Muting is
always safe and reversible; trimming is not, so it stays opt-in.

**Do my manually muted clips survive re-applying the wizard?**
Yes. AM Arranger only tracks the clips *it* has muted. Re-applying first un-mutes those,
then re-applies the current selection — clips you muted yourself by hand are never
touched either way.

**Can I delete or edit the built-in presets?**
Yes. The presets AM Arranger ships with (club track, radio edit, …) are seeded into your
presets the first time you use it, and from then on behave exactly like presets you save
yourself — including that deleting one is permanent, the same as in most music software.

**Where are my settings and presets stored?**
In a small JSON file: `~/Library/Application Support/am-arranger/` on macOS,
`%APPDATA%\am-arranger` on Windows (with `~/.am-arranger/` as a fallback on either
platform). If no location is writable, settings and presets still work for the current
Live session, they just won't survive a restart.

**No automation, no audio effects, no rack presets?**
Correct — the SDK doesn't expose automation/envelopes, can't load saved effect racks
(`.adg`) or third-party plugins, and has no freeze/bounce/render-with-effects. AM Arranger
only works with what's already in your arrangement (muting clips, placing cue points,
trimming clip ranges).
