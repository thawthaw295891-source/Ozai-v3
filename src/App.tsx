import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { HeaderBar } from './components/HeaderBar';
import { WizardStepper } from './components/WizardStepper';
import {
  WizardStep1Video,
  WizardStep2Voice,
  WizardStep3PreviewCustomize,
  WizardStep4Export,
  WizardStep5Processing,
  WizardStep6Result,
} from './components/StepPanels';
import { CreditModal } from './components/CreditModal';
import { DeployGuideModal } from './components/DeployGuideModal';
import { ProjectHistoryModal } from './components/ProjectHistoryModal';
import {
  calculateCreditCost,
  DEFAULT_AUTO_BLUR_CONFIG,
  DEFAULT_CAPTION_DECORATION,
  DEFAULT_EDGE_VOICE_ID,
  DEFAULT_TTS_ENGINE,
  deleteCaptionSegmentById,
  insertCaptionSegmentAfter,
  parseJsonResponseSafe,
  sanitizeAutoBlurRegions,
  splitLongCaptionsToMaxTwoLines,
  splitScriptIntoTimedCaptions,
  truncateThumbnailTitle,
  updateCaptionSegmentFields,
  validateUploadFileSize,
} from './utils/studioLogic';
import { renderViralThumbnailBlob } from './utils/thumbnailCanvas';
import { suggestDefaultAspectRatio } from './utils/thumbnailLogic';
import { DEFAULT_AUTO_SILENCE_CUT_CONFIG } from './utils/audioSync';
import { buildHybridProTimelineBeats } from './utils/hybridPro';
import { buildUploadFingerprint, uploadFileInParallelChunks } from './utils/uploadEngine';
import { isAbortError } from './utils/workflowQueue';
import {
  clearAutoSaveDraftFromStorage,
  clearProjectHistoryStorage,
  createProjectSnapshot,
  DEFAULT_AUDIO_TRACK_MIX,
  deleteProjectFromList,
  formatClockTimestamp,
  hasMeaningfulProjectChanges,
  loadAutoSaveDraftFromStorage,
  loadProjectHistoryFromStorage,
  saveAutoSaveDraftToStorage,
  saveProjectHistoryToStorage,
  upsertProjectHistoryList,
} from './utils/studioFeatures';
import type {
  AudioTrackMixState,
  AutoBlurConfig,
  AutoBlurRegion,
  AutoSaveStatus,
  AutoSilenceCutConfig,
  CaptionAnimationStyle,
  CaptionDecorationConfig,
  CaptionSegment,
  CharacterRegistryEntry,
  ClientDurableJobStatus,
  EdgeVoiceId,
  ExportResolution,
  HybridMixMode,
  HybridProBeat,
  LiveJobTelemetry,
  MusicMood,
  MyanmarVoiceId,
  OverlayPosition,
  PipelineProgress,
  PipelineStageTiming,
  ProjectSourceKind,
  RecapQualityValidation,
  RecapSceneMapping,
  SavedProjectSnapshot,
  SceneAnalysisProvider,
  SceneSummary,
  SilenceCutPlan,
  StudioTool,
  SyncSummary,
  ThumbnailAnalysis,
  ThumbnailAspectRatio,
  TranscriptSegment,
  TtsEngineId,
  VideoTimelineSegment,
  VoiceGender,
  VoiceSpeed,
  WizardStep,
} from './types/studio';

const INITIAL_CAPTIONS: CaptionSegment[] = [
  {
    id: 'cap_1',
    start: 0.2,
    end: 3.8,
    text: 'မိုးရွာနေတဲ့ညမှာ စုံထောက်ကြီး တစ်ယောက်တည်း စောင့်နေတယ်',
    emoji: '🌧️',
  },
  {
    id: 'cap_2',
    start: 4.0,
    end: 7.8,
    text: 'ဒါပေမဲ့ သူ့နောက်ကွယ်က လျှို့ဝှက်ချက်က အရမ်းကြောက်စရာကောင်းတယ်',
    emoji: '😱',
  },
  {
    id: 'cap_3',
    start: 8.0,
    end: 11.8,
    text: 'နောက်ဆုံး ဘယ်သူတရားခံလဲ ဆိုတာ ကြည့်လိုက်ကြရအောင်',
    emoji: '🔥',
  },
];

const INITIAL_SCRIPT_MY =
  'ဟေ့ကောင်တွေ ဒီညကတော့ တကယ်မလွယ်ဘူးနော်။ မိုးရွာနေတဲ့ တံတားပေါ်မှာ စုံထောက်ကြီးက သဲလွန်စတစ်ခုကို စောင့်နေတာ။ ဒါပေမဲ့ တကယ်တမ်း ထင်မှတ်မထားတဲ့ အလှည့်အပြောင်းကြီးက အခုမှ စမှာ!';

function appendCacheBuster(url: string): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (/[?&]t=\d+/.test(clean)) return clean;
  return `${clean}${clean.includes('?') ? '&' : '?'}t=${Date.now()}`;
}

export default function App() {
  const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
  const sessionIdRef = useRef<string>(sessionId);
  const [sessionToken, setSessionToken] = useState<string>('');
  const sessionTokenRef = useRef<string>('');

  // Wizard Navigation State (One step at a time)
  const [currentStep, setCurrentStep] = useState<WizardStep>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<WizardStep>(1);

  const [activeTool, setActiveTool] = useState<StudioTool>('recap');
  const [credits, setCredits] = useState<number>(30);
  const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
  const [isDeployModalOpen, setIsDeployModalOpen] = useState(false);

  // Step 1: Ephemeral Video Source State
  const [linkInput, setLinkInput] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoTitle, setVideoTitle] = useState<string>('');
  const [durationSeconds, setDurationSeconds] = useState<number>(12);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const [sourceLoading, setSourceLoading] = useState<boolean>(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [uploadDetailMy, setUploadDetailMy] = useState<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const activeUploadFingerprintRef = useRef<string | null>(null);

  // Step 2: AI Voice Engine (Edge Burmese Neural Default / Gemini TTS), Voice, Speed & Crossfade Audio
  const [ttsEngine, setTtsEngine] = useState<TtsEngineId>(DEFAULT_TTS_ENGINE);
  const [edgeVoiceId, setEdgeVoiceId] = useState<EdgeVoiceId>(DEFAULT_EDGE_VOICE_ID);
  const [voiceGender, setVoiceGender] = useState<VoiceGender | null>('female');
  const [voiceStyle, setVoiceStyle] = useState<MyanmarVoiceId>('street_bro');
  const [voiceSpeed, setVoiceSpeed] = useState<VoiceSpeed>(1.0);
  const [musicMood, setMusicMood] = useState<MusicMood>('thriller');
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(true);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voicePreviewLoading, setVoicePreviewLoading] = useState<boolean>(false);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [ttsGenerating, setTtsGenerating] = useState<boolean>(false);

  // Step 3: Captions, Logo & Live Drag Positions
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const [timelineSegments, setTimelineSegments] = useState<VideoTimelineSegment[]>([]);
  const [scriptMy, setScriptMy] = useState<string>(INITIAL_SCRIPT_MY);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [syncSummary, setSyncSummary] = useState<SyncSummary | null>(null);
  const [captions, setCaptions] = useState<CaptionSegment[]>(INITIAL_CAPTIONS);
  const hasUserEditedScriptRef = useRef<boolean>(false);
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(true);
  const [captionStyle, setCaptionStyle] = useState<CaptionAnimationStyle>('pop');
  const [captionDecoration, setCaptionDecoration] = useState<CaptionDecorationConfig>(
    DEFAULT_CAPTION_DECORATION
  );
  const [subPos, setSubPos] = useState<OverlayPosition>({ x: 50, y: 80 });
  const [logoPos, setLogoPos] = useState<OverlayPosition>({ x: 86, y: 12 });
  const [logoEnabled, setLogoEnabled] = useState<boolean>(true);
  const [logoScale, setLogoScale] = useState<number>(14);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [autoBlurConfig, setAutoBlurConfig] = useState<AutoBlurConfig>(DEFAULT_AUTO_BLUR_CONFIG);
  const [autoBlurRegions, setAutoBlurRegions] = useState<AutoBlurRegion[]>([]);
  const [silenceCutPlan, setSilenceCutPlan] = useState<SilenceCutPlan | null>(null);
  const [silenceDetectLoading, setSilenceDetectLoading] = useState<boolean>(false);
  const [silenceHasAudio, setSilenceHasAudio] = useState<boolean>(true);
  const silenceDetectSeqRef = useRef<number>(0);
  const [scenes, setScenes] = useState<SceneSummary[]>([]);
  const [storyAnalysisMy, setStoryAnalysisMy] = useState<string>('');
  const [characterRegistry, setCharacterRegistry] = useState<CharacterRegistryEntry[]>([]);
  const [step3Loading, setStep3Loading] = useState<boolean>(false);
  const [step3StatusMy, setStep3StatusMy] = useState<string>('');
  const [step3Error, setStep3Error] = useState<string | null>(null);
  const [sceneProvider, setSceneProvider] = useState<SceneAnalysisProvider | null>(null);
  const [sceneFallbackUsed, setSceneFallbackUsed] = useState<boolean>(false);
  const [recapSceneMappings, setRecapSceneMappings] = useState<RecapSceneMapping[]>([]);
  const [recapQualityValidation, setRecapQualityValidation] = useState<RecapQualityValidation | null>(null);
  const sceneAnalyzedVideoKeyRef = useRef<string>('');
  const sceneAnalysisSeqRef = useRef<number>(0);
  const transcriptReadyKeyRef = useRef<string>('');
  const step3ReadyKeyRef = useRef<string>('');

  // Step 4: Export Quality, Platform Aspect Ratio & Content-Driven Thumbnail
  const [thumbnailTitle, setThumbnailTitle] = useState<string>('ဗီဒီယိုအနှစ်ချုပ်');
  const [thumbnailAspectRatio, setThumbnailAspectRatio] = useState<ThumbnailAspectRatio>('16:9');
  const [thumbnailAnalysis, setThumbnailAnalysis] = useState<ThumbnailAnalysis | null>(null);
  const [thumbnailAnalyzing, setThumbnailAnalyzing] = useState<boolean>(false);
  const [thumbnailUpdating, setThumbnailUpdating] = useState<boolean>(false);
  const [resolution, setResolution] = useState<ExportResolution>('1080p');
  const thumbnailBlobRef = useRef<Blob | null>(null);
  const hasCustomThumbTitleRef = useRef<boolean>(false);
  const analyzedVideoKeyRef = useRef<string>('');

  // Step 5 & 6: Processing, Final Output & Telegram
  const [progress, setProgress] = useState<PipelineProgress | null>(null);
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [finalVideoUrl, setFinalVideoUrl] = useState<string | null>(null);
  const [finalThumbnailUrl, setFinalThumbnailUrl] = useState<string | null>(null);
  const [telegramChatId, setTelegramChatId] = useState<string>('');
  const [telegramSending, setTelegramSending] = useState<boolean>(false);
  const [srtExportUrl, setSrtExportUrl] = useState<string | null>(null);
  const [assExportUrl, setAssExportUrl] = useState<string | null>(null);
  const [vttExportUrl, setVttExportUrl] = useState<string | null>(null);
  const [subtitlesSaving, setSubtitlesSaving] = useState<boolean>(false);
  const [regeneratingCaptionId, setRegeneratingCaptionId] = useState<string | null>(null);
  const [regeneratingDubSegId, setRegeneratingDubSegId] = useState<string | null>(null);
  const [repairingRecapBeatId, setRepairingRecapBeatId] = useState<string | null>(null);
  const [multiVoiceCastEnabled, setMultiVoiceCastEnabled] = useState<boolean>(true);
  const [hybridMixMode, setHybridMixMode] = useState<HybridMixMode>('balanced');
  const [hybridBeats, setHybridBeats] = useState<HybridProBeat[]>([]);
  const [repairingHybridBeatId, setRepairingHybridBeatId] = useState<string | null>(null);
  const [preserveDubBgAudio, setPreserveDubBgAudio] = useState<boolean>(true);
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Project History, Auto Save, Audio Timeline Mix & Live Processing Monitor State
  const [activeProjectId, setActiveProjectId] = useState<string>(() => crypto.randomUUID());
  const activeProjectCreatedAtRef = useRef<number>(Date.now());
  const [sourceKind, setSourceKind] = useState<ProjectSourceKind>('draft');
  const [audioTrackMix, setAudioTrackMix] = useState<AudioTrackMixState>(DEFAULT_AUDIO_TRACK_MIX);
  const [projectHistory, setProjectHistory] = useState<SavedProjectSnapshot[]>(() =>
    loadProjectHistoryFromStorage()
  );
  const projectHistoryRef = useRef<SavedProjectSnapshot[]>(projectHistory);
  projectHistoryRef.current = projectHistory;
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState<boolean>(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>({
    state: 'idle',
    lastSavedAt: null,
  });
  const [processingStartedAtMs, setProcessingStartedAtMs] = useState<number | null>(null);
  const [stageTimings, setStageTimings] = useState<PipelineStageTiming[]>([]);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveJobTelemetry | null>(null);
  const [resumableCheckpoint, setResumableCheckpoint] = useState<{
    jobId: string;
    kind: 'transcribe' | 'translate_script';
    segs?: TranscriptSegment[];
    groqTimeline?: VideoTimelineSegment[];
    transcriptText?: string;
  } | null>(null);
  const hasAttemptedDraftRestoreRef = useRef<boolean>(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const suppressAutoSaveUntilActionRef = useRef<boolean>(false);
  const isClosingPageRef = useRef<boolean>(false);
  const cleanedUpSessionIdRef = useRef<string>('');
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const pipelineJobIdRef = useRef<string | null>(null);
  const pipelineRunningRef = useRef<boolean>(false);

  const creditCost = calculateCreditCost(activeTool, resolution === '4k', durationSeconds);

  const updateSessionCredentials = (nextId?: string, nextToken?: string) => {
    if (nextId && nextId !== sessionIdRef.current) {
      sessionIdRef.current = nextId;
      setSessionId(nextId);
    }
    if (nextToken) {
      sessionTokenRef.current = nextToken;
      setSessionToken(nextToken);
    }
  };

  const sessionHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...extra,
    'x-session-id': sessionIdRef.current,
    ...(sessionTokenRef.current ? { 'x-session-token': sessionTokenRef.current } : {}),
  });

  const ensureSessionToken = async (targetSessionId = sessionIdRef.current): Promise<string> => {
    if (sessionTokenRef.current && targetSessionId === sessionIdRef.current) {
      return sessionTokenRef.current;
    }
    try {
      const res = await fetch('/api/session/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: targetSessionId }),
      });
      if (res.ok) {
        const data = await parseJsonResponseSafe(res);
        const token = typeof data.sessionToken === 'string' ? data.sessionToken : '';
        const sid = typeof data.sessionId === 'string' ? data.sessionId : targetSessionId;
        updateSessionCredentials(sid, token);
        return token;
      }
    } catch {
      // Ignore transient network failures
    }
    return sessionTokenRef.current;
  };

  const applySubtitleUrlsFromPayload = (payload: Record<string, unknown>) => {
    if (typeof payload.srtExportUrl === 'string' && payload.srtExportUrl) {
      setSrtExportUrl(payload.srtExportUrl);
    }
    if (typeof payload.assExportUrl === 'string' && payload.assExportUrl) {
      setAssExportUrl(payload.assExportUrl);
    }
    if (typeof payload.vttExportUrl === 'string' && payload.vttExportUrl) {
      setVttExportUrl(payload.vttExportUrl);
    }
  };

  // Check server TTS/AI capabilities and initialize signed session credentials once on mount
  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((res) => (res.ok ? parseJsonResponseSafe(res) : null))
      .then((data) => {
        if (!cancelled && data && typeof data.geminiConfigured === 'boolean') {
          setGeminiConfigured(data.geminiConfigured);
        }
      })
      .catch(() => {
        // Ignore transient health check failures
      });
    void ensureSessionToken(sessionIdRef.current);
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-clean server ephemeral session files & temporary draft immediately when user closes page/tab/browser
  useEffect(() => {
    const sendCleanupForSession = (targetSid: string, targetToken: string) => {
      if (!targetSid || cleanedUpSessionIdRef.current === targetSid) return;
      cleanedUpSessionIdRef.current = targetSid;
      const stQuery = targetToken ? `&st=${encodeURIComponent(targetToken)}` : '';
      const cleanupUrl = `/api/session/cleanup?sessionId=${encodeURIComponent(targetSid)}${stQuery}&force=1`;
      let sent = false;
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          sent = navigator.sendBeacon(cleanupUrl);
        } catch {
          sent = false;
        }
      }
      if (!sent && typeof fetch === 'function') {
        try {
          void fetch(cleanupUrl, { method: 'POST', keepalive: true }).catch(() => {});
        } catch {
          // ignore during unload
        }
      }
    };

    const handlePageExit = () => {
      isClosingPageRef.current = true;
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      uploadAbortRef.current?.abort();
      pipelineAbortRef.current?.abort();
      clearAutoSaveDraftFromStorage();
      sendCleanupForSession(sessionIdRef.current, sessionTokenRef.current);
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted || isClosingPageRef.current) {
        isClosingPageRef.current = false;
        cleanedUpSessionIdRef.current = '';
        clearAutoSaveDraftFromStorage();
        handleStartNew();
      }
    };

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  const buildCurrentSnapshot = (overrideId?: string): SavedProjectSnapshot =>
    createProjectSnapshot({
      id: overrideId || activeProjectId,
      tool: activeTool,
      createdAt: activeProjectCreatedAtRef.current,
      updatedAt: Date.now(),
      currentStep,
      maxReachedStep,
      sourceKind,
      linkInput,
      videoTitle,
      durationSeconds,
      videoDimensions,
      ttsEngine,
      edgeVoiceId,
      voiceGender,
      voiceStyle,
      voiceSpeed,
      musicMood,
      sfxEnabled,
      multiVoiceCastEnabled,
      hybridMixMode,
      preserveDubBgAudio,
      scriptMy,
      storyAnalysisMy,
      characterRegistry,
      transcriptSegments,
      timelineSegments,
      hybridBeats,
      recapSceneMappings,
      captions,
      captionsEnabled,
      captionStyle,
      captionDecoration,
      subPos,
      logoPos,
      logoEnabled,
      logoScale,
      autoBlurConfig,
      autoBlurRegions,
      audioTrackMix,
      resolution,
      thumbnailTitle,
      thumbnailAspectRatio,
      syncSummary,
      telegramChatId,
    });

  const applyProjectSnapshotState = async (proj: SavedProjectSnapshot, silent = false) => {
    setActiveProjectId(proj.id);
    activeProjectCreatedAtRef.current = proj.createdAt || Date.now();
    setActiveTool(proj.tool);
    setSourceKind(proj.sourceKind || 'draft');
    setLinkInput(proj.linkInput || '');
    setVideoTitle(proj.videoTitle || '');
    setDurationSeconds(proj.durationSeconds || 12);
    setVideoDimensions(proj.videoDimensions || { width: 1280, height: 720 });
    setTtsEngine(proj.ttsEngine || DEFAULT_TTS_ENGINE);
    setEdgeVoiceId(proj.edgeVoiceId || DEFAULT_EDGE_VOICE_ID);
    setVoiceGender(proj.voiceGender ?? 'female');
    setVoiceStyle(proj.voiceStyle || 'street_bro');
    setVoiceSpeed(proj.voiceSpeed ?? 1.0);
    setMusicMood(proj.musicMood || 'thriller');
    setSfxEnabled(proj.sfxEnabled ?? true);
    setMultiVoiceCastEnabled(proj.multiVoiceCastEnabled ?? true);
    setHybridMixMode(proj.hybridMixMode || 'balanced');
    setPreserveDubBgAudio(proj.preserveDubBgAudio ?? true);
    setScriptMy(proj.scriptMy || INITIAL_SCRIPT_MY);
    setStoryAnalysisMy(proj.storyAnalysisMy || '');
    setCharacterRegistry(Array.isArray(proj.characterRegistry) ? proj.characterRegistry : []);
    setTranscriptSegments(Array.isArray(proj.transcriptSegments) ? proj.transcriptSegments : []);
    setTimelineSegments(Array.isArray(proj.timelineSegments) ? proj.timelineSegments : []);
    setHybridBeats(Array.isArray(proj.hybridBeats) ? proj.hybridBeats : []);
    setRecapSceneMappings(Array.isArray(proj.recapSceneMappings) ? proj.recapSceneMappings : []);
    setCaptions(Array.isArray(proj.captions) && proj.captions.length > 0 ? proj.captions : INITIAL_CAPTIONS);
    setCaptionsEnabled(proj.captionsEnabled ?? true);
    setCaptionStyle(proj.captionStyle || 'pop');
    setCaptionDecoration(proj.captionDecoration || DEFAULT_CAPTION_DECORATION);
    setSubPos(proj.subPos || { x: 50, y: 80 });
    setLogoPos(proj.logoPos || { x: 86, y: 12 });
    setLogoEnabled(proj.logoEnabled ?? true);
    setLogoScale(proj.logoScale ?? 14);
    setAutoBlurConfig(proj.autoBlurConfig || DEFAULT_AUTO_BLUR_CONFIG);
    setAutoBlurRegions(sanitizeAutoBlurRegions(proj.autoBlurRegions || []));
    setAudioTrackMix(proj.audioTrackMix || DEFAULT_AUDIO_TRACK_MIX);
    setResolution(proj.resolution || '1080p');
    setThumbnailTitle(proj.thumbnailTitle || 'ဗီဒီယိုအနှစ်ချုပ်');
    setThumbnailAspectRatio(proj.thumbnailAspectRatio || '16:9');
    setSyncSummary(proj.syncSummary || null);
    setTelegramChatId(proj.telegramChatId || '');
    hasUserEditedScriptRef.current = proj.scriptMy.trim() !== INITIAL_SCRIPT_MY.trim();

    const safeStep: WizardStep =
      proj.currentStep === 5 || proj.currentStep === 6 ? 3 : proj.currentStep || 1;
    setCurrentStep(safeStep);
    setMaxReachedStep(Math.max(safeStep, proj.maxReachedStep === 5 || proj.maxReachedStep === 6 ? 4 : proj.maxReachedStep || 1) as WizardStep);

    if (proj.sourceKind === 'sample') {
      try {
        await ensureSessionToken();
        const res = await fetch('/api/load-sample', {
          method: 'POST',
          headers: sessionHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ sessionId: sessionIdRef.current }),
        });
        const data = await parseJsonResponseSafe(res);
        if (res.ok && typeof data.videoUrl === 'string') {
          updateSessionCredentials(
            typeof data.sessionId === 'string' ? data.sessionId : undefined,
            typeof data.sessionToken === 'string' ? data.sessionToken : undefined
          );
          setVideoUrl(data.videoUrl);
        }
      } catch {
        // Ignore transient sample reload failure
      }
    }

    if (!silent) {
      showSuccess(`“${proj.title}” Project ကို ပြန်လည်ဖွင့်လှစ်ပြီးပါပြီ`);
    }
  };

  // Always start fresh on Step 1 when opening/reopening the app (ephemeral session policy: zero auto-restored ghost videos)
  useEffect(() => {
    if (hasAttemptedDraftRestoreRef.current) return;
    hasAttemptedDraftRestoreRef.current = true;
    clearAutoSaveDraftFromStorage();
    setAutoSaveStatus({ state: 'idle', lastSavedAt: null });
  }, []);

  // Debounced Auto Save for active session edits (never persists an auto-resume draft across browser/phone restarts)
  useEffect(() => {
    if (isClosingPageRef.current || sourceLoading) return;
    if (suppressAutoSaveUntilActionRef.current) {
      suppressAutoSaveUntilActionRef.current = false;
      return;
    }
    const snapshot = buildCurrentSnapshot();
    const meaningful = hasMeaningfulProjectChanges(
      snapshot,
      INITIAL_SCRIPT_MY,
      INITIAL_CAPTIONS.map((c) => c.text)
    );
    if (!meaningful) return;

    setAutoSaveStatus((prev) => ({ ...prev, state: 'saving' }));
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (isClosingPageRef.current) return;
      const nextHistory = upsertProjectHistoryList(projectHistoryRef.current, snapshot);
      projectHistoryRef.current = nextHistory;
      saveProjectHistoryToStorage(nextHistory);
      setProjectHistory(nextHistory);
      setAutoSaveStatus({
        state: 'saved',
        lastSavedAt: Date.now(),
      });
    }, 450);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    activeProjectId,
    activeTool,
    currentStep,
    maxReachedStep,
    sourceKind,
    linkInput,
    videoTitle,
    durationSeconds,
    videoDimensions,
    ttsEngine,
    edgeVoiceId,
    voiceGender,
    voiceStyle,
    voiceSpeed,
    musicMood,
    sfxEnabled,
    multiVoiceCastEnabled,
    hybridMixMode,
    preserveDubBgAudio,
    scriptMy,
    storyAnalysisMy,
    characterRegistry,
    transcriptSegments,
    timelineSegments,
    hybridBeats,
    recapSceneMappings,
    captions,
    captionsEnabled,
    captionStyle,
    captionDecoration,
    subPos,
    logoPos,
    logoEnabled,
    logoScale,
    autoBlurConfig,
    autoBlurRegions,
    audioTrackMix,
    resolution,
    thumbnailTitle,
    thumbnailAspectRatio,
    syncSummary,
    telegramChatId,
  ]);

  const showError = (text: string) => setBanner({ type: 'error', text });
  const showSuccess = (text: string) => setBanner({ type: 'success', text });

  const goToStep = (step: WizardStep) => {
    setBanner(null);
    setCurrentStep(step);
    setMaxReachedStep((prev) => (step > prev ? step : prev));
  };

  const resetVideoDerivedState = () => {
    setFinalVideoUrl(null);
    setFinalThumbnailUrl(null);
    setTtsAudioUrl(null);
    setSyncSummary(null);
    setTranscriptSegments([]);
    setTimelineSegments([]);
    setThumbnailAnalysis(null);
    setAutoBlurRegions([]);
    setSilenceCutPlan(null);
    setSilenceHasAudio(true);
    setScenes([]);
    setStoryAnalysisMy('');
    setCharacterRegistry([]);
    setStep3Loading(false);
    setStep3StatusMy('');
    setStep3Error(null);
    setSceneProvider(null);
    setSceneFallbackUsed(false);
    setRecapSceneMappings([]);
    setRecapQualityValidation(null);
    setHybridBeats([]);
    setRepairingHybridBeatId(null);
    setSrtExportUrl(null);
    setAssExportUrl(null);
    setVttExportUrl(null);
    sceneAnalyzedVideoKeyRef.current = '';
    transcriptReadyKeyRef.current = '';
    step3ReadyKeyRef.current = '';
    analyzedVideoKeyRef.current = '';
    hasCustomThumbTitleRef.current = false;
    hasUserEditedScriptRef.current = false;
    setProcessingError(null);
  };

  const detectSilencesForSession = async (
    cfg: AutoSilenceCutConfig = DEFAULT_AUTO_SILENCE_CUT_CONFIG,
    toolOverride?: StudioTool,
    timelineOverride?: VideoTimelineSegment[]
  ) => {
    const seq = ++silenceDetectSeqRef.current;
    const effectiveTool = toolOverride ?? activeTool;
    const effectiveTimeline = timelineOverride ?? timelineSegments;
    setSilenceDetectLoading(true);
    try {
      const res = await fetch('/api/detect-silences', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          tool: effectiveTool,
          ...(effectiveTool === 'dubbing' && effectiveTimeline.length > 0
            ? { timelineSegments: effectiveTimeline }
            : {}),
          noiseThresholdDb: cfg.noiseThresholdDb,
          minSilenceDuration: cfg.minSilenceDuration,
          paddingSeconds: cfg.paddingSeconds,
        }),
      });
      const payload = await parseJsonResponseSafe(res);
      if (silenceDetectSeqRef.current !== seq) return;
      if (res.ok) {
        setSilenceHasAudio(payload?.hasAudio !== false);
        setSilenceCutPlan((payload?.plan as SilenceCutPlan | undefined) || null);
      }
    } catch {
      // Leave plan untouched on transient network failure
    } finally {
      if (silenceDetectSeqRef.current === seq) {
        setSilenceDetectLoading(false);
      }
    }
  };

  const applyVideoSourceMeta = (data: {
    videoUrl: string;
    title: string;
    durationSeconds?: number;
    width?: number;
    height?: number;
  }) => {
    setVideoUrl(data.videoUrl);
    setVideoTitle(data.title);
    setDurationSeconds(data.durationSeconds || 12);
    if (data.width && data.height) {
      setVideoDimensions({ width: data.width, height: data.height });
      setThumbnailAspectRatio(suggestDefaultAspectRatio(data.width, data.height));
    } else {
      setVideoDimensions({ width: 1280, height: 720 });
    }
    resetVideoDerivedState();
    void detectSilencesForSession(DEFAULT_AUTO_SILENCE_CUT_CONFIG, activeTool, []);
  };

  const handleLoadSample = async () => {
    setBanner(null);
    setSourceLoading(true);
    try {
      await ensureSessionToken();
      const res = await fetch('/api/load-sample', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sessionId: sessionIdRef.current }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'နမူနာဗီဒီယို ဖွင့်၍မရပါ'));
        return;
      }
      updateSessionCredentials(
        typeof data.sessionId === 'string' ? data.sessionId : undefined,
        typeof data.sessionToken === 'string' ? data.sessionToken : undefined
      );
      setSourceKind('sample');
      applyVideoSourceMeta(data as { videoUrl: string; title: string; durationSeconds?: number; width?: number; height?: number });
      showSuccess('နမူနာရုပ်ရှင်ကို ထည့်သွင်းပြီးပါပြီ — “ရှေ့ဆက်မည်” ကို နှိပ်ပါ');
    } catch {
      showError('Server နှင့် ချိတ်ဆက်ရာတွင် အမှားဖြစ်ပွားပါသည်');
    } finally {
      setSourceLoading(false);
    }
  };

  const handleSubmitLink = async () => {
    setBanner(null);
    setSourceLoading(true);
    try {
      await ensureSessionToken();
      const res = await fetch('/api/resolve-link', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ url: linkInput, sessionId: sessionIdRef.current }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'ဗီဒီယိုလင့်ခ် စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      updateSessionCredentials(
        typeof data.sessionId === 'string' ? data.sessionId : undefined,
        typeof data.sessionToken === 'string' ? data.sessionToken : undefined
      );
      setSourceKind('link');
      applyVideoSourceMeta(data as { videoUrl: string; title: string; durationSeconds?: number; width?: number; height?: number });
      showSuccess(`${String(data.platform || 'Video')} ဗီဒီယိုကို အောင်မြင်စွာ ထည့်သွင်းပြီးပါပြီ`);
    } catch {
      showError('လင့်ခ်မှ ဗီဒီယိုရယူရာတွင် အမှားဖြစ်ပွားပါသည်');
    } finally {
      setSourceLoading(false);
    }
  };

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    activeUploadFingerprintRef.current = null;
    setSourceLoading(false);
    setUploadPercent(null);
    setUploadDetailMy(null);
    showSuccess('ဗီဒီယိုတင်သွင်းခြင်းကို ပယ်ဖျက်လိုက်ပါသည်');
  };

  const handleUploadMp4 = async (file: File) => {
    setBanner(null);
    const sizeCheck = validateUploadFileSize(file.size);
    if (!sizeCheck.valid) {
      showError(sizeCheck.errorMy || 'ဗီဒီယိုဖိုင် အရွယ်အစား မမှန်ကန်ပါ');
      return;
    }

    await ensureSessionToken();
    const { fingerprint } = buildUploadFingerprint(file, sessionIdRef.current);
    if (activeUploadFingerprintRef.current === fingerprint) {
      return;
    }

    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    activeUploadFingerprintRef.current = fingerprint;

    setSourceLoading(true);
    setUploadPercent(0);
    setUploadDetailMy('ဗီဒီယိုဖိုင် စစ်ဆေးနေသည်...');
    try {
      const data = await uploadFileInParallelChunks({
        file,
        sessionId: sessionIdRef.current,
        signal: controller.signal,
        buildHeaders: (extra) => sessionHeaders(extra || {}),
        parseJsonSafe: parseJsonResponseSafe,
        onSessionCredentials: (nextSid, nextTok) => updateSessionCredentials(nextSid, nextTok),
        onProgress: (prog) => {
          setUploadPercent(prog.percent);
          setUploadDetailMy(prog.detailMy);
        },
      });

      setSourceKind('upload');
      applyVideoSourceMeta({
        videoUrl: String(data.videoUrl || ''),
        durationSeconds: Number(data.durationSeconds || 0),
        width: Number(data.width || 1280),
        height: Number(data.height || 720),
        title: String(data.title || file.name),
      });
      showSuccess('MP4 ဗီဒီယိုဖိုင်ကို စစ်ဆေးထည့်သွင်းပြီးပါပြီ');
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (!videoUrl) {
        clearAutoSaveDraftFromStorage();
      }
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'MP4 ဖိုင်တင်သွင်းရာတွင် ကွန်ရက်ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည် — ထပ်မံကြိုးစားပါ';
      showError(msg);
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      if (activeUploadFingerprintRef.current === fingerprint) {
        activeUploadFingerprintRef.current = null;
      }
      setSourceLoading(false);
      setUploadPercent(null);
      setUploadDetailMy(null);
    }
  };

  const analyzeVideoContentThumbnail = async (
    ratioOverride?: ThumbnailAspectRatio,
    contextOverride?: { transcript?: string; scriptMy?: string; silent?: boolean }
  ): Promise<ThumbnailAnalysis | null> => {
    if (!videoUrl) return null;
    const ratio = ratioOverride ?? thumbnailAspectRatio;
    setThumbnailAnalyzing(true);
    try {
      const res = await fetch('/api/analyze-thumbnail', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          aspectRatio: ratio,
          transcript:
            contextOverride?.transcript ??
            transcriptSegments.map((s) => s.text).join(' '),
          scriptMy: contextOverride?.scriptMy ?? scriptMy,
          videoTitle,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        if (!contextOverride?.silent) {
          showError(String(data.errorMy || 'ဗီဒီယိုဖရိန်များ စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်'));
        }
        return null;
      }
      const analysis = data as unknown as ThumbnailAnalysis;
      analyzedVideoKeyRef.current = `${sessionIdRef.current}:${videoUrl}`;
      setThumbnailAnalysis(analysis);
      if (!hasCustomThumbTitleRef.current && analysis.headlineMy) {
        setThumbnailTitle(truncateThumbnailTitle(analysis.headlineMy));
      }
      if (!contextOverride?.silent) {
        showSuccess(`ဗီဒီယိုမှ ${analysis.subjectLabelMy} ကို တွေ့ရှိပြီး Thumbnail ပြင်ဆင်ပြီးပါပြီ`);
      }
      return analysis;
    } catch {
      if (!contextOverride?.silent) {
        showError('ဗီဒီယို Thumbnail စစ်ဆေးရာတွင် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
      }
      return null;
    } finally {
      setThumbnailAnalyzing(false);
    }
  };

  const analyzeVideoScenes = async (options?: { forceRestart?: boolean }) => {
    if (!videoUrl) return;
    const seq = ++sceneAnalysisSeqRef.current;
    setStep3Loading(true);
    setStep3Error(null);
    setSceneProvider('gemini');
    setStep3StatusMy('Gemini API အသုံးပြုနေသည်');

    try {
      const res = await fetch('/api/analyze-scenes?stream=1', {
        method: 'POST',
        headers: sessionHeaders({
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
        }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          videoTitle,
          forceRestart: options?.forceRestart === true,
          transcript: transcriptSegments.map((s) => s.text).join(' ').trim(),
          segments: transcriptSegments,
        }),
      });

      if (!res.ok && !res.body) {
        const errData = await parseJsonResponseSafe(res);
        throw new Error(String(errData.errorMy || 'Scene စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်'));
      }

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      let finalPayload: Record<string, unknown> | null = null;

      if (contentType.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed || sceneAnalysisSeqRef.current !== seq) return;
          if (trimmed.startsWith('<')) {
            throw new Error('ဆာဗာ လုပ်ဆောင်ချိန် ကြာမြင့်သွားပါသည် သို့မဟုတ် ယာယီပြတ်တောက်နေပါသည် — ထပ်မံကြိုးစားပါ');
          }
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(trimmed) as Record<string, unknown>;
          } catch {
            throw new Error('Scene စစ်ဆေးမှု တုံ့ပြန်ချက် မမှန်ကန်ပါ — ထပ်မံကြိုးစားပါ');
          }
          const evtType = String(evt.type || '');

          if (evt.activeProvider === 'gemini' || evt.activeProvider === 'groq') {
            setSceneProvider(evt.activeProvider);
          }
          if (typeof evt.fallbackUsed === 'boolean') {
            setSceneFallbackUsed(evt.fallbackUsed);
          }
          if (typeof evt.statusMy === 'string' && evt.statusMy) {
            setStep3StatusMy(evt.statusMy);
          }
          if (Array.isArray(evt.scenes) && evt.scenes.length > 0) {
            setScenes(evt.scenes as SceneSummary[]);
          }
          if (Array.isArray(evt.characterRegistry)) {
            setCharacterRegistry(evt.characterRegistry as CharacterRegistryEntry[]);
          }

          if (evtType === 'error') {
            throw new Error(String(evt.errorMy || 'Scene စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်'));
          }
          if (evtType === 'complete') {
            finalPayload = evt;
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            processLine(line);
          }
        }
        if (buffer.trim()) {
          processLine(buffer);
        }
      } else {
        const json = await parseJsonResponseSafe(res);
        if (!res.ok) {
          if (Array.isArray(json.scenes) && json.scenes.length > 0) {
            setScenes(json.scenes as SceneSummary[]);
          }
          throw new Error(String(json.errorMy || 'Scene စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်'));
        }
        finalPayload = json;
      }

      if (sceneAnalysisSeqRef.current !== seq || !finalPayload) return;

      const resolvedScenes = Array.isArray(finalPayload.scenes)
        ? (finalPayload.scenes as SceneSummary[])
        : scenes;
      const resolvedStory = String(finalPayload.storyAnalysisMy || '').trim();
      const resolvedRegistry = Array.isArray(finalPayload.characterRegistry)
        ? (finalPayload.characterRegistry as CharacterRegistryEntry[])
        : characterRegistry;
      const resolvedProvider: SceneAnalysisProvider =
        finalPayload.activeProvider === 'groq' ? 'groq' : 'gemini';

      setScenes(resolvedScenes);
      setStoryAnalysisMy(resolvedStory);
      if (Array.isArray(finalPayload.characterRegistry)) {
        setCharacterRegistry(resolvedRegistry);
      }
      setSceneProvider(resolvedProvider);
      setSceneFallbackUsed(Boolean(finalPayload.fallbackUsed));
      setStep3StatusMy(
        String(
          finalPayload.providerStatusMy ||
            (resolvedProvider === 'groq'
              ? 'Groq AI ဖြင့် ဇာတ်လမ်းစစ်ဆေးပြီးစီးပါပြီ'
              : 'Gemini API ဖြင့် ဇာတ်လမ်းစစ်ဆေးပြီးစီးပါပြီ')
        )
      );
      sceneAnalyzedVideoKeyRef.current = `${sessionId}:${videoUrl}`;

      const returnedSegs = Array.isArray(finalPayload.segments)
        ? (finalPayload.segments as TranscriptSegment[])
        : transcriptSegments;
      if (returnedSegs.length > 0) {
        if (transcriptSegments.length === 0) {
          setTranscriptSegments(returnedSegs);
        }
        transcriptReadyKeyRef.current = `${sessionIdRef.current}:${videoUrl}`;
      }

      // Generate cohesive Recap or Hybrid Pro script preview right in Step 3 if user hasn't manually edited it yet
      if (
        (activeTool === 'recap' || activeTool === 'hybrid_pro') &&
        !hasUserEditedScriptRef.current &&
        resolvedScenes.length > 0
      ) {
        const transcriptForScript =
          String(finalPayload.transcript || '').trim() ||
          returnedSegs.map((s) => s.text).join(' ').trim();
        const effectiveDefaultGender: VoiceGender =
          ttsEngine === 'edge-tts'
            ? edgeVoiceId === 'my-MM-ThihaNeural'
              ? 'male'
              : 'female'
            : voiceGender || 'female';

        if (activeTool === 'hybrid_pro') {
          const fallbackBeats = buildHybridProTimelineBeats({
            transcriptSegments: returnedSegs,
            scenes: resolvedScenes,
            characterRegistry: resolvedRegistry,
            durationSeconds,
            voiceSpeed,
            mixMode: hybridMixMode,
            defaultGender: effectiveDefaultGender,
          });
          setHybridBeats(fallbackBeats);
        }

        try {
          const sRes = await fetch('/api/generate-script', {
            method: 'POST',
            headers: sessionHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              sessionId: sessionIdRef.current,
              transcript: transcriptForScript,
              segments: returnedSegs,
              scenes: resolvedScenes,
              storyAnalysisMy: resolvedStory,
              characterRegistry: resolvedRegistry,
              videoTitle,
              tool: activeTool,
              voiceStyle,
              voiceSpeed,
              ...(activeTool === 'hybrid_pro'
                ? {
                    hybridMixMode,
                    multiVoiceCastEnabled,
                    defaultGender: effectiveDefaultGender,
                  }
                : {}),
              durationSeconds,
              videoWidth: videoDimensions.width,
              videoHeight: videoDimensions.height,
            }),
          });
          if (sRes.ok && sceneAnalysisSeqRef.current === seq) {
            const sData = await parseJsonResponseSafe(sRes);
            applySubtitleUrlsFromPayload(sData);
            if (Array.isArray(sData.characterRegistry)) {
              setCharacterRegistry(sData.characterRegistry as CharacterRegistryEntry[]);
            }
            if (activeTool === 'recap') {
              if (Array.isArray(sData.sceneMappings)) {
                setRecapSceneMappings(sData.sceneMappings as RecapSceneMapping[]);
              }
              if (sData.qualityValidation) {
                setRecapQualityValidation(sData.qualityValidation as RecapQualityValidation);
              }
            }
            if (activeTool === 'hybrid_pro' && Array.isArray(sData.hybridBeats) && sData.hybridBeats.length > 0) {
              setHybridBeats(sData.hybridBeats as HybridProBeat[]);
            }
            if (typeof sData.scriptMy === 'string' && sData.scriptMy.trim() && !hasUserEditedScriptRef.current) {
              setScriptMy(sData.scriptMy);
              if (Array.isArray(sData.captions) && sData.captions.length > 0) {
                setCaptions(
                  splitLongCaptionsToMaxTwoLines(sData.captions as CaptionSegment[], {
                    videoWidth: videoDimensions.width,
                    videoHeight: videoDimensions.height,
                    fontSizeScale: captionDecoration.fontSizeScale,
                  })
                );
                step3ReadyKeyRef.current = `${sessionIdRef.current}:${videoUrl}:${activeTool}:${voiceStyle}:${voiceSpeed}:${hybridMixMode}`;
              }
            }
          }
        } catch {
          // Keep existing script / fallback beats untouched if optional Step 3 script preview fails
        }
      }
    } catch (err) {
      if (sceneAnalysisSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : 'ဗီဒီယို Scene စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်';
      setStep3Error(msg);
    } finally {
      if (sceneAnalysisSeqRef.current === seq) {
        setStep3Loading(false);
      }
    }
  };

  // Auto-analyze video scenes for Movie Recap & Hybrid Pro on Step 3 entry
  useEffect(() => {
    const key = videoUrl ? `${sessionId}:${videoUrl}` : '';
    if (
      currentStep === 3 &&
      (activeTool === 'recap' || activeTool === 'hybrid_pro') &&
      videoUrl &&
      !step3Loading &&
      sceneAnalyzedVideoKeyRef.current !== key
    ) {
      void analyzeVideoScenes();
    }
  }, [currentStep, activeTool, videoUrl, sessionId]);

  // Auto-analyze video frames cleanly when user lands on Step 4 without prior analysis for this video
  useEffect(() => {
    const videoAnalysisKey = videoUrl ? `${sessionId}:${videoUrl}` : '';
    if (
      currentStep === 4 &&
      videoUrl &&
      !thumbnailAnalyzing &&
      (!thumbnailAnalysis || analyzedVideoKeyRef.current !== videoAnalysisKey)
    ) {
      void analyzeVideoContentThumbnail(thumbnailAspectRatio, { silent: true });
    }
  }, [currentStep, videoUrl, sessionId]);

  const handleUploadLogo = (file: File) => {
    setLogoFile(file);
    setLogoEnabled(true);
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    showSuccess('ကိုယ်ပိုင် Logo ပုံကို ထည့်သွင်းပြီးပါပြီ — ဗီဒီယိုပေါ်တွင် ဆွဲရွှေ့နိုင်ပါသည်');
  };

  const handleUpdateCaption = (
    id: string,
    field: 'text' | 'emoji' | 'start' | 'end',
    value: string | number
  ) => {
    if (field === 'text') {
      hasUserEditedScriptRef.current = true;
      setTtsAudioUrl(null);
    }
    setCaptions((prev) => {
      const next = updateCaptionSegmentFields(
        prev,
        id,
        { [field]: value } as Partial<Pick<CaptionSegment, 'text' | 'emoji' | 'start' | 'end'>>,
        durationSeconds
      );
      if (field === 'text') {
        setScriptMy(next.map((c) => c.text.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '));
      }
      return next;
    });
  };

  const handleAddCaption = (afterId?: string) => {
    hasUserEditedScriptRef.current = true;
    setTtsAudioUrl(null);
    setCaptions((prev) => insertCaptionSegmentAfter(prev, afterId ?? null, Math.max(12, durationSeconds)).captions);
  };

  const handleDeleteCaption = (id: string) => {
    hasUserEditedScriptRef.current = true;
    setTtsAudioUrl(null);
    setCaptions((prev) => {
      const next = deleteCaptionSegmentById(prev, id);
      setScriptMy(next.map((c) => c.text.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '));
      return next;
    });
  };

  const handleSaveSubtitles = async () => {
    setBanner(null);
    setSubtitlesSaving(true);
    try {
      await ensureSessionToken();
      const res = await fetch(`/api/session/${encodeURIComponent(sessionIdRef.current)}/subtitles`, {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          captions,
          videoWidth: videoDimensions.width,
          videoHeight: videoDimensions.height,
          subPos,
          captionDecoration,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'စာတန်းသိမ်းဆည်းရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      showSuccess('စာတန်းများကို သိမ်းဆည်းပြီး .SRT / .ASS / .VTT ဖိုင်များ ပြင်ဆင်ပြီးပါပြီ');
    } catch {
      showError('စာတန်းသိမ်းဆည်းရာတွင် ဆာဗာနှင့် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setSubtitlesSaving(false);
    }
  };

  const handleRegenerateSingleCaption = async (captionId: string) => {
    setBanner(null);
    setRegeneratingCaptionId(captionId);
    try {
      await ensureSessionToken();
      const res = await fetch('/api/regenerate-subtitle', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          captionId,
          captions,
          videoWidth: videoDimensions.width,
          videoHeight: videoDimensions.height,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'စာတန်း ၁ ကြောင်း ပြန်လည်ရေးသားရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      if (Array.isArray(data.captions)) {
        setCaptions(data.captions as CaptionSegment[]);
      }
      if (typeof data.scriptMy === 'string') {
        setScriptMy(data.scriptMy);
      }
      hasUserEditedScriptRef.current = true;
      showSuccess('ရွေးချယ်ထားသော စာတန်း ၁ ကြောင်းကို AI ဖြင့် အသစ်ပြန်လည်ပြင်ဆင်ပြီးပါပြီ');
    } catch {
      showError('စာတန်း ၁ ကြောင်း ပြန်လည်ရေးသားရာတွင် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setRegeneratingCaptionId(null);
    }
  };

  const handleRegenerateDubbingSegment = async (segmentId: string) => {
    if (ttsEngine === 'gemini-tts' && !voiceGender) {
      showError('Gemini TTS အတွက် Male Voice သို့မဟုတ် Female Voice ကို အဆင့် (၂) တွင် ရွေးချယ်ပါ');
      return;
    }
    setBanner(null);
    setRegeneratingDubSegId(segmentId);
    try {
      await ensureSessionToken();
      const targetSeg = timelineSegments.find((s) => s.id === segmentId);
      const effectiveVoiceGender: VoiceGender =
        ttsEngine === 'edge-tts'
          ? edgeVoiceId === 'my-MM-ThihaNeural'
            ? 'male'
            : 'female'
          : voiceGender || 'female';

      const res = await fetch('/api/dubbing/regenerate-segment', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          segmentId,
          text: targetSeg?.myanmarText || '',
          emoji: targetSeg?.emoji || '🎬',
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : undefined,
          voiceStyle,
          voiceGender: effectiveVoiceGender,
          speed: voiceSpeed,
          timelineSegments,
          durationSeconds,
          force: true,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'Dubbing အပိုင်း ၁ ခု အသံပြန်ထုတ်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      if (data.audioUrl) {
        setTtsAudioUrl(appendCacheBuster(String(data.audioUrl)));
      }
      if (data.syncSummary) setSyncSummary(data.syncSummary as SyncSummary);
      if (data.silenceCutPlan) setSilenceCutPlan(data.silenceCutPlan as SilenceCutPlan);
      if (Array.isArray(data.timelineSegments)) {
        setTimelineSegments(data.timelineSegments as VideoTimelineSegment[]);
      }
      if (Array.isArray(data.syncedCaptions)) {
        setCaptions(
          splitLongCaptionsToMaxTwoLines(data.syncedCaptions as CaptionSegment[], {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          })
        );
      }
      showSuccess('ရွေးချယ်ထားသော Dubbing အပိုင်း ၁ ခုကို တစ်သံတည်း Lock ဖြင့် ပြန်လည်ထုတ်လုပ်ပြီးပါပြီ');
    } catch {
      showError('Dubbing အပိုင်း ပြန်လည်ထုတ်လုပ်ရာတွင် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setRegeneratingDubSegId(null);
    }
  };

  const handleRepairRecapBeat = async (beatId?: string, issueSummary?: string) => {
    setBanner(null);
    setRepairingRecapBeatId(beatId || 'auto');
    try {
      await ensureSessionToken();
      const res = await fetch('/api/recap/repair-beat', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          beatId,
          issueSummary,
          videoWidth: videoDimensions.width,
          videoHeight: videoDimensions.height,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'Recap အပိုင်း ၁ ခု ပြင်ဆင်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      if (typeof data.scriptMy === 'string' && data.scriptMy.trim()) {
        setScriptMy(data.scriptMy);
      }
      if (Array.isArray(data.captions)) {
        setCaptions(data.captions as CaptionSegment[]);
      }
      if (Array.isArray(data.sceneMappings)) {
        setRecapSceneMappings(data.sceneMappings as RecapSceneMapping[]);
      }
      if (Array.isArray(data.characterRegistry)) {
        setCharacterRegistry(data.characterRegistry as CharacterRegistryEntry[]);
      }
      if (data.qualityValidation) {
        setRecapQualityValidation(data.qualityValidation as RecapQualityValidation);
      }
      setTtsAudioUrl(null);
      showSuccess('Movie Recap အပိုင်း ၁ ခုကို Quality Gate အတိုင်း အသစ်ပြန်လည်ပြင်ဆင်ပြီးပါပြီ');
    } catch {
      showError('Recap အပိုင်း ပြင်ဆင်ရာတွင် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setRepairingRecapBeatId(null);
    }
  };

  const handleUpdateHybridBeat = (beatId: string, patch: Partial<HybridProBeat>) => {
    hasUserEditedScriptRef.current = true;
    setTtsAudioUrl(null);
    setHybridBeats((prev) => {
      const next = prev.map((b) => (b.id === beatId ? { ...b, ...patch } : b));
      if (patch.myanmarText !== undefined) {
        setScriptMy(next.map((b) => b.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '));
        const editedText = patch.myanmarText;
        setCaptions((caps) =>
          caps.map((cap) =>
            cap.id === `cap_${beatId}` || cap.id.startsWith(`cap_${beatId}_p`)
              ? { ...cap, text: editedText }
              : cap
          )
        );
      }
      return next;
    });
  };

  const handleUpdateRecapMappingText = (
    beatId: string,
    text: string,
    startTime?: number,
    endTime?: number
  ) => {
    hasUserEditedScriptRef.current = true;
    setTtsAudioUrl(null);
    setRecapSceneMappings((prev) => {
      const next = prev.map((m) =>
        m.beatId === beatId
          ? {
              ...m,
              narrationText: text,
              ...(startTime !== undefined ? { startTime } : {}),
              ...(endTime !== undefined ? { endTime } : {}),
            }
          : m
      );
      const joined = next.map((m) => m.narrationText.trim()).filter(Boolean).join(' ');
      if (joined) setScriptMy(joined);
      return next;
    });
    setCaptions((caps) =>
      caps.map((cap) =>
        cap.id === beatId || cap.id === `cap_${beatId}` ? { ...cap, text } : cap
      )
    );
  };

  const handleSaveManualProjectSnapshot = () => {
    suppressAutoSaveUntilActionRef.current = false;
    const snap = buildCurrentSnapshot();
    saveAutoSaveDraftToStorage(snap);
    const nextHistory = upsertProjectHistoryList(loadProjectHistoryFromStorage(), snap);
    saveProjectHistoryToStorage(nextHistory);
    setProjectHistory(nextHistory);
    setAutoSaveStatus({ state: 'saved', lastSavedAt: Date.now() });
    showSuccess(`“${snap.title}” ကို Project မှတ်တမ်းတွင် သိမ်းဆည်းပြီးပါပြီ`);
  };

  const handleDeleteProjectFromHistory = (projectId: string) => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const nextHistory = deleteProjectFromList(projectHistory, projectId);
    saveProjectHistoryToStorage(nextHistory);
    setProjectHistory(nextHistory);
    const draft = loadAutoSaveDraftFromStorage();
    if (draft?.id === projectId || projectId === activeProjectId) {
      clearAutoSaveDraftFromStorage();
      setAutoSaveStatus({ state: 'idle', lastSavedAt: null });
      if (projectId === activeProjectId) {
        suppressAutoSaveUntilActionRef.current = true;
        setActiveProjectId(crypto.randomUUID());
      }
    }
    showSuccess('သိမ်းဆည်းထားသော Project ဖိုင်ကို ဖျက်သိမ်းပြီးပါပြီ');
  };

  const handleRemoveAutoSaveProjectFile = () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const draft = loadAutoSaveDraftFromStorage();
    const targetId = draft?.id || activeProjectId;
    clearAutoSaveDraftFromStorage();
    const nextHistory = deleteProjectFromList(projectHistory, targetId);
    saveProjectHistoryToStorage(nextHistory);
    setProjectHistory(nextHistory);
    suppressAutoSaveUntilActionRef.current = true;
    setAutoSaveStatus({ state: 'idle', lastSavedAt: null });
    setActiveProjectId(crypto.randomUUID());
    showSuccess('Auto Save Project ဖိုင်ကို ဖျက်သိမ်းပြီးပါပြီ');
  };

  const handleClearAllProjectHistory = () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    clearProjectHistoryStorage();
    suppressAutoSaveUntilActionRef.current = true;
    setProjectHistory([]);
    setAutoSaveStatus({ state: 'idle', lastSavedAt: null });
    setActiveProjectId(crypto.randomUUID());
    showSuccess('Auto Save နှင့် Project မှတ်တမ်းဖိုင်အားလုံးကို ဖျက်သိမ်းပြီးပါပြီ');
  };

  const handleRepairHybridBeat = async (beatId: string, instruction?: string) => {
    setBanner(null);
    setRepairingHybridBeatId(beatId);
    try {
      await ensureSessionToken();
      const res = await fetch('/api/hybrid-pro/repair-beat', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          beatId,
          hybridBeats,
          characterRegistry,
          storyAnalysisMy,
          instruction,
          videoWidth: videoDimensions.width,
          videoHeight: videoDimensions.height,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'Hybrid Pro beat ပြင်ဆင်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      if (Array.isArray(data.hybridBeats)) {
        setHybridBeats(data.hybridBeats as HybridProBeat[]);
      }
      if (typeof data.scriptMy === 'string' && data.scriptMy.trim()) {
        setScriptMy(data.scriptMy);
      }
      if (Array.isArray(data.captions)) {
        setCaptions(
          splitLongCaptionsToMaxTwoLines(data.captions as CaptionSegment[], {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          })
        );
      }
      hasUserEditedScriptRef.current = true;
      setTtsAudioUrl(null);
      showSuccess('Hybrid Pro အပိုင်း ၁ ခုကို AI ဖြင့် ပြန်လည်ပြင်ဆင်ပြီးပါပြီ');
    } catch {
      showError('Hybrid Pro beat ပြင်ဆင်ရာတွင် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setRepairingHybridBeatId(null);
    }
  };

  const handleNormalizeLongCaptions = () => {
    setCaptions((prev) =>
      splitLongCaptionsToMaxTwoLines(prev, {
        videoWidth: videoDimensions.width,
        videoHeight: videoDimensions.height,
        fontSizeScale: captionDecoration.fontSizeScale,
      })
    );
  };

  const handlePreviewVoice = async () => {
    if (ttsEngine === 'gemini-tts' && !voiceGender) {
      showError('နမူနာအသံ နားဆင်ရန် Male Voice သို့မဟုတ် Female Voice ကို ဦးစွာ ရွေးချယ်ပါ');
      return;
    }
    setBanner(null);
    setVoicePreviewLoading(true);
    try {
      const res = await fetch('/api/preview-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : undefined,
          voiceStyle,
          voiceGender: ttsEngine === 'edge-tts' ? (edgeVoiceId === 'my-MM-ThihaNeural' ? 'male' : 'female') : voiceGender,
          speed: voiceSpeed,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'AI အသံနမူနာ ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      if (data.audioUrl) {
        setVoicePreviewUrl(appendCacheBuster(String(data.audioUrl)));
      }
      if (data.fallbackUsed && data.fallbackNoticeMy) {
        showError(String(data.fallbackNoticeMy));
      }
    } catch {
      showError('AI အသံနမူနာ ဆာဗာနှင့် ချိတ်ဆက်ရာတွင် အမှားဖြစ်ပွားပါသည်');
    } finally {
      setVoicePreviewLoading(false);
    }
  };

  const handleGenerateStep3AudioPreview = async () => {
    if (activeTool === 'captions') return;
    if (ttsEngine === 'gemini-tts' && !voiceGender) {
      showError('Gemini TTS အသံမထုတ်လုပ်မီ Male Voice သို့မဟုတ် Female Voice ကို အဆင့် (၂) တွင် ရွေးချယ်ပါ');
      return;
    }
    setBanner(null);
    setTtsGenerating(true);
    try {
      const effectiveVoiceGender: VoiceGender =
        ttsEngine === 'edge-tts'
          ? edgeVoiceId === 'my-MM-ThihaNeural'
            ? 'male'
            : 'female'
          : voiceGender || 'female';

      const targetCaptions =
        activeTool === 'recap' && (captions.length === 0 || hasUserEditedScriptRef.current)
          ? splitScriptIntoTimedCaptions(scriptMy, Math.max(4, durationSeconds))
          : captions;

      const res = await fetch('/api/generate-tts', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          tool: activeTool,
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : undefined,
          scriptMy,
          speed: voiceSpeed,
          voiceStyle,
          voiceGender: effectiveVoiceGender,
          captions: targetCaptions,
          timelineSegments: activeTool === 'dubbing' ? timelineSegments : [],
          scenes: activeTool === 'recap' || activeTool === 'hybrid_pro' ? scenes : undefined,
          storyAnalysisMy: activeTool === 'recap' || activeTool === 'hybrid_pro' ? storyAnalysisMy : undefined,
          characterRegistry: activeTool === 'recap' || activeTool === 'hybrid_pro' ? characterRegistry : undefined,
          ...(activeTool === 'hybrid_pro'
            ? {
                hybridBeats,
                hybridMixMode,
                multiVoiceCastEnabled,
              }
            : {}),
          durationSeconds,
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'AI TTS အသံထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      applySubtitleUrlsFromPayload(data);
      setTtsAudioUrl(data.audioUrl ? appendCacheBuster(String(data.audioUrl)) : null);
      if (data.syncSummary) setSyncSummary(data.syncSummary as SyncSummary);
      if (data.silenceCutPlan) setSilenceCutPlan(data.silenceCutPlan as SilenceCutPlan);
      if (activeTool === 'recap') {
        if (typeof data.scriptMy === 'string' && data.scriptMy.trim() && !hasUserEditedScriptRef.current) {
          setScriptMy(data.scriptMy);
        }
        if (Array.isArray(data.characterRegistry)) {
          setCharacterRegistry(data.characterRegistry as CharacterRegistryEntry[]);
        }
        if (Array.isArray(data.sceneMappings)) {
          setRecapSceneMappings(data.sceneMappings as RecapSceneMapping[]);
        }
        if (data.qualityValidation) {
          setRecapQualityValidation(data.qualityValidation as RecapQualityValidation);
        }
      }
      if (activeTool === 'hybrid_pro') {
        if (Array.isArray(data.hybridBeats)) {
          setHybridBeats(data.hybridBeats as HybridProBeat[]);
        }
        if (typeof data.scriptMy === 'string' && data.scriptMy.trim() && !hasUserEditedScriptRef.current) {
          setScriptMy(data.scriptMy);
        }
      }
      if (activeTool === 'dubbing' && Array.isArray(data.timelineSegments) && data.timelineSegments.length > 0) {
        setTimelineSegments(data.timelineSegments as VideoTimelineSegment[]);
      }
      if (Array.isArray(data.syncedCaptions)) {
        setCaptions(
          splitLongCaptionsToMaxTwoLines(data.syncedCaptions as CaptionSegment[], {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          })
        );
      }
      showSuccess('မြန်မာ AI အသံကို ထုတ်လုပ်ပြီးပါပြီ — Preview Player ဖြင့် နားဆင်နိုင်ပါသည်');
    } catch {
      showError('AI အသံထုတ်လုပ်ရာတွင် ဆာဗာနှင့် ချိတ်ဆက်မှု အမှားဖြစ်ပွားပါသည်');
    } finally {
      setTtsGenerating(false);
    }
  };

  const handleCancelPipeline = () => {
    const activeJobId = pipelineJobIdRef.current;
    pipelineAbortRef.current?.abort();
    if (activeJobId) {
      void fetch(`/api/jobs/${encodeURIComponent(activeJobId)}/cancel`, {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sessionId: sessionIdRef.current }),
      }).catch(() => {});
    }
  };

  type PipelineResumeContext = {
    jobId: string;
    kind: 'transcribe' | 'translate_script';
    segs?: TranscriptSegment[];
    groqTimeline?: VideoTimelineSegment[];
    transcriptText?: string;
  };

  const toLiveTelemetry = (snap: Record<string, unknown>, fallbackJobId: string): LiveJobTelemetry => {
    const rawStatus = String(snap.status || 'processing') as ClientDurableJobStatus;
    const rawProvider = snap.currentProvider;
    const currentProvider: LiveJobTelemetry['currentProvider'] =
      rawProvider === 'groq' ||
      rawProvider === 'gemini' ||
      rawProvider === 'edge-tts' ||
      rawProvider === 'ffmpeg'
        ? rawProvider
        : null;
    return {
      jobId: String(snap.jobId || fallbackJobId),
      kind: (String(snap.kind || 'workflow') as LiveJobTelemetry['kind']),
      status: rawStatus,
      resumable: Boolean(snap.resumable),
      stage: String(snap.stage || 'processing'),
      totalSegments: Number(snap.totalSegments || 0),
      completedSegments: Number(snap.completedSegments || 0),
      remainingSegments: Number(snap.remainingSegments || 0),
      totalChunks: Number(snap.totalChunks || 0),
      completedChunks: Number(snap.completedChunks || 0),
      failedChunks: Number(snap.failedChunks || 0),
      translationPercent: Number(snap.translationPercent || 0),
      currentProvider,
      apiResponseTimeMs: typeof snap.apiResponseTimeMs === 'number' ? snap.apiResponseTimeMs : null,
      retryCount: Number(snap.retryCount || 0),
      queueWaitMs: Number(snap.queueWaitMs || 0),
      cpuUsagePct: Number(snap.cpuUsagePct || 0),
      memoryUsageMb: Number(snap.memoryUsageMb || 0),
      estimatedRemainingSeconds:
        typeof snap.estimatedRemainingSeconds === 'number' ? snap.estimatedRemainingSeconds : null,
      errorCode:
        snap.error && typeof snap.error === 'object'
          ? String((snap.error as Record<string, unknown>).code || '') || undefined
          : undefined,
      errorHttpStatus:
        snap.error && typeof snap.error === 'object' && typeof (snap.error as Record<string, unknown>).httpStatus === 'number'
          ? Number((snap.error as Record<string, unknown>).httpStatus)
          : undefined,
      errorRecoverable:
        snap.error && typeof snap.error === 'object'
          ? Boolean((snap.error as Record<string, unknown>).recoverable)
          : undefined,
    };
  };

  const runFullGenerationPipeline = async (resumeCtx?: PipelineResumeContext) => {
    if (pipelineRunningRef.current) return;
    if (activeTool !== 'captions' && ttsEngine === 'gemini-tts' && !voiceGender) {
      showError('Gemini TTS အသံမထုတ်လုပ်မီ Male Voice သို့မဟုတ် Female Voice ကို အဆင့် (၂) တွင် ရွေးချယ်ပါ');
      setCurrentStep(2);
      return;
    }
    if (credits < creditCost) {
      showError('ခရက်ဒစ် မလုံလောက်ပါ — ကျေးဇူးပြု၍ ခရက်ဒစ် ထပ်မံဝယ်ယူပါ');
      setIsCreditModalOpen(true);
      return;
    }

    pipelineRunningRef.current = true;
    const jobController = new AbortController();
    const jobId = crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
    pipelineAbortRef.current = jobController;
    pipelineJobIdRef.current = jobId;
    let pollTimer: number | null = null;
    let activeAsyncStage: {
      jobId: string;
      kind: 'transcribe' | 'translate_script';
      segs?: TranscriptSegment[];
      groqTimeline?: VideoTimelineSegment[];
      transcriptText?: string;
    } | null = null;

    const applyPollSnapshot = (
      snap: Record<string, unknown>,
      stageStep: number,
      floorPct: number,
      ceilPct: number
    ) => {
      const telemetry = toLiveTelemetry(snap, pipelineJobIdRef.current || jobId);
      setLiveTelemetry(telemetry);
      const rawPct = Number(snap.percent);
      if (!Number.isFinite(rawPct)) return;
      const mappedPct = Math.min(
        ceilPct,
        Math.max(floorPct, Math.round(floorPct + (rawPct / 100) * (ceilPct - floorPct)))
      );
      const speedX = typeof snap.speedX === 'number' && snap.speedX > 0 ? snap.speedX : undefined;
      const snapLabel = typeof snap.labelMy === 'string' && snap.labelMy ? snap.labelMy : undefined;
      setProgress((prev) =>
        prev
          ? {
              ...prev,
              step: stageStep,
              percent: Math.max(prev.percent, mappedPct),
              speedX: speedX ?? prev.speedX,
              detailMy: snapLabel ?? prev.detailMy,
            }
          : {
              step: stageStep,
              totalSteps: 4,
              labelMy: snapLabel || 'လုပ်ဆောင်နေပါသည်...',
              percent: mappedPct,
              ...(speedX ? { speedX } : {}),
            }
      );
    };

    const computeAdaptivePollMs = (elapsedMs: number): number => {
      if (elapsedMs < 10_000) return 220;
      if (elapsedMs < 30_000) return 350;
      return 550;
    };

    const startJobPolling = (stageStep: number, floorPct: number, ceilPct: number) => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
      const pollStartMs = Date.now();
      const tick = () => {
        if (jobController.signal.aborted) return;
        const targetId = pipelineJobIdRef.current || jobId;
        void fetch(
          `/api/jobs/${encodeURIComponent(targetId)}?sessionId=${encodeURIComponent(sessionIdRef.current)}`,
          { headers: sessionHeaders(), signal: jobController.signal }
        )
          .then((r) => (r.ok ? parseJsonResponseSafe(r) : null))
          .then((snap) => {
            if (!snap || jobController.signal.aborted) return;
            applyPollSnapshot(snap as Record<string, unknown>, stageStep, floorPct, ceilPct);
          })
          .catch(() => {})
          .finally(() => {
            if (jobController.signal.aborted || pollTimer === null) return;
            pollTimer = window.setTimeout(tick, computeAdaptivePollMs(Date.now() - pollStartMs));
          });
      };
      pollTimer = window.setTimeout(tick, 220);
    };

    const stopJobPolling = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const pollDurableAsyncJob = async (
      targetJobId: string,
      stageStep: number,
      floorPct: number,
      ceilPct: number,
      fallbackErrorMy: string
    ): Promise<Record<string, unknown>> => {
      pipelineJobIdRef.current = targetJobId;
      const pollStartMs = Date.now();
      while (!jobController.signal.aborted) {
        const res = await fetch(
          `/api/jobs/${encodeURIComponent(targetJobId)}?sessionId=${encodeURIComponent(sessionIdRef.current)}`,
          { headers: sessionHeaders(), signal: jobController.signal }
        );
        const snap = (await parseJsonResponseSafe(res)) as Record<string, unknown>;
        if (!res.ok) {
          throw new Error(String(snap.errorMy || fallbackErrorMy));
        }
        applyPollSnapshot(snap, stageStep, floorPct, ceilPct);
        const status = String(snap.status || '');
        if (status === 'completed') {
          if (snap.result && typeof snap.result === 'object') {
            return snap.result as Record<string, unknown>;
          }
          const finalRes = await fetch(
            `/api/jobs/${encodeURIComponent(targetJobId)}?sessionId=${encodeURIComponent(sessionIdRef.current)}&includeResult=1`,
            { headers: sessionHeaders(), signal: jobController.signal }
          );
          const finalSnap = (await parseJsonResponseSafe(finalRes)) as Record<string, unknown>;
          if (finalSnap.result && typeof finalSnap.result === 'object') {
            return finalSnap.result as Record<string, unknown>;
          }
          return finalSnap;
        }
        if (status === 'failed' || status === 'paused' || status === 'cancelled') {
          const errObj = snap.error && typeof snap.error === 'object' ? (snap.error as Record<string, unknown>) : null;
          const msg = String(snap.errorMy || errObj?.messageMy || fallbackErrorMy);
          const err = new Error(msg) as Error & { jobId?: string; resumable?: boolean };
          err.jobId = targetJobId;
          err.resumable = Boolean(snap.resumable || errObj?.recoverable);
          throw err;
        }
        const delayMs = computeAdaptivePollMs(Date.now() - pollStartMs);
        await new Promise<void>((resolve, reject) => {
          const t = window.setTimeout(() => {
            jobController.signal.removeEventListener('abort', onAbort);
            resolve();
          }, delayMs);
          const onAbort = () => {
            window.clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
          };
          jobController.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      throw new DOMException('Aborted', 'AbortError');
    };

    const startedMs = Date.now();
    setBanner(null);
    setProcessingError(null);
    setResumableCheckpoint(null);
    if (!resumeCtx) {
      setLiveTelemetry(null);
    }
    setProcessingStartedAtMs(startedMs);
    setStageTimings([{ step: 1, labelMy: 'Step 1', startedAtMs: startedMs }]);
    setCurrentStep(5);
    setMaxReachedStep((prev) => (prev < 5 ? 5 : prev));

    const advanceMonitorStage = (step: number, totalSteps: number, labelMy: string, percent: number) => {
      const now = Date.now();
      setProgress({ step, totalSteps, labelMy, percent });
      setStageTimings((prev) => {
        const finalized = prev.map((item) =>
          item.step < step && !item.finishedAtMs ? { ...item, finishedAtMs: now } : item
        );
        if (finalized.some((item) => item.step === step)) return finalized;
        return [...finalized, { step, labelMy, startedAtMs: now }];
      });
    };

    try {
      const currentVideoKey = videoUrl ? `${sessionIdRef.current}:${videoUrl}` : '';
      const currentStep3Key = videoUrl
        ? `${sessionIdRef.current}:${videoUrl}:${activeTool}:${voiceStyle}:${voiceSpeed}:${hybridMixMode}`
        : '';
      const canReuseStep3Transcript =
        !resumeCtx &&
        Boolean(currentVideoKey) &&
        transcriptReadyKeyRef.current === currentVideoKey &&
        transcriptSegments.length > 0 &&
        (activeTool !== 'dubbing' || timelineSegments.length > 0);
      const canReuseStep3Script =
        !resumeCtx &&
        Boolean(currentStep3Key) &&
        step3ReadyKeyRef.current === currentStep3Key &&
        Boolean(scriptMy.trim()) &&
        captions.length > 0 &&
        (activeTool !== 'dubbing' || timelineSegments.length > 0);

      const keepManualStep3Edits = hasUserEditedScriptRef.current && transcriptSegments.length > 0;
      let segs = resumeCtx?.segs || transcriptSegments;
      let groqTimeline = resumeCtx?.groqTimeline || timelineSegments;
      let transcriptText =
        resumeCtx?.transcriptText ??
        (transcriptSegments.length > 0 ? transcriptSegments.map((s) => s.text).join(' ') : '');

      const skipTranscribeForScriptResume = resumeCtx?.kind === 'translate_script' && segs.length > 0;

      if (!keepManualStep3Edits && !skipTranscribeForScriptResume && !canReuseStep3Transcript) {
        // 1. Groq Audio Analysis / Timestamp Extraction (Durable Async Background Job)
        advanceMonitorStage(
          1,
          4,
          activeTool === 'dubbing'
            ? 'Groq API ဖြင့် စကားပြောအပိုင်းနှင့် တိတ်ဆိတ်အပိုင်းများကို အချိန်အတိအကျ ခွဲထုတ်နေသည်...'
            : 'Groq API ဖြင့် ဗီဒီယိုအကြောင်းအရာနှင့် စာသားအချိန်မှတ်တမ်း ထုတ်ယူနေသည်...',
          10
        );
        const transcribeJobId =
          resumeCtx?.kind === 'transcribe' ? resumeCtx.jobId : `${jobId.slice(0, 18)}_asr`;
        activeAsyncStage = { jobId: transcribeJobId, kind: 'transcribe' };
        pipelineJobIdRef.current = transcribeJobId;

        const tSubmitRes = await fetch(
          resumeCtx?.kind === 'transcribe'
            ? `/api/jobs/${encodeURIComponent(transcribeJobId)}/resume`
            : '/api/transcribe?async=1',
          {
            method: 'POST',
            headers: sessionHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              sessionId: sessionIdRef.current,
              jobId: transcribeJobId,
              async: true,
            }),
            signal: jobController.signal,
          }
        );
        const tSubmitData = (await parseJsonResponseSafe(tSubmitRes)) as Record<string, unknown>;
        if (!tSubmitRes.ok) {
          throw new Error(String(tSubmitData.errorMy || 'Groq Transcript ထုတ်ယူရာတွင် အမှားဖြစ်ပွားပါသည်'));
        }
        const resolvedAsrJobId = String(tSubmitData.jobId || transcribeJobId);
        activeAsyncStage = { jobId: resolvedAsrJobId, kind: 'transcribe' };
        if (tSubmitData.snapshot && typeof tSubmitData.snapshot === 'object') {
          applyPollSnapshot(tSubmitData.snapshot as Record<string, unknown>, 1, 5, 28);
        }

        const tData =
          tSubmitRes.status === 202
            ? await pollDurableAsyncJob(
                resolvedAsrJobId,
                1,
                5,
                28,
                'Groq Transcript ထုတ်ယူရာတွင် အမှားဖြစ်ပွားပါသည်'
              )
            : tSubmitData;

        segs = Array.isArray(tData.segments) ? (tData.segments as TranscriptSegment[]) : [];
        groqTimeline = Array.isArray(tData.timelineSegments)
          ? (tData.timelineSegments as VideoTimelineSegment[])
          : timelineSegments;
        transcriptText = String(tData.transcript || '');
        setTranscriptSegments(segs);
        setTimelineSegments(activeTool === 'dubbing' ? groqTimeline : []);
        if (segs.length > 0 && currentVideoKey) {
          transcriptReadyKeyRef.current = currentVideoKey;
        }
      } else if (canReuseStep3Transcript) {
        advanceMonitorStage(1, 4, 'Step 3 မှ Transcript ကို အလိုအလျောက် ပြန်သုံးပြီးပါပြီ', 28);
      }

      let nextScript = scriptMy;
      let scriptedTimeline = activeTool === 'dubbing' ? groqTimeline : [];
      let workingHybridBeats: HybridProBeat[] = hybridBeats;
      let finalCaptions: CaptionSegment[] = captions;
      let sDataThumbTitle = '';

      if (!keepManualStep3Edits && !canReuseStep3Script) {
        // 2. Gemini Script Generation (Tool-specific: full Recap vs Speaking-Only Dubbing vs Hybrid Pro vs Original-Audio Captions)
        advanceMonitorStage(
          2,
          4,
          activeTool === 'recap'
            ? 'ဗီဒီယိုတစ်ခုလုံးအတွက် မြန်မာ Movie Recap ဇာတ်ညွှန်းအသစ် ရေးသားနေသည်...'
            : activeTool === 'hybrid_pro'
              ? 'Movie Recap + ဇာတ်ကောင် Dialogue Pro ဇာတ်ညွှန်း ရေးသားနေသည်...'
              : activeTool === 'captions'
                ? 'မူရင်းအသံအတွက် Dynamic Myanmar Captions ဘာသာပြန် ရေးသားနေသည်...'
                : 'စကားပြောအပိုင်းများအတွက်သာ မြန်မာ Dubbing ဇာတ်ညွှန်း ရေးသားနေသည်...',
          45
        );
        const effectiveDefaultGender: VoiceGender =
          ttsEngine === 'edge-tts'
            ? edgeVoiceId === 'my-MM-ThihaNeural'
              ? 'male'
              : 'female'
            : voiceGender || 'female';
        const scriptJobId =
          resumeCtx?.kind === 'translate_script' ? resumeCtx.jobId : `${jobId.slice(0, 18)}_tr`;
        activeAsyncStage = {
          jobId: scriptJobId,
          kind: 'translate_script',
          segs,
          groqTimeline,
          transcriptText,
        };
        pipelineJobIdRef.current = scriptJobId;

        const sSubmitRes = await fetch(
          resumeCtx?.kind === 'translate_script'
            ? `/api/jobs/${encodeURIComponent(scriptJobId)}/resume`
            : '/api/generate-script?async=1',
          {
            method: 'POST',
            headers: sessionHeaders({ 'Content-Type': 'application/json' }),
            signal: jobController.signal,
            body: JSON.stringify({
              sessionId: sessionIdRef.current,
              jobId: scriptJobId,
              async: true,
              transcript: transcriptText,
              segments: segs.length > 0 ? segs : transcriptSegments,
              timelineSegments: activeTool === 'dubbing' ? groqTimeline : undefined,
              scenes: activeTool === 'recap' || activeTool === 'hybrid_pro' ? scenes : undefined,
              storyAnalysisMy: activeTool === 'recap' || activeTool === 'hybrid_pro' ? storyAnalysisMy : undefined,
              characterRegistry: activeTool === 'recap' || activeTool === 'hybrid_pro' ? characterRegistry : undefined,
              videoTitle: activeTool === 'recap' || activeTool === 'hybrid_pro' ? videoTitle : undefined,
              tool: activeTool,
              voiceStyle,
              voiceSpeed,
              ...(activeTool === 'hybrid_pro'
                ? {
                    hybridMixMode,
                    multiVoiceCastEnabled,
                    defaultGender: effectiveDefaultGender,
                  }
                : {}),
              durationSeconds,
              videoWidth: videoDimensions.width,
              videoHeight: videoDimensions.height,
            }),
          }
        );
        const sSubmitData = (await parseJsonResponseSafe(sSubmitRes)) as Record<string, unknown>;
        if (!sSubmitRes.ok) {
          throw new Error(String(sSubmitData.errorMy || 'Gemini ဇာတ်ညွှန်းဖန်တီးရာတွင် အမှားဖြစ်ပွားပါသည်'));
        }
        const resolvedScriptJobId = String(sSubmitData.jobId || scriptJobId);
        activeAsyncStage = {
          jobId: resolvedScriptJobId,
          kind: 'translate_script',
          segs,
          groqTimeline,
          transcriptText,
        };
        if (sSubmitData.snapshot && typeof sSubmitData.snapshot === 'object') {
          applyPollSnapshot(sSubmitData.snapshot as Record<string, unknown>, 2, 29, 55);
        }

        const sData =
          sSubmitRes.status === 202
            ? await pollDurableAsyncJob(
                resolvedScriptJobId,
                2,
                29,
                55,
                'Gemini ဇာတ်ညွှန်းဖန်တီးရာတွင် အမှားဖြစ်ပွားပါသည်'
              )
            : sSubmitData;
        activeAsyncStage = null;
        pipelineJobIdRef.current = jobId;
        applySubtitleUrlsFromPayload(sData);

        nextScript = String(sData.scriptMy ?? scriptMy);
        scriptedTimeline =
          activeTool === 'dubbing' && Array.isArray(sData.timelineSegments)
            ? (sData.timelineSegments as VideoTimelineSegment[])
            : [];
        sDataThumbTitle = String(sData.thumbnailTitleMy || '');
        setTimelineSegments(scriptedTimeline);
        if (activeTool === 'recap') {
          if (Array.isArray(sData.characterRegistry)) {
            setCharacterRegistry(sData.characterRegistry as CharacterRegistryEntry[]);
          }
          if (Array.isArray(sData.sceneMappings)) {
            setRecapSceneMappings(sData.sceneMappings as RecapSceneMapping[]);
          }
          if (sData.qualityValidation) {
            setRecapQualityValidation(sData.qualityValidation as RecapQualityValidation);
          }
        }
        if (activeTool === 'hybrid_pro') {
          if (Array.isArray(sData.characterRegistry)) {
            setCharacterRegistry(sData.characterRegistry as CharacterRegistryEntry[]);
          }
          if (Array.isArray(sData.hybridBeats)) {
            workingHybridBeats = sData.hybridBeats as HybridProBeat[];
            setHybridBeats(workingHybridBeats);
          }
        }

        finalCaptions = splitLongCaptionsToMaxTwoLines(
          Array.isArray(sData.captions) ? (sData.captions as CaptionSegment[]) : captions,
          {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          }
        );

        setScriptMy(nextScript);
        setCaptions(finalCaptions);
        if (currentStep3Key && finalCaptions.length > 0) {
          step3ReadyKeyRef.current = currentStep3Key;
        }
      } else if (canReuseStep3Script) {
        advanceMonitorStage(2, 4, 'Step 3 မှ ဇာတ်ညွှန်းနှင့် Captions ကို အလိုအလျောက် ပြန်သုံးပြီးပါပြီ', 55);
      } else if ((activeTool === 'recap' || activeTool === 'hybrid_pro') && captions.length === 0) {
        finalCaptions = splitLongCaptionsToMaxTwoLines(
          splitScriptIntoTimedCaptions(nextScript, Math.max(4, durationSeconds)),
          {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          }
        );
        setCaptions(finalCaptions);
      }

      // 2b. Launch Content-Driven Thumbnail Analysis IN PARALLEL with TTS Generation (eliminates serial Vision wait)
      const videoAnalysisKey = videoUrl ? `${sessionIdRef.current}:${videoUrl}` : '';
      const hasExistingAnalysis =
        Boolean(thumbnailAnalysis) &&
        Boolean(videoAnalysisKey) &&
        analyzedVideoKeyRef.current === videoAnalysisKey;
      const thumbAnalysisPromise: Promise<ThumbnailAnalysis | null> = hasExistingAnalysis
        ? Promise.resolve(thumbnailAnalysis)
        : analyzeVideoContentThumbnail(thumbnailAspectRatio, {
            transcript: transcriptText,
            scriptMy: nextScript,
            silent: true,
          }).then((res) => res || thumbnailAnalysis);

      // 3. Tool-specific TTS Step:
      //    - 'recap': full continuous TTS narration across whole video
      //    - 'dubbing': per-speaking-segment TTS with automatic silence & audio-less cut (zero 1.0x silence)
      //    - 'captions': NO AI voice, preserve original video audio
      let plannedTimeline = scriptedTimeline;
      if (activeTool === 'captions') {
        setTtsAudioUrl(null);
        setSyncSummary({
          tool: 'captions',
          segmentCount: finalCaptions.length,
          originalVideoDuration: durationSeconds,
          aiVoiceDuration: 0,
          finalVideoDuration: durationSeconds,
          videoPlaybackRate: 1.0,
          voiceSpeed,
        });
      } else {
        advanceMonitorStage(
          3,
          4,
          activeTool === 'recap'
            ? 'ဗီဒီယိုတစ်ခုလုံးအတွက် မြန်မာ Recap AI အသံ ဖန်တီးနေသည်...'
            : activeTool === 'hybrid_pro'
              ? 'Narrator + Male/Female Multi-Voice Pro အသံ ဖန်တီးနေသည်...'
              : 'တိတ်ဆိတ်အပိုင်းများကို ဖြတ်တောက်ပြီး စကားပြောအပိုင်းတိုင်းအတွက် AI Dubbing အသံ ချိန်ကိုက်နေသည်...',
          70
        );
        const effectiveVoiceGender: VoiceGender =
          ttsEngine === 'edge-tts'
            ? edgeVoiceId === 'my-MM-ThihaNeural'
              ? 'male'
              : 'female'
            : voiceGender || 'female';

        startJobPolling(3, 56, 82);
        const ttsRes = await fetch('/api/generate-tts', {
          method: 'POST',
          headers: sessionHeaders({ 'Content-Type': 'application/json' }),
          signal: jobController.signal,
          body: JSON.stringify({
            sessionId: sessionIdRef.current,
            jobId,
            tool: activeTool,
            ttsEngine,
            voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : undefined,
            scriptMy: nextScript,
            speed: voiceSpeed,
            voiceStyle,
            voiceGender: effectiveVoiceGender,
            captions: finalCaptions,
            timelineSegments: activeTool === 'dubbing' ? scriptedTimeline : [],
            scenes: activeTool === 'recap' || activeTool === 'hybrid_pro' ? scenes : undefined,
            storyAnalysisMy: activeTool === 'recap' || activeTool === 'hybrid_pro' ? storyAnalysisMy : undefined,
            characterRegistry: activeTool === 'recap' || activeTool === 'hybrid_pro' ? characterRegistry : undefined,
            ...(activeTool === 'hybrid_pro'
              ? {
                  hybridBeats: workingHybridBeats,
                  hybridMixMode,
                  multiVoiceCastEnabled,
                }
              : {}),
            durationSeconds,
          }),
        });
        stopJobPolling();
        const ttsData = await parseJsonResponseSafe(ttsRes);
        if (!ttsRes.ok) {
          throw new Error(String(ttsData.errorMy || 'AI TTS အသံထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        }
        applySubtitleUrlsFromPayload(ttsData);
        setTtsAudioUrl(ttsData.audioUrl ? appendCacheBuster(String(ttsData.audioUrl)) : null);
        setSyncSummary((ttsData.syncSummary as SyncSummary | undefined) || null);
        if (ttsData.silenceCutPlan) {
          setSilenceCutPlan(ttsData.silenceCutPlan as SilenceCutPlan);
        }
        if (activeTool === 'recap') {
          if (typeof ttsData.scriptMy === 'string' && ttsData.scriptMy.trim() && !keepManualStep3Edits) {
            nextScript = ttsData.scriptMy;
            setScriptMy(ttsData.scriptMy);
          }
          if (Array.isArray(ttsData.characterRegistry)) {
            setCharacterRegistry(ttsData.characterRegistry as CharacterRegistryEntry[]);
          }
          if (Array.isArray(ttsData.sceneMappings)) {
            setRecapSceneMappings(ttsData.sceneMappings as RecapSceneMapping[]);
          }
          if (ttsData.qualityValidation) {
            setRecapQualityValidation(ttsData.qualityValidation as RecapQualityValidation);
          }
        }
        if (activeTool === 'hybrid_pro') {
          if (Array.isArray(ttsData.hybridBeats)) {
            workingHybridBeats = ttsData.hybridBeats as HybridProBeat[];
            setHybridBeats(workingHybridBeats);
          }
          if (typeof ttsData.scriptMy === 'string' && ttsData.scriptMy.trim() && !keepManualStep3Edits) {
            nextScript = ttsData.scriptMy;
            setScriptMy(ttsData.scriptMy);
          }
        }
        if (activeTool === 'dubbing' && Array.isArray(ttsData.timelineSegments) && ttsData.timelineSegments.length > 0) {
          plannedTimeline = ttsData.timelineSegments as VideoTimelineSegment[];
          setTimelineSegments(plannedTimeline);
        }
        if (Array.isArray(ttsData.syncedCaptions)) {
          finalCaptions = splitLongCaptionsToMaxTwoLines(ttsData.syncedCaptions as CaptionSegment[], {
            videoWidth: videoDimensions.width,
            videoHeight: videoDimensions.height,
            fontSizeScale: captionDecoration.fontSizeScale,
          });
          setCaptions(finalCaptions);
        }
      }

      const latestThumbAnalysis = await thumbAnalysisPromise;
      const resolvedThumbTitle = truncateThumbnailTitle(
        (hasCustomThumbTitleRef.current ? thumbnailTitle.trim() : '') ||
          latestThumbAnalysis?.headlineMy ||
          sDataThumbTitle ||
          thumbnailTitle.trim() ||
          'ဗီဒီယိုအနှစ်ချုပ်'
      );
      setThumbnailTitle(resolvedThumbTitle);

      // 4. Final 1080p / 4K Render
      advanceMonitorStage(
        4,
        4,
        activeTool === 'recap'
          ? `AI Recap အသံနှင့် ဗီဒီယိုတစ်ခုလုံး ကိုက်ညီအောင် ${resolution.toUpperCase()} ထုတ်လုပ်နေသည်...`
          : activeTool === 'hybrid_pro'
            ? `Recap + Multi-Voice Dubbing Pro ကို ${resolution.toUpperCase()} အဖြစ် ပေါင်းစည်းထုတ်လုပ်နေသည်...`
            : activeTool === 'captions'
              ? `မူရင်းအသံ (1.0x) နှင့် Dynamic Captions များကို ${resolution.toUpperCase()} ထုတ်လုပ်နေသည်...`
              : `တိတ်ဆိတ်/အသံမပါသော အပိုင်းများကို အလိုအလျောက် ဖြတ်တောက်ပြီး စကားပြောအပိုင်းများကို ${resolution.toUpperCase()} အဖြစ် ပေါင်းစည်းနေသည်...`,
        90
      );

      const freshThumbBlob =
        (await renderViralThumbnailBlob(
          resolvedThumbTitle,
          videoUrl,
          thumbnailAspectRatio,
          latestThumbAnalysis
        )) || thumbnailBlobRef.current;

      const form = new FormData();
      form.append('sessionId', sessionIdRef.current);
      form.append('jobId', jobId);
      form.append('tool', activeTool);
      form.append('resolution', resolution);
      form.append('musicMood', musicMood);
      form.append('crossfadeSeconds', '2.0');
      form.append('sfxEnabled', String(sfxEnabled));
      form.append('captionsEnabled', String(captionsEnabled));
      form.append('logoEnabled', String(logoEnabled));
      form.append('logoScale', String(logoScale));
      form.append('subPos', JSON.stringify(subPos));
      form.append('logoPos', JSON.stringify(logoPos));
      form.append('captions', JSON.stringify(finalCaptions));
      form.append('captionDecoration', JSON.stringify(captionDecoration));
      form.append('autoBlurConfig', JSON.stringify(autoBlurConfig));
      form.append('autoBlurRegions', JSON.stringify(autoBlurRegions));
      form.append('autoSilenceCutConfig', JSON.stringify(DEFAULT_AUTO_SILENCE_CUT_CONFIG));
      if (activeTool === 'dubbing' || activeTool === 'hybrid_pro') {
        if (activeTool === 'dubbing') {
          form.append('timelineSegments', JSON.stringify(plannedTimeline));
        }
        form.append('preserveBackgroundAudio', String(preserveDubBgAudio));
      }
      form.append('thumbnailTitle', resolvedThumbTitle);
      form.append('thumbnailAspectRatio', thumbnailAspectRatio);

      if (logoEnabled && logoFile) {
        form.append('logo', logoFile);
      }
      if (freshThumbBlob) {
        form.append('thumbnail', freshThumbBlob, 'thumbnail.jpg');
      }

      startJobPolling(4, 83, 99);
      const renderRes = await fetch('/api/render-video', {
        method: 'POST',
        headers: sessionHeaders(),
        signal: jobController.signal,
        body: form,
      });
      stopJobPolling();
      const renderData = await parseJsonResponseSafe(renderRes);
      if (!renderRes.ok) {
        throw new Error(String(renderData.errorMy || 'ဗီဒီယို အပြီးသတ်ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်'));
      }
      applySubtitleUrlsFromPayload(renderData);

      const cutPlan = renderData.silenceCutPlan as SilenceCutPlan | undefined;
      const renderedMetaDur = Number(
        (renderData.renderedMetadata as { duration?: number } | undefined)?.duration || 0
      );
      if (cutPlan) {
        setSilenceCutPlan(cutPlan);
      }
      if (cutPlan?.didCut) {
        setSyncSummary((prev) =>
          prev
            ? {
                ...prev,
                silenceCutRemovedSeconds: cutPlan.removedDuration,
                silenceCutRemovedCount: Array.isArray(cutPlan.removedSilences)
                  ? cutPlan.removedSilences.length
                  : 0,
                finalVideoDuration:
                  activeTool === 'recap'
                    ? prev.finalVideoDuration
                    : renderedMetaDur > 0.25
                      ? Number(renderedMetaDur.toFixed(2))
                      : activeTool === 'dubbing' && prev.finalVideoDuration
                        ? prev.finalVideoDuration
                        : cutPlan.trimmedDuration,
              }
            : {
                tool: activeTool,
                segmentCount: finalCaptions.length,
                silenceCutRemovedSeconds: cutPlan.removedDuration,
                silenceCutRemovedCount: Array.isArray(cutPlan.removedSilences)
                  ? cutPlan.removedSilences.length
                  : 0,
                originalVideoDuration: cutPlan.originalDuration,
                aiVoiceDuration: 0,
                finalVideoDuration:
                  renderedMetaDur > 0.25 ? Number(renderedMetaDur.toFixed(2)) : cutPlan.trimmedDuration,
                videoPlaybackRate: 1.0,
                voiceSpeed,
              }
        );
      }

      setFinalVideoUrl(renderData.outputVideoUrl ? String(renderData.outputVideoUrl) : null);
      setFinalThumbnailUrl(renderData.thumbnailUrl ? String(renderData.thumbnailUrl) : null);
      setCredits((c) => Math.max(0, c - creditCost));
      setResumableCheckpoint(null);
      setProgress({ step: 4, totalSteps: 4, labelMy: 'ပြီးစီးပါပြီ!', percent: 100 });
      setCurrentStep(6);
      setMaxReachedStep(6);
      showSuccess(`${resolution.toUpperCase()} ဗီဒီယိုနှင့် Viral Thumbnail ဖန်တီးမှု အောင်မြင်စွာ ပြီးဆုံးပါပြီ!`);
    } catch (err) {
      const typedErr = err as Error & { jobId?: string; resumable?: boolean };
      const abortedByUser = isAbortError(err) || jobController.signal.aborted;
      const msg = abortedByUser
        ? 'အသုံးပြုသူမှ လုပ်ငန်းစဉ်ကို ရပ်တန့်လိုက်ပါသည်'
        : err instanceof Error
          ? err.message
          : 'လုပ်ငန်းစဉ်အတွင်း အမှားဖြစ်ပွားပါသည်';

      if ((typedErr?.resumable || abortedByUser) && activeAsyncStage) {
        setResumableCheckpoint(activeAsyncStage);
      } else {
        setResumableCheckpoint(null);
      }
      setProcessingError(msg);
      showError(msg);
    } finally {
      stopJobPolling();
      pipelineRunningRef.current = false;
      if (pipelineAbortRef.current === jobController) {
        pipelineAbortRef.current = null;
      }
      if (pipelineJobIdRef.current) {
        pipelineJobIdRef.current = null;
      }
      setProgress(null);
    }
  };

  const handleResumePipeline = () => {
    if (!resumableCheckpoint) {
      void runFullGenerationPipeline();
      return;
    }
    void runFullGenerationPipeline(resumableCheckpoint);
  };

  const handleSwitchResultThumbnailRatio = async (newRatio: ThumbnailAspectRatio) => {
    setThumbnailAspectRatio(newRatio);
    setThumbnailUpdating(true);
    try {
      const blob = await renderViralThumbnailBlob(
        thumbnailTitle,
        videoUrl,
        newRatio,
        thumbnailAnalysis
      );
      if (!blob) return;
      thumbnailBlobRef.current = blob;
      const form = new FormData();
      form.append('sessionId', sessionIdRef.current);
      form.append('thumbnailAspectRatio', newRatio);
      form.append('thumbnail', blob, 'thumbnail.jpg');
      const res = await fetch('/api/render-thumbnail', {
        method: 'POST',
        headers: sessionHeaders(),
        body: form,
      });
      const data = await parseJsonResponseSafe(res);
      if (res.ok && data.thumbnailUrl) {
        setFinalThumbnailUrl(String(data.thumbnailUrl));
      }
    } catch {
      showError('Thumbnail အချိုးအစား ပြောင်းလဲရာတွင် အမှားဖြစ်ပွားပါသည်');
    } finally {
      setThumbnailUpdating(false);
    }
  };

  const handleSendTelegram = async () => {
    setBanner(null);
    if (!telegramChatId.trim()) {
      showError('Telegram Chat ID ထည့်သွင်းပေးပါ');
      return;
    }
    setTelegramSending(true);
    try {
      const res = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          chatId: telegramChatId.trim(),
          resolution,
          thumbnailTitle: truncateThumbnailTitle(thumbnailTitle),
        }),
      });
      const data = await parseJsonResponseSafe(res);
      if (!res.ok) {
        showError(String(data.errorMy || 'Telegram ပေးပို့ရာတွင် အမှားဖြစ်ပွားပါသည်'));
        return;
      }
      showSuccess(String(data.messageMy || 'Telegram သို့ ပေးပို့ပြီးပါပြီ'));
    } catch {
      showError('Telegram Bot နှင့် ချိတ်ဆက်ရာတွင် အမှားဖြစ်ပွားပါသည်');
    } finally {
      setTelegramSending(false);
    }
  };

  const handleStartNew = () => {
    const prevSid = sessionIdRef.current;
    const prevTok = sessionTokenRef.current;
    if (prevSid) {
      const stQuery = prevTok ? `&st=${encodeURIComponent(prevTok)}` : '';
      void fetch(`/api/session/cleanup?sessionId=${encodeURIComponent(prevSid)}${stQuery}&force=1`, {
        method: 'POST',
        keepalive: true,
      }).catch(() => {});
    }
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    uploadAbortRef.current?.abort();
    pipelineAbortRef.current?.abort();
    isClosingPageRef.current = false;
    cleanedUpSessionIdRef.current = '';
    const nextSessionId = crypto.randomUUID();
    sessionIdRef.current = nextSessionId;
    sessionTokenRef.current = '';
    setSessionId(nextSessionId);
    setSessionToken('');
    void ensureSessionToken(nextSessionId);
    const nextProjId = crypto.randomUUID();
    setActiveProjectId(nextProjId);
    activeProjectCreatedAtRef.current = Date.now();
    setSourceKind('draft');
    setAudioTrackMix(DEFAULT_AUDIO_TRACK_MIX);
    clearAutoSaveDraftFromStorage();
    suppressAutoSaveUntilActionRef.current = true;
    setAutoSaveStatus({ state: 'idle', lastSavedAt: null });
    setBanner(null);
    setLinkInput('');
    setVideoUrl(null);
    setVideoTitle('');
    setDurationSeconds(12);
    resetVideoDerivedState();
    setCaptions(INITIAL_CAPTIONS);
    setScriptMy(INITIAL_SCRIPT_MY);
    setCurrentStep(1);
    setMaxReachedStep(1);
  };

  return (
    <div id="studio-top" className="min-h-screen flex flex-col bg-[#090B10] text-slate-100">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(59,130,246,0.14),transparent_70%)]"
      />

      <HeaderBar
        credits={credits}
        projectCount={projectHistory.length}
        onOpenCredits={() => setIsCreditModalOpen(true)}
        onOpenDeployGuide={() => setIsDeployModalOpen(true)}
        onOpenHistory={() => setIsHistoryModalOpen(true)}
        onGoHome={() => {
          if (currentStep !== 5) setCurrentStep(1);
        }}
      />

      <main className="relative flex-1 mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:py-8">
        {/* Auto Save Status & Quick Project History Bar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-400" data-testid="autosave-status-bar">
            <Save className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
            <span>
              {autoSaveStatus.state === 'saving'
                ? 'အလိုအလျောက် သိမ်းဆည်းနေသည်...'
                : autoSaveStatus.state === 'saved' && autoSaveStatus.lastSavedAt
                  ? `Auto Saved · ${formatClockTimestamp(autoSaveStatus.lastSavedAt).slice(0, 5)}`
                  : 'Auto Save အသင့်ဖြစ်နေသည်'}
            </span>
            {autoSaveStatus.state === 'saved' && (
              <button
                type="button"
                data-testid="remove-autosave-btn"
                onClick={handleRemoveAutoSaveProjectFile}
                title="Auto Save ဖိုင် ဖျက်ရန်"
                className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300 hover:bg-red-500/20 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>ဖျက်မည်</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="manual-save-btn"
              onClick={handleSaveManualProjectSnapshot}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Save className="h-3 w-3 text-blue-400" aria-hidden="true" />
              <span>သိမ်းမည်</span>
            </button>
            <button
              type="button"
              data-testid="open-history-bar-btn"
              onClick={() => setIsHistoryModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="h-3 w-3 text-blue-400" aria-hidden="true" />
              <span>Project မှတ်တမ်း ({projectHistory.length})</span>
            </button>
          </div>
        </div>

        <WizardStepper
          activeTool={activeTool}
          currentStep={currentStep}
          maxReachedStep={maxReachedStep}
          onSelectStep={(step) => goToStep(step)}
          isProcessing={currentStep === 5 && !processingError}
        />

        {banner && (
          <div
            role="status"
            className={`mx-auto mb-5 flex max-w-4xl items-center gap-3 rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium ${
              banner.type === 'error'
                ? 'border-red-500/40 bg-red-500/10 text-red-200'
                : 'border-blue-500/40 bg-blue-500/12 text-blue-200'
            }`}
          >
            {banner.type === 'error' ? (
              <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-blue-400 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {/* Active Step View — Strictly One Step at a Time */}
        {currentStep === 1 && (
          <WizardStep1Video
            activeTool={activeTool}
            onChangeTool={(nextTool) => {
              if (nextTool !== activeTool) {
                setActiveTool(nextTool);
                hasUserEditedScriptRef.current = false;
                setTtsAudioUrl(null);
                setSyncSummary(null);
                setTimelineSegments([]);
                setRecapSceneMappings([]);
                setRecapQualityValidation(null);
                setHybridBeats([]);
                setRepairingHybridBeatId(null);
                sceneAnalyzedVideoKeyRef.current = '';
                setSrtExportUrl(null);
                setAssExportUrl(null);
                setVttExportUrl(null);
                setFinalVideoUrl(null);
                setFinalThumbnailUrl(null);
                setProcessingError(null);
                if (videoUrl) {
                  void detectSilencesForSession(DEFAULT_AUTO_SILENCE_CUT_CONFIG, nextTool, []);
                }
              }
            }}
            linkInput={linkInput}
            onChangeLinkInput={setLinkInput}
            onSubmitLink={handleSubmitLink}
            onUploadMp4={handleUploadMp4}
            onLoadSample={handleLoadSample}
            sourceLoading={sourceLoading}
            uploadPercent={uploadPercent}
            uploadDetailMy={uploadDetailMy}
            onCancelUpload={handleCancelUpload}
            videoUrl={videoUrl}
            videoTitle={videoTitle}
            durationSeconds={durationSeconds}
            recentProjects={projectHistory}
            onOpenProjectFromHistory={(proj) => void applyProjectSnapshotState(proj)}
            onOpenProjectHistoryModal={() => setIsHistoryModalOpen(true)}
            onNext={() => goToStep(2)}
          />
        )}

        {currentStep === 2 && (
          <WizardStep2Voice
            activeTool={activeTool}
            ttsEngine={ttsEngine}
            onChangeTtsEngine={(nextEngine) => {
              setTtsEngine(nextEngine);
              if (nextEngine === 'edge-tts') {
                setVoiceGender(edgeVoiceId === 'my-MM-ThihaNeural' ? 'male' : 'female');
              }
              setVoicePreviewUrl(null);
              setTtsAudioUrl(null);
            }}
            edgeVoiceId={edgeVoiceId}
            onChangeEdgeVoiceId={(nextId) => {
              setEdgeVoiceId(nextId);
              setVoiceGender(nextId === 'my-MM-ThihaNeural' ? 'male' : 'female');
              setVoicePreviewUrl(null);
              setTtsAudioUrl(null);
            }}
            geminiConfigured={geminiConfigured}
            voiceGender={voiceGender}
            onChangeVoiceGender={(g) => {
              setVoiceGender(g);
              setVoicePreviewUrl(null);
              setTtsAudioUrl(null);
            }}
            voiceStyle={voiceStyle}
            onChangeVoiceStyle={(v) => {
              setVoiceStyle(v);
              setVoicePreviewUrl(null);
              setTtsAudioUrl(null);
            }}
            voiceSpeed={voiceSpeed}
            onChangeVoiceSpeed={(s) => {
              setVoiceSpeed(s);
              setVoicePreviewUrl(null);
              setTtsAudioUrl(null);
            }}
            musicMood={musicMood}
            onChangeMusicMood={setMusicMood}
            sfxEnabled={sfxEnabled}
            onToggleSfx={setSfxEnabled}
            onPreviewVoice={() => void handlePreviewVoice()}
            voicePreviewUrl={voicePreviewUrl}
            voicePreviewLoading={voicePreviewLoading}
            multiVoiceCastEnabled={multiVoiceCastEnabled}
            onToggleMultiVoiceCast={setMultiVoiceCastEnabled}
            hybridMixMode={hybridMixMode}
            onChangeHybridMixMode={setHybridMixMode}
            onBack={() => goToStep(1)}
            onNext={() => goToStep(3)}
          />
        )}

        {currentStep === 3 && (
          <WizardStep3PreviewCustomize
            sessionId={sessionId}
            sessionToken={sessionToken}
            activeTool={activeTool}
            ttsEngine={ttsEngine}
            edgeVoiceId={edgeVoiceId}
            voiceGender={ttsEngine === 'edge-tts' ? (edgeVoiceId === 'my-MM-ThihaNeural' ? 'male' : 'female') : voiceGender}
            voiceStyle={voiceStyle}
            videoUrl={videoUrl}
            videoTitle={videoTitle}
            videoWidth={videoDimensions.width}
            videoHeight={videoDimensions.height}
            durationSeconds={durationSeconds}
            step3Loading={step3Loading}
            step3StatusMy={step3StatusMy}
            step3Error={step3Error}
            sceneProvider={sceneProvider}
            sceneFallbackUsed={sceneFallbackUsed}
            onRetryStep3Analysis={() => void analyzeVideoScenes({ forceRestart: step3Error ? false : true })}
            scenes={scenes}
            storyAnalysisMy={storyAnalysisMy}
            characterRegistry={characterRegistry}
            recapSceneMappings={recapSceneMappings}
            recapQualityValidation={recapQualityValidation}
            onRepairRecapBeat={(beatId, issueSummary) => void handleRepairRecapBeat(beatId, issueSummary)}
            repairingRecapBeatId={repairingRecapBeatId}
            hybridBeats={hybridBeats}
            onUpdateHybridBeat={handleUpdateHybridBeat}
            onRepairHybridBeat={(beatId, instruction) => void handleRepairHybridBeat(beatId, instruction)}
            repairingHybridBeatId={repairingHybridBeatId}
            multiVoiceCastEnabled={multiVoiceCastEnabled}
            hybridMixMode={hybridMixMode}
            scriptMy={scriptMy}
            onChangeScriptMy={(val) => {
              hasUserEditedScriptRef.current = true;
              setScriptMy(val);
              setTtsAudioUrl(null);
            }}
            ttsGenerating={ttsGenerating}
            onGenerateAudioPreview={
              activeTool !== 'captions' ? () => void handleGenerateStep3AudioPreview() : undefined
            }
            timelineSegments={timelineSegments}
            onUpdateTimelineSegment={(id, patch) => {
              if (patch.myanmarText !== undefined) {
                hasUserEditedScriptRef.current = true;
                setTtsAudioUrl(null);
              }
              const lockedGender: VoiceGender =
                ttsEngine === 'edge-tts'
                  ? edgeVoiceId === 'my-MM-ThihaNeural'
                    ? 'male'
                    : 'female'
                  : voiceGender || 'female';
              setTimelineSegments((prev) =>
                prev.map((seg) =>
                  seg.id === id
                    ? {
                        ...seg,
                        myanmarText: patch.myanmarText ?? seg.myanmarText,
                        emoji: patch.emoji ?? seg.emoji,
                        voiceGender: seg.kind === 'speaking' ? lockedGender : seg.voiceGender,
                      }
                    : seg
                )
              );
              if (patch.myanmarText !== undefined) {
                const updatedText = patch.myanmarText;
                setCaptions((prev) =>
                  prev.map((cap) =>
                    cap.id === `cap_${id}` || cap.id.startsWith(`cap_${id}_p`)
                      ? { ...cap, text: updatedText }
                      : cap
                  )
                );
              }
            }}
            onRegenerateDubbingSegment={(segId) => void handleRegenerateDubbingSegment(segId)}
            regeneratingDubSegId={regeneratingDubSegId}
            preserveBackgroundAudio={preserveDubBgAudio}
            onTogglePreserveBackgroundAudio={setPreserveDubBgAudio}
            captions={captions}
            captionsEnabled={captionsEnabled}
            onToggleCaptions={setCaptionsEnabled}
            onUpdateCaption={handleUpdateCaption}
            onAddCaption={handleAddCaption}
            onDeleteCaption={handleDeleteCaption}
            onRegenerateSingleCaption={(capId) => handleRegenerateSingleCaption(capId)}
            regeneratingCaptionId={regeneratingCaptionId}
            onSaveSubtitles={handleSaveSubtitles}
            subtitlesSaving={subtitlesSaving}
            srtExportUrl={srtExportUrl}
            assExportUrl={assExportUrl}
            vttExportUrl={vttExportUrl}
            onNormalizeLongCaptions={handleNormalizeLongCaptions}
            captionStyle={captionStyle}
            onChangeCaptionStyle={setCaptionStyle}
            captionDecoration={captionDecoration}
            onChangeCaptionDecoration={setCaptionDecoration}
            subPos={subPos}
            onChangeSubPos={setSubPos}
            logoUrl={logoPreviewUrl}
            logoEnabled={logoEnabled}
            onToggleLogo={setLogoEnabled}
            logoScale={logoScale}
            onChangeLogoScale={setLogoScale}
            logoPos={logoPos}
            onChangeLogoPos={setLogoPos}
            onUploadLogo={handleUploadLogo}
            autoBlurConfig={autoBlurConfig}
            onChangeAutoBlurConfig={setAutoBlurConfig}
            autoBlurRegions={autoBlurRegions}
            onChangeAutoBlurRegions={(regions) => setAutoBlurRegions(sanitizeAutoBlurRegions(regions))}
            silenceCutPlan={silenceCutPlan}
            silenceDetectLoading={silenceDetectLoading}
            silenceHasAudio={silenceHasAudio}
            ttsAudioUrl={ttsAudioUrl}
            thumbnailTitle={thumbnailTitle}
            onThumbnailCanvasReady={(blob) => {
              thumbnailBlobRef.current = blob;
            }}
            onLoadSample={handleLoadSample}
            sourceLoading={sourceLoading}
            audioTrackMix={audioTrackMix}
            onChangeAudioTrackMix={setAudioTrackMix}
            onUpdateRecapMappingText={handleUpdateRecapMappingText}
            onBack={() => goToStep(2)}
            onNext={() => goToStep(4)}
          />
        )}

        {currentStep === 4 && (
          <WizardStep4Export
            videoUrl={videoUrl}
            resolution={resolution}
            onChangeResolution={setResolution}
            thumbnailTitle={thumbnailTitle}
            onChangeThumbnailTitle={(val) => {
              hasCustomThumbTitleRef.current = true;
              setThumbnailTitle(val);
            }}
            thumbnailAspectRatio={thumbnailAspectRatio}
            onChangeThumbnailAspectRatio={setThumbnailAspectRatio}
            thumbnailAnalysis={thumbnailAnalysis}
            thumbnailAnalyzing={thumbnailAnalyzing}
            onAnalyzeThumbnail={() => {
              hasCustomThumbTitleRef.current = false;
              void analyzeVideoContentThumbnail();
            }}
            onThumbnailCanvasReady={(blob) => {
              thumbnailBlobRef.current = blob;
            }}
            credits={credits}
            creditCost={creditCost}
            onOpenCredits={() => setIsCreditModalOpen(true)}
            onBack={() => goToStep(3)}
            onGenerate={runFullGenerationPipeline}
          />
        )}

        {currentStep === 5 && (
          <WizardStep5Processing
            activeTool={activeTool}
            progress={progress}
            telemetry={liveTelemetry}
            resumable={Boolean(resumableCheckpoint)}
            processingStartedAtMs={processingStartedAtMs}
            stageTimings={stageTimings}
            durationSeconds={durationSeconds}
            resolution={resolution}
            errorText={processingError}
            onRetry={() => void runFullGenerationPipeline()}
            onResume={resumableCheckpoint ? handleResumePipeline : undefined}
            onCancelProcessing={handleCancelPipeline}
            onBackToStep4={() => {
              setProcessingError(null);
              setResumableCheckpoint(null);
              setLiveTelemetry(null);
              goToStep(4);
            }}
          />
        )}

        {currentStep === 6 && (
          <WizardStep6Result
            originalVideoUrl={videoUrl}
            durationSeconds={durationSeconds}
            finalVideoUrl={finalVideoUrl}
            finalThumbnailUrl={finalThumbnailUrl}
            srtExportUrl={srtExportUrl}
            assExportUrl={assExportUrl}
            vttExportUrl={vttExportUrl}
            thumbnailTitle={thumbnailTitle}
            thumbnailAspectRatio={thumbnailAspectRatio}
            thumbnailAnalysis={thumbnailAnalysis}
            thumbnailUpdating={thumbnailUpdating}
            onChangeResultThumbnailRatio={(r) => void handleSwitchResultThumbnailRatio(r)}
            resolution={resolution}
            syncSummary={syncSummary}
            scriptMy={scriptMy}
            telegramChatId={telegramChatId}
            onChangeTelegramChatId={setTelegramChatId}
            onSendTelegram={handleSendTelegram}
            telegramSending={telegramSending}
            onBackToEdit={() => goToStep(3)}
            onStartNew={handleStartNew}
          />
        )}
      </main>

      <footer className="border-t border-white/10 py-5 text-xs text-slate-500">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" />
            <span>အကောင့်မလို · စာမျက်နှာပိတ်သည်နှင့် ဖိုင်အားလုံး အလိုအလျောက် ဖျက်သိမ်းပေးသည်</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setIsCreditModalOpen(true)}
              className="hover:text-slate-200 transition-colors cursor-pointer"
            >
              KBZPay / PromptPay ခရက်ဒစ်
            </button>
            <button
              type="button"
              onClick={() => setIsDeployModalOpen(true)}
              className="hover:text-slate-200 transition-colors cursor-pointer"
            >
              Render & GitHub Pages Deploy လမ်းညွှန်
            </button>
          </div>
        </div>
      </footer>

      <CreditModal
        isOpen={isCreditModalOpen}
        currentCredits={credits}
        onClose={() => setIsCreditModalOpen(false)}
        onSuccessAddCredits={(added, msg) => {
          setCredits((c) => c + added);
          showSuccess(msg);
        }}
      />

      <DeployGuideModal
        isOpen={isDeployModalOpen}
        onClose={() => setIsDeployModalOpen(false)}
      />

      <ProjectHistoryModal
        isOpen={isHistoryModalOpen}
        projects={projectHistory}
        activeProjectId={activeProjectId}
        onClose={() => setIsHistoryModalOpen(false)}
        onOpenProject={(proj) => {
          setIsHistoryModalOpen(false);
          void applyProjectSnapshotState(proj);
        }}
        onDeleteProject={handleDeleteProjectFromHistory}
        onClearAllProjects={handleClearAllProjectHistory}
        onSaveCurrentSnapshot={handleSaveManualProjectSnapshot}
      />
    </div>
  );
}
