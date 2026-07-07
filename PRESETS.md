# AM Arranger — starter presets

Working reference for the song-structure presets AM Arranger seeds into a user's presets
on first run (`BUILTIN_PRESETS` in `src/extension.ts`). Edit this file to add, remove, or
tweak presets, then update `BUILTIN_PRESETS` in the host to match.

These are only *starting* presets — once seeded, they're regular, user-deletable presets
like any the user saves themselves (see [DESIGN.md](DESIGN.md) → Presets). There's no
"protected" or "restore" concept.

## Rules

- **Block length in bars**, always a multiple of the sub-block size (8 by default, or 4).
  It's rounded to the wizard's chosen loop length when a preset loads.
- Block length determines the sub-blocks automatically: 8 → 1 · 16 → A·B · 32 → A·B·C·D.
- **Name** is free text. Blocks with the same name can be **linked** in the wizard (shared
  active-track selection) — e.g. two "Drop" blocks.
- **Color** is a hex value; the palette below keeps the same color per block type.

## Color palette

| Role | Color | |
|------|-------|---|
| Intro | `#3B82F6` | blue |
| Build / Buildup | `#D97706` | amber |
| Drop / Main | `#DC2626` | red |
| 2nd Drop / More Drop | `#DB2777` | pink |
| Develop | `#059669` | green |
| Breakdown | `#7C3AED` | violet |
| Section (A/B) | `#0891B2` | cyan |
| Outro | `#475569` | slate |

## Presets

### Club Track — 144 bars

| # | Block | Bars | Color |
|---|-------|------|-------|
| 1 | Intro | 16 | `#3B82F6` |
| 2 | Buildup | 8 | `#D97706` |
| 3 | Drop | 16 | `#DC2626` |
| 4 | Develop | 32 | `#059669` |
| 5 | Breakdown | 16 | `#7C3AED` |
| 6 | Buildup | 8 | `#D97706` |
| 7 | Drop 2 | 32 | `#DB2777` |
| 8 | Outro | 16 | `#475569` |

### Club Track 2 — 104 bars

| # | Block | Bars | Color |
|---|-------|------|-------|
| 1 | Intro | 16 | `#3B82F6` |
| 2 | Buildup | 8 | `#D97706` |
| 3 | Drop | 16 | `#DC2626` |
| 4 | Buildup | 8 | `#D97706` |
| 5 | Drop 2 | 16 | `#DB2777` |
| 6 | Breakdown | 8 | `#D97706` |
| 7 | Drop | 16 | `#DC2626` |
| 8 | Outro | 16 | `#475569` |

### Radio / Short Edit — 88 bars

| # | Block | Bars | Color |
|---|-------|------|-------|
| 1 | Intro | 8 | `#3B82F6` |
| 2 | Buildup | 8 | `#D97706` |
| 3 | Drop | 16 | `#DC2626` |
| 4 | Develop | 16 | `#DB2777` |
| 5 | Breakdown | 8 | `#7C3AED` |
| 6 | Buildup | 8 | `#D97706` |
| 7 | Drop | 16 | `#DC2626` |
| 8 | Outro | 8 | `#475569` |

### Experimental — 96 bars

| # | Block | Bars | Color |
|---|-------|------|-------|
| 1 | Intro | 16 | `#3B82F6` |
| 2 | Section A | 16 | `#0891B2` |
| 3 | Develop A | 16 | `#9333EA` |
| 4 | Section B | 16 | `#0891B2` |
| 5 | Develop B | 16 | `#059669` |
| 6 | Outro | 16 | `#475569` |

### Hypnotic Techno — 176 bars

| # | Block | Bars | Color |
|---|-------|------|-------|
| 1 | Intro | 32 | `#3B82F6` |
| 2 | Buildup | 16 | `#D97706` |
| 3 | Drop | 32 | `#DC2626` |
| 4 | Breakdown | 16 | `#7C3AED` |
| 5 | Buildup | 16 | `#D97706` |
| 6 | Drop | 32 | `#DC2626` |
| 7 | Outro | 32 | `#475569` |

## Wiring

Each preset is an entry in the `BUILTIN_PRESETS` array in `src/extension.ts`, with a
`name` and a `blocks` list of `{ name, color, bars, link }` objects, e.g.:

```ts
{
  name: "Club track",
  blocks: [
    { name: "Intro", color: "#3B82F6", bars: 16, link: null },
    { name: "Buildup", color: "#D97706", bars: 8, link: null },
    { name: "Drop", color: "#DC2626", bars: 16, link: null },
    { name: "Develop", color: "#059669", bars: 32, link: null },
    { name: "Breakdown", color: "#7C3AED", bars: 16, link: null },
    { name: "Buildup", color: "#D97706", bars: 8, link: null },
    { name: "Drop 2", color: "#DB2777", bars: 32, link: null },
    { name: "Outro", color: "#475569", bars: 16, link: null },
  ],
}
```

`BUILTIN_PRESETS` is only read once, to seed a user's presets file
(`am-arranger-presets.json`) the first time it's empty. After that, all presets — starter
and user-saved alike — live in that one file alongside the last-edited custom structure
(`am-arranger-state.json`) — see [DESIGN.md](DESIGN.md).
