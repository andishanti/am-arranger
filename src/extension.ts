import { initialize, type ActivationContext, type Track } from "@ableton-extensions/sdk";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

// esbuild inlines the wizard HTML as a string (loader ".html": "text").
import wizardHtml from "../ui/interface.html";

/**
 * AM Arranger — Arrangement Wizard.
 *
 * Right-click a track to open a multi-step webview wizard: pick the loop region and
 * relevant tracks, define a song structure, then choose active tracks per part. On
 * completion the extension checks the arrangement and reduces it (mutes clips of
 * inactive tracks) — it never duplicates content itself; the user spreads the core
 * loop natively in Live beforehand (Cmd+Shift+D).
 *
 * The modal webview only communicates once (data in on open, one JSON string back on
 * close) and cannot touch Live while it's open. "Delete empty tracks" therefore closes
 * the wizard, performs the deletion, and reopens it with a fresh snapshot.
 */
type V = "1.0.0";

const BEATS_PER_BAR = 4; // Assumes 4/4 time signature.

interface TrackSnapshot {
  id: number;
  name: string;
  hasContent: boolean;
  color: string | null;
  isGroup: boolean;
  group: number | null; // index of the parent group in song.tracks, else null
}

/** The plan returned by the wizard webview. */
interface Plan {
  loopBars: number;
  subBars: number; // 4 or 8 (reduction granularity)
  excluded: number[]; // indices into song.tracks
  blocks: { name: string; color: string; bars: number; link: number | null }[];
  parts: { key: string; name: string; active: number[] }[]; // deduplicated by key
  cuePoints?: boolean; // add arrangement markers as cue points?
  trimOverflow?: boolean; // delete clips beyond the structure's length (destructive)
  savePresetName?: string; // save the current structure as a user preset under this name
  deletePresets?: string[]; // user presets to delete
  selectedPreset?: string | null; // name of the preset active in the dropdown, or null for "Custom"
}

/** A user-saved preset (stored in `am-arranger-presets.json`). */
interface UserPreset {
  name: string;
  blocks: Plan["blocks"];
}

/** Persisted state (stored in `am-arranger-state.json`). */
interface State {
  plan: Plan; // last wizard settings, used to pre-fill the wizard
  owned: string[]; // clips AM Arranger has muted ("<trackId>:<startTime>")
  cueBeats: number[]; // beats where AM Arranger last placed cue points
}

// Starter presets shipped with the extension. Seeded into the user presets file on first
// run so they can be deleted (or edited) like any other preset — there's no separate
// "built-in, protected" category and no way to restore a deleted one.
const BUILTIN_PRESETS: UserPreset[] = [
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
  },
  {
    name: "Club track 2",
    blocks: [
      { name: "Intro", color: "#3B82F6", bars: 16, link: null },
      { name: "Buildup", color: "#D97706", bars: 8, link: null },
      { name: "Drop", color: "#DC2626", bars: 16, link: null },
      { name: "Buildup", color: "#D97706", bars: 8, link: null },
      { name: "Drop 2", color: "#DB2777", bars: 16, link: null },
      { name: "Breakdown", color: "#7C3AED", bars: 8, link: null },
      { name: "Drop", color: "#DC2626", bars: 16, link: null },
      { name: "Outro", color: "#475569", bars: 16, link: null },
    ],
  },
  {
    name: "Radio / short edit",
    blocks: [
      { name: "Intro", color: "#3B82F6", bars: 8, link: null },
      { name: "Buildup", color: "#D97706", bars: 8, link: null },
      { name: "Drop", color: "#DC2626", bars: 16, link: null },
      { name: "Develop", color: "#DB2777", bars: 16, link: null },
      { name: "Breakdown", color: "#7C3AED", bars: 8, link: null },
      { name: "Buildup", color: "#D97706", bars: 8, link: null },
      { name: "Drop", color: "#DC2626", bars: 16, link: null },
      { name: "Outro", color: "#475569", bars: 8, link: null },
    ],
  },
  {
    name: "Experimental",
    blocks: [
      { name: "Intro", color: "#3B82F6", bars: 16, link: null },
      { name: "Section A", color: "#0891B2", bars: 16, link: null },
      { name: "Develop A", color: "#9333EA", bars: 16, link: null },
      { name: "Section B", color: "#0891B2", bars: 16, link: null },
      { name: "Develop B", color: "#059669", bars: 16, link: null },
      { name: "Outro", color: "#475569", bars: 16, link: null },
    ],
  },
  {
    name: "Hypnotic techno",
    blocks: [
      { name: "Intro", color: "#3B82F6", bars: 32, link: null },
      { name: "Buildup", color: "#D97706", bars: 16, link: null },
      { name: "Drop", color: "#DC2626", bars: 32, link: null },
      { name: "Breakdown", color: "#7C3AED", bars: 16, link: null },
      { name: "Buildup", color: "#D97706", bars: 16, link: null },
      { name: "Drop", color: "#DC2626", bars: 32, link: null },
      { name: "Outro", color: "#475569", bars: 32, link: null },
    ],
  },
];

function firstClipColor(t: Track<V>): string | null {
  const clip = t.arrangementClips[0];
  if (!clip) return null;
  // clip.color is a BigInt at runtime (the type says number) — convert before bit ops.
  const n = Number(clip.color) & 0xffffff;
  return "#" + n.toString(16).padStart(6, "0");
}

export function activate(activation: ActivationContext) {
  const api = initialize(activation, "1.0.0");

  console.log('[AM Arranger] loaded — right-click a track → "AM Arranger: Arrangement Wizard"');

  // ---- File storage (with fallbacks) ----
  // `environment.storageDirectory` can be `undefined` in this SDK beta. Fall back to the
  // first writable candidate directory; if none works, settings only persist in memory
  // for the current Live session. `%APPDATA%` is checked first on Windows so persistence
  // lands in the conventional location on the first try (the macOS-style "Library/Application
  // Support" path is still a writable fallback there, just not where a Windows user would
  // look for it).
  function storeCandidates(): string[] {
    const out: string[] = [];
    const sd = api.environment.storageDirectory;
    if (sd) out.push(sd);
    try {
      const home = os.homedir();
      const appData = process.env.APPDATA;
      if (process.platform === "win32" && appData) out.push(path.join(appData, "am-arranger"));
      if (home) {
        out.push(path.join(home, "Library", "Application Support", "am-arranger"));
        out.push(path.join(home, ".am-arranger"));
      }
      if (appData) out.push(path.join(appData, "am-arranger"));
    } catch {
      /* os.homedir unavailable */
    }
    return out;
  }
  let storeDir: string | null = null;
  (function resolveStore() {
    for (const dir of storeCandidates()) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const probe = path.join(dir, ".probe");
        fs.writeFileSync(probe, "ok");
        const ok = fs.readFileSync(probe, "utf8") === "ok";
        fs.unlinkSync(probe);
        if (ok) {
          storeDir = dir;
          break;
        }
      } catch {
        /* try the next candidate */
      }
    }
    console.log(
      storeDir
        ? `[AM Arranger] File persistence active → ${storeDir}`
        : "[AM Arranger] No writable location found — settings/presets only persist for this session.",
    );
  })();

  function readJson<T>(file: string): T | null {
    if (!storeDir) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(storeDir, file), "utf8")) as T;
    } catch {
      return null;
    }
  }
  function writeJson(file: string, data: unknown): void {
    if (!storeDir) return; // session only
    try {
      fs.writeFileSync(path.join(storeDir, file), JSON.stringify(data));
    } catch (e) {
      console.error(`[AM Arranger] Could not write ${file} (session persistence still active): ${e}`);
    }
  }

  const STATE_FILE = "am-arranger-state.json";
  const PRESETS_FILE = "am-arranger-presets.json";

  function loadState(): State | null {
    return readJson<State>(STATE_FILE);
  }
  function saveState(s: { plan: Plan; owned: string[]; cueBeats?: number[] }): void {
    // Kept in memory, so they survive the session independent of the filesystem.
    lastPlan = s.plan;
    lastOwned = s.owned;
    lastCueBeats = s.cueBeats ?? lastCueBeats;
    writeJson(STATE_FILE, { plan: lastPlan, owned: lastOwned, cueBeats: lastCueBeats });
  }

  // Last-used plan, clips muted by AM Arranger, and beats where cue points were last
  // placed — kept in memory (init from disk) so they remain available even if file
  // persistence isn't working, and so re-applying can clean up cue points from an earlier
  // run even after an extension/Live restart.
  let lastPlan: Plan | null = loadState()?.plan ?? null;
  let lastOwned: string[] = loadState()?.owned ?? [];
  let lastCueBeats: number[] = loadState()?.cueBeats ?? [];

  // ---- User presets ----
  // `seeded` marks that the starter presets have already been merged in once, so this
  // never repeats even if the user deletes all of them (a presets file with an empty
  // `presets` array but `seeded: true` means "the user cleared it on purpose").
  function loadUserPresets(): UserPreset[] {
    const data = readJson<{ presets?: UserPreset[]; seeded?: boolean }>(PRESETS_FILE);
    if (data?.seeded) return Array.isArray(data.presets) ? data.presets : [];
    // Not seeded yet — either no presets file exists, or one exists from before this
    // feature shipped. Merge the starter presets in once (skipping any name collisions
    // with presets the user already has), persist immediately so this can't repeat, then
    // continue as regular, user-deletable presets from here on — deleting or editing one
    // is permanent, same as any other music software's factory presets.
    const existing = Array.isArray(data?.presets) ? data!.presets! : [];
    const existingNames = new Set(existing.map((p) => p.name));
    const starters = BUILTIN_PRESETS.filter((p) => !existingNames.has(p.name)).map((p) => ({
      name: p.name,
      blocks: p.blocks.map((b) => ({ ...b })),
    }));
    const merged = [...existing, ...starters];
    writeJson(PRESETS_FILE, { presets: merged, seeded: true });
    return merged;
  }
  function saveUserPresets(): void {
    writeJson(PRESETS_FILE, { presets: userPresets, seeded: true });
  }
  let userPresets: UserPreset[] = loadUserPresets();

  /** Applies savePresetName/deletePresets from the plan (on both Apply and Cancel). */
  function applyPresetMutations(plan: Plan): void {
    let changed = false;
    if (plan.deletePresets && plan.deletePresets.length) {
      const del = new Set(plan.deletePresets);
      const before = userPresets.length;
      userPresets = userPresets.filter((p) => !del.has(p.name));
      changed = changed || userPresets.length !== before;
    }
    const name = plan.savePresetName?.trim();
    if (name) {
      userPresets = userPresets.filter((p) => p.name !== name); // overwrite
      userPresets.push({ name, blocks: plan.blocks });
      changed = true;
    }
    if (changed) {
      saveUserPresets();
      console.log(`[AM Arranger] User presets saved: ${userPresets.length}.`);
    }
  }

  // ---- Group detection ----
  // `track.groupTrack` returns the same SDK instance as the corresponding entry in
  // song.tracks (objects are cached by handle), so identity comparison works.
  function analyzeGroups(tracks: Track<V>[]) {
    const indexOf = new Map<Track<V>, number>();
    tracks.forEach((t, i) => indexOf.set(t, i));
    const groupSet = new Set<Track<V>>();
    for (const t of tracks) {
      const g = t.groupTrack;
      if (g) groupSet.add(g);
    }
    return {
      isGroup: (t: Track<V>) => groupSet.has(t),
      parentIdx: (t: Track<V>) => {
        const g = t.groupTrack;
        return g ? indexOf.get(g) ?? null : null;
      },
    };
  }

  function clipKey(id: number, startBeats: number): string {
    return id + ":" + startBeats.toFixed(3);
  }

  async function openWizard(): Promise<void> {
    const song = api.application.song;
    const tracks = song.tracks;
    const grp = analyzeGroups(tracks);

    const snapshot = {
      tempo: song.tempo,
      isMac: process.platform !== "win32",
      saved: lastPlan,
      userPresets,
      tracks: tracks.map((t, i): TrackSnapshot => ({
        id: i,
        name: t.name,
        hasContent: t.arrangementClips.length > 0,
        color: firstClipColor(t),
        isGroup: grp.isGroup(t),
        group: grp.parentIdx(t),
      })),
    };

    const html = wizardHtml.replace("__AM_ARRANGER_SNAPSHOT__", JSON.stringify(snapshot));
    const url = `data:text/html,${encodeURIComponent(html)}`;
    const raw = await api.ui.showModalDialog(url, 600, 600);

    const result = JSON.parse(raw) as
      | null
      | { __action: "deleteEmpty"; excluded?: number[] }
      | { __action: "remember"; plan?: Plan }
      | Record<string, unknown>;

    if (!result) {
      console.log("[AM Arranger] Wizard cancelled — no changes made.");
      return;
    }

    if ((result as { __action?: string }).__action === "deleteEmpty") {
      await deleteEmptyTracks((result as { excluded?: number[] }).excluded ?? []);
      await openWizard(); // reopen with a fresh snapshot
      return;
    }

    // Cancel: apply nothing, but remember the current settings (same as after Apply) so
    // the last-edited structure is still there next time the wizard opens.
    if ((result as { __action?: string }).__action === "remember") {
      const p = (result as { plan?: Plan }).plan;
      if (p) {
        saveState({ plan: p, owned: lastOwned });
        applyPresetMutations(p); // preset save/delete applies on cancel too
      }
      console.log("[AM Arranger] Wizard cancelled — settings remembered for this session.");
      return;
    }

    applyPresetMutations(result as unknown as Plan);
    await applyPlan(result as unknown as Plan);
  }

  /** Small standalone notice dialog (not the main interface.html) — a message plus a
   * single "OK" button, styled to match the main wizard. Used to explain why Apply didn't
   * do anything, since the wizard webview itself can't inspect the Live Set's actual
   * content. Matches the equivalent notice dialog in am-transition-tool. */
  function noticeHtml(message: string): string {
    const esc = message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  body{margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:13px;background:#fbfbfa;color:#1d1d1f;}
  .wrap{box-sizing:border-box;padding:16px;display:flex;flex-direction:column;height:100vh;}
  .msg{flex:1;line-height:1.5;white-space:pre-line;overflow:auto;}
  .ft{display:flex;justify-content:flex-end;}
  button{height:30px;border:1px solid #2f6fed;border-radius:6px;background:#2f6fed;color:#fff;padding:0 16px;font:inherit;cursor:pointer;}
</style></head><body><div class="wrap"><div class="msg">${esc}</div><div class="ft"><button id="ok">OK</button></div></div>
<script>
function close(){ const m={method:'close_and_send',params:['']};
  if(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.live) window.webkit.messageHandlers.live.postMessage(m);
  else if(window.chrome&&window.chrome.webview) window.chrome.webview.postMessage(m);
}
document.getElementById('ok').onclick=close;
</script></body></html>`;
  }
  async function notice(message: string): Promise<void> {
    await api.ui.showModalDialog(`data:text/html,${encodeURIComponent(noticeHtml(message))}`, 440, 260);
  }

  /**
   * Arrangement markers as cue points: one locator per block, at the block's start,
   * named after the block only (cue points have no color, just time + name).
   *
   * Idempotent by position: before creating new ones, cue points at the target beats and
   * at the previously-used beats (persisted across restarts in `lastCueBeats`, see State)
   * are removed, so re-applying replaces cleanly while unrelated cue points elsewhere are
   * left alone.
   */
  async function createCuePoints(plan: Plan): Promise<void> {
    const song = api.application.song;
    const subBars = plan.subBars;

    const targets: { beat: number; name: string }[] = [];
    let startBars = 0;
    for (const bl of plan.blocks) {
      const lenBars = Math.max(subBars, Math.round(bl.bars / subBars) * subBars);
      targets.push({ beat: startBars * BEATS_PER_BAR, name: bl.name });
      startBars += lenBars;
    }

    const killBeats = [...lastCueBeats, ...targets.map((t) => t.beat)];
    const atKill = (t: number) => killBeats.some((b) => Math.abs(t - b) < 1e-6);
    for (const cp of song.cuePoints.filter((c) => atKill(Number(c.time)))) {
      try {
        await song.deleteCuePoint(cp);
      } catch (e) {
        console.warn(`[AM Arranger] Could not delete cue point "${cp.name}": ${e}`);
      }
    }

    for (const tg of targets) {
      const cp = await song.createCuePoint(tg.beat);
      cp.name = tg.name;
    }
    // lastPlan is guaranteed set here — applyPlan sets it before createCuePoints ever runs.
    saveState({ plan: lastPlan!, owned: lastOwned, cueBeats: targets.map((t) => t.beat) });
    console.log(`[AM Arranger] Placed ${targets.length} cue point(s).`);
  }

  /**
   * "Delete empty tracks" — protects groups and excluded tracks.
   *
   * A leaf track is deleted if it's empty and not excluded. A group is only deleted if
   * none of its descendants have content and none are protected (protection propagates
   * up the groupTrack chain).
   */
  async function deleteEmptyTracks(excludedIdx: number[]): Promise<void> {
    const song = api.application.song;
    const tracks = song.tracks;
    const grp = analyzeGroups(tracks);
    const protectedIdx = new Set(excludedIdx);

    const keep = new Set<Track<V>>();
    tracks.forEach((t, i) => {
      if (t.arrangementClips.length > 0 || protectedIdx.has(i)) {
        let cur: Track<V> | null = t;
        while (cur) {
          keep.add(cur);
          cur = cur.groupTrack;
        }
      }
    });

    const toDelete = tracks.filter((t) => !keep.has(t));
    // Leaves first, then groups (deleting a group can take its children with it).
    const ordered = [
      ...toDelete.filter((t) => !grp.isGroup(t)),
      ...toDelete.filter((t) => grp.isGroup(t)),
    ];
    let n = 0;
    for (const t of ordered) {
      try {
        await song.deleteTrack(t);
        n++;
      } catch (e) {
        console.warn(`[AM Arranger] Could not delete track "${t.name}": ${e}`);
      }
    }
    console.log(`[AM Arranger] Deleted ${n} empty track(s) (groups protected) — reopening wizard.`);
  }

  /**
   * Apply: check, then reduce.
   *
   * AM Arranger never duplicates content. It reconstructs the sub-block timeline from the
   * plan (same order/key scheme as `parts()` in the UI), checks whether the arrangement
   * has been spread far enough, then mutes clips on tracks that aren't active in a given
   * sub-block.
   *
   * Manual vs. automatic mutes: AM Arranger tracks which clips it muted itself in `owned`.
   * On re-apply, those are unmuted first (baseline), then reduction runs fresh. Mutes the
   * user set manually inside the core loop are never "owned" and are left alone; a track
   * that's now active but was muted by AM Arranger previously becomes audible again.
   *
   * All mute changes run inside one `withinTransaction` → a single undo step.
   */
  async function applyPlan(plan: Plan): Promise<void> {
    lastPlan = plan; // remember immediately for the next wizard pre-fill, even on abort
    const song = api.application.song;
    const subBars = plan.subBars;
    const subLen = subBars * BEATS_PER_BAR; // beats per sub-block

    const activeByKey = new Map<string, Set<number>>();
    for (const p of plan.parts) activeByKey.set(p.key, new Set(p.active));

    // Reconstruct the sub-block timeline — same order as parts() in the UI. Sub-blocks
    // tile the timeline with no gaps (block lengths are multiples of the loop length),
    // so a clip's sub-block index is floor(startTime / subLen).
    const subActive: Set<number>[] = [];
    plan.blocks.forEach((bl, bi) => {
      const n = Math.max(1, Math.round(bl.bars / subBars));
      for (let i = 0; i < n; i++) {
        const key = (bl.link != null ? "g" + bl.link : "b" + bi) + "_" + i;
        subActive.push(activeByKey.get(key) ?? new Set<number>());
      }
    });
    const totalSub = subActive.length;
    const totalBeats = totalSub * subLen;
    const totalBars = totalBeats / BEATS_PER_BAR;

    const ownedPrev = new Set(lastOwned);
    const persistOnAbort = () => saveState({ plan, owned: [...ownedPrev] });

    if (totalSub === 0) {
      console.warn("[AM Arranger] Apply aborted — the song structure is empty (no blocks).");
      persistOnAbort();
      await notice("Apply aborted — the song structure is empty (no blocks).");
      return;
    }

    // Relevant tracks: has content, not excluded.
    const excluded = new Set(plan.excluded);
    const relevant = song.tracks
      .map((t, id) => ({ t, id }))
      .filter(({ t, id }) => t.arrangementClips.length > 0 && !excluded.has(id));

    if (relevant.length === 0) {
      console.warn("[AM Arranger] Apply aborted — no relevant tracks (all empty or excluded).");
      persistOnAbort();
      await notice("Apply aborted — no relevant tracks (all are empty or excluded).");
      return;
    }

    // Check: has the arrangement been spread far enough? Intentional gaps (a track that's
    // active in a part but has no clip there) are allowed and not flagged — only the
    // overall spread is checked.
    //
    // Measured at the SECOND-farthest track's coverage (`endTime`), not the maximum: a
    // single outlier clip far down the timeline (a long pad/FX clip, leftovers from
    // earlier editing) would otherwise make the check pass even when the arrangement
    // isn't actually spread out. Tolerance: one loop length, for tracks that only play
    // the beginning of the loop.
    const perTrackCov = relevant
      .map(({ t }) => {
        let end = 0;
        for (const c of t.arrangementClips) end = Math.max(end, Number(c.endTime));
        return end;
      })
      .sort((a, b) => b - a);
    const farthest = perTrackCov[0] ?? 0;
    const spread = perTrackCov[1] ?? farthest;
    const tol = plan.loopBars * BEATS_PER_BAR;

    console.log(
      `[AM Arranger] Check: structure is ${totalBars} bars, spread reaches ~bar ` +
        `${(spread / BEATS_PER_BAR).toFixed(0)} (farthest track: bar ` +
        `${(farthest / BEATS_PER_BAR).toFixed(0)}), tolerance ${plan.loopBars} bars.`,
    );

    if (spread < totalBeats - tol - 1e-6) {
      const msg =
        `Loop not spread out enough.\n\n` +
        `The loop is only spread out to ~bar ${(spread / BEATS_PER_BAR).toFixed(0)}, ` +
        `but the song structure needs ${totalBars} bars.\n\n` +
        `Duplicate the loop with Cmd+Shift+D (macOS) / Ctrl+Shift+D (Windows) up to bar ${totalBars} and apply again.\n\n` +
        `No changes were made.`;
      console.warn("[AM Arranger] Apply aborted — " + msg.replace(/\n+/g, " "));
      persistOnAbort();
      await notice(msg);
      return;
    }

    // From here on the arrangement is actually mutated — show progress.
    await api.ui.withinProgressDialog(
      "Applying arrangement…",
      { progress: 0 },
      async (update) => {
        await update("Reducing clips…", 10);

        const ownedNew = new Set<string>();
        let muted = 0;
        let kept = 0;
        let reactivated = 0;
        let overflow = 0;
        api.withinTransaction(() => {
          // Baseline: unmute clips AM Arranger muted previously (across all tracks, even
          // ones that are now excluded). Manual mutes were never "owned" and stay as-is.
          song.tracks.forEach((t, id) => {
            for (const c of t.arrangementClips) {
              if (ownedPrev.has(clipKey(id, Number(c.startTime))) && c.muted) {
                c.muted = false;
                reactivated++;
              }
            }
          });

          for (const { t, id } of relevant) {
            for (const c of t.arrangementClips) {
              const st = Number(c.startTime);
              const idx = Math.floor(st / subLen);
              if (idx < 0 || idx >= totalSub) {
                overflow++; // beyond the structure → handled by the overflow-trim step
                continue;
              }
              if (subActive[idx].has(id)) {
                kept++; // active → left alone (manual mutes stay as they are)
              } else if (!c.muted) {
                c.muted = true;
                ownedNew.add(clipKey(id, st));
                muted++;
              }
            }
          }
        });

        saveState({ plan, owned: [...ownedNew] });

        console.log(
          `[AM Arranger] Apply ✓ — ${muted} muted, ${reactivated} unmuted, ${kept} left active, ` +
            `${relevant.length} relevant track(s), ${totalSub} sub-block(s) (${totalBars} bars). ` +
            (overflow > 0 ? `${overflow} clip(s) beyond the structure. ` : "") +
            `Undo: one step (Cmd+Z).`,
        );

        // Trim clips beyond the structure's length (optional, destructive).
        if (plan.trimOverflow) {
          await update("Trimming overflow…", 55);
          let trimmed = 0;
          for (const { t } of relevant) {
            let end = 0;
            for (const c of t.arrangementClips) end = Math.max(end, Number(c.endTime));
            if (end > totalBeats + 1e-6) {
              try {
                await t.clearClipsInRange(totalBeats, end);
                trimmed++;
              } catch (e) {
                console.warn(`[AM Arranger] Could not trim overflow on "${t.name}": ${e}`);
              }
            }
          }
          console.log(`[AM Arranger] Trimmed overflow on ${trimmed} track(s) beyond bar ${totalBars}.`);
        }

        // Arrangement markers as cue points (optional).
        if (plan.cuePoints) {
          await update("Placing cue points…", 85);
          try {
            await createCuePoints(plan);
          } catch (e) {
            console.error(`[AM Arranger] Could not place cue points: ${e}`);
          }
        }

        await update("Done", 100);
      },
    );
  }

  api.commands.registerCommand("amArranger.openWizard", () => openWizard());

  for (const scope of ["MidiTrack", "AudioTrack"] as const) {
    api.ui.registerContextMenuAction(scope, "Arrangement Wizard", "amArranger.openWizard");
  }
}
