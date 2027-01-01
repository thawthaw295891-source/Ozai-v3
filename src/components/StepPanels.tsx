import React from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Coins,
  Cpu,
  Download,
  Film,
  FolderOpen,
  ImagePlus,
  Link2,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  User,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { VideoStage } from './VideoStage';
import { ContentThumbnailPreview } from './ContentThumbnailPreview';
import { AudioTimelineEditor } from './AudioTimelineEditor';
import { BeforeAfterModeBar, BeforeAfterVideoCompare } from './BeforeAfterPreview';
import {
  AUTO_BLUR_SOLID_SWATCHES,
  CAPTION_FONT_SIZE_PRESETS,
  countCharacters,
  createManualBlurRegion,
  DEFAULT_EDGE_VOICE_ID,
  DEFAULT_TTS_ENGINE,
  EDGE_BURMESE_VOICES,
  formatEdgeVoiceLabelMy,
  formatTimecode,
  formatVoiceGenderLabelMy,
  formatVoiceSpeedLabel,
  GEMINI_FREE_VOICES,
  getGeminiFreeVoice,
  getVoiceSpeedFactor,
  sanitizeAutoBlurRegions,
  truncateThumbnailTitle,
  VOICE_SPEED_PRESETS,
  VOICE_SPEED_STEPS,
} from '../utils/studioLogic';
import {
  computeProcessingMonitorStats,
  DEFAULT_AUDIO_TRACK_MIX,
  formatDurationClock,
  formatProjectToolLabelMy,
} from '../utils/studioFeatures';
import { getThumbnailPreset, PLATFORM_THUMBNAIL_PRESETS } from '../utils/thumbnailLogic';
import { RECAP_STORY_STAGE_LABELS } from '../utils/recapScript';
import type {
  AudioTrackMixState,
  AutoBlurConfig,
  AutoBlurRegion,
  AutoBlurStyle,
  AutoSilenceCutConfig,
  BeforeAfterMode,
  CaptionAnimationStyle,
  CaptionDecorationConfig,
  CaptionSegment,
  CharacterRegistryEntry,
  EdgeVoiceId,
  ExportResolution,
  HybridMixMode,
  HybridProBeat,
  HybridProBeatRole,
  LiveJobTelemetry,
  MusicMood,
  MyanmarVoiceId,
  OverlayPosition,
  PipelineProgress,
  PipelineStageTiming,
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
  TtsEngineId,
  VideoTimelineSegment,
  VoiceGender,
  VoiceSpeed,
} from '../types/studio';

/* ---------- Step 1: Link paste or MP4 upload ---------- */
interface Step1Props {
  activeTool: StudioTool;
  onChangeTool: (t: StudioTool) => void;
  linkInput: string;
  onChangeLinkInput: (v: string) => void;
  onSubmitLink: () => void;
  onUploadMp4: (f: File) => void;
  onLoadSample: () => void;
  sourceLoading: boolean;
  uploadPercent?: number | null;
  uploadDetailMy?: string | null;
  onCancelUpload?: () => void;
  videoUrl: string | null;
  videoTitle: string;
  durationSeconds: number;
  recentProjects?: SavedProjectSnapshot[];
  onOpenProjectFromHistory?: (project: SavedProjectSnapshot) => void;
  onOpenProjectHistoryModal?: () => void;
  onNext: () => void;
}

export const WizardStep1Video: React.FC<Step1Props> = ({
  activeTool,
  onChangeTool,
  linkInput,
  onChangeLinkInput,
  onSubmitLink,
  onUploadMp4,
  onLoadSample,
  sourceLoading,
  uploadPercent = null,
  uploadDetailMy = null,
  onCancelUpload,
  videoUrl,
  videoTitle,
  durationSeconds,
  recentProjects = [],
  onOpenProjectFromHistory,
  onOpenProjectHistoryModal,
  onNext,
}) => (
  <section className="mx-auto max-w-3xl glass-panel rounded-2xl p-5 sm:p-7 space-y-6">
    <div>
      <span className="text-xs font-semibold text-blue-400">အဆင့် ၁ / ၆</span>
      <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-slate-100">
        ဗီဒီယိုလင့်ခ် သို့မဟုတ် MP4 ဖိုင် ထည့်သွင်းပါ
      </h1>
      <p className="mt-1 text-xs sm:text-sm text-slate-400">
        YouTube, TikTok, Facebook, Instagram လင့်ခ် သို့မဟုတ် MP4 ဖိုင် (အများဆုံး ၁၂၀ မိနစ်)
      </p>
    </div>

    {/* 4 Studio Tools */}
    <div>
      <span className="block text-xs font-medium text-slate-300 mb-2">အသုံးပြုမည့် Tool ရွေးချယ်ပါ</span>
      <div role="tablist" aria-label="အဓိက Tools များ" className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2 rounded-xl border border-white/10 bg-[#090B10] p-1.5">
        {([
          { id: 'recap', label: 'Movie Recap', icon: Film },
          { id: 'dubbing', label: 'မြန်မာအသံသွင်း', icon: Mic },
          { id: 'hybrid_pro', label: 'Recap + Dubbing Pro', icon: Sparkles },
          { id: 'captions', label: 'စာတန်းသီးသန့်', icon: Subtitles },
        ] as const).map((tool) => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`tool-tab-${tool.id}`}
              onClick={() => onChangeTool(tool.id)}
              className={`inline-flex min-w-0 items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-2 sm:px-2.5 py-2.5 text-[11px] sm:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                active ? 'bg-blue-600 text-white blue-glow-cta' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span>{tool.label}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] sm:text-xs text-slate-400">
        {activeTool === 'recap'
          ? '• ဗီဒီယိုအစမှအဆုံး ဇာတ်ကောင်နာမည်၊ အရေးပါသော စကားပြောခန်းများနှင့် Full Ending အပြည့်အစုံ ပါဝင်ပြီး AI အသံနှင့် Scene အမြန်နှုန်း တိုက်ရိုက်ကိုက်ညီသော မြန်မာ Recap ဖန်တီးပေးမည်'
          : activeTool === 'dubbing'
            ? '• ဗီဒီယိုထဲရှိ အသံမပါသော/တိတ်ဆိတ်နေသော အပိုင်းများကို အလိုအလျောက် ဖြတ်တောက်ပေးပြီး စကားပြောအပိုင်းများကိုသာ တစ်သံတည်း မြန်မာ AI အသံနှင့် တိုက်ရိုက်ကိုက်ညီအောင် အသံသွင်းပေးမည်'
            : activeTool === 'hybrid_pro'
              ? '• [PRO] Movie Recap နှင့် Multi-Voice Character AI Dubbing ပေါင်းစပ်စနစ် — ဇာတ်ကြောင်းပြောခန်းတွင် Narrator အသံ၊ ဇာတ်ကောင်စကားပြောခန်းတွင် Male/Female Multi-Voice Dubbing အသံနှင့် နောက်ခံအသံ Ducking တို့ကို အဆင့်မြင့် ဖန်တီးပေးမည်'
              : '• ဗီဒီယို၏ မူရင်းအသံကို မပြောင်းလဲဘဲ Dynamic မြန်မာစာတန်းများသာ ထည့်သွင်းပေးမည်'}
      </p>
    </div>

    {/* Public Link Input */}
    <div className="space-y-2">
      <label htmlFor="wizard-link-input" className="block text-xs font-medium text-slate-300">
        အများသုံး ဗီဒီယိုလင့်ခ် ထည့်ရန်
      </label>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            id="wizard-link-input"
            type="url"
            value={linkInput}
            onChange={(e) => onChangeLinkInput(e.target.value)}
            placeholder="YouTube, TikTok, Facebook, Instagram လင့်ခ်ကူးထည့်ပါ"
            className="w-full rounded-xl border border-white/15 bg-[#090B10] py-3 pl-10 pr-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={onSubmitLink}
          disabled={sourceLoading || !linkInput.trim()}
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs sm:text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          လင့်ခ်စစ်ဆေးမည်
        </button>
      </div>
    </div>

    {/* MP4 Upload & Sample Quick Load */}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="flex items-center justify-center gap-2.5 rounded-xl border border-dashed border-blue-500/45 bg-blue-500/10 px-4 py-4 text-sm font-semibold text-blue-300 hover:bg-blue-500/15 transition-colors cursor-pointer">
        <Upload className="h-4 w-4 shrink-0" />
        <span>
          {uploadPercent !== null
            ? `တင်သွင်းနေသည် (${uploadPercent}%)...`
            : 'MP4 ဖိုင်တင်မည်'}
        </span>
        <input
          type="file"
          accept="video/mp4,video/quicktime,video/x-matroska,video/webm,video/*"
          disabled={sourceLoading}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onUploadMp4(file);
          }}
        />
      </label>

      <button
        type="button"
        data-testid="load-sample-btn"
        onClick={onLoadSample}
        disabled={sourceLoading}
        className="flex items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-4 text-sm font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50 transition-colors cursor-pointer"
      >
        <Film className="h-4 w-4 text-blue-400 shrink-0" />
        <span>{sourceLoading ? 'ဖတ်နေပါသည်...' : 'နမူနာရုပ်ရှင် ဖွင့်ကြည့်ရန်'}</span>
      </button>
    </div>

    {/* Parallel Upload Progress + Resumable Detail + Cancel */}
    {sourceLoading && uploadPercent !== null && (
      <div
        data-testid="upload-progress-panel"
        className="rounded-xl border border-blue-500/35 bg-[#090B10] px-4 py-3 space-y-2"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-blue-200">
            {uploadDetailMy || 'ဗီဒီယိုဖိုင် တင်သွင်းနေသည်...'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono-tabular font-semibold text-blue-400">{uploadPercent}%</span>
            {onCancelUpload && (
              <button
                type="button"
                data-testid="cancel-upload-btn"
                onClick={onCancelUpload}
                className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-500/20 transition-colors cursor-pointer"
              >
                <X className="h-3 w-3" />
                <span>ပယ်ဖျက်</span>
              </button>
            )}
          </div>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-blue-500 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, uploadPercent))}%` }}
          />
        </div>
      </div>
    )}

    {/* Ready Confirmation */}
    {videoUrl && (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="h-4 w-4 text-blue-400 shrink-0" />
          <span className="truncate text-xs sm:text-sm font-medium text-blue-100">
            {videoTitle || 'ဗီဒီယို အဆင်သင့်ဖြစ်ပါပြီ'}
          </span>
        </div>
        <span className="font-mono-tabular text-xs font-semibold text-blue-300 shrink-0">
          {formatTimecode(durationSeconds)}
        </span>
      </div>
    )}

    {/* Recent Saved Projects Quick Resume */}
    {recentProjects.length > 0 && onOpenProjectFromHistory && (
      <div className="space-y-2.5 border-t border-white/10 pt-4" data-testid="step1-recent-projects">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-300">
            ယခင်လုပ်ဆောင်ထားသော Project များ ({recentProjects.length})
          </span>
          {onOpenProjectHistoryModal && (
            <button
              type="button"
              onClick={onOpenProjectHistoryModal}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 cursor-pointer"
            >
              အားလုံးကြည့်မည်
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {recentProjects.slice(0, 3).map((proj) => (
            <button
              key={proj.id}
              type="button"
              data-testid={`quick-resume-${proj.id}`}
              onClick={() => onOpenProjectFromHistory(proj)}
              className="flex flex-col items-start gap-1 rounded-xl border border-white/10 bg-[#090B10] px-3 py-2.5 text-left hover:border-blue-500/45 hover:bg-blue-500/5 transition-colors cursor-pointer"
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="truncate text-xs font-semibold text-slate-100">{proj.title}</span>
                <FolderOpen className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
              </div>
              <span className="font-mono-tabular text-[11px] text-slate-400">
                {formatProjectToolLabelMy(proj.tool)} · {formatDurationClock(proj.durationSeconds)}
              </span>
            </button>
          ))}
        </div>
      </div>
    )}

    <div className="flex justify-end pt-2 border-t border-white/10">
      <button
        type="button"
        onClick={onNext}
        disabled={!videoUrl || sourceLoading}
        className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white blue-glow-cta hover:bg-blue-500 disabled:opacity-40 transition-colors cursor-pointer"
      >
        <span>ရှေ့ဆက်မည်</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  </section>
);

/* ---------- Step 2: Myanmar Voice Selection & Voice Speed ---------- */
interface Step2Props {
  activeTool: StudioTool;
  ttsEngine?: TtsEngineId;
  onChangeTtsEngine?: (engine: TtsEngineId) => void;
  edgeVoiceId?: EdgeVoiceId;
  onChangeEdgeVoiceId?: (voiceId: EdgeVoiceId) => void;
  geminiConfigured?: boolean;
  voiceGender: VoiceGender | null;
  onChangeVoiceGender: (g: VoiceGender) => void;
  voiceStyle: MyanmarVoiceId;
  onChangeVoiceStyle: (v: MyanmarVoiceId) => void;
  voiceSpeed: VoiceSpeed;
  onChangeVoiceSpeed: (s: VoiceSpeed) => void;
  musicMood: MusicMood;
  onChangeMusicMood: (m: MusicMood) => void;
  sfxEnabled: boolean;
  onToggleSfx: (v: boolean) => void;
  onPreviewVoice?: () => void;
  voicePreviewUrl?: string | null;
  voicePreviewLoading?: boolean;
  multiVoiceCastEnabled?: boolean;
  onToggleMultiVoiceCast?: (v: boolean) => void;
  hybridMixMode?: HybridMixMode;
  onChangeHybridMixMode?: (m: HybridMixMode) => void;
  onBack: () => void;
  onNext: () => void;
}

export const WizardStep2Voice: React.FC<Step2Props> = ({
  activeTool,
  ttsEngine = DEFAULT_TTS_ENGINE,
  onChangeTtsEngine,
  edgeVoiceId = DEFAULT_EDGE_VOICE_ID,
  onChangeEdgeVoiceId,
  geminiConfigured = true,
  voiceGender,
  onChangeVoiceGender,
  voiceStyle,
  onChangeVoiceStyle,
  voiceSpeed,
  onChangeVoiceSpeed,
  musicMood,
  onChangeMusicMood,
  sfxEnabled,
  onToggleSfx,
  onPreviewVoice,
  voicePreviewUrl = null,
  voicePreviewLoading = false,
  multiVoiceCastEnabled = true,
  onToggleMultiVoiceCast,
  hybridMixMode = 'balanced',
  onChangeHybridMixMode,
  onBack,
  onNext,
}) => {
  const selectedVoiceMeta = getGeminiFreeVoice(voiceStyle);
  const selectedEdgeVoiceMeta =
    EDGE_BURMESE_VOICES[edgeVoiceId] || EDGE_BURMESE_VOICES[DEFAULT_EDGE_VOICE_ID];
  const isEdgeEngine = ttsEngine === 'edge-tts';
  const canProceedVoice =
    activeTool === 'captions' ||
    (isEdgeEngine ? Boolean(edgeVoiceId) : Boolean(voiceGender));

  return (
  <section className="mx-auto max-w-3xl glass-panel rounded-2xl p-5 sm:p-7 space-y-6">
    <div>
      <span className="text-xs font-semibold text-blue-400">အဆင့် ၂ / ၆</span>
      <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-slate-100">
        {activeTool === 'captions'
          ? 'မူရင်းအသံနှင့် Dynamic စာတန်း စစ်ဆေးပါ'
          : activeTool === 'hybrid_pro'
            ? 'Multi-Voice Director၊ Narrator အသံနှင့် Mix Balance ရွေးချယ်ပါ'
            : 'AI အသံစနစ်၊ မြန်မာအသံနှင့် အမြန်နှုန်း ရွေးချယ်ပါ'}
      </h1>
      <p className="mt-1 text-xs sm:text-sm text-slate-400">
        {activeTool === 'recap'
          ? 'API Key မလိုသော Edge Burmese Neural (Nilar / Thiha) သို့မဟုတ် Gemini TTS (Free AI အသံ ၁၀ မျိုး) တစ်ခုကို ရွေးချယ်နိုင်သည်'
          : activeTool === 'dubbing'
            ? 'တိတ်ဆိတ်/အသံမပါသော အပိုင်းများကို အလိုအလျောက် ဖြတ်ထုတ်ပြီး စကားပြောအပိုင်းတိုင်းကို ရွေးချယ်ထားသော မြန်မာ AI တစ်သံတည်းနှင့် ကိုက်ညီအောင် အသံသွင်းပေးမည်'
            : activeTool === 'hybrid_pro'
              ? 'Narrator အတွက် အဓိကအသံကို ရွေးချယ်ပြီး ဇာတ်ကောင်စကားပြောခန်းများကို Male / Female Multi-Voice ဖြင့် အလိုအလျောက် တွဲဖက်အသံသွင်းနိုင်သည်'
              : 'မူရင်းအသံ (1.0x) ကို ဆက်လက်ထားရှိပြီး Dynamic မြန်မာစာတန်းများသာ ထည့်သွင်းပေးမည်'}
      </p>
    </div>

    {activeTool === 'captions' ? (
      <div
        data-testid="captions-only-no-speed-notice"
        className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 text-xs sm:text-sm text-blue-200 leading-relaxed"
      >
        “စာတန်းသီးသန့်” Tool ကို ရွေးချယ်ထားသဖြင့် AI အသံ (Male / Female) နှင့် အမြန်နှုန်း ပြောင်းလဲခြင်း မပါဝင်ဘဲ မူရင်းအသံ (1.0x) ဖြင့် Animated Myanmar Captions များကိုသာ ထည့်သွင်းပေးမည်ဖြစ်ပါသည်။
      </div>
    ) : (
      <>
        {/* AI Voice Engine Selector: Edge Burmese Neural (API-Key-Free) vs Gemini TTS (Separate) */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="block text-xs font-medium text-slate-300">
              AI Voice Engine ရွေးချယ်ရန် (သီးသန့် ၂ မျိုး)
            </span>
            <span className="font-mono-tabular text-[11px] text-emerald-300">
              {isEdgeEngine ? 'API Key မလို · Free Burmese Neural' : 'Gemini TTS Engine'}
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="AI Voice Engine ရွေးချယ်မှု"
            data-testid="tts-engine-selector"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            {([
              {
                id: 'edge-tts',
                title: 'Edge Burmese Neural',
                badge: 'API Key မလို · Default',
                desc: 'Nilar (Default) နှင့် Thiha မြန်မာ Neural အသံစစ်စစ် — API Key မလိုဘဲ အခမဲ့ အသုံးပြုနိုင်သည်',
              },
              {
                id: 'gemini-tts',
                title: 'Gemini TTS',
                badge: geminiConfigured ? '10 Free AI Styles' : 'API Key လိုအပ်သည်',
                desc: 'Gemini TTS သီးသန့် — Free Gemini AI အသံစတိုင် ၁၀ မျိုး (Male / Female) ရွေးချယ်နိုင်သည်',
              },
            ] as const).map((engine) => {
              const selected = ttsEngine === engine.id;
              return (
                <button
                  key={engine.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`tts-engine-${engine.id === 'edge-tts' ? 'edge' : 'gemini'}`}
                  onClick={() => onChangeTtsEngine?.(engine.id)}
                  className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all cursor-pointer ${
                    selected
                      ? 'border-blue-500 bg-blue-600/20 blue-glow-ring'
                      : 'border-white/15 bg-[#090B10]/85 hover:border-white/30'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      selected
                        ? 'border-blue-400 bg-blue-600 text-white'
                        : 'border-white/10 bg-white/5 text-slate-400'
                    }`}
                  >
                    <Mic className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs sm:text-sm font-semibold text-slate-100">
                        {engine.title}
                      </span>
                      <span
                        className={`font-mono-tabular text-[10px] ${
                          engine.id === 'gemini-tts' && !geminiConfigured
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        {engine.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{engine.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
          {!isEdgeEngine && !geminiConfigured && (
            <div
              data-testid="gemini-key-missing-notice"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-200"
            >
              Server တွင် GEMINI_API_KEY မထည့်သွင်းရသေးပါ — Gemini TTS အသုံးပြုရန် GEMINI_API_KEY လိုအပ်ပါသည်။ Key မလိုဘဲ ချက်ချင်းသုံးလိုပါက Edge Burmese Neural (Nilar / Thiha) ကို ရွေးချယ်နိုင်ပါသည်။
            </div>
          )}
        </div>

        {isEdgeEngine ? (
          /* Edge Burmese Neural Engine (API-Key-Free, Nilar Default & Thiha) */
          <div className="space-y-3" data-testid="edge-tts-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="block text-xs font-medium text-slate-300">
                Edge Burmese Neural အသံ ရွေးချယ်ရန် (Nilar / Thiha)
              </span>
              <span className="font-mono-tabular text-[11px] text-blue-300">
                node-edge-tts · my-MM Neural
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Edge Burmese Neural အသံ ရွေးချယ်ရန်"
              data-testid="edge-voice-selector"
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              {(['my-MM-NilarNeural', 'my-MM-ThihaNeural'] as const).map((voiceKey) => {
                const meta = EDGE_BURMESE_VOICES[voiceKey];
                const selected = edgeVoiceId === voiceKey;
                return (
                  <button
                    key={voiceKey}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`edge-voice-${voiceKey}`}
                    onClick={() => onChangeEdgeVoiceId?.(voiceKey)}
                    className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all cursor-pointer ${
                      selected
                        ? 'border-blue-500 bg-blue-600/20 blue-glow-ring'
                        : 'border-white/15 bg-[#090B10]/85 hover:border-white/30'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                        selected
                          ? 'border-blue-400 bg-blue-600 text-white'
                          : 'border-white/10 bg-white/5 text-slate-400'
                      }`}
                    >
                      <User className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs sm:text-sm font-semibold text-slate-100">
                          {meta.displayName} ({meta.gender === 'female' ? 'Female' : 'Male'})
                        </span>
                        {voiceKey === DEFAULT_EDGE_VOICE_ID && (
                          <span className="font-mono-tabular text-[10px] text-emerald-300">
                            Default
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[10px] text-blue-300">
                        {meta.id}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                        {meta.descMy}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {onPreviewVoice && (
              <div className="rounded-xl border border-blue-500/25 bg-[#090B10]/90 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-200 truncate">
                      ရွေးချယ်ထားသော Edge Neural အသံ: {selectedEdgeVoiceMeta.labelMy}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400 line-clamp-1">
                      “{selectedEdgeVoiceMeta.sampleTextMy}”
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="preview-edge-voice-btn"
                    disabled={voicePreviewLoading}
                    onClick={onPreviewVoice}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 text-xs font-semibold text-blue-100 hover:bg-blue-600/30 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                  >
                    {voicePreviewLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-blue-300" />
                    )}
                    <span>
                      {voicePreviewLoading ? 'အသံထုတ်နေသည်...' : 'နမူနာအသံ နားဆင်မည်'}
                    </span>
                  </button>
                </div>
                {voicePreviewUrl && (
                  <audio
                    key={voicePreviewUrl}
                    controls
                    preload="auto"
                    data-testid="voice-preview-audio"
                    src={voicePreviewUrl}
                    onCanPlay={(e) => {
                      e.currentTarget.play().catch(() => {});
                    }}
                    onError={(e) => {
                      e.currentTarget.pause();
                    }}
                    className="h-9 w-full"
                  />
                )}
              </div>
            )}
          </div>
        ) : (
          /* Dedicated Gemini TTS Section (10 Distinct Personas × Male / Female = 20 Free AI Voices) */
          <>
            {/* Required Voice Gender Selection (Gemini TTS) */}
            <div className="space-y-2.5" data-testid="gemini-tts-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="block text-xs font-medium text-slate-300">
                  Gemini AI အသံအမျိုးအစား (Male / Female Voice) ရွေးချယ်ရန် *
                </span>
                {!voiceGender && (
                  <span
                    data-testid="voice-gender-required-notice"
                    className="text-[11px] font-medium text-amber-300"
                  >
                    Gemini TTS မထုတ်မီ တစ်ခုရွေးချယ်ပါ
                  </span>
                )}
              </div>
              <div
                role="radiogroup"
                aria-label="AI အသံအမျိုးအစား (Male / Female)"
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                {([
                  {
                    id: 'male',
                    title: 'အမျိုးသားအသံ (Male Voice)',
                    desc: 'ကြည်လင်ပြတ်သားပြီး အားပါသော အမျိုးသား AI အသံ',
                  },
                  {
                    id: 'female',
                    title: 'အမျိုးသမီးအသံ (Female Voice)',
                    desc: 'နွေးထွေးဆွဲဆောင်မှုရှိပြီး သဘာဝကျသော အမျိုးသမီး AI အသံ',
                  },
                ] as const).map((option) => {
                  const selected = voiceGender === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`voice-gender-${option.id}`}
                      onClick={() => onChangeVoiceGender(option.id)}
                      className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 bg-blue-600/20 blue-glow-ring'
                          : 'border-white/15 bg-[#090B10]/85 hover:border-white/30'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          selected
                            ? 'border-blue-400 bg-blue-600 text-white'
                            : 'border-white/10 bg-white/5 text-slate-400'
                        }`}
                      >
                        <User className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold text-slate-100">{option.title}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{option.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Free Gemini AI Voice Library (10 Distinct Personas × Male / Female = 20 Free AI Voices) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="block text-xs font-medium text-slate-300">
                  Free Gemini AI အသံစတိုင် ရွေးချယ်ရန် ({GEMINI_FREE_VOICES.length} မျိုး · အခမဲ့)
                </span>
                <span className="font-mono-tabular text-[11px] text-emerald-300">
                  Gemini 3.8 TTS · Free Tier
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Free Gemini AI အသံစတိုင် ရွေးချယ်ရန်"
                data-testid="gemini-free-voice-grid"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
              >
                {GEMINI_FREE_VOICES.map((v) => {
                  const selected = voiceStyle === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`voice-style-${v.id}`}
                      onClick={() => onChangeVoiceStyle(v.id)}
                      className={`flex w-full items-start gap-2.5 rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500/80 bg-blue-600/18 blue-glow-ring'
                          : 'border-white/10 bg-[#090B10]/85 hover:border-white/25'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          selected ? 'border-blue-400 bg-blue-600' : 'border-slate-600'
                        }`}
                      >
                        {selected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm font-semibold text-slate-100 leading-snug">
                            {v.nameMy}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[10px] font-mono-tabular text-blue-300/90">
                          <span>{v.tagMy}</span>
                          <span className="text-slate-600">·</span>
                          <span className="text-emerald-300/90">Free Gemini AI</span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{v.descMy}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Live Voice Audition Box for Selected Free Gemini AI Voice */}
              {onPreviewVoice && (
                <div className="rounded-xl border border-blue-500/25 bg-[#090B10]/90 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200 truncate">
                        ရွေးချယ်ထားသောအသံ: {selectedVoiceMeta.nameMy}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400 line-clamp-1">
                        “{selectedVoiceMeta.sampleTextMy}”
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="preview-gemini-voice-btn"
                      disabled={!voiceGender || voicePreviewLoading}
                      onClick={onPreviewVoice}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 text-xs font-semibold text-blue-100 hover:bg-blue-600/30 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                    >
                      {voicePreviewLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-blue-300" />
                      )}
                      <span>
                        {voicePreviewLoading ? 'အသံထုတ်နေသည်...' : 'နမူနာအသံ နားဆင်မည်'}
                      </span>
                    </button>
                  </div>
                  {voicePreviewUrl && (
                    <audio
                      key={voicePreviewUrl}
                      controls
                      preload="auto"
                      data-testid="voice-preview-audio"
                      src={voicePreviewUrl}
                      onCanPlay={(e) => {
                        e.currentTarget.play().catch(() => {});
                      }}
                      onError={(e) => {
                        e.currentTarget.pause();
                      }}
                      className="h-9 w-full"
                    />
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Voice Speed: Slow / Normal / Fast + Continuous 1.0x ~ 2.0x Slider & Step Buttons (Movie Recap & Myanmar Dubbing Only) */}
        <div className="space-y-3 rounded-xl border border-white/10 bg-[#090B10] p-4">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="voice-speed-slider" className="block text-xs font-medium text-slate-300">
              {activeTool === 'dubbing'
                ? 'စကားပြောအပိုင်း တစ်သမတ်တည်း အသံအမြန်နှုန်း (မြန်လိုက် နှေးလိုက် မဖြစ်စေပါ)'
                : 'အသံအမြန်နှုန်း (Slow / Normal / Fast · 1.0x ~ 2.0x)'}
            </label>
            <span
              data-testid="voice-speed-value"
              className="font-mono-tabular rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-xs font-bold text-blue-300"
            >
              {formatVoiceSpeedLabel(voiceSpeed)}
            </span>
          </div>

          {/* Quick Slow / Normal / Fast Presets */}
          <div
            role="radiogroup"
            aria-label="Slow Normal Fast အသံအမြန်နှုန်း ရွေးချယ်မှု"
            className="grid grid-cols-3 gap-2"
          >
            {VOICE_SPEED_PRESETS.map((preset) => {
              const isSelected =
                voiceSpeed === preset.id ||
                (preset.id === 'normal' && typeof voiceSpeed === 'number' && Math.abs(voiceSpeed - 1.0) < 0.05);
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`voice-speed-${preset.id}`}
                  onClick={() => onChangeVoiceSpeed(preset.id)}
                  className={`rounded-lg border px-2.5 py-2 text-center text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-blue-500 bg-blue-600/25 text-blue-100 blue-glow-ring'
                      : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <div>{preset.labelMy}</div>
                </button>
              );
            })}
          </div>

          <input
            id="voice-speed-slider"
            data-testid="voice-speed-slider"
            type="range"
            min={1.0}
            max={2.0}
            step={0.1}
            value={Math.min(2.0, Math.max(1.0, getVoiceSpeedFactor(voiceSpeed)))}
            onChange={(e) => onChangeVoiceSpeed(Number(e.target.value))}
            className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-blue-500"
          />

          <div
            role="radiogroup"
            aria-label="အသံအမြန်နှုန်း အဆင့်များ"
            className="grid grid-cols-4 sm:grid-cols-7 gap-2 pt-1"
          >
            {VOICE_SPEED_STEPS.map((stepVal) => {
              const currentFactor = getVoiceSpeedFactor(voiceSpeed);
              const isSelected =
                voiceSpeed !== 'slow' &&
                voiceSpeed !== 'fast' &&
                Math.abs(currentFactor - stepVal) < 0.04;
              const label = `${stepVal.toFixed(1)}x`;
              return (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`voice-speed-${stepVal.toFixed(1)}`}
                  onClick={() => onChangeVoiceSpeed(stepVal)}
                  className={`font-mono-tabular rounded-lg border py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-blue-500 bg-blue-600 text-white blue-glow-cta'
                      : 'border-white/10 bg-white/[0.02] text-slate-400 hover:border-white/25 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Audio Crossfade Options */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-2 border-t border-white/10">
          <div>
            <label htmlFor="wizard-music-mood" className="block text-xs font-medium text-slate-300">
              နောက်ခံတီးလုံး (Audio Crossfade)
            </label>
            <select
              id="wizard-music-mood"
              value={musicMood}
              onChange={(e) => onChangeMusicMood(e.target.value as MusicMood)}
              className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090B10] px-3 py-2.5 text-xs sm:text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              <option value="thriller">Thriller (သည်းထိတ်ရင်ဖို)</option>
              <option value="action">Action (အက်ရှင်)</option>
              <option value="emotional">Emotional (ခံစားမှု)</option>
              <option value="none">တီးလုံး မထည့်ပါ</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              role="switch"
              aria-checked={sfxEnabled}
              onClick={() => onToggleSfx(!sfxEnabled)}
              className={`w-full rounded-xl border px-4 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                sfxEnabled
                  ? 'border-blue-500/60 bg-blue-500/15 text-blue-300'
                  : 'border-white/10 bg-[#090B10] text-slate-400'
              }`}
            >
              Transition SFX အသံ: {sfxEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {activeTool === 'hybrid_pro' && (
          <div
            data-testid="hybrid-pro-step2-controls"
            className="rounded-xl border border-blue-500/35 bg-blue-500/8 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-xs sm:text-sm font-semibold text-blue-200">
                  Recap + Dubbing Pro Director Controls
                </span>
                <span className="block text-[11px] text-slate-400">
                  Narrator အသံနှင့် ဇာတ်ကောင် Multi-Voice Dubbing အချိုးအစားကို စိတ်ကြိုက်ချိန်ညှိနိုင်သည်
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={multiVoiceCastEnabled}
                data-testid="hybrid-multivoice-toggle"
                onClick={() => onToggleMultiVoiceCast?.(!multiVoiceCastEnabled)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  multiVoiceCastEnabled
                    ? 'border-blue-500/60 bg-blue-600/25 text-blue-100'
                    : 'border-white/15 bg-white/5 text-slate-400'
                }`}
              >
                Multi-Voice Casting: {multiVoiceCastEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-300">
                ဇာတ်ကြောင်းပြော (Recap) နှင့် စကားပြော (Dubbing) တွဲဖက်မှုပုံစံ
              </span>
              <div
                role="radiogroup"
                aria-label="Hybrid Mix Mode"
                className="grid grid-cols-1 sm:grid-cols-3 gap-2"
              >
                {([
                  {
                    id: 'balanced',
                    title: 'Balanced Pro',
                    desc: 'Recap + Character Dubbing ညီညွတ်မျှတ',
                  },
                  {
                    id: 'story_heavy',
                    title: 'Story Recap ဦးစားပေး',
                    desc: 'ဇာတ်ကြောင်းပြော (70%) + အရေးပါ Dialogue',
                  },
                  {
                    id: 'dialogue_heavy',
                    title: 'Character Dub ဦးစားပေး',
                    desc: 'ဇာတ်ကောင်စကားပြော (65%) + Recap ချိတ်ဆက်',
                  },
                ] as Array<{ id: HybridMixMode; title: string; desc: string }>).map((m) => {
                  const selected = hybridMixMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`hybrid-mix-${m.id}`}
                      onClick={() => onChangeHybridMixMode?.(m.id)}
                      className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-blue-500 bg-blue-600/20 blue-glow-ring'
                          : 'border-white/10 bg-[#090B10]/90 hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-100">{m.title}</div>
                      <div className="mt-0.5 text-[10px] text-slate-400 leading-snug">{m.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </>
    )}

    <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>နောက်သို့</span>
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={!canProceedVoice}
        title={!canProceedVoice ? 'AI အသံကို ရွေးချယ်ပါ' : undefined}
        className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white blue-glow-cta hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        <span>ရှေ့ဆက်မည်</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  </section>
  );
};

/* ---------- Step 3: Live Video Preview + Drag Subtitle + Custom Logo ---------- */
interface Step3Props {
  sessionId: string;
  sessionToken?: string;
  activeTool: StudioTool;
  ttsEngine?: TtsEngineId;
  edgeVoiceId?: EdgeVoiceId;
  voiceGender?: VoiceGender | null;
  voiceStyle?: MyanmarVoiceId;
  videoUrl: string | null;
  videoTitle: string;
  videoWidth?: number;
  videoHeight?: number;
  durationSeconds: number;
  step3Loading?: boolean;
  step3StatusMy?: string;
  step3Error?: string | null;
  sceneProvider?: SceneAnalysisProvider | null;
  sceneFallbackUsed?: boolean;
  onRetryStep3Analysis?: () => void;
  scenes?: SceneSummary[];
  storyAnalysisMy?: string;
  characterRegistry?: CharacterRegistryEntry[];
  recapSceneMappings?: RecapSceneMapping[];
  recapQualityValidation?: RecapQualityValidation | null;
  onRepairRecapBeat?: (beatId?: string, issueSummary?: string) => void;
  repairingRecapBeatId?: string | null;
  hybridBeats?: HybridProBeat[];
  onUpdateHybridBeat?: (beatId: string, patch: Partial<HybridProBeat>) => void;
  onRepairHybridBeat?: (beatId: string, instruction?: string) => void;
  repairingHybridBeatId?: string | null;
  multiVoiceCastEnabled?: boolean;
  hybridMixMode?: HybridMixMode;
  scriptMy?: string;
  onChangeScriptMy?: (val: string) => void;
  timelineSegments?: VideoTimelineSegment[];
  onUpdateTimelineSegment?: (
    id: string,
    patch: { myanmarText?: string; emoji?: string; voiceGender?: VoiceGender }
  ) => void;
  onRegenerateDubbingSegment?: (segmentId: string) => void;
  regeneratingDubSegId?: string | null;
  preserveBackgroundAudio?: boolean;
  onTogglePreserveBackgroundAudio?: (v: boolean) => void;
  captions: CaptionSegment[];
  captionsEnabled?: boolean;
  onToggleCaptions?: (v: boolean) => void;
  onUpdateCaption: (id: string, field: 'text' | 'emoji' | 'start' | 'end', val: string | number) => void;
  onAddCaption?: (afterId?: string) => void;
  onDeleteCaption?: (id: string) => void;
  onRegenerateSingleCaption?: (id: string) => Promise<void>;
  regeneratingCaptionId?: string | null;
  onNormalizeLongCaptions?: () => void;
  onSaveSubtitles?: () => Promise<void>;
  subtitlesSaving?: boolean;
  srtExportUrl?: string | null;
  assExportUrl?: string | null;
  vttExportUrl?: string | null;
  ttsGenerating?: boolean;
  onGenerateAudioPreview?: () => void;
  captionStyle: CaptionAnimationStyle;
  onChangeCaptionStyle: (s: CaptionAnimationStyle) => void;
  captionDecoration: CaptionDecorationConfig;
  onChangeCaptionDecoration: (next: CaptionDecorationConfig) => void;
  subPos: OverlayPosition;
  onChangeSubPos: (p: OverlayPosition) => void;
  logoUrl: string | null;
  logoEnabled: boolean;
  onToggleLogo: (v: boolean) => void;
  logoScale: number;
  onChangeLogoScale: (v: number) => void;
  logoPos: OverlayPosition;
  onChangeLogoPos: (p: OverlayPosition) => void;
  onUploadLogo: (f: File) => void;
  autoBlurConfig: AutoBlurConfig;
  onChangeAutoBlurConfig: (next: AutoBlurConfig) => void;
  autoBlurRegions: AutoBlurRegion[];
  onChangeAutoBlurRegions?: (regions: AutoBlurRegion[]) => void;
  silenceCutPlan?: SilenceCutPlan | null;
  silenceDetectLoading?: boolean;
  silenceHasAudio?: boolean;
  ttsAudioUrl: string | null;
  thumbnailTitle: string;
  onThumbnailCanvasReady: (b: Blob | null) => void;
  onLoadSample: () => void;
  sourceLoading: boolean;
  audioTrackMix?: AudioTrackMixState;
  onChangeAudioTrackMix?: (next: AudioTrackMixState) => void;
  onUpdateRecapMappingText?: (beatId: string, text: string, startTime?: number, endTime?: number) => void;
  onBack: () => void;
  onNext: () => void;
}

const CAPTION_TEXT_SWATCHES = ['#FFFFFF', '#FACC15', '#38BDF8', '#FB923C', '#4ADE80'];
const CAPTION_BORDER_SWATCHES = ['#090B10', '#000000', '#1D4ED8', '#EF4444'];

export const WizardStep3PreviewCustomize: React.FC<Step3Props> = ({
  sessionId,
  sessionToken = '',
  activeTool,
  ttsEngine = DEFAULT_TTS_ENGINE,
  edgeVoiceId = DEFAULT_EDGE_VOICE_ID,
  voiceGender = 'female',
  voiceStyle = 'street_bro',
  videoUrl,
  videoTitle,
  videoWidth = 1280,
  videoHeight = 720,
  durationSeconds,
  step3Loading = false,
  step3StatusMy = '',
  step3Error = null,
  sceneProvider = null,
  sceneFallbackUsed = false,
  onRetryStep3Analysis,
  scenes = [],
  storyAnalysisMy = '',
  characterRegistry = [],
  recapSceneMappings = [],
  recapQualityValidation = null,
  onRepairRecapBeat,
  repairingRecapBeatId = null,
  hybridBeats = [],
  onUpdateHybridBeat,
  onRepairHybridBeat,
  repairingHybridBeatId = null,
  multiVoiceCastEnabled = true,
  hybridMixMode = 'balanced',
  scriptMy = '',
  onChangeScriptMy,
  timelineSegments = [],
  onUpdateTimelineSegment,
  onRegenerateDubbingSegment,
  regeneratingDubSegId = null,
  preserveBackgroundAudio = true,
  onTogglePreserveBackgroundAudio,
  captions,
  captionsEnabled = true,
  onToggleCaptions,
  onUpdateCaption,
  onAddCaption,
  onDeleteCaption,
  onRegenerateSingleCaption,
  regeneratingCaptionId = null,
  onNormalizeLongCaptions,
  onSaveSubtitles,
  subtitlesSaving = false,
  srtExportUrl = null,
  assExportUrl = null,
  vttExportUrl = null,
  ttsGenerating = false,
  onGenerateAudioPreview,
  captionStyle,
  onChangeCaptionStyle,
  captionDecoration,
  onChangeCaptionDecoration,
  subPos,
  onChangeSubPos,
  logoUrl,
  logoEnabled,
  onToggleLogo,
  logoScale,
  onChangeLogoScale,
  logoPos,
  onChangeLogoPos,
  onUploadLogo,
  autoBlurConfig,
  onChangeAutoBlurConfig,
  autoBlurRegions,
  onChangeAutoBlurRegions,
  silenceCutPlan = null,
  silenceDetectLoading = false,
  silenceHasAudio = true,
  ttsAudioUrl,
  thumbnailTitle,
  onThumbnailCanvasReady,
  onLoadSample,
  sourceLoading,
  audioTrackMix = DEFAULT_AUDIO_TRACK_MIX,
  onChangeAudioTrackMix,
  onUpdateRecapMappingText,
  onBack,
  onNext,
}) => {
  const [selectedBlurRegionId, setSelectedBlurRegionId] = React.useState<string | null>(null);
  const [blurDrawMode, setBlurDrawMode] = React.useState<boolean>(false);
  const [stageTime, setStageTime] = React.useState<number>(0);
  const [externalSeekTarget, setExternalSeekTarget] = React.useState<{ time: number; seq: number } | null>(null);
  const seekSeqRef = React.useRef<number>(0);

  const activeTimelineRole = React.useMemo<'narrator' | 'character' | null>(() => {
    if (activeTool === 'hybrid_pro' && hybridBeats.length > 0) {
      const hit = hybridBeats.find((b) => stageTime >= b.start && stageTime <= b.end);
      return hit?.role === 'dialogue' ? 'character' : 'narrator';
    }
    if (activeTool === 'dubbing') return 'character';
    if (activeTool === 'recap') return 'narrator';
    return null;
  }, [activeTool, hybridBeats, stageTime]);

  const stParam = sessionToken ? `&st=${encodeURIComponent(sessionToken)}` : '';
  const resolvedSrtUrl = srtExportUrl || `/api/session/${sessionId}/export-subtitles?format=srt${stParam}`;
  const resolvedAssUrl = assExportUrl || `/api/session/${sessionId}/export-subtitles?format=ass${stParam}`;
  const resolvedVttUrl = vttExportUrl || `/api/session/${sessionId}/export-subtitles?format=vtt${stParam}`;
  const patchDeco = (patch: Partial<CaptionDecorationConfig>) => {
    onChangeCaptionDecoration({ ...captionDecoration, ...patch });
  };
  const patchAutoBlur = (patch: Partial<AutoBlurConfig>) => {
    if (patch.enabled === false) {
      setBlurDrawMode(false);
    }
    onChangeAutoBlurConfig({ ...autoBlurConfig, ...patch });
  };
  const updateManualBlurRegion = (id: string, patch: Partial<AutoBlurRegion>) => {
    if (!onChangeAutoBlurRegions) return;
    onChangeAutoBlurRegions(
      sanitizeAutoBlurRegions(
        autoBlurRegions.map((r) => (r.id === id ? { ...r, ...patch } : r))
      )
    );
  };

  return (
    <section className="space-y-5">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Live Video Preview + Audio Timeline Editor (Top on mobile, Sticky Right on desktop) */}
        <div className="order-first lg:order-last lg:col-span-7 space-y-5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto lg:pr-1">
          <VideoStage
            videoUrl={videoUrl}
            videoTitle={videoTitle}
            videoWidth={videoWidth}
            videoHeight={videoHeight}
            durationSeconds={durationSeconds}
            captions={captions}
            captionsEnabled={captionsEnabled}
            onUpdateCaption={onUpdateCaption}
            onNormalizeLongCaptions={onNormalizeLongCaptions}
            captionStyle={captionStyle}
            captionDecoration={captionDecoration}
            subPos={subPos}
            onChangeSubPos={onChangeSubPos}
            logoUrl={logoUrl}
            logoEnabled={logoEnabled}
            logoScale={logoScale}
            logoPos={logoPos}
            onChangeLogoPos={onChangeLogoPos}
            ttsAudioUrl={ttsAudioUrl}
            thumbnailTitle={thumbnailTitle}
            onThumbnailCanvasReady={onThumbnailCanvasReady}
            onLoadSample={onLoadSample}
            sampleLoading={sourceLoading}
            showThumbnailCard={false}
            autoBlurConfig={autoBlurConfig}
            autoBlurRegions={autoBlurRegions}
            onChangeAutoBlurRegions={onChangeAutoBlurRegions}
            selectedBlurRegionId={selectedBlurRegionId}
            onSelectBlurRegion={setSelectedBlurRegionId}
            blurDrawMode={blurDrawMode}
            onExitBlurDrawMode={() => setBlurDrawMode(false)}
            autoSilenceCutEnabled={true}
            silenceCutPlan={silenceCutPlan}
            externalSeekTarget={externalSeekTarget}
            onTimeUpdateSeconds={setStageTime}
            audioTrackMix={audioTrackMix}
            activeTimelineRole={activeTimelineRole}
          />

          <AudioTimelineEditor
            activeTool={activeTool}
            durationSeconds={durationSeconds}
            currentTime={stageTime}
            onSeek={(t) => {
              seekSeqRef.current += 1;
              setStageTime(t);
              setExternalSeekTarget({ time: t, seq: seekSeqRef.current });
            }}
            audioTrackMix={audioTrackMix}
            onChangeAudioTrackMix={(next) => onChangeAudioTrackMix?.(next)}
            hybridBeats={hybridBeats}
            onUpdateHybridBeat={onUpdateHybridBeat}
            onRepairHybridBeat={onRepairHybridBeat ? (id) => onRepairHybridBeat(id) : undefined}
            repairingHybridBeatId={repairingHybridBeatId}
            recapSceneMappings={recapSceneMappings}
            onUpdateRecapMappingText={onUpdateRecapMappingText}
            onRepairRecapBeat={onRepairRecapBeat}
            repairingRecapBeatId={repairingRecapBeatId}
            timelineSegments={timelineSegments}
            onUpdateDubbingSegment={onUpdateTimelineSegment}
            onRegenerateDubbingSegment={onRegenerateDubbingSegment}
            regeneratingDubSegId={regeneratingDubSegId}
            captions={captions}
            onUpdateCaption={onUpdateCaption}
            silenceCutPlan={silenceCutPlan}
          />
        </div>

        {/* Caption & Logo Controls */}
        <div className="lg:col-span-5 glass-panel rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-blue-400">အဆင့် ၃ / ၆</span>
              <h1 className="mt-1 font-display text-lg sm:text-xl font-bold text-slate-100">
                {activeTool === 'recap'
                  ? 'ဇာတ်လမ်းစစ်ဆေးချက်၊ Recap Script နှင့် စာတန်း'
                  : activeTool === 'dubbing'
                    ? 'Dubbing စကားပြော၊ အသံရွေးချယ်မှုနှင့် စာတန်း'
                    : activeTool === 'hybrid_pro'
                      ? 'Pro Director: Recap + Multi-Voice Dubbing နှင့် စာတန်း'
                      : 'ဘာသာပြန်စာတန်း ပြင်ဆင်မှုနှင့် SRT/ASS Export'}
              </h1>
              <p className="mt-0.5 text-xs text-slate-400">
                ဗီဒီယိုပေါ်ရှိ စာတန်းကို ဆွဲရွှေ့နိုင်ပြီး နှစ်ချက်နှိပ် (Double-click) ၍ စာသားတိုက်ရိုက်ပြင်နိုင်သည်
              </p>
            </div>
            {videoUrl && onRetryStep3Analysis && (
              <button
                type="button"
                data-testid="reanalyze-step3-btn"
                disabled={step3Loading}
                onClick={onRetryStep3Analysis}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-45 transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className={`h-3 w-3 ${step3Loading ? 'animate-spin' : ''}`} />
                <span>ပြန်လည်စစ်ဆေး</span>
              </button>
            )}
          </div>

          {/* Real Step 3 Active AI Provider & Processing Status / Error Box */}
          {(step3Loading || step3Error || ((activeTool === 'recap' || activeTool === 'hybrid_pro') && (step3StatusMy || sceneProvider))) && (
            <div
              data-testid="step3-analysis-status"
              className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                step3Error
                  ? 'border-red-500/40 bg-red-500/10 text-red-200'
                  : sceneProvider === 'groq' || sceneFallbackUsed
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                    : 'border-blue-500/35 bg-blue-500/10 text-blue-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {step3Loading && (
                    <Loader2
                      className={`h-4 w-4 animate-spin shrink-0 ${
                        sceneProvider === 'groq' || sceneFallbackUsed ? 'text-amber-300' : 'text-blue-400'
                      }`}
                    />
                  )}
                  <span className="font-medium leading-relaxed" data-testid="step3-provider-status-text">
                    {step3Error || step3StatusMy || 'Gemini API အသုံးပြုနေသည်'}
                  </span>
                </div>
                {sceneProvider && (
                  <span
                    data-testid="step3-active-provider-tag"
                    className={`font-mono-tabular rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      sceneProvider === 'groq'
                        ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                        : 'border-blue-400/40 bg-blue-500/15 text-blue-200'
                    }`}
                  >
                    {sceneProvider === 'groq' ? 'Groq AI Fallback' : 'Gemini API'}
                  </span>
                )}
              </div>
              {step3Error && onRetryStep3Analysis && (
                <button
                  type="button"
                  data-testid="resume-step3-analysis-btn"
                  onClick={onRetryStep3Analysis}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-[11px] font-semibold text-red-100 hover:bg-red-500/30 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{scenes.length > 0 ? 'ပြီးစီးပြီးသားနေရာမှ ဆက်လက်စစ်ဆေးမည်' : 'ထပ်မံစစ်ဆေးမည်'}</span>
                </button>
              )}
            </div>
          )}

          {/* Mode-Specific Interactive Section */}
          {activeTool === 'recap' && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#090B10]/80 p-3.5" data-testid="recap-editor-panel">
              {scenes.length > 0 && (
                <div className="space-y-2" data-testid="recap-scene-analysis">
                  <span className="block text-xs font-semibold text-blue-300">
                    ထုတ်ယူထားသော Scene ဖရိန်များ ({scenes.length} ခု · AI Voice-Synced)
                  </span>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {scenes.map((sc) => (
                      <div
                        key={sc.index}
                        className="w-32 shrink-0 rounded-lg border border-white/10 bg-black/50 p-1.5 space-y-1"
                      >
                        <img
                          src={sc.imageUrl}
                          alt={`Scene ${sc.index + 1}`}
                          className="h-16 w-full rounded object-cover"
                        />
                        <div className="flex items-center justify-between gap-1 font-mono-tabular text-[10px] text-blue-300">
                          <span>
                            {typeof sc.startTime === 'number' && typeof sc.endTime === 'number'
                              ? `${sc.startTime.toFixed(1)}–${sc.endTime.toFixed(1)}s`
                              : `${sc.timestamp.toFixed(1)}s`}
                          </span>
                          {sc.sceneId && <span className="text-slate-400">{sc.sceneId}</span>}
                        </div>
                        {Array.isArray(sc.characters) && sc.characters.length > 0 && (
                          <div
                            title={sc.characters.join(', ')}
                            className="line-clamp-2 text-[9px] text-emerald-300 leading-tight"
                          >
                            {sc.characters.join(', ')}
                          </div>
                        )}
                        {sc.onScreenText && (
                          <div
                            title={sc.onScreenText}
                            className="line-clamp-2 rounded bg-amber-500/10 px-1 py-0.5 text-[9px] text-amber-200 leading-tight"
                          >
                            “{sc.onScreenText}”
                          </div>
                        )}
                        <div className="line-clamp-2 text-[10px] text-slate-300">{sc.descriptionMy}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {characterRegistry.length > 0 && (
                <div
                  data-testid="recap-character-registry"
                  className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-[11px] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-300">
                      ဇာတ်ကောင်အမည်စာရင်း ({characterRegistry.length} ဦး)
                    </span>
                    <span className="text-[10px] text-slate-400">Character Registry</span>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {characterRegistry.map((char) => {
                      const detailParts = [
                        char.verifiedOccupationOrTitle,
                        char.verifiedRelationship,
                        char.visualDescription,
                      ].filter(Boolean);
                      const hasDistinctOriginal =
                        char.verifiedOriginalName &&
                        char.verifiedOriginalName.toLowerCase() !== char.burmeseName.toLowerCase();
                      return (
                        <div
                          key={char.characterId}
                          className="rounded-md border border-white/10 bg-black/40 px-2 py-1.5 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-semibold text-slate-100 truncate">
                              {char.burmeseName}
                              {hasDistinctOriginal ? (
                                <span className="ml-1 font-normal text-slate-400">
                                  ({char.verifiedOriginalName})
                                </span>
                              ) : null}
                            </span>
                            <span className="font-mono-tabular text-[9px] text-emerald-300 shrink-0">
                              {char.firstAppearanceTimestamp.toFixed(1)}s · {char.identificationConfidence}
                            </span>
                          </div>
                          {detailParts.length > 0 && (
                            <p className="text-[10px] text-slate-300 line-clamp-2 leading-snug">
                              {detailParts.join(' · ')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {storyAnalysisMy && (
                <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 p-2.5 text-[11px] text-slate-200 leading-relaxed" data-testid="recap-story-analysis">
                  <span className="block font-semibold text-blue-300 mb-0.5">Story Analysis (မြန်မာ)</span>
                  {storyAnalysisMy}
                </div>
              )}

              {(recapQualityValidation || recapSceneMappings.length > 0) && (
                <div
                  data-testid="recap-sync-quality-card"
                  className="rounded-lg border border-white/10 bg-[#05070B]/90 p-2.5 text-[11px] space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200">
                      Movie Recap Sync &amp; Quality Gate
                    </span>
                    <span className="font-mono-tabular rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      Video Speed: {recapQualityValidation ? `${recapQualityValidation.videoSpeedLocked.toFixed(2)}x Voice-Synced` : 'AI Voice-Synced'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-300 font-mono-tabular">
                    <div>
                      90% Target:{' '}
                      <span className="text-blue-300">
                        {(recapQualityValidation?.targetRecapDuration ?? Number((durationSeconds * 0.9).toFixed(1))).toFixed(1)}s
                      </span>
                    </div>
                    <div>
                      Voice:{' '}
                      <span className="text-slate-100">
                        {recapQualityValidation
                          ? `${recapQualityValidation.actualTtsDuration.toFixed(1)}s (${recapQualityValidation.durationDiffSeconds >= 0 ? '+' : ''}${recapQualityValidation.durationDiffSeconds.toFixed(1)}s)`
                          : 'Pending'}
                      </span>
                    </div>
                    <div>
                      Scene Mapping:{' '}
                      <span className="text-slate-100">
                        {recapSceneMappings.length} ပိုင်း
                        {(() => {
                          const strictCharCount = recapSceneMappings.filter(
                            (m) =>
                              m.sceneMatchMode === 'character_visual_strict' ||
                              m.sceneMatchMode === 'character_partial_strict'
                          ).length;
                          return strictCharCount > 0 ? ` (${strictCharCount} Visual Match)` : '';
                        })()}
                      </span>
                    </div>
                    <div>
                      Ending:{' '}
                      <span className={recapQualityValidation?.fullEndingCovered === false ? 'text-amber-300' : 'text-emerald-300'}>
                        {recapQualityValidation?.fullEndingCovered === false ? 'Check Ending' : 'Full Ending'}
                      </span>
                    </div>
                  </div>
                  {recapQualityValidation && recapQualityValidation.criticalErrors.length > 0 && (
                    <div className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10px] text-red-200">
                      {recapQualityValidation.criticalErrors[0]}
                    </div>
                  )}
                  {recapQualityValidation && recapQualityValidation.warnings.length > 0 && recapQualityValidation.criticalErrors.length === 0 && (
                    <div className="text-[10px] text-amber-300">
                      • {recapQualityValidation.warnings[0]}
                    </div>
                  )}
                  {onRepairRecapBeat &&
                    recapQualityValidation &&
                    (recapQualityValidation.criticalErrors.length > 0 ||
                      recapQualityValidation.warnings.length > 0) && (
                      <button
                        type="button"
                        data-testid="repair-recap-beat-btn"
                        disabled={Boolean(repairingRecapBeatId) || step3Loading}
                        onClick={() =>
                          onRepairRecapBeat(
                            undefined,
                            recapQualityValidation.criticalErrors[0] || recapQualityValidation.warnings[0]
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-45 transition-colors cursor-pointer"
                      >
                        {repairingRecapBeatId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        <span>
                          {repairingRecapBeatId ? 'AI ပြင်ဆင်နေသည်...' : 'ပြဿနာရှိအပိုင်း ၁ ခု AI ပြန်ပြင်မည်'}
                        </span>
                      </button>
                    )}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="recap-script-textarea" className="block text-xs font-semibold text-slate-200">
                  မြန်မာ Movie Recap ဇာတ်ညွှန်း (တည်းဖြတ်နိုင်သည်)
                </label>
                <textarea
                  id="recap-script-textarea"
                  data-testid="recap-script-textarea"
                  rows={4}
                  value={scriptMy}
                  onChange={(e) => onChangeScriptMy?.(e.target.value)}
                  placeholder="ဗီဒီယိုကို စစ်ဆေးပြီး မြန်မာ Recap ဇာတ်ညွှန်း ဤနေရာတွင် ပေါ်လာပါမည်..."
                  className="w-full rounded-xl border border-white/15 bg-[#090B10] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none leading-relaxed"
                />
              </div>

              {onGenerateAudioPreview && (
                <div className="space-y-2">
                  <button
                    type="button"
                    data-testid="generate-recap-tts-btn"
                    disabled={ttsGenerating || step3Loading || !scriptMy.trim()}
                    onClick={onGenerateAudioPreview}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/50 bg-blue-600/20 px-3.5 py-2.5 text-xs font-semibold text-blue-100 hover:bg-blue-600/30 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    {ttsGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
                    <span>{ttsGenerating ? 'မြန်မာအသံ ထုတ်လုပ်နေသည်...' : 'မြန်မာ Recap အသံ ထုတ်လုပ် & နားဆင်ရန်'}</span>
                  </button>
                  {ttsAudioUrl && (
                    <audio
                      key={ttsAudioUrl}
                      controls
                      preload="auto"
                      data-testid="step3-audio-preview"
                      src={ttsAudioUrl}
                      onError={(e) => {
                        e.currentTarget.pause();
                      }}
                      className="w-full h-9"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {activeTool === 'dubbing' && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#090B10]/80 p-3.5" data-testid="dubbing-dialogue-editor">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-300">
                  စကားပြော Dialogue (တစ်သံတည်း Lock)
                </span>
                <span
                  data-testid="dubbing-locked-voice-badge"
                  className="font-mono-tabular text-[11px] text-emerald-300"
                >
                  {ttsEngine === 'edge-tts'
                    ? formatEdgeVoiceLabelMy(edgeVoiceId)
                    : `${getGeminiFreeVoice(voiceStyle).nameMy} (${voiceGender === 'male' ? 'Male' : 'Female'})`}
                  {' · '}
                  {timelineSegments.filter((s) => s.kind === 'speaking').length} ပိုင်း
                </span>
              </div>

              {onTogglePreserveBackgroundAudio && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 text-[11px]">
                  <span className="text-slate-300">
                    မူရင်းနောက်ခံအသံ တိုးတိုးချန်ထားမည် (Ducking)
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={preserveBackgroundAudio}
                    data-testid="dubbing-bg-ducking-toggle"
                    onClick={() => onTogglePreserveBackgroundAudio(!preserveBackgroundAudio)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                      preserveBackgroundAudio
                        ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                        : 'border-white/10 bg-white/5 text-slate-400'
                    }`}
                  >
                    {preserveBackgroundAudio ? 'ON' : 'OFF'}
                  </button>
                </div>
              )}

              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {timelineSegments.map((seg) =>
                  seg.kind === 'silence' ? (
                    <div
                      key={seg.id}
                      data-testid={`dubbing-silence-${seg.id}`}
                      className="flex items-center justify-between rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-1.5 text-[11px] text-slate-400"
                    >
                      <span>✂️ တိတ်ဆိတ်အပိုင်း · အလိုအလျောက် ဖြတ်တောက်မည် (မထည့်သွင်း)</span>
                      <span className="font-mono-tabular line-through opacity-75">{seg.start.toFixed(1)}s–{seg.end.toFixed(1)}s</span>
                    </div>
                  ) : (
                    <div
                      key={seg.id}
                      data-testid={`dubbing-speaking-${seg.id}`}
                      className="space-y-1.5 rounded-xl border border-white/10 bg-[#090B10] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-[11px] text-blue-300">
                          {seg.start.toFixed(1)}s–{seg.end.toFixed(1)}s
                        </span>
                        <div className="flex items-center gap-1.5">
                          {seg.ttsStatus && (
                            <span
                              className={`font-mono-tabular rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                seg.ttsStatus === 'synced'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : seg.ttsStatus === 'failed'
                                    ? 'bg-red-500/15 text-red-300'
                                    : 'bg-blue-500/15 text-blue-300'
                              }`}
                            >
                              {seg.ttsStatus}
                            </span>
                          )}
                          <span className="font-mono-tabular text-[10px] text-slate-400">
                            {ttsEngine === 'edge-tts'
                              ? edgeVoiceId
                              : voiceGender === 'male'
                                ? 'Male'
                                : 'Female'}
                          </span>
                          {onRegenerateDubbingSegment && (
                            <button
                              type="button"
                              data-testid={`dubbing-regen-${seg.id}`}
                              disabled={Boolean(regeneratingDubSegId) || ttsGenerating || !seg.myanmarText.trim()}
                              onClick={() => onRegenerateDubbingSegment(seg.id)}
                              title="ဤအပိုင်း ၁ ခုတည်း အသံပြန်ထုတ်မည်"
                              className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
                            >
                              {regeneratingDubSegId === seg.id ? (
                                <Loader2 className="h-3 w-3 animate-spin text-blue-300" />
                              ) : (
                                <RefreshCw className="h-3 w-3 text-blue-300" />
                              )}
                              <span>Retry</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {seg.text && (
                        <div className="text-[11px] text-slate-400 truncate" title={seg.text}>
                          မူရင်း: {seg.text}
                        </div>
                      )}
                      {seg.ttsErrorMy && (
                        <div className="text-[10px] text-amber-300 leading-snug">
                          • {seg.ttsErrorMy}
                        </div>
                      )}
                      <input
                        type="text"
                        aria-label="မြန်မာ Dubbing စကားပြော"
                        value={seg.myanmarText}
                        onChange={(e) => onUpdateTimelineSegment?.(seg.id, { myanmarText: e.target.value })}
                        className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  )
                )}
              </div>

              {onGenerateAudioPreview && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    data-testid="generate-dubbing-tts-btn"
                    disabled={
                      ttsGenerating ||
                      step3Loading ||
                      timelineSegments.filter((s) => s.kind === 'speaking').length === 0
                    }
                    onClick={onGenerateAudioPreview}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/50 bg-blue-600/20 px-3.5 py-2.5 text-xs font-semibold text-blue-100 hover:bg-blue-600/30 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    {ttsGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
                    <span>{ttsGenerating ? 'Dubbing အသံ ထုတ်လုပ်နေသည်...' : 'မြန်မာ Dubbing အသံ ထုတ်လုပ် & နားဆင်ရန်'}</span>
                  </button>
                  {ttsAudioUrl && (
                    <audio
                      key={ttsAudioUrl}
                      controls
                      preload="auto"
                      data-testid="step3-audio-preview"
                      src={ttsAudioUrl}
                      onError={(e) => {
                        e.currentTarget.pause();
                      }}
                      className="w-full h-9"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {activeTool === 'hybrid_pro' && (
            <div className="space-y-3 rounded-xl border border-blue-500/25 bg-[#090B10]/85 p-3.5" data-testid="hybrid-pro-editor-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-300">
                  Recap + Dubbing Pro Timeline ({hybridBeats.length} Beats)
                </span>
                <span className="font-mono-tabular text-[10px] text-emerald-300">
                  {hybridBeats.filter((b) => b.role === 'narration').length} Recap ·{' '}
                  {hybridBeats.filter((b) => b.role === 'dialogue').length} Multi-Voice Dub ·{' '}
                  {hybridMixMode === 'story_heavy'
                    ? 'Story 70%'
                    : hybridMixMode === 'dialogue_heavy'
                      ? 'Dub 65%'
                      : 'Balanced'}
                </span>
              </div>

              {scenes.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-slate-300">
                    Scene ဖရိန်များနှင့် On-Screen စာသား ({scenes.length} ခု)
                  </span>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {scenes.map((sc) => (
                      <div
                        key={sc.index}
                        className="w-28 shrink-0 rounded-lg border border-white/10 bg-black/50 p-1.5 space-y-1"
                      >
                        <img
                          src={sc.imageUrl}
                          alt={`Scene ${sc.index + 1}`}
                          className="h-14 w-full rounded object-cover"
                        />
                        <div className="font-mono-tabular text-[9px] text-blue-300">
                          {typeof sc.startTime === 'number' && typeof sc.endTime === 'number'
                            ? `${sc.startTime.toFixed(1)}–${sc.endTime.toFixed(1)}s`
                            : `${sc.timestamp.toFixed(1)}s`}
                        </div>
                        {sc.onScreenText && (
                          <div className="line-clamp-2 rounded bg-amber-500/10 px-1 py-0.5 text-[9px] text-amber-200 leading-tight">
                            “{sc.onScreenText}”
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {characterRegistry.length > 0 && (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-[11px] space-y-1">
                  <span className="font-semibold text-emerald-300">
                    Character Registry ({characterRegistry.length} ဦး)
                  </span>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-200">
                    {characterRegistry.map((ch) => (
                      <span key={ch.characterId}>
                        {ch.burmeseName}
                        {ch.verifiedOriginalName && ch.verifiedOriginalName.toLowerCase() !== ch.burmeseName.toLowerCase()
                          ? ` (${ch.verifiedOriginalName})`
                          : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {storyAnalysisMy && (
                <div className="rounded-lg border border-blue-500/20 bg-blue-500/8 p-2.5 text-[11px] text-slate-200 leading-relaxed">
                  <span className="block font-semibold text-blue-300 mb-0.5">Story Overview</span>
                  {storyAnalysisMy}
                </div>
              )}

              {onTogglePreserveBackgroundAudio && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 text-[11px]">
                  <span className="text-slate-300">
                    Dialogue ခန်းများတွင် မူရင်းနောက်ခံအသံ Ducking ချန်ထားမည်
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={preserveBackgroundAudio}
                    data-testid="hybrid-bg-ducking-toggle"
                    onClick={() => onTogglePreserveBackgroundAudio(!preserveBackgroundAudio)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                      preserveBackgroundAudio
                        ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                        : 'border-white/10 bg-white/5 text-slate-400'
                    }`}
                  >
                    {preserveBackgroundAudio ? 'ON' : 'OFF'}
                  </button>
                </div>
              )}

              <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                {hybridBeats.map((beat) => {
                  const isDialogue = beat.role === 'dialogue';
                  const stageLabel = RECAP_STORY_STAGE_LABELS[beat.storyStage]?.my || beat.storyStage;
                  return (
                    <div
                      key={beat.id}
                      data-testid={`hybrid-beat-${beat.id}`}
                      className={`space-y-2 rounded-xl border p-2.5 ${
                        isDialogue
                          ? 'border-blue-500/35 bg-blue-950/20'
                          : 'border-white/10 bg-[#090B10]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 font-mono-tabular text-[10px]">
                          <span className="text-blue-300">
                            {beat.start.toFixed(1)}s–{beat.end.toFixed(1)}s
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">{stageLabel}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`hybrid-role-${beat.id}`}
                            onClick={() =>
                              onUpdateHybridBeat?.(beat.id, {
                                role: isDialogue ? 'narration' : 'dialogue',
                                emoji: isDialogue ? '🎬' : '💬',
                              })
                            }
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                              isDialogue
                                ? 'border-blue-400/50 bg-blue-600/25 text-blue-100'
                                : 'border-white/15 bg-white/5 text-slate-300'
                            }`}
                          >
                            {isDialogue ? '💬 Character Dub' : '🎬 Recap Narrator'}
                          </button>
                          {onRepairHybridBeat && (
                            <button
                              type="button"
                              data-testid={`hybrid-repair-${beat.id}`}
                              disabled={Boolean(repairingHybridBeatId) || step3Loading || ttsGenerating}
                              onClick={() => onRepairHybridBeat(beat.id)}
                              className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
                            >
                              {repairingHybridBeatId === beat.id ? (
                                <Loader2 className="h-3 w-3 animate-spin text-blue-300" />
                              ) : (
                                <Wand2 className="h-3 w-3 text-blue-300" />
                              )}
                              <span>AI ပြင်</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isDialogue && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            aria-label="Character Name"
                            value={beat.characterName || ''}
                            onChange={(e) => onUpdateHybridBeat?.(beat.id, { characterName: e.target.value })}
                            placeholder="ဇာတ်ကောင်အမည်..."
                            className="flex-1 min-w-[120px] rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                          {multiVoiceCastEnabled && (
                            <div className="inline-flex rounded-lg border border-white/10 bg-black/50 p-0.5 text-[10px]">
                              {(['female', 'male'] as const).map((g) => (
                                <button
                                  key={g}
                                  type="button"
                                  data-testid={`hybrid-gender-${beat.id}-${g}`}
                                  onClick={() => onUpdateHybridBeat?.(beat.id, { characterGender: g })}
                                  className={`rounded px-2 py-0.5 font-semibold cursor-pointer ${
                                    beat.characterGender === g
                                      ? 'bg-blue-600 text-white'
                                      : 'text-slate-400 hover:text-slate-100'
                                  }`}
                                >
                                  {g === 'female' ? 'Female Voice' : 'Male Voice'}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {(beat.originalText || beat.onScreenText) && (
                        <div className="text-[10px] text-slate-400 line-clamp-1">
                          {beat.onScreenText ? `📝 "${beat.onScreenText}" · ` : ''}
                          {beat.originalText ? `မူရင်း: ${beat.originalText}` : ''}
                        </div>
                      )}

                      <textarea
                        rows={2}
                        aria-label={`Hybrid Beat ${beat.id} Burmese Text`}
                        value={beat.myanmarText}
                        onChange={(e) => onUpdateHybridBeat?.(beat.id, { myanmarText: e.target.value })}
                        className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none leading-relaxed"
                      />
                    </div>
                  );
                })}
              </div>

              {onGenerateAudioPreview && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    data-testid="generate-hybrid-tts-btn"
                    disabled={ttsGenerating || step3Loading || hybridBeats.length === 0}
                    onClick={onGenerateAudioPreview}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/50 bg-blue-600/20 px-3.5 py-2.5 text-xs font-semibold text-blue-100 hover:bg-blue-600/30 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    {ttsGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    <span>{ttsGenerating ? 'Multi-Voice Pro အသံ ထုတ်လုပ်နေသည်...' : 'Multi-Voice Pro အသံ ထုတ်လုပ် & နားဆင်ရန်'}</span>
                  </button>
                  {ttsAudioUrl && (
                    <audio
                      key={ttsAudioUrl}
                      controls
                      preload="auto"
                      data-testid="step3-audio-preview"
                      src={ttsAudioUrl}
                      onError={(e) => {
                        e.currentTarget.pause();
                      }}
                      className="w-full h-9"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Burn-in Subtitles / Captions Master ON / OFF Switch */}
          <div
            data-testid="captions-toggle-card"
            className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#090B10]/80 p-3.5"
          >
            <div>
              <span className="block text-xs font-semibold text-slate-200">
                ဗီဒီယိုပေါ် စာတန်းထိုးခြင်း (Subtitles / Captions)
              </span>
              <span className="block text-[11px] text-slate-400">
                {captionsEnabled
                  ? 'ဗီဒီယိုပေါ်တွင် မြန်မာစာတန်း ဖော်ပြပြီး Export ထဲသို့ ထည့်သွင်းပေးမည်'
                  : 'စာတန်းထိုးခြင်း ပိတ်ထားပါသည် — ဗီဒီယိုပေါ်တွင် စာတန်းမပါဘဲ Export ထုတ်ပေးမည်'}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={captionsEnabled}
              aria-label="ဗီဒီယိုပေါ် စာတန်းထိုးခြင်း ဖွင့်/ပိတ်"
              data-testid="captions-enabled-toggle"
              onClick={() => onToggleCaptions?.(!captionsEnabled)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                captionsEnabled
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-white/10 bg-white/5 text-slate-400'
              }`}
            >
              {captionsEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {captionsEnabled ? (
            <>
              {/* Dynamic Caption Style */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-300">Dynamic စာတန်း Animation စတိုင်</span>
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/10 bg-[#090B10] p-1">
                  {([
                    { id: 'pop', label: 'Pop' },
                    { id: 'glow', label: 'Glow' },
                    { id: 'slide', label: 'Slide' },
                  ] as const).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onChangeCaptionStyle(st.id)}
                      className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                        captionStyle === st.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

          {/* Caption Decoration & Styling Controls */}
          <div className="space-y-3.5 rounded-xl border border-white/10 bg-[#090B10]/70 p-3.5">
            <span className="block text-xs font-semibold text-blue-300">စာတန်းအလှဆင်ခြင်း (Caption Styling)</span>

            {/* Font Size: Small / Medium / Large presets + Slider */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-300">စာလုံးအရွယ်အစား</span>
                <span className="font-mono-tabular text-[11px] text-blue-300">
                  {Math.round(captionDecoration.fontSizeScale * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-white/10 bg-[#090B10] p-1">
                {([
                  { id: 'small', label: 'သေး (S)' },
                  { id: 'medium', label: 'လတ် (M)' },
                  { id: 'large', label: 'ကြီး (L)' },
                ] as const).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`caption-size-${preset.id}`}
                    onClick={() =>
                      patchDeco({
                        fontSizePreset: preset.id,
                        fontSizeScale: CAPTION_FONT_SIZE_PRESETS[preset.id],
                      })
                    }
                    className={`rounded-md py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      captionDecoration.fontSizePreset === preset.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="range"
                data-testid="caption-font-size-slider"
                aria-label="စာလုံးအရွယ်အစား Slider"
                min={0.7}
                max={1.7}
                step={0.05}
                value={captionDecoration.fontSizeScale}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  const preset = val <= 0.9 ? 'small' : val >= 1.2 ? 'large' : 'medium';
                  patchDeco({ fontSizeScale: val, fontSizePreset: preset });
                }}
                className="w-full accent-blue-500 cursor-pointer"
              />
            </div>

            {/* Text Color Picker */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
              <label htmlFor="caption-text-color-input" className="text-xs text-slate-300 shrink-0">
                စာလုံးအရောင်
              </label>
              <div className="flex items-center gap-1.5">
                {CAPTION_TEXT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`စာလုံးအရောင် ${hex}`}
                    onClick={() => patchDeco({ textColor: hex })}
                    style={{ backgroundColor: hex }}
                    className={`h-5 w-5 rounded-full border transition-transform cursor-pointer ${
                      captionDecoration.textColor.toUpperCase() === hex
                        ? 'border-blue-400 scale-110 ring-2 ring-blue-500/50'
                        : 'border-white/25'
                    }`}
                  />
                ))}
                <input
                  id="caption-text-color-input"
                  data-testid="caption-text-color-picker"
                  type="color"
                  aria-label="စာလုံးအရောင် ရွေးရန်"
                  value={captionDecoration.textColor}
                  onChange={(e) => patchDeco({ textColor: e.target.value.toUpperCase() })}
                  className="h-6 w-8 rounded border border-white/20 bg-transparent cursor-pointer"
                />
              </div>
            </div>

            {/* Border / Outline Toggle, Thickness & Color */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">စာလုံးအနားသတ် (Border / Outline)</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={captionDecoration.borderEnabled}
                  data-testid="caption-border-toggle"
                  onClick={() => patchDeco({ borderEnabled: !captionDecoration.borderEnabled })}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    captionDecoration.borderEnabled
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  {captionDecoration.borderEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {captionDecoration.borderEnabled && (
                <div className="space-y-2 pl-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] text-slate-400 w-20 shrink-0">အထူ (px)</span>
                    <input
                      type="range"
                      data-testid="caption-border-thickness"
                      aria-label="အနားသတ်အထူ"
                      min={1}
                      max={10}
                      step={0.5}
                      value={captionDecoration.borderThickness}
                      onChange={(e) => patchDeco({ borderThickness: Number(e.target.value) })}
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[11px] text-slate-300 w-9 text-right">
                      {captionDecoration.borderThickness}px
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="caption-border-color-input" className="text-[11px] text-slate-400">
                      အနားသတ်အရောင်
                    </label>
                    <div className="flex items-center gap-1.5">
                      {CAPTION_BORDER_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`အနားသတ်အရောင် ${hex}`}
                          onClick={() => patchDeco({ borderColor: hex })}
                          style={{ backgroundColor: hex }}
                          className={`h-5 w-5 rounded-full border cursor-pointer ${
                            captionDecoration.borderColor.toUpperCase() === hex
                              ? 'border-blue-400 ring-2 ring-blue-500/50'
                              : 'border-white/25'
                          }`}
                        />
                      ))}
                      <input
                        id="caption-border-color-input"
                        data-testid="caption-border-color-picker"
                        type="color"
                        aria-label="အနားသတ်အရောင် ရွေးရန်"
                        value={captionDecoration.borderColor}
                        onChange={(e) => patchDeco({ borderColor: e.target.value.toUpperCase() })}
                        className="h-6 w-8 rounded border border-white/20 bg-transparent cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Blur Mask / Semi-Transparent Background */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">နောက်ခံ Blur Mask</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={captionDecoration.blurBgEnabled}
                  data-testid="caption-blur-toggle"
                  onClick={() => patchDeco({ blurBgEnabled: !captionDecoration.blurBgEnabled })}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    captionDecoration.blurBgEnabled
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  {captionDecoration.blurBgEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {captionDecoration.blurBgEnabled && (
                <div className="space-y-2 pl-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] text-slate-400 w-20 shrink-0">Blur ပြင်းအား</span>
                    <input
                      type="range"
                      data-testid="caption-blur-intensity"
                      aria-label="နောက်ခံ Blur ပြင်းအား"
                      min={0}
                      max={24}
                      step={1}
                      value={captionDecoration.blurIntensity}
                      onChange={(e) => patchDeco({ blurIntensity: Number(e.target.value) })}
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[11px] text-slate-300 w-9 text-right">
                      {captionDecoration.blurIntensity}px
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] text-slate-400 w-20 shrink-0">အကြည်နှုန်း</span>
                    <input
                      type="range"
                      data-testid="caption-bg-opacity"
                      aria-label="နောက်ခံ အကြည်နှုန်း"
                      min={0}
                      max={100}
                      step={2}
                      value={captionDecoration.bgOpacity}
                      onChange={(e) => patchDeco({ bgOpacity: Number(e.target.value) })}
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[11px] text-slate-300 w-9 text-right">
                      {captionDecoration.bgOpacity}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] text-slate-400 w-20 shrink-0">ထောင့်ဝိုင်း</span>
                    <input
                      type="range"
                      data-testid="caption-bg-radius"
                      aria-label="နောက်ခံ ထောင့်ဝိုင်း"
                      min={0}
                      max={28}
                      step={1}
                      value={captionDecoration.bgCornerRadius}
                      onChange={(e) => patchDeco({ bgCornerRadius: Number(e.target.value) })}
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[11px] text-slate-300 w-9 text-right">
                      {captionDecoration.bgCornerRadius}px
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Editable Subtitles + Save & SRT/ASS/VTT Export */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-xs font-medium text-slate-300">စာတန်း နှင့် Emoji ပြင်ဆင်ရန်</span>
                <span className="block text-[11px] text-slate-400">
                  စာတန်းတစ်ခုလျှင် အများဆုံး ၂ ကြောင်း (72% အကျယ်) · အချိန် (Start/End) နှင့် စာသား တိုက်ရိုက်ပြင်နိုင်သည်
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {onAddCaption && (
                  <button
                    type="button"
                    data-testid="add-subtitle-btn"
                    onClick={() => onAddCaption()}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Plus className="h-3 w-3 text-blue-400" />
                    <span>စာတန်းထည့်</span>
                  </button>
                )}
                {onSaveSubtitles && captions.length > 0 && (
                  <button
                    type="button"
                    data-testid="save-subtitles-btn"
                    disabled={subtitlesSaving}
                    onClick={() => void onSaveSubtitles()}
                    className="rounded-lg border border-blue-500/50 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/25 disabled:opacity-45 cursor-pointer"
                  >
                    {subtitlesSaving ? 'သိမ်းနေသည်...' : 'စာတန်းသိမ်းမည်'}
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-56 space-y-2 overflow-y-auto pr-1" data-testid="caption-editor-list">
              {captions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-[#090B10]/60 p-3 text-center text-[11px] text-slate-400">
                  {step3Loading
                    ? 'ဗီဒီယိုစကားသံနှင့် စာတန်းများ ထုတ်ယူနေပါသည်...'
                    : 'စာတန်းအချက်အလက် မရှိသေးပါ — “+ စာတန်းထည့်” ကို နှိပ်၍ ထည့်သွင်းနိုင်ပါသည်'}
                </div>
              ) : (
                captions.map((cap) => (
                  <div
                    key={cap.id}
                    data-testid={`caption-row-${cap.id}`}
                    className="space-y-1.5 rounded-xl border border-white/10 bg-[#090B10]/80 p-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 font-mono-tabular text-[10px] text-slate-300">
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          aria-label="စာတန်း စတင်ချိန် (စက္ကန့်)"
                          data-testid={`caption-start-${cap.id}`}
                          value={Number(cap.start.toFixed(1))}
                          onChange={(e) => onUpdateCaption(cap.id, 'start', Number(e.target.value))}
                          className="w-14 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-[10px] text-blue-300 focus:border-blue-500 focus:outline-none"
                        />
                        <span className="text-slate-500">–</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.2}
                          aria-label="စာတန်း ပြီးဆုံးချိန် (စက္ကန့်)"
                          data-testid={`caption-end-${cap.id}`}
                          value={Number(cap.end.toFixed(1))}
                          onChange={(e) => onUpdateCaption(cap.id, 'end', Number(e.target.value))}
                          className="w-14 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-[10px] text-blue-300 focus:border-blue-500 focus:outline-none"
                        />
                        <span className="text-slate-500">s</span>
                      </div>

                      <div className="flex items-center gap-1">
                        {onRegenerateSingleCaption && (
                          <button
                            type="button"
                            data-testid={`regen-caption-${cap.id}`}
                            disabled={Boolean(regeneratingCaptionId)}
                            onClick={() => void onRegenerateSingleCaption(cap.id)}
                            title="AI ဖြင့် ဤစာတန်း ၁ ကြောင်း ပြန်ရေးမည်"
                            className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
                          >
                            {regeneratingCaptionId === cap.id ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin text-blue-300" />
                            ) : (
                              <RefreshCw className="h-2.5 w-2.5 text-blue-300" />
                            )}
                            <span>AI</span>
                          </button>
                        )}
                        {onDeleteCaption && (
                          <button
                            type="button"
                            data-testid={`delete-caption-${cap.id}`}
                            aria-label="စာတန်းဖျက်ရန်"
                            onClick={() => onDeleteCaption(cap.id)}
                            className="rounded border border-white/10 bg-white/5 p-1 text-slate-400 hover:text-red-300 hover:border-red-500/40 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {cap.originalText && (
                      <div className="text-[10px] text-slate-400 truncate" title={cap.originalText}>
                        မူရင်း: {cap.originalText}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label="စာတန်းစာသား"
                        value={cap.text.replace(/\n+/g, ' ')}
                        onChange={(e) => onUpdateCaption(cap.id, 'text', e.target.value)}
                        onBlur={() => onNormalizeLongCaptions?.()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="flex-1 min-w-0 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        aria-label="Emoji"
                        value={cap.emoji}
                        onChange={(e) => onUpdateCaption(cap.id, 'emoji', e.target.value)}
                        className="w-9 rounded-lg border border-white/10 bg-white/5 px-1 py-1 text-center text-xs focus:outline-none"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

              {captions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1" data-testid="subtitle-export-bar">
                  <a
                    href={resolvedSrtUrl}
                    download="alpharecap_subtitles.srt"
                    data-testid="download-srt-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.SRT ဒေါင်းရန်</span>
                  </a>
                  <a
                    href={resolvedAssUrl}
                    download="alpharecap_subtitles.ass"
                    data-testid="download-ass-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.ASS ဒေါင်းရန်</span>
                  </a>
                  <a
                    href={resolvedVttUrl}
                    download="alpharecap_subtitles.vtt"
                    data-testid="download-vtt-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.VTT ဒေါင်းရန်</span>
                  </a>
                </div>
              )}
            </div>
            </>
          ) : (
            captions.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#090B10]/50 px-3 py-2.5" data-testid="subtitle-export-bar">
                <span className="text-[11px] text-slate-400">
                  စာတန်းဖိုင်သီးသန့် ဒေါင်းလုဒ်ရယူနိုင်သည်:
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={resolvedSrtUrl}
                    download="alpharecap_subtitles.srt"
                    data-testid="download-srt-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.SRT</span>
                  </a>
                  <a
                    href={resolvedAssUrl}
                    download="alpharecap_subtitles.ass"
                    data-testid="download-ass-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.ASS</span>
                  </a>
                  <a
                    href={resolvedVttUrl}
                    download="alpharecap_subtitles.vtt"
                    data-testid="download-vtt-link"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-blue-400" />
                    <span>.VTT</span>
                  </a>
                </div>
              </div>
            )
          )}

          {/* Custom Logo Upload, Toggle & Scale */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <span className="block text-xs font-medium text-slate-300">ကိုယ်ပိုင် Channel Logo</span>
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5 text-blue-400" />
              <span>Logo ပုံတင်မည်</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadLogo(f);
                }}
              />
            </label>

            <button
              type="button"
              role="switch"
              aria-checked={logoEnabled}
              onClick={() => onToggleLogo(!logoEnabled)}
              className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                logoEnabled
                  ? 'border-blue-500/60 bg-blue-500/15 text-blue-300'
                  : 'border-white/10 bg-white/[0.03] text-slate-400'
              }`}
            >
              လိုဂို: {logoEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {logoEnabled && (
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400 shrink-0">Logo အရွယ်အစား</span>
              <input
                type="range"
                aria-label="လိုဂိုအရွယ်အစား"
                min={8}
                max={28}
                value={logoScale}
                onChange={(e) => onChangeLogoScale(Number(e.target.value))}
                className="flex-1 accent-blue-500 cursor-pointer"
              />
              <span className="font-mono-tabular text-xs text-slate-300 w-9 text-right">{logoScale}%</span>
            </div>
          )}
        </div>

        {/* Manual Video Watermark / Hardcoded Text Blur Mask Editor */}
        <div className="border-t border-white/10 pt-4 space-y-3" data-testid="auto-blur-controls">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="block text-xs font-semibold text-slate-200">
                Blur Mask ကိုယ်တိုင်ထည့်သွင်း / ပြင်ဆင်ရန်
              </span>
              <span className="block text-[11px] text-slate-400">
                မူရင်းဗီဒီယိုပေါ်ရှိ စာသား၊ Logo နှင့် Watermark များကို ကိုယ်တိုင် Blur Box ထည့်ပြီး ဆွဲရွှေ့ / အရွယ်အစား ပြင်ဆင်နိုင်သည်
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoBlurConfig.enabled}
              aria-label="Blur Mask ဖွင့်/ပိတ်"
              data-testid="auto-blur-toggle"
              onClick={() => patchAutoBlur({ enabled: !autoBlurConfig.enabled })}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                autoBlurConfig.enabled
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-white/10 bg-white/5 text-slate-400'
              }`}
            >
              {autoBlurConfig.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {autoBlurConfig.enabled && (
            <div className="space-y-3 pt-1">
              {onChangeAutoBlurRegions && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="add-blur-region-btn"
                      disabled={autoBlurRegions.length >= 8}
                      onClick={() => {
                        const created = createManualBlurRegion(autoBlurRegions, 'lower_subtitle');
                        const next = sanitizeAutoBlurRegions([...autoBlurRegions, created]);
                        onChangeAutoBlurRegions(next);
                        setSelectedBlurRegionId(created.id);
                        setBlurDrawMode(false);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-600/20 px-2.5 py-1.5 text-[11px] font-semibold text-blue-200 hover:bg-blue-600/30 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Blur Box ထည့်မည်</span>
                    </button>
                    <button
                      type="button"
                      data-testid="draw-blur-region-btn"
                      disabled={autoBlurRegions.length >= 8}
                      onClick={() => setBlurDrawMode((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                        blurDrawMode
                          ? 'border-emerald-500/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span>{blurDrawMode ? 'ဗီဒီယိုပေါ် ဆွဲနေသည် (ပယ်ဖျက်)' : 'ဗီဒီယိုပေါ် တိုက်ရိုက်ဆွဲမည်'}</span>
                    </button>
                    {autoBlurRegions.length > 0 && (
                      <button
                        type="button"
                        data-testid="clear-blur-regions-btn"
                        onClick={() => {
                          onChangeAutoBlurRegions([]);
                          setSelectedBlurRegionId(null);
                          setBlurDrawMode(false);
                        }}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2 py-1.5 text-[11px] font-medium text-red-300 hover:bg-red-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>အားလုံးဖျက်</span>
                      </button>
                    )}
                  </div>

                  {autoBlurRegions.length === 0 ? (
                    <div
                      data-testid="blur-empty-hint"
                      className="rounded-xl border border-dashed border-white/15 bg-[#090B10]/70 px-3 py-2.5 text-[11px] text-slate-400 leading-relaxed"
                    >
                      Blur Box မထည့်ရသေးပါ — <strong className="text-slate-200">+ Blur Box ထည့်မည်</strong> ကို နှိပ်ပါ (သို့) <strong className="text-slate-200">ဗီဒီယိုပေါ် တိုက်ရိုက်ဆွဲမည်</strong> ဖြင့် ကိုယ်တိုင်ဆွဲထည့်ပါ
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {autoBlurRegions.map((reg, idx) => {
                        const isSelected = selectedBlurRegionId === reg.id;
                        return (
                          <div
                            key={reg.id}
                            data-testid={`blur-region-item-${reg.id}`}
                            onClick={() => setSelectedBlurRegionId(reg.id)}
                            className={`rounded-xl border p-2 transition-colors cursor-pointer space-y-1.5 ${
                              isSelected
                                ? 'border-blue-500/70 bg-blue-500/12'
                                : 'border-white/10 bg-[#090B10]/80 hover:border-white/20'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-200">
                                Blur Box #{idx + 1}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono-tabular text-[10px] text-slate-400">
                                  {reg.widthPct.toFixed(0)}% × {reg.heightPct.toFixed(0)}%
                                </span>
                                <button
                                  type="button"
                                  data-testid={`delete-blur-region-${reg.id}`}
                                  aria-label={`Blur Box #${idx + 1} ဖျက်ရန်`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onChangeAutoBlurRegions(autoBlurRegions.filter((r) => r.id !== reg.id));
                                    if (selectedBlurRegionId === reg.id) {
                                      setSelectedBlurRegionId(null);
                                    }
                                  }}
                                  className="rounded p-1 text-red-400 hover:bg-red-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <div
                              className="grid grid-cols-4 gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {(
                                [
                                  { field: 'xPct', label: 'X%' },
                                  { field: 'yPct', label: 'Y%' },
                                  { field: 'widthPct', label: 'W%' },
                                  { field: 'heightPct', label: 'H%' },
                                ] as const
                              ).map(({ field, label }) => (
                                <label key={field} className="block text-[10px] text-slate-400">
                                  <span className="block mb-0.5">{label}</span>
                                  <input
                                    type="number"
                                    min={field === 'widthPct' || field === 'heightPct' ? 3 : 0}
                                    max={100}
                                    step={1}
                                    aria-label={`Blur Box #${idx + 1} ${label}`}
                                    value={Math.round(reg[field])}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      if (!Number.isFinite(val)) return;
                                      updateManualBlurRegion(reg.id, { [field]: val });
                                    }}
                                    className="w-full rounded border border-white/15 bg-black/50 px-1.5 py-1 font-mono-tabular text-[11px] text-slate-100 focus:border-blue-500 focus:outline-none"
                                  />
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <span className="block text-[11px] text-slate-300">Blur စတိုင် (Style)</span>
                <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-white/10 bg-[#090B10] p-1">
                  {([
                    { id: 'blur', label: 'Blur' },
                    { id: 'pixelate', label: 'Pixelate' },
                    { id: 'solid', label: 'Solid Color' },
                  ] as Array<{ id: AutoBlurStyle; label: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`auto-blur-style-${opt.id}`}
                      onClick={() => patchAutoBlur({ style: opt.id })}
                      className={`rounded-md py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        autoBlurConfig.style === opt.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[11px] text-slate-400 w-20 shrink-0">ပြင်းအား</span>
                <input
                  type="range"
                  data-testid="auto-blur-strength-slider"
                  aria-label="Blur ပြင်းအား"
                  min={10}
                  max={100}
                  step={5}
                  value={autoBlurConfig.strength}
                  onChange={(e) => patchAutoBlur({ strength: Number(e.target.value) })}
                  className="flex-1 accent-blue-500 cursor-pointer"
                />
                <span
                  data-testid="auto-blur-strength-value"
                  className="font-mono-tabular text-[11px] text-blue-300 w-10 text-right"
                >
                  {autoBlurConfig.strength}%
                </span>
              </div>

              {autoBlurConfig.style === 'solid' && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <label htmlFor="auto-blur-solid-color-input" className="text-[11px] text-slate-400">
                    Solid Color အရောင်
                  </label>
                  <div className="flex items-center gap-1.5">
                    {AUTO_BLUR_SOLID_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Mask အရောင် ${hex}`}
                        onClick={() => patchAutoBlur({ solidColor: hex })}
                        style={{ backgroundColor: hex }}
                        className={`h-5 w-5 rounded-full border cursor-pointer ${
                          autoBlurConfig.solidColor.toUpperCase() === hex
                            ? 'border-blue-400 ring-2 ring-blue-500/50'
                            : 'border-white/25'
                        }`}
                      />
                    ))}
                    <input
                      id="auto-blur-solid-color-input"
                      data-testid="auto-blur-solid-color-picker"
                      type="color"
                      aria-label="Solid Color Mask အရောင် ရွေးရန်"
                      value={autoBlurConfig.solidColor}
                      onChange={(e) => patchAutoBlur({ solidColor: e.target.value.toUpperCase() })}
                      className="h-6 w-8 rounded border border-white/20 bg-transparent cursor-pointer"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Automatic Silence / Audio-less Segment Auto-Cut (Dubbing & Captions only; Movie Recap & Hybrid Pro stay scene-synced) */}
        {activeTool !== 'recap' && activeTool !== 'hybrid_pro' && (
          <div className="border-t border-white/10 pt-4 space-y-2.5" data-testid="auto-silence-cut-controls">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="block text-xs font-semibold text-slate-200">
                  အသံမပါသော အပိုင်းများ အလိုအလျောက် ဖြတ်တောက်ခြင်း (Auto Cut Silence)
                </span>
                <span className="block text-[11px] text-slate-400">
                  ဗီဒီယိုထဲရှိ အသံတိတ်နေသော / စကားမပြောသော အပိုင်းများကို ကိုယ်တိုင်လုပ်စရာမလိုဘဲ အလိုအလျောက် ဖြတ်ထုတ်ပေးသည်
                </span>
              </div>
              <span
                data-testid="auto-silence-cut-badge"
                className="rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 shrink-0"
              >
                AUTO
              </span>
            </div>

            <div
              data-testid="silence-cut-summary"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/25 bg-blue-500/8 px-3 py-2 text-[11px]"
            >
              <div className="text-slate-200 leading-relaxed">
                {silenceDetectLoading ? (
                  <span className="inline-flex items-center gap-1.5 text-blue-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>အသံမပါသော အပိုင်းများကို အလိုအလျောက် စစ်ဆေးနေသည်...</span>
                  </span>
                ) : !silenceHasAudio ? (
                  <span className={activeTool === 'dubbing' ? 'text-blue-200' : 'text-amber-300'}>
                    {activeTool === 'dubbing'
                      ? 'Audio Track မပါသော်လည်း Dubbing ထုတ်လုပ်ချိန်တွင် တိတ်ဆိတ်/အသံမပါသော အပိုင်းများကို အလိုအလျောက် ဖြတ်ထုတ်ပေးမည်'
                      : 'ဤဗီဒီယိုတွင် Audio Track မပါဝင်ပါ (ဖြတ်တောက်မှု မပြုလုပ်ပါ)'}
                  </span>
                ) : silenceCutPlan?.didCut ? (
                  <span>
                    အသံမပါသော အပိုင်း{' '}
                    <strong className="text-blue-300">{silenceCutPlan.removedSilences.length} ပိုင်း</strong>{' '}
                    (-{silenceCutPlan.removedDuration.toFixed(1)}s) ကို အလိုအလျောက် ဖြတ်ထုတ်မည် ·{' '}
                    <span className="font-mono-tabular text-slate-300">
                      {silenceCutPlan.originalDuration.toFixed(1)}s → {silenceCutPlan.trimmedDuration.toFixed(1)}s
                    </span>
                  </span>
                ) : silenceCutPlan ? (
                  <span className="text-slate-300">
                    အသံမပါသော အပိုင်း မတွေ့ရှိပါ ({silenceCutPlan.originalDuration.toFixed(1)}s အပြည့်)
                  </span>
                ) : (
                  <span className="text-slate-400">
                    Export ပြုလုပ်ချိန်တွင် အသံမပါသော အပိုင်းများကို အလိုအလျောက် ဖြတ်ထုတ်ပေးမည်
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>နောက်သို့</span>
          </button>
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white blue-glow-cta hover:bg-blue-500 transition-colors cursor-pointer"
          >
            <span>ရှေ့ဆက်မည်</span>
            <ArrowRight className="h-4 w-4" />
          </button>
          </div>
        </div>
      </div>
    </section>
  );
};

/* ---------- Step 4: Export Quality, Content-Driven Thumbnail Setup & Generate CTA ---------- */
interface Step4Props {
  videoUrl: string | null;
  resolution: ExportResolution;
  onChangeResolution: (r: ExportResolution) => void;
  thumbnailTitle: string;
  onChangeThumbnailTitle: (t: string) => void;
  thumbnailAspectRatio: ThumbnailAspectRatio;
  onChangeThumbnailAspectRatio: (r: ThumbnailAspectRatio) => void;
  thumbnailAnalysis: ThumbnailAnalysis | null;
  thumbnailAnalyzing: boolean;
  onAnalyzeThumbnail: () => void;
  onThumbnailCanvasReady: (b: Blob | null) => void;
  credits: number;
  creditCost: number;
  onOpenCredits: () => void;
  onBack: () => void;
  onGenerate: () => void;
}

export const WizardStep4Export: React.FC<Step4Props> = ({
  videoUrl,
  resolution,
  onChangeResolution,
  thumbnailTitle,
  onChangeThumbnailTitle,
  thumbnailAspectRatio,
  onChangeThumbnailAspectRatio,
  thumbnailAnalysis,
  thumbnailAnalyzing,
  onAnalyzeThumbnail,
  onThumbnailCanvasReady,
  credits,
  creditCost,
  onOpenCredits,
  onBack,
  onGenerate,
}) => {
  const titleChars = countCharacters(thumbnailTitle);
  const insufficient = credits < creditCost;

  return (
    <section className="mx-auto max-w-3xl glass-panel rounded-2xl p-5 sm:p-7 space-y-6">
      <div>
        <span className="text-xs font-semibold text-blue-400">အဆင့် ၄ / ၆</span>
        <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-slate-100">
          Export အရည်အသွေးနှင့် ဗီဒီယိုအခြေခံ Thumbnail ပြင်ဆင်ပါ
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-400">
          ဗီဒီယိုအတွင်းရှိ အဓိကအကြောင်းအရာကို စစ်ဆေးပြီး ပလက်ဖောင်းအလိုက် Thumbnail အချိုးအစား ရွေးချယ်ပါ
        </p>
      </div>

      {/* Export Quality Selection */}
      <div className="space-y-2">
        <span className="block text-xs font-medium text-slate-300">ဗီဒီယို အရည်အသွေး (Export Quality)</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            data-testid="resolution-720p"
            onClick={() => onChangeResolution('720p')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              resolution === '720p'
                ? 'border-blue-500/70 bg-blue-600/15 blue-glow-ring'
                : 'border-white/10 bg-[#090B10]/80 hover:border-white/25'
            }`}
          >
            <div className="text-sm font-bold text-slate-100">720p HD</div>
            <div className="mt-1 text-xs text-slate-400">အမြန်ဆုံး ထုတ်လုပ်မှု · ဖိုင်ဆိုဒ်သေးပြီး ပေါ့ပါး</div>
          </button>

          <button
            type="button"
            data-testid="resolution-1080p"
            onClick={() => onChangeResolution('1080p')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              resolution === '1080p'
                ? 'border-blue-500/70 bg-blue-600/15 blue-glow-ring'
                : 'border-white/10 bg-[#090B10]/80 hover:border-white/25'
            }`}
          >
            <div className="text-sm font-bold text-slate-100">1080p Full HD</div>
            <div className="mt-1 text-xs text-slate-400">TikTok, Reels, YouTube Shorts အတွက် ကြည်လင်</div>
          </button>

          <button
            type="button"
            data-testid="resolution-4k"
            onClick={() => onChangeResolution('4k')}
            className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
              resolution === '4k'
                ? 'border-blue-500/70 bg-blue-600/15 blue-glow-ring'
                : 'border-white/10 bg-[#090B10]/80 hover:border-white/25'
            }`}
          >
            <div className="text-sm font-bold text-slate-100">4K Ultra HD</div>
            <div className="mt-1 text-xs text-slate-400">အမြင့်ဆုံး Cinema အရည်အသွေး Export (+4 Credits)</div>
          </button>
        </div>
      </div>

      {/* Platform Aspect Ratio Selector & Video Content Thumbnail Analysis */}
      <div className="space-y-4 rounded-xl border border-white/10 bg-[#090B10]/65 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <span className="block text-xs font-semibold text-slate-200">
              ပလက်ဖောင်းအလိုက် Thumbnail အချိုးအစား (Aspect Ratio)
            </span>
            <p className="mt-0.5 text-[11px] text-slate-400">
              ဗီဒီယိုပုံရိပ်အစစ်မှ အဓိကအရာကို ဗဟိုပြု၍ အလိုအလျောက် ဖြတ်တောက်ပေးမည်
            </p>
          </div>
          <button
            type="button"
            onClick={onAnalyzeThumbnail}
            disabled={!videoUrl || thumbnailAnalyzing}
            data-testid="analyze-thumbnail-btn"
            className="inline-flex items-center gap-2 rounded-xl border border-blue-500/50 bg-blue-500/15 px-3.5 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-500/25 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
          >
            {thumbnailAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{thumbnailAnalyzing ? 'ဗီဒီယိုစစ်ဆေးနေသည်...' : 'ဗီဒီယိုစစ်ဆေးပြီး Thumbnail ဖန်တီးမည်'}</span>
          </button>
        </div>

        <div
          role="radiogroup"
          aria-label="Thumbnail ပလက်ဖောင်းအချိုးအစား"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {PLATFORM_THUMBNAIL_PRESETS.map((preset) => {
            const active = thumbnailAspectRatio === preset.ratio;
            return (
              <button
                key={preset.ratio}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`ratio-btn-${preset.ratio}`}
                onClick={() => onChangeThumbnailAspectRatio(preset.ratio)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                  active
                    ? 'border-blue-500 bg-blue-600/20 text-white blue-glow-ring'
                    : 'border-white/10 bg-[#090B10] text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="text-xs font-bold">{preset.shortLabel}</div>
                <div className="font-mono-tabular text-[11px] text-blue-300 mt-0.5">{preset.ratio}</div>
              </button>
            );
          })}
        </div>

        {/* Live Content-Driven Thumbnail Canvas Preview */}
        <ContentThumbnailPreview
          thumbnailTitle={thumbnailTitle}
          aspectRatio={thumbnailAspectRatio}
          videoUrl={videoUrl}
          analysis={thumbnailAnalysis}
          analyzing={thumbnailAnalyzing}
          onBlobReady={onThumbnailCanvasReady}
        />

        {/* Viral Thumbnail Headline (<25 chars) */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="wizard-thumb-title" className="text-xs font-medium text-slate-300">
              Thumbnail ခေါင်းစဉ် (စာလုံး ၂၅ လုံးအောက်)
            </label>
            <span className="font-mono-tabular text-xs text-blue-400 shrink-0 whitespace-nowrap">
              {titleChars} / 24
            </span>
          </div>
          <input
            id="wizard-thumb-title"
            type="text"
            value={thumbnailTitle}
            onChange={(e) => onChangeThumbnailTitle(truncateThumbnailTitle(e.target.value))}
            placeholder="ဗီဒီယိုအကြောင်းအရာနှင့် ကိုက်ညီသော ခေါင်းစဉ်"
            className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090B10] px-4 py-3 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Required Credits Summary */}
      <div className="rounded-xl border border-white/10 bg-[#090B10]/80 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-slate-400">လိုအပ်သော ခရက်ဒစ် ပမာဏ</div>
          <div className="font-mono-tabular text-2xl font-bold text-blue-400">
            {creditCost} Credits
          </div>
        </div>
        <div className="text-right space-y-1">
          <div className="text-xs text-slate-400">
            လက်ကျန်ခရက်ဒစ်: <span className="font-mono-tabular font-semibold text-slate-100">{credits}</span>
          </div>
          {insufficient ? (
            <button
              type="button"
              onClick={onOpenCredits}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-300 underline cursor-pointer"
            >
              <Coins className="h-3.5 w-3.5" />
              <span>ခရက်ဒစ် မလုံလောက်ပါ — ဝယ်ယူရန်</span>
            </button>
          ) : (
            <div className="text-xs text-slate-400">
              ထုတ်လုပ်ပြီးနောက် ကျန်ရှိမည်: <span className="font-mono-tabular text-slate-200">{credits - creditCost} Credits</span>
            </div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-3 pt-2 border-t border-white/10">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3.5 text-sm font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>နောက်သို့</span>
        </button>

        <button
          type="button"
          onClick={onGenerate}
          className="inline-flex w-full sm:flex-1 items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-6 py-4 text-base font-bold text-white blue-glow-cta hover:bg-blue-500 transition-colors cursor-pointer"
        >
          <Wand2 className="h-5 w-5" />
          <span>ဗီဒီယို စတင်ဖန်တီးမည် ({creditCost} Credits)</span>
        </button>
      </div>
    </section>
  );
};

/* ---------- Step 5: Live Processing Monitor ---------- */
interface Step5Props {
  activeTool: StudioTool;
  progress: PipelineProgress | null;
  telemetry?: LiveJobTelemetry | null;
  resumable?: boolean;
  processingStartedAtMs?: number | null;
  stageTimings?: PipelineStageTiming[];
  durationSeconds?: number;
  resolution?: ExportResolution;
  errorText: string | null;
  onRetry: () => void;
  onResume?: () => void;
  onBackToStep4: () => void;
  onCancelProcessing?: () => void;
}

function getProcessingStages(tool: StudioTool) {
  if (tool === 'recap') {
    return [
      { step: 1, title: 'Groq API ဖြင့် ဗီဒီယိုအကြောင်းအရာ ဖတ်ရှုစစ်ဆေးခြင်း' },
      { step: 2, title: 'ဗီဒီယိုတစ်ခုလုံးအတွက် မြန်မာ Movie Recap ဇာတ်ညွှန်း ရေးသားခြင်း' },
      { step: 3, title: 'မြန်မာ Recap AI အသံအသစ် ထုတ်လုပ်ခြင်း' },
      { step: 4, title: 'AI အသံကြာချိန်အတိုင်း ဗီဒီယိုတစ်ခုလုံး ညှိ၍ စာတန်းနှင့် Thumbnail ထုတ်ခြင်း' },
    ];
  }
  if (tool === 'captions') {
    return [
      { step: 1, title: 'Groq API ဖြင့် မူရင်းစကားပြောအချိန်များ ဖတ်ရှုခြင်း' },
      { step: 2, title: 'မူရင်းအသံအချိန်အတိုင်း Dynamic မြန်မာစာတန်း ဘာသာပြန်ခြင်း' },
      { step: 3, title: 'မူရင်းအသံ (1.0x) ကို မပြောင်းလဲဘဲ ထိန်းသိမ်းထားခြင်း' },
      { step: 4, title: 'စာတန်း၊ လိုဂိုနှင့် Content Thumbnail ထည့်သွင်း ထုတ်လုပ်ခြင်း' },
    ];
  }
  if (tool === 'hybrid_pro') {
    return [
      { step: 1, title: 'Scene Frame များ၊ On-Screen စာသားနှင့် စကားပြောခန်းများကို ခွဲခြမ်းစိတ်ဖြာခြင်း' },
      { step: 2, title: 'Movie Recap + ဇာတ်ကောင် Dialogue Pro ဇာတ်ညွှန်း ရေးသားခြင်း' },
      { step: 3, title: 'Narrator + Male/Female Multi-Voice Dubbing အသံ ထုတ်လုပ်ခြင်း' },
      { step: 4, title: 'အသံ Ducking၊ Scene ကိုက်ညီမှု၊ စာတန်းနှင့် Viral Thumbnail ပေါင်းစည်းခြင်း' },
    ];
  }
  return [
    { step: 1, title: 'Groq ဖြင့် ဗီဒီယိုထဲမှ စကားပြောအပိုင်းနှင့် တိတ်ဆိတ်အပိုင်းများကို တိကျစွာ ခွဲထုတ်ခြင်း' },
    { step: 2, title: 'စကားပြောအပိုင်းများအတွက် တစ်သံတည်း မြန်မာ Dubbing ဇာတ်ညွှန်း ရေးသားခြင်း' },
    { step: 3, title: 'တိတ်ဆိတ်/အသံမပါသော အပိုင်းများ ဖြတ်တောက်ပြီး AI Dubbing အသံ ထုတ်လုပ်ခြင်း' },
    { step: 4, title: 'တိတ်ဆိတ်အပိုင်းများမပါဘဲ စကားပြောအပိုင်းများကို AI အသံနှင့် တိုက်ရိုက်ကိုက်ညီအောင် ပေါင်းစည်းထုတ်လုပ်ခြင်း' },
  ];
}

export const WizardStep5Processing: React.FC<Step5Props> = ({
  activeTool,
  progress,
  telemetry = null,
  resumable = false,
  processingStartedAtMs = null,
  stageTimings = [],
  durationSeconds = 15,
  resolution = '1080p',
  errorText,
  onRetry,
  onResume,
  onBackToStep4,
  onCancelProcessing,
}) => {
  const currentStepNum = progress?.step ?? 1;
  const percent = progress?.percent ?? 12;
  const stages = getProcessingStages(activeTool);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    if (errorText) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [errorText]);

  const monitorStats = computeProcessingMonitorStats({
    startedAtMs: processingStartedAtMs || nowMs,
    nowMs,
    percent,
    durationSeconds,
    activeTool,
    resolution,
  });

  const hasBackendEta =
    typeof telemetry?.estimatedRemainingSeconds === 'number' &&
    Number.isFinite(telemetry.estimatedRemainingSeconds) &&
    telemetry.estimatedRemainingSeconds >= 0 &&
    (telemetry.totalChunks > 0 || telemetry.completedSegments > 0);
  const displayedEtaLabel = hasBackendEta
    ? formatDurationClock(telemetry!.estimatedRemainingSeconds!)
    : monitorStats.etaLabelMy;
  const displayedFinishClock = hasBackendEta
    ? new Date(nowMs + telemetry!.estimatedRemainingSeconds! * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : monitorStats.estimatedFinishTimeStr;

  const providerLabel =
    telemetry?.currentProvider === 'groq'
      ? 'GROQ Whisper'
      : telemetry?.currentProvider === 'gemini'
        ? 'GEMINI AI'
        : telemetry?.currentProvider === 'edge-tts'
          ? 'EDGE TTS'
          : telemetry?.currentProvider === 'ffmpeg'
            ? 'FFMPEG'
            : 'PIPELINE';

  return (
    <section
      data-testid="live-processing-monitor"
      className="mx-auto max-w-2xl glass-panel rounded-2xl p-6 sm:p-8 space-y-6 text-center"
    >
      {!errorText ? (
        <>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-500/40 bg-blue-500/15 blue-glow-ring">
            <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
          </div>

          <div>
            <span className="text-xs font-semibold text-blue-400">အဆင့် ၅ / ၆ · Live Processing Monitor</span>
            <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-slate-100">
              {activeTool === 'recap'
                ? 'သင့် Movie Recap ဗီဒီယိုကို ဖန်တီးနေပါသည်...'
                : activeTool === 'hybrid_pro'
                  ? 'Recap + Multi-Voice Dubbing Pro ဗီဒီယိုကို ဖန်တီးနေပါသည်...'
                  : activeTool === 'captions'
                    ? 'Dynamic မြန်မာစာတန်း ဗီဒီယိုကို ဖန်တီးနေပါသည်...'
                    : 'သင့်မြန်မာ Dubbing ဗီဒီယိုကို ဖန်တီးနေပါသည်...'}
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm text-blue-200" data-testid="monitor-active-stage-label">
              {progress?.labelMy || 'လုပ်ငန်းစဉ် စတင်နေပါသည်...'}
            </p>
          </div>

          {/* Live Telemetry Summary Grid */}
          <div
            data-testid="monitor-eta-grid"
            className="grid grid-cols-3 gap-2.5 rounded-xl border border-white/10 bg-[#090B10] p-3 text-left"
          >
            <div>
              <span className="block text-[11px] text-slate-400">ကြာမြင့်ပြီးချိန်</span>
              <span className="font-mono-tabular text-sm sm:text-base font-bold text-slate-100" data-testid="monitor-elapsed-clock">
                {formatDurationClock(monitorStats.elapsedSeconds)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-400">ခန့်မှန်းကျန်ချိန်</span>
              <span className="font-mono-tabular text-sm sm:text-base font-bold text-blue-300" data-testid="monitor-eta-remaining">
                {displayedEtaLabel}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-400">ပြီးစီးမည့်အချိန်</span>
              <span className="font-mono-tabular text-sm sm:text-base font-bold text-emerald-300" data-testid="monitor-finish-clock">
                ~ {displayedFinishClock}
              </span>
            </div>
          </div>

          {telemetry && (
            <div
              data-testid="monitor-live-telemetry"
              className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-xl border border-blue-500/20 bg-[#0B101B] p-3 text-left text-[11px]"
            >
              <div>
                <span className="block text-slate-400">စာပိုဒ် / Segment</span>
                <span className="font-mono-tabular font-semibold text-slate-100" data-testid="monitor-segments-progress">
                  {telemetry.completedSegments} / {telemetry.totalSegments || telemetry.completedSegments} (ကျန် {telemetry.remainingSegments})
                </span>
              </div>
              <div>
                <span className="block text-slate-400">ဘာသာပြန် Chunk</span>
                <span className="font-mono-tabular font-semibold text-blue-300" data-testid="monitor-translation-percent">
                  {telemetry.completedChunks}/{Math.max(1, telemetry.totalChunks)} · {telemetry.translationPercent}%
                </span>
              </div>
              <div>
                <span className="flex items-center gap-1 text-slate-400">
                  <Activity className="h-3 w-3 text-emerald-400" />
                  <span>API Provider</span>
                </span>
                <span className="font-mono-tabular font-semibold text-emerald-300" data-testid="monitor-provider-latency">
                  {providerLabel}
                  {typeof telemetry.apiResponseTimeMs === 'number' ? ` · ${telemetry.apiResponseTimeMs}ms` : ''}
                </span>
              </div>
              <div>
                <span className="block text-slate-400">ပြန်ကြိုးစားမှု (Retry)</span>
                <span className="font-mono-tabular font-semibold text-amber-300" data-testid="monitor-retry-count">
                  {telemetry.retryCount} ကြိမ်
                  {telemetry.failedChunks > 0 ? ` · Failed ${telemetry.failedChunks}` : ''}
                </span>
              </div>
              <div>
                <span className="block text-slate-400">Queue စောင့်ဆိုင်းချိန်</span>
                <span className="font-mono-tabular font-semibold text-slate-200" data-testid="monitor-queue-wait">
                  {telemetry.queueWaitMs >= 1000
                    ? `${(telemetry.queueWaitMs / 1000).toFixed(1)}s`
                    : `${Math.round(telemetry.queueWaitMs)}ms`}
                </span>
              </div>
              <div>
                <span className="flex items-center gap-1 text-slate-400">
                  <Cpu className="h-3 w-3 text-blue-400" />
                  <span>Server Health</span>
                </span>
                <span className="font-mono-tabular font-semibold text-slate-200" data-testid="monitor-server-health">
                  CPU {telemetry.cpuUsagePct.toFixed(0)}% · {telemetry.memoryUsageMb}MB
                </span>
              </div>
            </div>
          )}

          <div className="space-y-2 text-left">
            <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-400">
              <span>အဆင့် {currentStepNum} / {stages.length}</span>
              <div className="flex items-center gap-2">
                {typeof progress?.speedX === 'number' && progress.speedX > 0 && (
                  <span
                    data-testid="monitor-speed-badge"
                    className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-300"
                  >
                    {progress.speedX.toFixed(1)}x
                  </span>
                )}
                <span className="text-blue-400 font-semibold" data-testid="monitor-percent-value">{percent}%</span>
              </div>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-blue-500 transition-all duration-500"
                style={{ width: `${percent}%` }}
              />
            </div>
            {progress?.detailMy && (
              <p className="text-[11px] text-slate-400 truncate">{progress.detailMy}</p>
            )}
          </div>

          <div className="space-y-2 text-left pt-1">
            {stages.map((st) => {
              const done = currentStepNum > st.step || percent >= 100;
              const active = !done && currentStepNum === st.step;
              const timing = stageTimings.find((t) => t.step === st.step);
              const stageElapsed =
                timing?.startedAtMs && timing?.finishedAtMs
                  ? `${((timing.finishedAtMs - timing.startedAtMs) / 1000).toFixed(1)}s`
                  : active && timing?.startedAtMs
                    ? `${Math.max(0, (nowMs - timing.startedAtMs) / 1000).toFixed(0)}s`
                    : null;

              return (
                <div
                  key={st.step}
                  data-testid={`monitor-stage-${st.step}`}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                    active
                      ? 'border-blue-500/50 bg-blue-500/15 text-blue-100'
                      : done
                        ? 'border-white/10 bg-white/[0.03] text-slate-300'
                        : 'border-white/5 bg-transparent text-slate-500'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : active ? (
                      <Loader2 className="h-4 w-4 animate-spin text-blue-400 shrink-0" />
                    ) : (
                      <Clock className="h-4 w-4 text-slate-600 shrink-0" />
                    )}
                    <span className="truncate">{st.title}</span>
                  </div>
                  <span className="font-mono-tabular text-[11px] shrink-0">
                    {done ? (
                      <span className="text-emerald-300">ပြီးစီး {stageElapsed ? `· ${stageElapsed}` : ''}</span>
                    ) : active ? (
                      <span className="text-blue-300">လုပ်ဆောင်နေ {stageElapsed ? `· ${stageElapsed}` : ''}</span>
                    ) : (
                      <span className="text-slate-500">စောင့်ဆိုင်းနေ</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {onCancelProcessing && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                data-testid="cancel-processing-btn"
                onClick={onCancelProcessing}
                className="inline-flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20 transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                <span>လုပ်ငန်းစဉ် ခေတ္တရပ်မည် (Pause / Cancel)</span>
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-5">
          <div className="text-sm font-medium text-red-200 leading-relaxed" data-testid="monitor-error-text">
            {errorText}
          </div>
          {resumable && telemetry && telemetry.completedChunks > 0 && (
            <div
              data-testid="monitor-checkpoint-info"
              className="mx-auto max-w-md rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200"
            >
              Checkpoint သိမ်းဆည်းပြီး: {telemetry.completedChunks}/{Math.max(1, telemetry.totalChunks)} Chunk (
              {telemetry.completedSegments} ပိုင်း) — ပြီးစီးပြီးအပိုင်းများကို ထပ်မပြန်ဘဲ တိုက်ရိုက်ပြန်ဆက်နိုင်ပါသည်။
            </div>
          )}
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onBackToStep4}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>အဆင့် ၄ သို့ ပြန်သွားမည်</span>
            </button>
            {resumable && onResume && (
              <button
                type="button"
                data-testid="resume-processing-btn"
                onClick={onResume}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 cursor-pointer"
              >
                <Play className="h-4 w-4" />
                <span>Checkpoint မှ ပြန်ဆက်မည်</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white blue-glow-cta hover:bg-blue-500 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              <span>အစမှ ပြန်ကြိုးစားမည်</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

/* ---------- Step 6: Thumbnail Preview, Download Button & Telegram Send ---------- */
interface Step6Props {
  originalVideoUrl?: string | null;
  durationSeconds?: number;
  finalVideoUrl: string | null;
  finalThumbnailUrl: string | null;
  srtExportUrl?: string | null;
  assExportUrl?: string | null;
  vttExportUrl?: string | null;
  thumbnailTitle: string;
  thumbnailAspectRatio: ThumbnailAspectRatio;
  thumbnailAnalysis: ThumbnailAnalysis | null;
  thumbnailUpdating?: boolean;
  onChangeResultThumbnailRatio: (ratio: ThumbnailAspectRatio) => void;
  resolution: ExportResolution;
  syncSummary: SyncSummary | null;
  scriptMy?: string;
  telegramChatId: string;
  onChangeTelegramChatId: (v: string) => void;
  onSendTelegram: () => void;
  telegramSending: boolean;
  onBackToEdit: () => void;
  onStartNew: () => void;
}

export const WizardStep6Result: React.FC<Step6Props> = ({
  originalVideoUrl = null,
  durationSeconds = 12,
  finalVideoUrl,
  finalThumbnailUrl,
  srtExportUrl = null,
  assExportUrl = null,
  vttExportUrl = null,
  thumbnailTitle,
  thumbnailAspectRatio,
  thumbnailAnalysis,
  thumbnailUpdating = false,
  onChangeResultThumbnailRatio,
  resolution,
  syncSummary,
  scriptMy = '',
  telegramChatId,
  onChangeTelegramChatId,
  onSendTelegram,
  telegramSending,
  onBackToEdit,
  onStartNew,
}) => {
  const thumbPreset = getThumbnailPreset(thumbnailAspectRatio);
  const [copiedScript, setCopiedScript] = React.useState(false);
  const [resultCompareMode, setResultCompareMode] = React.useState<BeforeAfterMode>('single');

  return (
    <section className="mx-auto max-w-4xl glass-panel rounded-2xl p-5 sm:p-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-xs font-semibold text-blue-400">အဆင့် ၆ / ၆</span>
          <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-slate-100">
            ဗီဒီယိုနှင့် Viral Thumbnail အဆင်သင့်ဖြစ်ပါပြီ ({resolution.toUpperCase()})
          </h1>
        </div>
        {syncSummary && (
          <span
            data-testid="sync-summary-badge"
            className="font-mono-tabular rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs text-blue-200"
          >
            {syncSummary.tool === 'captions'
              ? `စာတန်းသီးသန့် · မူရင်းအသံ (1.0x) · AI Voice မပါ`
              : syncSummary.tool === 'recap'
                ? `Movie Recap · ${syncSummary.ttsEngine === 'edge-tts' ? `Edge Neural (${syncSummary.voiceId || DEFAULT_EDGE_VOICE_ID}) · ` : syncSummary.voiceGender ? `${formatVoiceGenderLabelMy(syncSummary.voiceGender)} · ` : ''}AI Voice-Synced (${syncSummary.videoPlaybackRate}x) · AI Voice ${syncSummary.aiVoiceDuration}s · ဗီဒီယိုအရှည် (${syncSummary.finalVideoDuration}s)`
                : syncSummary.tool === 'hybrid_pro'
                  ? `Recap + Dubbing Pro · ${syncSummary.hybridNarrationCount ?? 0} Recap + ${syncSummary.hybridDialogueCount ?? 0} Multi-Voice Dub · ${syncSummary.multiVoiceCastEnabled ? 'Multi-Voice ON' : 'Single Voice'} · AI Voice-Synced (${syncSummary.videoPlaybackRate}x) · ဗီဒီယိုအရှည် (${syncSummary.finalVideoDuration}s)`
                  : `မြန်မာအသံသွင်း · ${syncSummary.ttsEngine === 'edge-tts' ? `Edge Neural (${syncSummary.voiceId || DEFAULT_EDGE_VOICE_ID}) · ` : syncSummary.voiceGender ? `${formatVoiceGenderLabelMy(syncSummary.voiceGender)} · ` : ''}စကားပြော ${syncSummary.speakingSegmentCount ?? syncSummary.segmentCount} ပိုင်း · AI Voice-Synced (${syncSummary.videoPlaybackRate}x) · ဗီဒီယိုအရှည် (${syncSummary.finalVideoDuration}s)`}
            {syncSummary.silenceCutRemovedSeconds && syncSummary.silenceCutRemovedSeconds > 0
              ? ` · အသံတိတ် ${syncSummary.silenceCutRemovedCount || ''}ပိုင်း (-${syncSummary.silenceCutRemovedSeconds.toFixed(1)}s) ဖြတ်ပြီး`
              : ''}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Final Video Player + Before / After Preview */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="block text-xs font-medium text-slate-300">အပြီးသတ် ဗီဒီယို အစမ်းကြည့်ရှုရန်</span>
            {originalVideoUrl && finalVideoUrl && (
              <BeforeAfterModeBar
                mode={resultCompareMode}
                onChangeMode={setResultCompareMode}
              />
            )}
          </div>
          {finalVideoUrl && originalVideoUrl && resultCompareMode !== 'single' ? (
            <BeforeAfterVideoCompare
              mode={resultCompareMode}
              originalVideoUrl={originalVideoUrl}
              processedVideoUrl={finalVideoUrl}
              durationSeconds={syncSummary?.finalVideoDuration || durationSeconds}
            />
          ) : (
            finalVideoUrl && (
              <video
                key={finalVideoUrl}
                controls
                preload="auto"
                playsInline
                src={finalVideoUrl}
                onError={(e) => {
                  e.currentTarget.pause();
                }}
                className="aspect-video w-full rounded-xl border border-white/10 bg-black"
              />
            )
          )}
          {finalVideoUrl && (
            <a
              href={finalVideoUrl}
              download={`alpharecap_${resolution}.mp4`}
              data-testid="result-download-mp4"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3.5 text-sm font-bold text-white blue-glow-cta hover:bg-blue-500 transition-colors"
            >
              <Download className="h-4 w-4" />
              <span>ဗီဒီယို ဒေါင်းလုဒ်ဆွဲရန် ({resolution.toUpperCase()})</span>
            </a>
          )}
          {(srtExportUrl || assExportUrl || vttExportUrl) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {srtExportUrl && (
                <a
                  href={srtExportUrl}
                  download="alpharecap_subtitles.srt"
                  data-testid="result-download-srt"
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-blue-400" />
                  <span>စာတန်းဖိုင် (.SRT)</span>
                </a>
              )}
              {assExportUrl && (
                <a
                  href={assExportUrl}
                  download="alpharecap_subtitles.ass"
                  data-testid="result-download-ass"
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-blue-400" />
                  <span>စာတန်းဖိုင် (.ASS)</span>
                </a>
              )}
              {vttExportUrl && (
                <a
                  href={vttExportUrl}
                  download="alpharecap_subtitles.vtt"
                  data-testid="result-download-vtt"
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10 transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-blue-400" />
                  <span>စာတန်းဖိုင် (.VTT)</span>
                </a>
              )}
            </div>
          )}
        </div>

        {/* Content-Driven Thumbnail Preview in Exact Platform Aspect Ratio */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="block text-xs font-medium text-slate-300 truncate">
              Thumbnail ({thumbPreset.platformMy})
            </span>
            <span className="font-mono-tabular text-[11px] text-blue-300 shrink-0">
              {thumbPreset.width} × {thumbPreset.height}
            </span>
          </div>

          {finalThumbnailUrl && (
            <div className="flex items-center justify-center rounded-xl border border-white/10 bg-[#05070B] p-2.5">
              <div
                style={{ aspectRatio: thumbPreset.cssAspectRatio }}
                className={`relative overflow-hidden rounded-lg bg-black ${
                  thumbnailAspectRatio === '9:16'
                    ? 'h-[280px] w-auto'
                    : thumbnailAspectRatio === '1:1'
                      ? 'h-[230px] w-auto'
                      : 'w-full'
                }`}
              >
                <img
                  src={finalThumbnailUrl}
                  alt={thumbnailTitle}
                  className="h-full w-full object-cover"
                />
                {thumbnailUpdating && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#090B10]/70">
                    <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                  </div>
                )}
              </div>
            </div>
          )}

          {thumbnailAnalysis && (
            <div className="rounded-lg border border-blue-500/20 bg-blue-500/8 px-3 py-2 text-[11px] text-slate-300 space-y-0.5">
              <div className="font-semibold text-blue-300">{thumbnailAnalysis.subjectLabelMy}</div>
              <div>{thumbnailAnalysis.subjectSummaryMy}</div>
            </div>
          )}

          {/* Switch Thumbnail Platform Ratio Directly in Result */}
          <div className="grid grid-cols-4 gap-1.5">
            {PLATFORM_THUMBNAIL_PRESETS.map((p) => (
              <button
                key={p.ratio}
                type="button"
                disabled={thumbnailUpdating}
                onClick={() => onChangeResultThumbnailRatio(p.ratio)}
                className={`rounded-lg border py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  thumbnailAspectRatio === p.ratio
                    ? 'border-blue-500 bg-blue-600/25 text-white'
                    : 'border-white/10 bg-[#090B10] text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.ratio}
              </button>
            ))}
          </div>

          {finalThumbnailUrl && (
            <a
              href={finalThumbnailUrl}
              download={`alpharecap_thumb_${thumbnailAspectRatio.replace(':', 'x')}.jpg`}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-white/10 transition-colors"
            >
              <Download className="h-4 w-4 text-blue-400" />
              <span>Thumbnail ပုံ ဒေါင်းရန် ({thumbPreset.ratio})</span>
            </a>
          )}
        </div>
      </div>

      {/* Complete Myanmar Dubbing / Hybrid Pro Script */}
      {(syncSummary?.tool === 'dubbing' || syncSummary?.tool === 'hybrid_pro') && scriptMy.trim().length > 0 && (
        <div
          data-testid="complete-dubbing-script-box"
          className="rounded-xl border border-blue-500/25 bg-[#090B10]/85 p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-blue-300">
              {syncSummary?.tool === 'hybrid_pro'
                ? 'Recap + Multi-Voice Dubbing Pro ဇာတ်ညွှန်းအပြည့်အစုံ'
                : 'မြန်မာ Dubbing ဇာတ်ညွှန်းအပြည့်အစုံ (One-Voice Narration Script)'}
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(scriptMy);
                setCopiedScript(true);
                setTimeout(() => setCopiedScript(false), 1800);
              }}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
            >
              {copiedScript ? 'ကူးယူပြီးပါပြီ' : 'ဇာတ်ညွှန်းကူးမည်'}
            </button>
          </div>
          <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-xs sm:text-sm leading-relaxed text-slate-200">
            {scriptMy}
          </p>
        </div>
      )}

      {/* Telegram Bot Direct Delivery */}
      <div className="rounded-xl border border-white/10 bg-[#090B10]/80 p-4 space-y-3">
        <div className="text-xs sm:text-sm font-semibold text-slate-200">
          Telegram Bot သို့ ဗီဒီယိုနှင့် Thumbnail တိုက်ရိုက်ပေးပို့ရန်
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            aria-label="Telegram Chat ID"
            value={telegramChatId}
            onChange={(e) => onChangeTelegramChatId(e.target.value)}
            placeholder="သင့် Telegram Chat ID ထည့်ပါ (ဥပမာ 123456789)"
            className="flex-1 rounded-xl border border-white/15 bg-[#10141D] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onSendTelegram}
            disabled={telegramSending}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-500/50 bg-blue-500/20 px-5 py-3 text-sm font-semibold text-blue-200 hover:bg-blue-500/30 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Send className="h-4 w-4" />
            <span>{telegramSending ? 'ပေးပို့နေသည်...' : 'Telegram Bot သို့ ပို့မည်'}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
        <button
          type="button"
          onClick={onBackToEdit}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>စာတန်း/လိုဂို ပြန်ပြင်မည်</span>
        </button>
        <button
          type="button"
          onClick={onStartNew}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-100 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <RotateCcw className="h-4 w-4 text-blue-400" />
          <span>ဗီဒီယိုအသစ် ဖန်တီးမည်</span>
        </button>
      </div>
    </section>
  );
};
