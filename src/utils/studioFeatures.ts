import type {
  AudioTimelineClip,
  AudioTrackMixState,
  CaptionSegment,
  ExportResolution,
  HybridProBeat,
  ProcessingMonitorStats,
  RecapSceneMapping,
  SavedProjectSnapshot,
  SilenceCutPlan,
  StudioTool,
  VideoTimelineSegment,
} from '../types/studio';

export const PROJECT_HISTORY_STORAGE_KEY = 'alpharecap_project_history_v1';
export const AUTOSAVE_DRAFT_STORAGE_KEY = 'alpharecap_autosave_draft_v1';
export const MAX_SAVED_PROJECTS = 30;

export const DEFAULT_AUDIO_TRACK_MIX: AudioTrackMixState = {
  narratorMuted: false,
  narratorGain: 1.0,
  characterMuted: false,
  characterGain: 1.0,
  originalMuted: false,
  originalGain: 0.35,
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/* ---------- 1. Live Processing Monitor Helpers ---------- */

export function formatDurationClock(totalSeconds: number): string {
  const clean = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(clean / 3600);
  const mins = Math.floor((clean % 3600) / 60);
  const secs = clean % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatClockTimestamp(epochMs: number): string {
  const d = new Date(Number.isFinite(epochMs) ? epochMs : Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function estimateBasePipelineSeconds(
  tool: StudioTool,
  durationSeconds: number,
  resolution: ExportResolution
): number {
  const safeDur = Math.max(8, Number.isFinite(durationSeconds) ? durationSeconds : 15);
  const resMultiplier = resolution === '4k' ? 1.55 : resolution === '720p' ? 0.65 : 1.0;
  const toolBase =
    tool === 'hybrid_pro'
      ? 24 + safeDur * 0.65
      : tool === 'recap'
        ? 18 + safeDur * 0.45
        : tool === 'dubbing'
          ? 20 + safeDur * 0.5
          : 12 + safeDur * 0.28;
  return Math.max(12, Math.min(900, Math.round(toolBase * resMultiplier)));
}

export function computeProcessingMonitorStats(input: {
  startedAtMs: number;
  nowMs: number;
  percent: number;
  durationSeconds: number;
  activeTool: StudioTool;
  resolution: ExportResolution;
}): ProcessingMonitorStats {
  const elapsedSeconds = Math.max(0, (input.nowMs - input.startedAtMs) / 1000);
  const clampedPct = Math.max(0, Math.min(100, Number(input.percent || 0)));
  const baselineTotal = estimateBasePipelineSeconds(
    input.activeTool,
    input.durationSeconds,
    input.resolution
  );

  if (clampedPct >= 100) {
    return {
      elapsedSeconds: Number(elapsedSeconds.toFixed(1)),
      estimatedTotalSeconds: Math.max(1, Math.round(elapsedSeconds)),
      estimatedRemainingSeconds: 0,
      etaLabelMy: 'ပြီးစီးပါပြီ',
      estimatedFinishTimeStr: formatClockTimestamp(input.nowMs),
      progressRatePctPerSec:
        elapsedSeconds > 0 ? Number((100 / elapsedSeconds).toFixed(2)) : 0,
    };
  }

  let estimatedTotalSeconds = Math.max(baselineTotal, elapsedSeconds + 5);
  if (clampedPct >= 12 && elapsedSeconds >= 1.5) {
    const velocityTotal = (elapsedSeconds / clampedPct) * 100;
    const weight = Math.min(0.85, clampedPct / 100);
    estimatedTotalSeconds = Math.max(
      elapsedSeconds + 2,
      Math.round(velocityTotal * weight + baselineTotal * (1 - weight))
    );
  }

  const estimatedRemainingSeconds = Math.max(
    1,
    Math.round(estimatedTotalSeconds - elapsedSeconds)
  );
  const etaLabelMy =
    estimatedRemainingSeconds >= 60
      ? `ခန့်မှန်း ${Math.floor(estimatedRemainingSeconds / 60)}m ${estimatedRemainingSeconds % 60}s ကျန်`
      : `ခန့်မှန်း ${estimatedRemainingSeconds}s ကျန်`;

  const progressRatePctPerSec =
    elapsedSeconds > 0.5 ? Number((clampedPct / elapsedSeconds).toFixed(2)) : 0;

  return {
    elapsedSeconds: Number(elapsedSeconds.toFixed(1)),
    estimatedTotalSeconds,
    estimatedRemainingSeconds,
    etaLabelMy,
    estimatedFinishTimeStr: formatClockTimestamp(
      input.nowMs + estimatedRemainingSeconds * 1000
    ),
    progressRatePctPerSec,
  };
}

/* ---------- 2. Audio Timeline Editor Helpers ---------- */

export function clampTimelineClipWindow(
  rawStart: number,
  rawEnd: number,
  durationSeconds: number,
  minDuration = 0.3
): { start: number; end: number } {
  const maxDur = Math.max(minDuration + 0.2, Number.isFinite(durationSeconds) ? durationSeconds : 12);
  let start = Math.max(0, Math.min(maxDur - minDuration, Number.isFinite(rawStart) ? rawStart : 0));
  let end = Math.max(start + minDuration, Math.min(maxDur, Number.isFinite(rawEnd) ? rawEnd : start + minDuration));
  if (end - start < minDuration) {
    start = Math.max(0, end - minDuration);
  }
  return {
    start: Number(start.toFixed(2)),
    end: Number(end.toFixed(2)),
  };
}

export function buildAudioTimelineClips(input: {
  activeTool: StudioTool;
  durationSeconds: number;
  hybridBeats?: HybridProBeat[];
  recapSceneMappings?: RecapSceneMapping[];
  timelineSegments?: VideoTimelineSegment[];
  captions?: CaptionSegment[];
  silenceCutPlan?: SilenceCutPlan | null;
}): AudioTimelineClip[] {
  const totalDur = Math.max(1, Number.isFinite(input.durationSeconds) ? input.durationSeconds : 12);
  const clips: AudioTimelineClip[] = [];

  if (input.activeTool === 'hybrid_pro' && Array.isArray(input.hybridBeats) && input.hybridBeats.length > 0) {
    for (const beat of input.hybridBeats) {
      const win = clampTimelineClipWindow(beat.start, beat.end, totalDur, 0.25);
      const isDialogue = beat.role === 'dialogue';
      clips.push({
        id: beat.id,
        track: isDialogue ? 'character' : 'narrator',
        start: win.start,
        end: win.end,
        label: isDialogue
          ? beat.characterName?.trim() || (beat.characterGender === 'male' ? 'Character (Male)' : 'Character (Female)')
          : 'Narrator Recap',
        sublabel: isDialogue
          ? beat.characterGender === 'male'
            ? 'Male Voice'
            : 'Female Voice'
          : beat.storyStage,
        text: beat.myanmarText,
        characterName: beat.characterName,
        characterGender: beat.characterGender,
        sourceKind: 'hybrid_beat',
        editable: true,
      });
    }
  } else if (input.activeTool === 'recap') {
    if (Array.isArray(input.recapSceneMappings) && input.recapSceneMappings.length > 0) {
      for (const m of input.recapSceneMappings) {
        const win = clampTimelineClipWindow(m.startTime, m.endTime, totalDur, 0.25);
        clips.push({
          id: m.beatId,
          track: 'narrator',
          start: win.start,
          end: win.end,
          label: m.characterRefs?.[0] ? `Narrator · ${m.characterRefs[0]}` : 'Narrator Recap',
          sublabel: m.storyStage,
          text: m.narrationText,
          sourceKind: 'recap_mapping',
          editable: true,
        });
        if (m.dialogueText && m.dialogueText.trim()) {
          clips.push({
            id: `${m.beatId}_dlg`,
            track: 'character',
            start: win.start,
            end: win.end,
            label: m.characterRefs?.[0] || 'Character Dialogue',
            sublabel: 'Quote',
            text: m.dialogueText,
            characterName: m.characterRefs?.[0],
            sourceKind: 'recap_mapping',
            editable: false,
          });
        }
      }
    } else if (Array.isArray(input.captions) && input.captions.length > 0) {
      for (const cap of input.captions) {
        const win = clampTimelineClipWindow(cap.start, cap.end, totalDur, 0.25);
        clips.push({
          id: cap.id,
          track: 'narrator',
          start: win.start,
          end: win.end,
          label: 'Narrator Recap',
          text: cap.text,
          sourceKind: 'caption',
          editable: true,
        });
      }
    }
  } else if (input.activeTool === 'dubbing' && Array.isArray(input.timelineSegments) && input.timelineSegments.length > 0) {
    for (const seg of input.timelineSegments) {
      const win = clampTimelineClipWindow(seg.start, seg.end, totalDur, 0.2);
      if (seg.kind === 'speaking') {
        clips.push({
          id: seg.id,
          track: 'character',
          start: win.start,
          end: win.end,
          label: 'Character Dub',
          sublabel: seg.voiceGender === 'male' ? 'Male Voice' : 'Female Voice',
          text: seg.myanmarText || seg.text,
          characterGender: seg.voiceGender,
          sourceKind: 'dubbing_segment',
          editable: true,
        });
      } else {
        clips.push({
          id: seg.id,
          track: 'original',
          start: win.start,
          end: win.end,
          label: 'Auto Cut (Silence)',
          text: 'တိတ်ဆိတ်အပိုင်း ဖြတ်တောက်မည်',
          sourceKind: 'silence_cut',
          editable: false,
        });
      }
    }
  } else if (Array.isArray(input.captions) && input.captions.length > 0) {
    for (const cap of input.captions) {
      const win = clampTimelineClipWindow(cap.start, cap.end, totalDur, 0.25);
      clips.push({
        id: cap.id,
        track: input.activeTool === 'captions' ? 'original' : 'narrator',
        start: win.start,
        end: win.end,
        label: input.activeTool === 'captions' ? 'Original Voice' : 'Narrator',
        text: cap.text,
        sourceKind: 'caption',
        editable: true,
      });
    }
  }

  // Add original background / silence-cut markers if not already covered by dubbing silence clips
  const hasOriginalTrackClips = clips.some((c) => c.track === 'original');
  if (!hasOriginalTrackClips) {
    if (input.silenceCutPlan?.removedSilences?.length) {
      input.silenceCutPlan.removedSilences.forEach((sil, idx) => {
        const win = clampTimelineClipWindow(sil.start, sil.end, totalDur, 0.15);
        clips.push({
          id: `orig_sil_${idx}`,
          track: 'original',
          start: win.start,
          end: win.end,
          label: 'Silence Cut',
          text: `${sil.duration.toFixed(1)}s silence`,
          sourceKind: 'silence_cut',
          editable: false,
        });
      });
    } else {
      clips.push({
        id: 'orig_bed_full',
        track: 'original',
        start: 0,
        end: Number(totalDur.toFixed(2)),
        label: input.activeTool === 'captions' ? 'Original Audio (100%)' : 'Original Bed / Ambience',
        text: input.activeTool === 'captions' ? 'မူရင်းအသံ (1.0x)' : 'နောက်ခံအသံ Bed',
        sourceKind: 'silence_cut',
        editable: false,
      });
    }
  }

  return clips.sort((a, b) => a.start - b.start);
}

export function computeTimelineMixVolumes(
  mix: AudioTrackMixState,
  activeClipRole: 'narrator' | 'character' | null
): { ttsVolume: number; videoVolume: number } {
  const originalVolume = mix.originalMuted ? 0 : Math.max(0, Math.min(1, mix.originalGain));
  if (activeClipRole === 'character') {
    const charVol = mix.characterMuted ? 0 : Math.max(0, Math.min(1, mix.characterGain / 1.25));
    return { ttsVolume: Number(charVol.toFixed(2)), videoVolume: Number(originalVolume.toFixed(2)) };
  }
  const narrVol = mix.narratorMuted ? 0 : Math.max(0, Math.min(1, mix.narratorGain / 1.25));
  return { ttsVolume: Number(narrVol.toFixed(2)), videoVolume: Number(originalVolume.toFixed(2)) };
}

/* ---------- 3. Before / After Preview Helpers ---------- */

export function clampSplitPositionPct(pct: number): number {
  if (!Number.isFinite(pct)) return 50;
  return Math.max(5, Math.min(95, Math.round(pct)));
}

/* ---------- 4. Project History & Auto Save Helpers ---------- */

export function formatProjectToolLabelMy(tool: StudioTool): string {
  switch (tool) {
    case 'recap':
      return 'Movie Recap';
    case 'dubbing':
      return 'မြန်မာအသံသွင်း';
    case 'hybrid_pro':
      return 'Recap + Dubbing Pro';
    case 'captions':
      return 'စာတန်းသီးသန့်';
  }
}

export function createProjectSnapshot(
  input: Omit<SavedProjectSnapshot, 'title'> & { title?: string }
): SavedProjectSnapshot {
  const cleanTitle = (
    input.title?.trim() ||
    input.videoTitle?.trim() ||
    input.thumbnailTitle?.trim() ||
    `${formatProjectToolLabelMy(input.tool)} Project`
  ).slice(0, 120);

  return {
    ...input,
    title: cleanTitle,
    durationSeconds: Math.max(1, Number(input.durationSeconds || 12)),
    captions: (input.captions || []).slice(0, 2000),
    hybridBeats: (input.hybridBeats || []).slice(0, 300),
    timelineSegments: (input.timelineSegments || []).slice(0, 2000),
    recapSceneMappings: (input.recapSceneMappings || []).slice(0, 300),
    characterRegistry: (input.characterRegistry || []).slice(0, 120),
    transcriptSegments: (input.transcriptSegments || []).slice(0, 2000),
  };
}

export function upsertProjectHistoryList(
  existing: SavedProjectSnapshot[],
  snapshot: SavedProjectSnapshot,
  maxItems = MAX_SAVED_PROJECTS
): SavedProjectSnapshot[] {
  const filtered = existing.filter((item) => item && item.id !== snapshot.id);
  const next = [snapshot, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
  return next.slice(0, Math.max(1, maxItems));
}

export function deleteProjectFromList(
  existing: SavedProjectSnapshot[],
  projectId: string
): SavedProjectSnapshot[] {
  return existing.filter((item) => item.id !== projectId);
}

export function filterProjectHistory(
  list: SavedProjectSnapshot[],
  options: { toolFilter?: 'all' | StudioTool; query?: string }
): SavedProjectSnapshot[] {
  const toolFilter = options.toolFilter || 'all';
  const q = (options.query || '').trim().toLowerCase();

  return list.filter((item) => {
    if (toolFilter !== 'all' && item.tool !== toolFilter) return false;
    if (!q) return true;
    const hay = `${item.title} ${item.videoTitle} ${item.thumbnailTitle} ${item.scriptMy}`.toLowerCase();
    return hay.includes(q);
  });
}

export function hasMeaningfulProjectChanges(
  snapshot: Pick<
    SavedProjectSnapshot,
    | 'sourceKind'
    | 'videoTitle'
    | 'currentStep'
    | 'maxReachedStep'
    | 'scriptMy'
    | 'hybridBeats'
    | 'timelineSegments'
    | 'autoBlurRegions'
    | 'captions'
  >,
  initialScriptMy: string,
  initialCaptionTexts: string[]
): boolean {
  if (snapshot.sourceKind !== 'draft' || Boolean(snapshot.videoTitle.trim())) return true;
  if (snapshot.currentStep > 1 || snapshot.maxReachedStep > 1) return true;
  if (snapshot.scriptMy.trim() !== initialScriptMy.trim()) return true;
  if (snapshot.hybridBeats.length > 0 || snapshot.timelineSegments.length > 0) return true;
  if (snapshot.autoBlurRegions.length > 0) return true;
  if (snapshot.captions.length !== initialCaptionTexts.length) return true;
  return snapshot.captions.some((c, i) => c.text !== initialCaptionTexts[i]);
}

function getSafeStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadProjectHistoryFromStorage(storage?: StorageLike | null): SavedProjectSnapshot[] {
  const store = getSafeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(PROJECT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedProjectSnapshot => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.tool === 'string'))
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveProjectHistoryToStorage(
  list: SavedProjectSnapshot[],
  storage?: StorageLike | null
): SavedProjectSnapshot[] {
  const store = getSafeStorage(storage);
  const trimmed = [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SAVED_PROJECTS);
  if (!store) return trimmed;
  if (trimmed.length === 0) {
    try {
      store.removeItem(PROJECT_HISTORY_STORAGE_KEY);
    } catch {
      try {
        store.setItem(PROJECT_HISTORY_STORAGE_KEY, '[]');
      } catch {
        // ignore
      }
    }
    return [];
  }
  for (let limit = trimmed.length; limit >= 1; limit -= Math.max(1, Math.floor(limit / 3))) {
    const slice = trimmed.slice(0, limit);
    try {
      store.setItem(PROJECT_HISTORY_STORAGE_KEY, JSON.stringify(slice));
      return slice;
    } catch {
      // Retry with smaller slice if quota exceeded
    }
  }
  return [];
}

export function clearProjectHistoryStorage(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.removeItem(PROJECT_HISTORY_STORAGE_KEY);
  } catch {
    // ignore
  }
  clearAutoSaveDraftFromStorage(store);
}

export function loadAutoSaveDraftFromStorage(storage?: StorageLike | null): SavedProjectSnapshot | null {
  const store = getSafeStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(AUTOSAVE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string') return null;
    return parsed as SavedProjectSnapshot;
  } catch {
    return null;
  }
}

export function saveAutoSaveDraftToStorage(
  snapshot: SavedProjectSnapshot,
  storage?: StorageLike | null
): boolean {
  const store = getSafeStorage(storage);
  if (!store) return false;
  try {
    store.setItem(AUTOSAVE_DRAFT_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function clearAutoSaveDraftFromStorage(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.removeItem(AUTOSAVE_DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
