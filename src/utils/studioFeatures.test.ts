import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOSAVE_DRAFT_STORAGE_KEY,
  buildAudioTimelineClips,
  clampSplitPositionPct,
  clampTimelineClipWindow,
  clearAutoSaveDraftFromStorage,
  clearProjectHistoryStorage,
  computeProcessingMonitorStats,
  computeTimelineMixVolumes,
  createProjectSnapshot,
  DEFAULT_AUDIO_TRACK_MIX,
  deleteProjectFromList,
  estimateBasePipelineSeconds,
  filterProjectHistory,
  formatDurationClock,
  hasMeaningfulProjectChanges,
  loadAutoSaveDraftFromStorage,
  loadProjectHistoryFromStorage,
  PROJECT_HISTORY_STORAGE_KEY,
  saveAutoSaveDraftToStorage,
  saveProjectHistoryToStorage,
  upsertProjectHistoryList,
  type StorageLike,
} from './studioFeatures';
import { DEFAULT_AUTO_BLUR_CONFIG, DEFAULT_CAPTION_DECORATION, DEFAULT_EDGE_VOICE_ID, DEFAULT_TTS_ENGINE } from './studioLogic';
import type { SavedProjectSnapshot } from '../types/studio';

function createMemoryStorage(failOnBigWrite = false): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (failOnBigWrite && value.length > 1200) {
        throw new Error('QuotaExceededError');
      }
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeSnapshot(overrides: Partial<SavedProjectSnapshot> = {}): SavedProjectSnapshot {
  return createProjectSnapshot({
    id: overrides.id || 'proj_1',
    title: overrides.title || 'Midnight Detective Recap',
    tool: overrides.tool || 'recap',
    createdAt: overrides.createdAt || 1700000000000,
    updatedAt: overrides.updatedAt || 1700000100000,
    currentStep: overrides.currentStep || 3,
    maxReachedStep: overrides.maxReachedStep || 3,
    sourceKind: overrides.sourceKind || 'sample',
    linkInput: overrides.linkInput ?? '',
    videoTitle: overrides.videoTitle ?? 'Midnight Overpass',
    durationSeconds: overrides.durationSeconds || 24,
    videoDimensions: overrides.videoDimensions || { width: 1280, height: 720 },
    ttsEngine: DEFAULT_TTS_ENGINE,
    edgeVoiceId: DEFAULT_EDGE_VOICE_ID,
    voiceGender: 'female',
    voiceStyle: 'street_bro',
    voiceSpeed: 1.0,
    musicMood: 'thriller',
    sfxEnabled: true,
    multiVoiceCastEnabled: true,
    hybridMixMode: 'balanced',
    preserveDubBgAudio: true,
    scriptMy: overrides.scriptMy || 'စုံထောက်ကြီး ကောင်းမြတ်ဟာ မိုးရွာညမှာ တံတားပေါ် ရပ်စောင့်နေပါတယ်။',
    storyAnalysisMy: '',
    characterRegistry: [],
    transcriptSegments: [],
    timelineSegments: overrides.timelineSegments || [],
    hybridBeats: overrides.hybridBeats || [],
    recapSceneMappings: overrides.recapSceneMappings || [],
    captions: overrides.captions || [
      { id: 'c1', start: 0.2, end: 3.5, text: 'စုံထောက်ကြီး စောင့်နေတယ်', emoji: '🎬' },
    ],
    captionsEnabled: true,
    captionStyle: 'pop',
    captionDecoration: DEFAULT_CAPTION_DECORATION,
    subPos: { x: 50, y: 80 },
    logoPos: { x: 86, y: 12 },
    logoEnabled: true,
    logoScale: 14,
    autoBlurConfig: DEFAULT_AUTO_BLUR_CONFIG,
    autoBlurRegions: overrides.autoBlurRegions || [],
    audioTrackMix: DEFAULT_AUDIO_TRACK_MIX,
    resolution: '1080p',
    thumbnailTitle: 'စုံထောက်ကြီး လျှို့ဝှက်ချက်',
    thumbnailAspectRatio: '16:9',
    syncSummary: null,
    telegramChatId: '',
  });
}

test('Live Processing Monitor: computes elapsed, ETA remaining, finish clock, and completion state', () => {
  assert.equal(formatDurationClock(75), '01:15');
  assert.equal(formatDurationClock(3665), '1:01:05');

  const mid = computeProcessingMonitorStats({
    startedAtMs: 1_000_000,
    nowMs: 1_010_000,
    percent: 45,
    durationSeconds: 30,
    activeTool: 'hybrid_pro',
    resolution: '1080p',
  });
  assert.equal(mid.elapsedSeconds, 10);
  assert.ok(mid.estimatedRemainingSeconds >= 1);
  assert.match(mid.etaLabelMy, /ခန့်မှန်း/);
  assert.match(mid.estimatedFinishTimeStr, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(mid.progressRatePctPerSec > 0);

  const done = computeProcessingMonitorStats({
    startedAtMs: 1_000_000,
    nowMs: 1_025_000,
    percent: 100,
    durationSeconds: 30,
    activeTool: 'recap',
    resolution: '1080p',
  });
  assert.equal(done.estimatedRemainingSeconds, 0);
  assert.equal(done.etaLabelMy, 'ပြီးစီးပါပြီ');

  const est720 = estimateBasePipelineSeconds('recap', 120, '720p');
  const est1080 = estimateBasePipelineSeconds('recap', 120, '1080p');
  const est4k = estimateBasePipelineSeconds('recap', 120, '4k');
  assert.ok(est720 < est1080 && est1080 < est4k, `Expected ${est720} < ${est1080} < ${est4k}`);
});

test('Audio Timeline Editor: builds separated Narrator, Character, and Original tracks for hybrid_pro & dubbing', () => {
  const hybridClips = buildAudioTimelineClips({
    activeTool: 'hybrid_pro',
    durationSeconds: 18,
    hybridBeats: [
      {
        id: 'hb_1',
        index: 0,
        role: 'narration',
        start: 0,
        end: 5.5,
        duration: 5.5,
        storyStage: 'opening_hook',
        characterGender: 'female',
        myanmarText: 'ညအမှောင်ထဲမှာ ဇာတ်လမ်းစတင်လိုက်ပါပြီ။',
        emoji: '🎬',
      },
      {
        id: 'hb_2',
        index: 1,
        role: 'dialogue',
        start: 5.5,
        end: 11.0,
        duration: 5.5,
        storyStage: 'important_dialogue',
        characterName: 'Detective Ken',
        characterGender: 'male',
        myanmarText: 'မင်း ဒီကို ဘာလာလုပ်တာလဲ!',
        emoji: '💬',
      },
    ],
  });

  assert.equal(hybridClips.filter((c) => c.track === 'narrator').length, 1);
  assert.equal(hybridClips.filter((c) => c.track === 'character').length, 1);
  assert.equal(hybridClips.find((c) => c.track === 'character')?.characterName, 'Detective Ken');
  assert.equal(hybridClips.filter((c) => c.track === 'original').length, 1);

  const dubClips = buildAudioTimelineClips({
    activeTool: 'dubbing',
    durationSeconds: 12,
    timelineSegments: [
      {
        id: 'seg_1',
        kind: 'speaking',
        start: 0.5,
        end: 4.5,
        duration: 4.0,
        text: 'Stop right there',
        myanmarText: 'အဲဒီမှာ ရပ်လိုက်!',
        emoji: '💬',
        voiceGender: 'male',
        aiVoiceDuration: 4.0,
        setptsFactor: 1,
        videoPlaybackRate: 1,
        outputStart: 0.5,
        outputEnd: 4.5,
      },
      {
        id: 'seg_2',
        kind: 'silence',
        start: 4.5,
        end: 7.5,
        duration: 3.0,
        text: '',
        myanmarText: '',
        emoji: '',
        aiVoiceDuration: 0,
        setptsFactor: 1,
        videoPlaybackRate: 1,
        outputStart: 4.5,
        outputEnd: 4.5,
      },
    ],
  });
  assert.equal(dubClips.filter((c) => c.track === 'character').length, 1);
  assert.equal(dubClips.filter((c) => c.track === 'original').length, 1);

  const clamped = clampTimelineClipWindow(-2, 0.05, 10, 0.4);
  assert.equal(clamped.start, 0);
  assert.equal(clamped.end, 0.4);

  const mutedMix = computeTimelineMixVolumes(
    { ...DEFAULT_AUDIO_TRACK_MIX, narratorMuted: true, originalMuted: true },
    'narrator'
  );
  assert.deepEqual(mutedMix, { ttsVolume: 0, videoVolume: 0 });
});

test('Before / After Preview: clamps split divider percentage within 5..95', () => {
  assert.equal(clampSplitPositionPct(-20), 5);
  assert.equal(clampSplitPositionPct(120), 95);
  assert.equal(clampSplitPositionPct(Number.NaN), 50);
  assert.equal(clampSplitPositionPct(62.4), 62);
});

test('Project History & Auto Save: upserts, filters, deletes, detects meaningful changes, and handles storage fallback', () => {
  const storage = createMemoryStorage();
  const p1 = makeSnapshot({ id: 'p1', title: 'Action Recap', tool: 'recap', updatedAt: 100 });
  const p2 = makeSnapshot({ id: 'p2', title: 'Anime Dubbing', tool: 'dubbing', updatedAt: 200 });
  const p3 = makeSnapshot({ id: 'p3', title: 'Vlog Captions', tool: 'captions', updatedAt: 300 });

  let list = upsertProjectHistoryList([], p1);
  list = upsertProjectHistoryList(list, p2);
  list = upsertProjectHistoryList(list, p3);
  assert.deepEqual(list.map((p) => p.id), ['p3', 'p2', 'p1']);

  const filteredTool = filterProjectHistory(list, { toolFilter: 'dubbing' });
  assert.deepEqual(filteredTool.map((p) => p.id), ['p2']);

  const filteredQuery = filterProjectHistory(list, { query: 'vlog' });
  assert.deepEqual(filteredQuery.map((p) => p.id), ['p3']);

  saveProjectHistoryToStorage(list, storage);
  const loaded = loadProjectHistoryFromStorage(storage);
  assert.equal(loaded.length, 3);
  assert.equal(loaded[0].id, 'p3');

  const afterDelete = deleteProjectFromList(loaded, 'p2');
  assert.deepEqual(afterDelete.map((p) => p.id), ['p3', 'p1']);

  // Deleting all items cleanly clears persisted project history
  saveProjectHistoryToStorage([], storage);
  assert.deepEqual(loadProjectHistoryFromStorage(storage), []);

  // Draft round-trip & clear
  assert.equal(saveAutoSaveDraftToStorage(p2, storage), true);
  assert.equal(loadAutoSaveDraftFromStorage(storage)?.id, 'p2');
  clearAutoSaveDraftFromStorage(storage);
  assert.equal(loadAutoSaveDraftFromStorage(storage), null);

  saveProjectHistoryToStorage([p1], storage);
  saveAutoSaveDraftToStorage(p1, storage);
  clearProjectHistoryStorage(storage);
  assert.deepEqual(loadProjectHistoryFromStorage(storage), []);
  assert.equal(loadAutoSaveDraftFromStorage(storage), null);

  // Corrupted JSON recovery
  storage.setItem(PROJECT_HISTORY_STORAGE_KEY, '{not-json');
  storage.setItem(AUTOSAVE_DRAFT_STORAGE_KEY, '{not-json');
  assert.deepEqual(loadProjectHistoryFromStorage(storage), []);
  assert.equal(loadAutoSaveDraftFromStorage(storage), null);

  // Quota shrink fallback
  const tightStorage = createMemoryStorage(true);
  const many = Array.from({ length: 10 }, (_, idx) =>
    makeSnapshot({ id: `q_${idx}`, updatedAt: 1000 + idx })
  );
  const savedSlice = saveProjectHistoryToStorage(many, tightStorage);
  assert.ok(savedSlice.length < many.length);

  // Meaningful change detection
  const emptyDraft = makeSnapshot({
    sourceKind: 'draft',
    videoTitle: '',
    currentStep: 1,
    maxReachedStep: 1,
    scriptMy: 'INITIAL',
    captions: [{ id: 'c1', start: 0, end: 2, text: 'Cap A', emoji: '' }],
  });
  assert.equal(hasMeaningfulProjectChanges(emptyDraft, 'INITIAL', ['Cap A']), false);
  assert.equal(hasMeaningfulProjectChanges(emptyDraft, 'DIFFERENT', ['Cap A']), true);
});
