# AM Arranger — design notes

Technical reference for contributors. For what the extension does and how to use it, see
[README.md](README.md). This document describes the current architecture only.

## Core principle: no duplication

AM Arranger never creates clips. The user spreads a core loop across the timeline
natively in Live (select the loop, **Cmd+Shift+D** to duplicate), which preserves every
clip property perfectly and sidesteps every SDK duplication limitation (see below). The
extension only reads the resulting arrangement, then **checks** it and **reduces** it by
muting clips that shouldn't play in a given part.

## Assumptions about the Live Set

- Arrangement View, one open Set.
- The core loop starts at bar 1, with a length of exactly 4, 8, 16, or 32 bars.
- The user has already duplicated the loop natively (Cmd+Shift+D) far enough for the
  planned song structure.
- For per-sub-block muting to work, the duplicated clips should align to sub-block
  boundaries (their length is a multiple of the sub-block size).

## Wizard flow

A single modal webview with three internal pages. It only collects decisions; all Live
mutations happen in the final Apply step (the SDK doesn't allow doing anything in Live
while a modal webview is open).

1. **Setup** — loop length (4/8/16/32 bars), sub-block size (4 or 8, ≤ loop length),
   tracks to exclude (groups shown as collapsible headers, propagate to all children),
   "delete empty tracks" (protects groups and excluded tracks).
2. **Song structure** — a "Custom" scratch structure or a saved preset, plus a custom list
   of blocks (name, color, length as a multiple of the loop length). Blocks can be
   reordered by dragging a handle, and blocks sharing a name can be linked so their
   active-track selection is defined once and shared. All presets — including the starter
   set the host seeds on first run (see "Presets" below) — are user-deletable.
3. **Define parts** — for every sub-block, pick which tracks are active: click a row to
   toggle it, shift-click to toggle a contiguous range, or use Cmd/Ctrl+A (select all
   active), Cmd/Ctrl+C / Cmd/Ctrl+V (copy/paste a part's whole selection onto another
   part). Group tracks are shown as a single toggle row above their children (see "Groups"
   below).

Cancel/Escape/× at any point sends `{ __action: "remember", plan }` instead of `null` —
nothing is applied, but the current settings are still persisted so the wizard reopens
with the same state next time.

## Apply

Given the plan (§ Data model below), with `subLen = subBars * 4` beats and
`totalBeats = Σ block lengths`:

1. **Check** — the arrangement must be spread out far enough. Coverage is measured at the
   *second*-farthest relevant track's `endTime`, not the maximum: a single outlier clip
   (e.g. a long pad or leftover clip) would otherwise make the check pass even though the
   rest of the arrangement isn't actually duplicated far enough. A tolerance of one loop
   length is allowed. Intentional gaps (an active track with no clip in a specific
   sub-block) are not checked — only the overall spread matters. If the check fails,
   nothing is changed and a message tells the user how far to duplicate.
2. **Reduce** — for each sub-block, clips on tracks that aren't active there are muted
   (`clip.muted = true`); active tracks are left untouched. All mutations run inside a
   single `withinTransaction`, producing one undo step.
3. **Idempotent mute ownership** — AM Arranger records which clips *it* muted (`owned`,
   keyed by track id + clip start time). Before reducing again, every clip it previously
   owns is unmuted first (the "baseline"), then reduction runs fresh. Clips the user muted
   manually are never recorded as owned, so they're left alone in both directions — this
   is what makes muted-by-user clips persist and muted-by-AM-Arranger clips correctly
   become audible again once a track is set active.
4. **Trim overflow** *(optional, destructive, off by default)* — clips beyond
   `totalBeats` are removed via `clearClipsInRange`, which truncates a clip straddling the
   boundary cleanly.
5. **Cue points** *(optional, on by default)* — one cue point per block, named after the
   block, placed at its start beat. Idempotent by position: cue points at the target beats
   and at the previously-used beats are removed before creating new ones, so unrelated
   cue points elsewhere are never touched. Cue points have no color property. The
   previously-used beats (`cueBeats`) are persisted in the state file alongside the plan,
   so cleanup still works correctly after an extension reload or Live restart.

A progress dialog (`ui.withinProgressDialog`) wraps steps 2–5 once the checks in step 1
have passed. If the checks fail (empty structure, no relevant tracks, or the loop isn't
spread out far enough), a small standalone notice dialog (`notice(message)`, a single
message plus an "OK" button — not the main wizard) explains why, then nothing is changed.

## Presets

Built-in starter presets (club track, radio edit, hypnotic techno, …) are defined once in
the host (`BUILTIN_PRESETS`) and merged into the user presets file the first time it's
read without a `seeded: true` marker — this covers both "no presets file yet" and "a
presets file that predates this feature," merging in any starters that don't collide by
name with presets the user already has, then persisting with `seeded: true` so it can't
happen again even if every preset is later deleted. From that point on starters are
indistinguishable from presets the user saves themselves: same storage, same delete
mechanism, no separate "protected" category and no restore path. The webview's own
`PRE`/built-in list was removed — the dropdown only ever shows "Custom" plus whatever
`userPresets` the host sends in the snapshot.

The wizard also remembers which preset (if any) was selected (`Plan.selectedPreset`), so
cancelling or applying while a named preset is active and reopening later re-selects that
preset in the dropdown instead of silently treating it as an edited "Custom" structure. If
the referenced preset has since been deleted, it falls back to treating the last-known
blocks as "Custom".

## Groups

`track.groupTrack` returns the same SDK object instance as the corresponding entry in
`song.tracks` (objects are cached by handle), so group membership is detected by identity
comparison rather than name matching. A group track itself is never "relevant" (it holds
no clips) and has no active/muted state of its own:

- In the exclude list (step 1), a group is shown as a header; its checkbox toggles all
  descendant tracks.
- In "Define parts" (step 3), consecutive tracks sharing a group are preceded by a
  toggle row showing "n / m active"; clicking it sets all of that group's tracks active,
  unless all are already active, in which case it mutes them all.

## Data model — the plan (webview → host)

```jsonc
{
  "loopBars": 8,
  "subBars": 8,
  "excluded": [3],                  // indices into song.tracks
  "blocks": [
    { "name": "Intro", "color": "#3B82F6", "bars": 8, "link": null },
    { "name": "Drop",  "color": "#DC2626", "bars": 16, "link": 1 }
  ],
  "parts": [
    { "key": "b0_0", "name": "Intro", "active": [0, 1, 2] },
    { "key": "g1_0", "name": "Drop", "active": [0, 1] }
  ],
  "cuePoints": true,
  "trimOverflow": false,
  "savePresetName": "My structure",  // optional
  "deletePresets": [],                // optional
  "selectedPreset": null               // preset name active in the dropdown, or null for "Custom"
}
```

Track references are plain indices into `song.tracks` (resolved as `id` in the snapshot
sent to the webview). Part `key` is `b<blockIndex>_<subIndex>` for unlinked blocks or
`g<linkGroup>_<subIndex>` for linked ones, deduplicated so linked blocks share one entry.

## SDK facts and gotchas (verified)

- `clip.muted = true` is equivalent to Live's deactivate shortcut (`0`) — reversible,
  content preserved.
- `clip.color`, `clip.startTime`, `clip.endTime` are `BigInt`/`number` at the type level
  but should be coerced with `Number(...)` defensively before arithmetic or bit ops.
- There is no `Track.color` in the API (only `Clip.color`) — a track's "color" swatch in
  the UI is read from its first arrangement clip.
- `Track.clearClipsInRange(start, end)` truncates a clip straddling the boundary cleanly
  and preserves its properties; it's async.
- `Clip.startTime`/`endTime`/`duration`/markers are read-only — clips can't be moved or
  resized, only recreated. This is why block lengths must be multiples of the loop
  length: any other length would shift the loop's phase, which can't be corrected.
- `api.withinTransaction(fn)` bundles **synchronous** mutations into a single undo step.
  It does not bundle async operations (creation, `clearClipsInRange`, `duplicateTrack`),
  which each get their own undo step.
- `environment.storageDirectory` can be `undefined` in this SDK beta. AM Arranger falls
  back to the first writable candidate: `%APPDATA%\am-arranger` (checked first on
  Windows), `~/Library/Application Support/am-arranger/`, then `~/.am-arranger/`; if none
  is writable, settings/presets persist only for the current session.
- The SDK has no way to detect the host OS directly from the webview. The host passes
  `isMac: process.platform !== "win32"` in the snapshot so the wizard can show the right
  modifier key (Cmd vs. Ctrl) for its keyboard shortcuts.
- A modal webview (`ui.showModalDialog`) communicates exactly once in each direction: the
  snapshot is inlined into the HTML on open, and exactly one JSON string comes back on
  close. No Live access is possible while it's open.
- `manifest.json`'s `version` field must be plain `X.Y.Z` — a `-beta` suffix or similar is
  rejected by Live.
- `manifest.json`'s `name` field is the **display name** Live shows to the user — it's
  automatically prepended to every context-menu action this extension registers (e.g. a
  command titled `"Arrangement Wizard"` appears in Live as `"AM Arranger: Arrangement
  Wizard"`). Registering a title that already includes the display name produces a visible
  double prefix. `package.json`'s `name` is unrelated (npm/node tooling only) and can stay
  kebab-case.

## Known SDK limitations (see README for the user-facing explanation)

No automation/envelopes; no loading of saved effect racks (`.adg`) or third-party
plugins (`insertDevice` only inserts built-in Live devices with default settings); no
freeze/bounce/render-with-effects (only `resources.renderPreFxAudio`, pre-FX only); no
track reordering, grouping, or move API; new tracks are always inserted after the last
selected track.
