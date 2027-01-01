import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { EdgeTTS } from 'node-edge-tts';
import {
  buildRecapSingleBeatRepairPrompt,
} from './src/utils/recapScript';
import {
  checkDubbingSegmentSyllableFit,
} from './src/utils/audioSync';
import {
  parseFfprobeVideoInfo,
  sanitizeFfmpegErrorMessage,
  validateRenderedMediaInfo,
  type ExtendedVideoMetadata,
} from './src/utils/videoMedia';
import {
  CreditLedger,
  isOriginAllowedForCors,
  safeCompareHexOrString,
  safeResolveInsideDir,
  SessionAuthManager,
  SlidingWindowRateLimiter,
  validateChunkUploadParams,
  validateUploadedFileMagicBytes,
} from './src/utils/security';
import {
  assertValidEdgeVoiceId,
  buildAutoBlurFfmpegFilter,
  buildTtsVoicePersonaDirective,
  DEFAULT_AUTO_BLUR_CONFIG,
  DEFAULT_EDGE_VOICE_ID,
  DEFAULT_TTS_ENGINE,
  detectStaticOverlayRegionsFromPpmFrames,
  EDGE_BURMESE_VOICES,
  enforceSingleVoiceForDubbingSegments,
  extractMediaDurationSeconds,
  generateAssSubtitles,
  generateSrtSubtitles,
  generateVttSubtitles,
  getGeminiFreeVoice,
  getVoiceSpeedFactor,
  isAudibleNonSilentStats,
  MAX_UPLOAD_FILE_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  normalizeMyanmarVoiceId,
  normalizeTtsEngineId,
  normalizeVoiceSpeed,
  parseFfmpegVolumeStats,
  parseVoiceSpeedInput,
  prepareBurmeseTtsText,
  resolveCaptionsEnabledFlag,
  resolveEdgeVoiceForGender,
  sanitizeAutoBlurConfig,
  sanitizeAutoBlurRegions,
  sanitizeTtsSpeechText,
  selectGeminiPrebuiltVoiceName,
  shouldBurnSubtitlesInRender,
  splitLongCaptionsToMaxTwoLines,
  splitScriptIntoTimedCaptions,
  splitTextIntoTtsChunks,
  truncateThumbnailTitle,
  validateEdgeTtsInputText,
  validateVideoDuration,
  validateVideoUrl,
  validateVoiceGenderForTool,
  wrapWavHeaderIfNeeded,
  CREDIT_PACKAGES,
} from './src/utils/studioLogic';
import {
  applyMyanmarScriptToTimeline,
  buildAtempoFilterChain,
  buildDubbingSilenceCutPlan,
  buildFullRecapBeats,
  buildOriginalAudioCaptions,
  buildProportionalCaptionsForDuration,
  buildSilenceCutFfmpegFilter,
  buildTimelineFromGroq,
  computeKeepAudioSegmentsFromSilences,
  computeLockedVideoRecapSchedule,
  computeSilenceCutDubbingSchedule,
  computeUniformDubbingSchedule,
  computeVideoSpeedSyncPlan,
  computeVoiceSyncedVideoRecapSchedule,
  DEFAULT_AUTO_SILENCE_CUT_CONFIG,
  getAudioTtsPostFilter,
  normalizeTranscriptSegments,
  parseSilenceDetectOutput,
  protectSpeechIntervalsInKeptSegments,
  remapCaptionsForSilenceCut,
  sanitizeAutoSilenceCutConfig,
  splitAudioBoundariesForSegments,
  type GroqSegmentTimestamp,
  type GroqWordTimestamp,
  type LockedVideoRecapSlot,
  type RecapBeat,
  type SilenceCutDubbingSlot,
} from './src/utils/audioSync';
import {
  computeCandidateFrameTimestamps,
  getThumbnailDimensions,
  normalizeThumbnailAspectRatio,
  sanitizeThumbnailAnalysisResponse,
  type RawVisionThumbnailResponse,
} from './src/utils/thumbnailLogic';
import {
  extractRetryAfterSeconds,
  isModelNotFoundError,
  isQuotaRateLimitError,
  isTransientNetworkError,
  ModelCooldownTracker,
  withTransientRetry,
} from './src/utils/retry';
import {
  assignChronologicalSceneWindows,
  classifySceneProviderError,
  computeRepresentativeFrameTimestamps,
  computeResumeBatchIndex,
  deduplicateExtractedFrames,
  formatSceneProviderStatusMy,
  GROQ_VISION_MAX_IMAGES_PER_REQUEST,
  isGeminiQuotaExhaustedError,
  isProviderAuthError,
  mergeScenesChronologically,
  partitionFramesIntoBatches,
  PROVIDER_STATUS_MY,
  selectGroqVisionModelCandidates,
  type ExtractedFrameMeta,
  type SceneAnalysisCheckpoint,
} from './src/utils/sceneAnalysis';
import {
  auditRecapCharacterConsistency,
  buildCharacterRegistry,
  buildRecapAutoExpansionPrompt,
  buildRecapCharacterConsistencyPrompt,
  buildRecapDurationAdjustmentPrompt,
  buildRecapMixedNarrationPrompt,
  buildRecapSceneMappings,
  distributeEditedScriptAcrossBeats,
  extractVerifiedCharacterClues,
  formatCharacterRegistryPromptBlock,
  hasSubstantiveTranscript,
  normalizeBurmeseText,
  RECAP_STORY_STAGE_LABELS,
  selectRecapBeatsForAutoExpansion,
  validateAndRefineRecapSegments,
  validateRecapQuality,
  type RecapActualDurationAdjustTarget,
  type RecapGeneratedSegment,
  type TimestampedTranscriptItem,
  type VerifiedCharacterProfile,
} from './src/utils/recapScript';
import {
  buildHybridProScriptPrompt,
  buildHybridProSingleBeatRepairPrompt,
  buildHybridProTimelineBeats,
  computeHybridProRenderSchedule,
  normalizeHybridMixMode,
  validateHybridProPlan,
  type HybridProRenderSlot,
} from './src/utils/hybridPro';
import type {
  AutoBlurRegion,
  AutoSilenceCutConfig,
  CaptionSegment,
  CharacterRegistryEntry,
  EdgeVoiceId,
  ExportResolution,
  HybridMixMode,
  HybridProBeat,
  HybridProBeatRole,
  MusicMood,
  MyanmarVoiceId,
  RecapQualityValidation,
  RecapSceneMapping,
  SceneAnalysisProvider,
  SceneCharacterHint,
  SceneSummary,
  SilenceCutPlan,
  StudioTool,
  SyncSummary,
  ThumbnailAspectRatio,
  TtsEngineId,
  VideoTimelineSegment,
  VoiceGender,
  VoiceSpeed,
} from './src/types/studio';
import {
  buildMediaCacheKey,
  computeHashKey,
  getFileSignature,
  isAbortError,
  mergeUploadedChunksFast,
  moveFileSafelyAsync,
  runFfmpegWithProgress,
  StudioPerformanceCache,
  sweepOrphanedTempFiles,
} from './server/services/performanceCache';
import {
  computeAdaptiveConcurrency,
  runWithConcurrency,
} from './src/utils/workflowQueue';
import { DurableJobStore } from './server/services/jobStore';
import {
  runDurableScriptTranslationJob,
  runDurableTranscribeJob,
  type GeminiCallerCandidate,
} from './server/services/longVideoTranslation';
import { classifyApiError, HttpStatusError } from './src/utils/translationEngine';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 3000);
const SESSION_ROOT = path.join(os.tmpdir(), 'alpharecap-sessions');
fs.mkdirSync(SESSION_ROOT, { recursive: true });
const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'alpharecap-uploads');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

const SAMPLE_CACHE_DIR = path.join(os.tmpdir(), 'alpharecap-sample');
fs.mkdirSync(SAMPLE_CACHE_DIR, { recursive: true });
const SAMPLE_VIDEO_PATH = path.join(SAMPLE_CACHE_DIR, 'sample_noir_v3.mp4');

// Track session last-accessed timestamps & active jobs for safe zero-persistence cleanup
const sessionLastActive = new Map<string, number>();
const activeSessionJobs = new Map<string, number>();

// Shared performance cache, durable job store, in-flight coalescing, and cancellable job progress tracker
const perfCache = new StudioPerformanceCache();
const durableJobs = new DurableJobStore(SESSION_ROOT);
const FFMPEG_THREADS = Math.max(2, Math.min(8, os.cpus().length || 2));

function getFfmpegConcurrency(max = 3): number {
  return computeAdaptiveConcurrency({
    cpuCount: os.cpus().length || 2,
    freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
    min: 1,
    max,
    memoryPerWorkerMb: 420,
  });
}

function getApiConcurrency(max = 3): number {
  return computeAdaptiveConcurrency({
    cpuCount: os.cpus().length || 2,
    freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
    min: 1,
    max,
    memoryPerWorkerMb: 192,
  });
}

// Shared security primitives (CORS, HMAC session tokens, sliding-window rate limiter, payment ledger)
const sessionAuth = new SessionAuthManager();
const apiRateLimiter = new SlidingWindowRateLimiter();
const creditLedger = new CreditLedger();

// Shared cooldown tracker so exhausted Free Tier models (429 / 404) are skipped cleanly
const geminiCooldowns = new ModelCooldownTracker();

function cleanSessionId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

function sessionExists(sessionId: string): boolean {
  const safeId = cleanSessionId(sessionId);
  if (!safeId) return false;
  return fs.existsSync(path.join(SESSION_ROOT, safeId));
}

function getSessionDir(sessionId: string): string {
  const safeId = cleanSessionId(sessionId);
  if (!safeId) throw new Error('Invalid session ID');
  const dir = path.join(SESSION_ROOT, safeId);
  fs.mkdirSync(dir, { recursive: true });
  sessionLastActive.set(safeId, Date.now());
  return dir;
}

function signSessionFileUrl(sessionId: string, filenameWithQuery: string): string {
  const safeId = cleanSessionId(sessionId);
  if (!safeId) return filenameWithQuery;
  return sessionAuth.signSessionUrl(safeId, `/api/session/${safeId}/file/${filenameWithQuery}`);
}

function signSubtitleExportUrls(sessionId: string) {
  const safeId = cleanSessionId(sessionId);
  return {
    srtExportUrl: sessionAuth.signSessionUrl(safeId, `/api/session/${safeId}/export-subtitles?format=srt`),
    assExportUrl: sessionAuth.signSessionUrl(safeId, `/api/session/${safeId}/export-subtitles?format=ass`),
    vttExportUrl: sessionAuth.signSessionUrl(safeId, `/api/session/${safeId}/export-subtitles?format=vtt`),
  };
}

function ensureSignedSessionUrl(sessionId: string, rawUrl: string): string {
  const safeId = cleanSessionId(sessionId);
  const str = String(rawUrl || '').trim();
  if (!safeId || !str) return str;
  const prefix = `/api/session/${safeId}/file/`;
  if (!str.startsWith(prefix)) return str;
  const rel = str.slice(prefix.length).replace(/([?&])st=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  return signSessionFileUrl(safeId, rel);
}

function extractRequestSessionToken(req: Request): string {
  const headerToken = req.headers['x-session-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  const queryToken = req.query?.st;
  if (typeof queryToken === 'string' && queryToken.trim()) return queryToken.trim();
  const bodyToken = (req.body as { sessionToken?: unknown } | undefined)?.sessionToken;
  if (typeof bodyToken === 'string' && bodyToken.trim()) return bodyToken.trim();
  return '';
}

function verifySessionRequest(req: Request, res: Response, sessionId: string, allowBrandNew = false): boolean {
  const safeId = cleanSessionId(sessionId);
  if (!safeId) {
    res.status(400).json({ errorMy: 'Session ID မမှန်ကန်ပါ' });
    return false;
  }
  if (allowBrandNew && !sessionExists(safeId)) {
    return true;
  }
  const token = extractRequestSessionToken(req);
  if (!sessionAuth.verifyToken(safeId, token)) {
    res.status(403).json({
      errorMy: 'Session ခွင့်ပြုချက် မမှန်ကန်ပါ — စာမျက်နှာကို Refresh လုပ်ပြီး ဗီဒီယိုပြန်တင်ပါ',
    });
    return false;
  }
  sessionLastActive.set(safeId, Date.now());
  return true;
}

function beginSessionJob(sessionId: string): string {
  const safeId = cleanSessionId(sessionId);
  if (safeId) {
    activeSessionJobs.set(safeId, (activeSessionJobs.get(safeId) || 0) + 1);
    sessionLastActive.set(safeId, Date.now());
  }
  return safeId;
}

function endSessionJob(safeId: string): void {
  if (!safeId) return;
  const remaining = Math.max(0, (activeSessionJobs.get(safeId) || 1) - 1);
  if (remaining === 0) activeSessionJobs.delete(safeId);
  else activeSessionJobs.set(safeId, remaining);
  sessionLastActive.set(safeId, Date.now());
}

async function withSessionJob<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
  const safeId = beginSessionJob(sessionId);
  try {
    return await work();
  } finally {
    endSessionJob(safeId);
  }
}

function checkRouteRateLimit(
  req: Request,
  res: Response,
  bucket: string,
  maxRequests: number,
  windowMs: number
): boolean {
  const ip = req.ip || req.socket?.remoteAddress || 'local';
  const result = apiRateLimiter.check(`${bucket}:${ip}`, maxRequests, windowMs);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      retryAfterSeconds: result.retryAfterSeconds,
      errorMy: `တောင်းဆိုမှု အကြိမ်ရေ များနေပါသည် — ${result.retryAfterSeconds} စက္ကန့်ခန့်စောင့်ပြီး ထပ်မံကြိုးစားပါ`,
    });
    return false;
  }
  return true;
}

function cleanupSessionDir(sessionId: string, skipIfActive = true): boolean {
  const safeId = cleanSessionId(sessionId);
  if (!safeId) return false;
  if (skipIfActive && (activeSessionJobs.get(safeId) || 0) > 0) {
    return false;
  }
  const dir = path.join(SESSION_ROOT, safeId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  perfCache.invalidateSession(dir);
  sessionLastActive.delete(safeId);
  return true;
}

// Sweep stale temporary sessions, orphan multer temp files, finished jobs, & cache every 5 minutes
setInterval(() => {
  const now = Date.now();
  apiRateLimiter.prune(30 * 60 * 1000, now);
  perfCache.jobs.prune(30 * 60 * 1000, now);
  durableJobs.prune(45 * 60 * 1000, 12 * 60 * 60 * 1000, now);
  perfCache.videoProbeCache.prune(now);
  perfCache.audioDurationCache.prune(now);
  perfCache.silenceCache.prune(now);
  perfCache.apiResultCache.prune(now);
  void perfCache.pruneGlobalTtsCache(400, 12 * 60 * 60 * 1000);
  void sweepOrphanedTempFiles(UPLOAD_TMP_DIR, 25 * 60 * 1000);
  for (const [id, lastSeen] of sessionLastActive.entries()) {
    if (
      now - lastSeen > 15 * 60 * 1000 &&
      (activeSessionJobs.get(id) || 0) === 0 &&
      !durableJobs.hasProtectedJobs(id)
    ) {
      cleanupSessionDir(id, true);
    }
  }
}, 5 * 60 * 1000).unref();

function createGeminiClient(apiVersion?: 'v1' | 'v1beta'): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey === 'YOUR_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      timeout: 90000,
      retryOptions: { attempts: 1 },
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGroqApiKey(): string | null {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key || key === 'YOUR_GROQ_API_KEY') return null;
  return key;
}

const groqModelsCache: { fetchedAt: number; ids: string[] } = {
  fetchedAt: 0,
  ids: [],
};

const groqInvalidKeys = new Set<string>();

async function getGroqAvailableModelIds(groqKey: string): Promise<string[]> {
  if (groqInvalidKeys.has(groqKey)) return [];
  const now = Date.now();
  if (groqModelsCache.ids.length > 0 && now - groqModelsCache.fetchedAt < 10 * 60 * 1000) {
    return groqModelsCache.ids;
  }
  try {
    const res = await withTransientRetry(
      () =>
        fetch('https://api.groq.com/openai/v1/models', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${groqKey}`,
          },
        }),
      2,
      400
    );
    if (res.status === 401 || res.status === 403) {
      groqInvalidKeys.add(groqKey);
      return [];
    }
    if (!res.ok) return groqModelsCache.ids;
    const payload = (await res.json()) as { data?: Array<{ id?: string }> };
    const ids = (payload.data || [])
      .map((m) => String(m?.id || '').trim())
      .filter(Boolean);
    if (ids.length > 0) {
      groqModelsCache.ids = ids;
      groqModelsCache.fetchedAt = now;
    }
    return ids;
  } catch {
    return groqModelsCache.ids;
  }
}

async function transcribeAudioBufferWithGemini(
  audioBuf: Buffer,
  chunkDurationSec: number
): Promise<{ text: string; segments: GroqSegmentTimestamp[]; words: GroqWordTimestamp[] }> {
  const aiBeta = createGeminiClient('v1beta');
  const aiV1 = createGeminiClient('v1');
  const candidates: Array<{ client: GoogleGenAI | null; model: string }> = [
    { client: aiBeta, model: 'gemini-4-hydrogen' },
    { client: aiV1, model: 'gemini-4-hydrogen' },
    { client: aiBeta, model: 'gemini-3.1-flash-lite' },
  ];

  const base64Audio = audioBuf.toString('base64');
  const safeMaxDur = Math.max(1, Number.isFinite(chunkDurationSec) ? chunkDurationSec : 12);
  let lastErr: unknown = null;

  for (const cand of candidates) {
    const activeClient = cand.client;
    if (!activeClient) continue;
    try {
      const GEMINI_ASR_TIMEOUT_MS = 25_000;
      const resp = await withTransientRetry(
        () =>
          new Promise<Awaited<ReturnType<typeof activeClient.models.generateContent>>>((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
              if (settled) return;
              settled = true;
              reject(new HttpStatusError(504, `GEMINI_ASR_504: Timed out after ${GEMINI_ASR_TIMEOUT_MS}ms`));
            }, GEMINI_ASR_TIMEOUT_MS);
            activeClient.models
              .generateContent({
                model: cand.model,
                contents: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/mpeg',
                        data: base64Audio,
                      },
                    },
                    {
                      text: `Transcribe ONLY actual spoken dialogue/narration in this ${safeMaxDur.toFixed(1)}s audio clip with accurate timestamps in seconds (0 to ${safeMaxDur.toFixed(1)}). If there is no clear spoken dialogue (only music, rain, noise, or silence), return empty text "" and empty segments []. Return strict JSON: { "text": string, "segments": [{ "start": number, "end": number, "text": string }] }.`,
                    },
                  ],
                },
                config: {
                  systemInstruction:
                    'You are an accurate audio speech transcriber. Never invent speech when audio contains only music, ambient noise, or tones. Return strict JSON matching { "text": string, "segments": [{ "start": number, "end": number, "text": string }] }.',
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      text: { type: Type.STRING },
                      segments: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            start: { type: Type.NUMBER },
                            end: { type: Type.NUMBER },
                            text: { type: Type.STRING },
                          },
                          required: ['start', 'end', 'text'],
                        },
                      },
                    },
                    required: ['text', 'segments'],
                  },
                },
              })
              .then(
                (val) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  resolve(val);
                },
                (err) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  reject(err);
                }
              );
          }),
        2,
        300
      );

      const rawText = String(resp?.text || '').trim();
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as {
        text?: string;
        segments?: Array<{ start?: number; end?: number; text?: string }>;
      };
      const cleanSegments: GroqSegmentTimestamp[] = (parsed.segments || [])
        .map((s) => ({
          start: Math.max(0, Math.min(safeMaxDur, Number(s.start || 0))),
          end: Math.max(0, Math.min(safeMaxDur, Number(s.end || 0))),
          text: String(s.text || '').trim(),
        }))
        .filter((s) => s.text.length > 0 && s.end > s.start)
        .sort((a, b) => a.start - b.start);

      const cleanText = String(parsed.text || '').trim() || cleanSegments.map((s) => s.text).join(' ').trim();
      return {
        text: cleanText,
        segments: cleanSegments,
        words: [],
      };
    } catch (err) {
      lastErr = err;
      if (isModelNotFoundError(err) || isQuotaRateLimitError(err) || isTransientNetworkError(err)) {
        continue;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Gemini audio transcription unavailable');
}

class SceneProviderBatchError extends Error {
  readonly provider: SceneAnalysisProvider;
  readonly isQuota: boolean;
  readonly errorMy: string;

  constructor(provider: SceneAnalysisProvider, isQuota: boolean, errorMy: string, causeMessage?: string) {
    super(causeMessage || errorMy);
    this.name = 'SceneProviderBatchError';
    this.provider = provider;
    this.isQuota = isQuota;
    this.errorMy = errorMy;
  }
}

function getTelegramBotToken(): string | null {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || token === 'YOUR_TELEGRAM_BOT_TOKEN') return null;
  return token;
}

const binaryAvailabilityCache = new Map<string, { ok: boolean; expiresAt: number }>();

async function checkBinary(name: string): Promise<boolean> {
  const now = Date.now();
  const cached = binaryAvailabilityCache.get(name);
  if (cached && cached.expiresAt > now) {
    return cached.ok;
  }
  try {
    await execFileAsync('which', [name]);
    binaryAvailabilityCache.set(name, { ok: true, expiresAt: now + 60_000 });
    return true;
  } catch {
    binaryAvailabilityCache.set(name, { ok: false, expiresAt: now + 15_000 });
    return false;
  }
}

function moveFileSafely(srcPath: string, destPath: string): void {
  if (srcPath === destPath) return;
  try {
    fs.renameSync(srcPath, destPath);
  } catch {
    fs.copyFileSync(srcPath, destPath);
    fs.rmSync(srcPath, { force: true });
  }
}

async function probeVideo(filePath: string): Promise<ExtendedVideoMetadata> {
  const sig = await getFileSignature(filePath);
  const cacheKey = buildMediaCacheKey('probe', filePath, sig);
  const cached = perfCache.videoProbeCache.get(cacheKey) as ExtendedVideoMetadata | undefined;
  if (cached) return cached;

  return perfCache.coalescer.run(cacheKey, async () => {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    const info = JSON.parse(stdout || '{}') as Record<string, unknown>;
    let fallbackDuration = 0;
    try {
      const initial = parseFfprobeVideoInfo(info, 0);
      if (initial.duration > 0) {
        perfCache.videoProbeCache.set(cacheKey, initial);
        return initial;
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('No video stream')) {
        throw err;
      }
    }

    // Fallback for malformed container headers missing duration metadata
    try {
      const { stderr } = await execFileAsync('ffmpeg', ['-i', filePath, '-f', 'null', '-']);
      const matches = [...String(stderr || '').matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      const last = matches[matches.length - 1];
      if (last) {
        fallbackDuration = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
      }
    } catch {
      // ignore
    }
    const resolved = parseFfprobeVideoInfo(info, fallbackDuration);
    perfCache.videoProbeCache.set(cacheKey, resolved);
    return resolved;
  }) as Promise<ExtendedVideoMetadata>;
}

async function verifyRenderedVideo(filePath: string, requireAudio: boolean): Promise<ExtendedVideoMetadata> {
  if (!fs.existsSync(filePath)) {
    throw new Error('ထုတ်လုပ်လိုက်သော ဗီဒီယိုဖိုင် မတွေ့ရှိပါ');
  }
  const stat = fs.statSync(filePath);
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout || '{}') as Record<string, unknown>;
  const check = validateRenderedMediaInfo(info, {
    minDurationSec: 0.25,
    requireAudio,
    fileSizeBytes: stat.size,
  });
  if (!check.valid || !check.meta) {
    throw new Error(check.reasonMy || 'ထုတ်လုပ်လိုက်သော ဗီဒီယိုဖိုင် မပြည့်စုံပါ');
  }
  return check.meta;
}

function persistSessionSubtitleFiles(
  dir: string,
  captions: CaptionSegment[],
  outWidth = 1920,
  outHeight = 1080,
  subPos: { x: number; y: number } = { x: 50, y: 82 },
  captionDecoration: Record<string, unknown> | null = null
): { captionsCount: number } {
  const safeCaptions = Array.isArray(captions) ? captions : [];
  fs.writeFileSync(path.join(dir, 'captions.json'), JSON.stringify(safeCaptions), 'utf8');
  fs.writeFileSync(path.join(dir, 'captions.srt'), generateSrtSubtitles(safeCaptions), 'utf8');
  fs.writeFileSync(path.join(dir, 'captions.vtt'), generateVttSubtitles(safeCaptions), 'utf8');
  fs.writeFileSync(
    path.join(dir, 'captions.ass'),
    generateAssSubtitles(safeCaptions, outWidth, outHeight, subPos, captionDecoration),
    'utf8'
  );
  return { captionsCount: safeCaptions.length };
}

async function finalizeUploadedSourceVideo(
  rawPath: string,
  targetMp4Path: string,
  originalFilename: string
): Promise<ExtendedVideoMetadata> {
  const ext = path.extname(originalFilename || '').toLowerCase();
  const initialMeta = await probeVideo(rawPath);
  const isMp4Container =
    (!ext || ext === '.mp4' || ext === '.m4v') &&
    (initialMeta.formatName.includes('mp4') || initialMeta.formatName.includes('mov'));
  const isBrowserVideoCompatible =
    initialMeta.videoCodec === 'h264' &&
    (!initialMeta.pixFmt || initialMeta.pixFmt === 'yuv420p');
  const isBrowserAudioCompatible =
    !initialMeta.hasAudio ||
    initialMeta.audioCodec === 'aac' ||
    initialMeta.audioCodec === 'mp3';

  if (isMp4Container && isBrowserVideoCompatible && isBrowserAudioCompatible) {
    moveFileSafely(rawPath, targetMp4Path);
    return initialMeta;
  }

  try {
    // Ensure universal browser H.264 (yuv420p) + AAC MP4 with faststart metadata
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      rawPath,
      '-c:v',
      isBrowserVideoCompatible ? 'copy' : 'libx264',
      ...(isBrowserVideoCompatible
        ? []
        : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-preset', 'veryfast', '-pix_fmt', 'yuv420p']),
      ...(initialMeta.hasAudio ? ['-c:a', isBrowserAudioCompatible ? 'copy' : 'aac'] : ['-an']),
      '-movflags',
      '+faststart',
      targetMp4Path,
    ]);
    fs.rmSync(rawPath, { force: true });
    const finalMeta = await probeVideo(targetMp4Path);
    return finalMeta;
  } catch {
    moveFileSafely(rawPath, targetMp4Path);
    return initialMeta;
  }
}

async function probeAudioDuration(filePath: string): Promise<number> {
  const sig = await getFileSignature(filePath);
  const cacheKey = buildMediaCacheKey('audiodur', filePath, sig);
  const cached = perfCache.audioDurationCache.get(cacheKey);
  if (typeof cached === 'number') return cached;

  return perfCache.coalescer.run(cacheKey, async () => {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    const info = JSON.parse(stdout || '{}');
    const audioStream = (info.streams || []).find((s: { codec_type?: string }) => s.codec_type === 'audio');
    const duration = Number(info.format?.duration || audioStream?.duration || 0);
    const resolved = Number.isFinite(duration) && duration > 0 ? duration : 1.0;
    perfCache.audioDurationCache.set(cacheKey, resolved);
    return resolved;
  }) as Promise<number>;
}

async function detectAudioSilences(audioPath: string): Promise<ReturnType<typeof parseSilenceDetectOutput>> {
  return detectAudioSilencesWithConfig(audioPath, -32, 0.18);
}

async function detectAudioSilencesWithConfig(
  audioPath: string,
  noiseThresholdDb = -35,
  minSilenceDuration = 0.45
): Promise<ReturnType<typeof parseSilenceDetectOutput>> {
  const safeDb = Math.round(Math.min(-18, Math.max(-55, noiseThresholdDb)));
  const safeMin = Math.min(3.0, Math.max(0.15, minSilenceDuration));
  const sig = await getFileSignature(audioPath);
  const cacheKey = buildMediaCacheKey('silence', audioPath, sig, { safeDb, safeMin });
  const cached = perfCache.silenceCache.get(cacheKey);
  if (cached) return cached;

  return perfCache.coalescer.run(cacheKey, async () => {
    let parsed: ReturnType<typeof parseSilenceDetectOutput> = [];
    try {
      const { stderr } = await execFileAsync('ffmpeg', [
        '-threads',
        String(Math.min(2, FFMPEG_THREADS)),
        '-i',
        audioPath,
        '-af',
        `silencedetect=noise=${safeDb}dB:d=${safeMin.toFixed(2)}`,
        '-f',
        'null',
        '-',
      ]);
      parsed = parseSilenceDetectOutput(stderr || '');
    } catch (err) {
      const stderr = (err as { stderr?: string })?.stderr || '';
      parsed = parseSilenceDetectOutput(stderr);
    }
    perfCache.silenceCache.set(cacheKey, parsed);
    return parsed;
  }) as Promise<ReturnType<typeof parseSilenceDetectOutput>>;
}

class TtsQuotaError extends Error {
  retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'TtsQuotaError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

class EdgeTtsProviderError extends Error {
  voiceId: EdgeVoiceId;
  constructor(message: string, voiceId: EdgeVoiceId) {
    super(message);
    this.name = 'EdgeTtsProviderError';
    this.voiceId = voiceId;
  }
}

async function validateAudibleSpeechFile(
  audioPath: string,
  label = 'Generated TTS Audio'
): Promise<{ duration: number; maxVolumeDb: number | null; meanVolumeDb: number | null }> {
  if (!fs.existsSync(audioPath)) {
    throw new Error(`${label} failed validation: output file missing`);
  }
  const fileSize = fs.statSync(audioPath).size;
  if (fileSize < 512) {
    throw new Error(`${label} failed validation: output file too small (${fileSize} bytes)`);
  }

  const duration = await probeAudioDuration(audioPath);
  let stderrText = '';
  try {
    const res = await execFileAsync('ffmpeg', [
      '-i',
      audioPath,
      '-af',
      'volumedetect',
      '-f',
      'null',
      '-',
    ]);
    stderrText = String(res.stderr || '');
  } catch (err) {
    stderrText = String((err as { stderr?: string })?.stderr || '');
    if (!stderrText.includes('max_volume')) {
      throw new Error(
        `${label} validation failed: ${err instanceof Error ? err.message : 'FFmpeg volumedetect error'}`
      );
    }
  }

  const stats = parseFfmpegVolumeStats(stderrText);
  const check = isAudibleNonSilentStats(stats, duration);
  if (!check.valid) {
    throw new Error(`${label}: ${check.reason}`);
  }
  return {
    duration,
    maxVolumeDb: stats.maxVolumeDb,
    meanVolumeDb: stats.meanVolumeDb,
  };
}

function isRetryableEdgeTtsError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('enotfound') ||
    msg.includes('socket') ||
    msg.includes('websocket') ||
    msg.includes('closed') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('429')
  );
}

async function synthesizeEdgeTtsAudioToFile(
  textToSpeak: string,
  edgeVoiceId: EdgeVoiceId,
  targetMp3Path: string
): Promise<void> {
  const verifiedVoiceId = assertValidEdgeVoiceId(edgeVoiceId);
  const preparedText = prepareBurmeseTtsText(textToSpeak);
  const cleanedText = validateEdgeTtsInputText(preparedText || textToSpeak);
  const chunks = splitTextIntoTtsChunks(cleanedText, 850);
  if (chunks.length === 0) {
    throw new EdgeTtsProviderError(
      `Edge Burmese Neural (${verifiedVoiceId}) အတွက် စကားပြောစာသား မတွေ့ရှိပါ`,
      verifiedVoiceId
    );
  }

  const synthesizeSingleChunk = async (chunkText: string, chunkOutMp3: string): Promise<void> => {
    const maxAttempts = 3;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        fs.rmSync(chunkOutMp3, { force: true });
        const tts = new EdgeTTS({
          voice: verifiedVoiceId,
          lang: 'my-MM',
          outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
          rate: '+0%',
          timeout: 25000,
        });
        await tts.ttsPromise(chunkText, chunkOutMp3);
        await validateAudibleSpeechFile(chunkOutMp3, `Edge Burmese Neural (${verifiedVoiceId})`);
        return;
      } catch (err) {
        lastError = err;
        fs.rmSync(chunkOutMp3, { force: true });
        if (attempt < maxAttempts && (isRetryableEdgeTtsError(err) || String(err).includes('too small'))) {
          const delayMs = 500 * attempt + Math.floor(Math.random() * 250);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        break;
      }
    }

    const reason =
      lastError instanceof Error ? lastError.message : String(lastError || 'Unknown Edge TTS error');
    throw new EdgeTtsProviderError(
      `Edge Burmese Neural (${verifiedVoiceId}) အသံထုတ်လုပ်မှု မအောင်မြင်ပါ: ${reason}`,
      verifiedVoiceId
    );
  };

  if (chunks.length === 1) {
    await synthesizeSingleChunk(chunks[0], targetMp3Path);
    return;
  }

  // Synthesize multi-chunk long text with bounded concurrency & join cleanly via FFmpeg concat
  const chunkFiles = chunks.map((_, i) => `${targetMp3Path}.part${i}.mp3`);
  try {
    await runWithConcurrency(
      chunks,
      async (chunkText, i) => {
        await synthesizeSingleChunk(chunkText, chunkFiles[i]);
      },
      { concurrency: getApiConcurrency(3) }
    );

    const inputs: string[] = ['-y'];
    const filterParts: string[] = [];
    const concatLabels: string[] = [];
    chunkFiles.forEach((f, idx) => {
      inputs.push('-i', f);
      filterParts.push(`[${idx}:a]aresample=24000,aformat=channel_layouts=mono[ec_${idx}]`);
      concatLabels.push(`[ec_${idx}]`);
    });
    filterParts.push(`${concatLabels.join('')}concat=n=${chunkFiles.length}:v=0:a=1[ec_out]`);

    await execFileAsync('ffmpeg', [
      ...inputs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[ec_out]',
      '-b:a',
      '48k',
      targetMp3Path,
    ]);
    await validateAudibleSpeechFile(targetMp3Path, `Edge Burmese Neural (${verifiedVoiceId})`);
  } finally {
    for (const f of chunkFiles) {
      fs.rmSync(f, { force: true });
    }
  }
}

function isLeakedApiKeyError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    msg.includes('reported as leaked') ||
    msg.includes('api key was leaked') ||
    msg.includes('leaked')
  );
}

function isAuthCredentialError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  const status = Number((err as { status?: number })?.status || 0);
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('reported as leaked') ||
    msg.includes('key has been suspended') ||
    msg.includes('api key expired')
  );
}

function buildGeminiAuthErrorPayload(err: unknown, suggestEdgeFallback = false): {
  status: number;
  body: { authError: true; leakedKey: boolean; missingKey: string; errorMy: string };
} {
  const leakedKey = isLeakedApiKeyError(err);
  const edgeHint = suggestEdgeFallback
    ? ' (သို့မဟုတ် API Key မလိုသော Edge Burmese Neural အသံကို ပြောင်းသုံးနိုင်ပါသည်)'
    : '';
  return {
    status: leakedKey ? 403 : 401,
    body: {
      authError: true,
      leakedKey,
      missingKey: 'GEMINI_API_KEY',
      errorMy: leakedKey
        ? `GEMINI_API_KEY သည် ပေါက်ကြားခဲ့သည်ဟု Google မှ ပိတ်ပင်ထားပါသည် (403) — AI Studio Settings / Environment Variables တွင် API Key အသစ် ပြောင်းလဲထည့်သွင်းပါ${edgeHint}`
        : `GEMINI_API_KEY မမှန်ကန်ခြင်း သို့မဟုတ် ခွင့်ပြုချက်မရှိပါ (401/403) — Environment Variables တွင် API Key အသစ် စစ်ဆေးထည့်သွင်းပါ${edgeHint}`,
    },
  };
}

async function synthesizeGeminiTtsAudio(
  textToSpeak: string,
  _speed: VoiceSpeed,
  multiSegment = false,
  voiceStyle: MyanmarVoiceId = 'street_bro',
  voiceGender: VoiceGender = 'male'
): Promise<Uint8Array> {
  const preparedSpeech = prepareBurmeseTtsText(textToSpeak);
  const cleanedSpeechText = validateEdgeTtsInputText(preparedSpeech || textToSpeak);
  const resolvedVoice = getGeminiFreeVoice(voiceStyle);
  const voiceDirective = buildTtsVoicePersonaDirective(voiceGender, resolvedVoice.id);
  const prebuiltVoiceName = selectGeminiPrebuiltVoiceName(voiceGender, resolvedVoice.id);

  // Keep reading pace natural and consistent across beats so per-scene sync stays organic
  const paceDirective =
    'Speak clearly in fluent conversational Burmese at a natural, steady 1.0x storytelling pace with expressive emotion, warm human inflection, and natural breathing pauses at commas and periods.';
  const pauseDirective = multiSegment
    ? ' Pause briefly (about half a second) between each separate paragraph line.'
    : '';
  const styleDirective = `${voiceDirective} ${paceDirective}${pauseDirective}`;

  const ttsPrompt = `${styleDirective} Read the following Burmese (Myanmar) movie narration aloud naturally without reading punctuation or instructions:\n\n${cleanedSpeechText}`;

  const candidates: Array<{ apiVersion: 'v1beta' | 'v1'; model: string; supportsMetadata: boolean }> =
    resolvedVoice.preferExpressiveModel
      ? [
          { apiVersion: 'v1beta', model: 'gemini-3.8-flash-tts', supportsMetadata: true },
          { apiVersion: 'v1beta', model: 'gemini-3.8-flash-lite-tts', supportsMetadata: true },
          { apiVersion: 'v1beta', model: 'gemini-2.5-flash-preview-tts', supportsMetadata: false },
          { apiVersion: 'v1beta', model: 'gemini-2.5-pro-preview-tts', supportsMetadata: false },
          { apiVersion: 'v1', model: 'gemini-3.8-flash-lite-tts', supportsMetadata: true },
        ]
      : [
          { apiVersion: 'v1beta', model: 'gemini-3.8-flash-lite-tts', supportsMetadata: true },
          { apiVersion: 'v1beta', model: 'gemini-3.8-flash-tts', supportsMetadata: true },
          { apiVersion: 'v1beta', model: 'gemini-2.5-flash-preview-tts', supportsMetadata: false },
          { apiVersion: 'v1beta', model: 'gemini-2.5-pro-preview-tts', supportsMetadata: false },
          { apiVersion: 'v1', model: 'gemini-3.8-flash-lite-tts', supportsMetadata: true },
        ];

  type TtsResult = Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;
  const triedKeys = new Set<string>();
  let ttsResponse: TtsResult | null = null;
  let lastError: unknown = null;
  let sawQuotaLimit = false;
  let shortestRetryAfter = 35;

  const tryCandidate = async (
    apiVersion: 'v1beta' | 'v1',
    model: string,
    supportsMetadata = model.includes('3.8')
  ): Promise<TtsResult | null> => {
    const key = `${apiVersion}:${model}`;
    if (triedKeys.has(key)) return null;
    triedKeys.add(key);

    const quotaKey = `quota:${model}`;
    const notFoundKey = `notfound:${apiVersion}:${model}`;
    if (geminiCooldowns.isCoolingDown(notFoundKey)) return null;
    if (geminiCooldowns.isCoolingDown(quotaKey)) {
      sawQuotaLimit = true;
      const rem = geminiCooldowns.getRemainingSeconds(quotaKey);
      if (rem > 0 && rem < shortestRetryAfter) {
        shortestRetryAfter = rem;
      }
      return null;
    }

    const client = createGeminiClient(apiVersion);
    if (!client) return null;

    try {
      const resp = await withTransientRetry(
        () =>
          client.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: supportsMetadata
                  ? [{ text: cleanedSpeechText, speechMetadata: { style: styleDirective } }]
                  : [{ text: ttsPrompt }],
              },
            ],
            config: supportsMetadata
              ? {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: {
                        voiceName: prebuiltVoiceName,
                      },
                    },
                  },
                }
              : { responseModalities: ['AUDIO'] },
          }),
        2,
        600
      );
      const hasAudioPart = (resp.candidates?.[0]?.content?.parts ?? []).some((p) => Boolean(p.inlineData?.data));
      if (!hasAudioPart) {
        lastError = new Error(`Model ${model} returned empty audio payload`);
        return null;
      }
      return resp;
    } catch (err) {
      lastError = err;

      if (isAuthCredentialError(err)) {
        throw err;
      }

      if (isQuotaRateLimitError(err)) {
        sawQuotaLimit = true;
        const parsedDelay = extractRetryAfterSeconds(err) || 35;
        geminiCooldowns.markCoolingDown(quotaKey, parsedDelay);
        if (parsedDelay < shortestRetryAfter) {
          shortestRetryAfter = parsedDelay;
        }
        return null;
      }

      if (isModelNotFoundError(err)) {
        geminiCooldowns.markCoolingDown(notFoundKey, 6 * 3600);
        return null;
      }

      // Fail over cleanly to the remaining TTS models on unsupported model / 400 / transient 5xx errors
      if (isTransientNetworkError(err)) {
        geminiCooldowns.markCoolingDown(quotaKey, 8);
      } else {
        geminiCooldowns.markCoolingDown(notFoundKey, 600);
      }
      return null;
    }
  };

  for (const candidate of candidates) {
    ttsResponse = await tryCandidate(candidate.apiVersion, candidate.model, candidate.supportsMetadata);
    if (ttsResponse) break;
  }

  if (!ttsResponse) {
    const betaClient = createGeminiClient('v1beta');
    if (betaClient) {
      try {
        const pager = await withTransientRetry(() => betaClient.models.list(), 2, 500);
        for await (const m of pager) {
          const modelName = (m.name || '').replace(/^models\//, '');
          const actions = m.supportedActions || [];
          if (
            modelName.toLowerCase().includes('tts') &&
            (actions.length === 0 || actions.includes('generateContent'))
          ) {
            ttsResponse = await tryCandidate('v1beta', modelName);
            if (ttsResponse) break;
          }
        }
      } catch (listErr) {
        lastError = listErr;
      }
    }
  }

  if (!ttsResponse) {
    if (sawQuotaLimit) {
      const trackedRetry = geminiCooldowns.getShortestRemainingSeconds(
        candidates.map((c) => `quota:${c.model}`)
      );
      const retrySec = trackedRetry ?? shortestRetryAfter;
      throw new TtsQuotaError(
        `Gemini TTS rate limit exceeded across available models; retry in ${retrySec}s`,
        retrySec
      );
    }
    throw lastError instanceof Error ? lastError : new Error('No compatible Gemini TTS model found');
  }

  let base64Audio: string | undefined;
  for (const part of ttsResponse.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      base64Audio = part.inlineData.data;
      break;
    }
  }

  if (!base64Audio) {
    throw new Error('Gemini TTS returned empty audio payload');
  }

  const rawBytes = new Uint8Array(Buffer.from(base64Audio, 'base64'));
  return wrapWavHeaderIfNeeded(rawBytes, 24000, 1, 16);
}

async function ensureSampleVideo(): Promise<string> {
  if (fs.existsSync(SAMPLE_VIDEO_PATH) && fs.statSync(SAMPLE_VIDEO_PATH).size > 10_000) {
    return SAMPLE_VIDEO_PATH;
  }

  const assetsDir = path.resolve(process.cwd(), 'src/assets/images');
  let imagePath = '';
  if (fs.existsSync(assetsDir)) {
    const files = fs.readdirSync(assetsDir).filter((f) => f.startsWith('cinema_noir_frame') && /\.(jpg|jpeg|png)$/i.test(f));
    if (files.length > 0) {
      imagePath = path.join(assetsDir, files[0]);
    }
  }

  if (imagePath) {
    await execFileAsync('ffmpeg', [
      '-y',
      '-loop',
      '1',
      '-i',
      imagePath,
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0.25*sin(2*PI*220*t)*(between(t,0.8,3.6)+between(t,5.2,8.2)+between(t,9.4,11.4))':s=48000:d=12",
      '-vf',
      'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,zoompan=z=\'min(zoom+0.0008,1.12)\':d=300:s=1280x720:fps=25',
      '-t',
      '12',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      SAMPLE_VIDEO_PATH,
    ]);
  } else {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=#0b1220:s=1280x720:d=12:r=25',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0.25*sin(2*PI*220*t)*(between(t,0.8,3.6)+between(t,5.2,8.2)+between(t,9.4,11.4))':s=48000:d=12",
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      SAMPLE_VIDEO_PATH,
    ]);
  }
  return SAMPLE_VIDEO_PATH;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
      cb(null, UPLOAD_TMP_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `${file.fieldname}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_FILE_BYTES, // Up to 2GB (and chunked uploads keep each HTTP request <= 4MB)
  },
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: (origin, callback) => {
        const allowed = isOriginAllowedForCors(origin, {
          allowedOriginsEnv: process.env.ALLOWED_ORIGINS,
          appUrl: process.env.APP_URL,
          isProduction: process.env.NODE_ENV === 'production',
        });
        if (allowed) {
          callback(null, true);
        } else {
          callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
        }
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-session-id', 'x-session-token', 'x-admin-secret'],
    })
  );
  app.use(express.json({ limit: '50mb' }));

  // 0. Session initialization endpoint returning server-signed HMAC sessionToken
  app.post('/api/session/init', (req: Request, res: Response) => {
    const requested = cleanSessionId(String(req.body?.sessionId || ''));
    const sessionId =
      requested && !sessionExists(requested) ? requested : crypto.randomUUID();
    getSessionDir(sessionId);
    const sessionToken = sessionAuth.createToken(sessionId);
    res.json({ sessionId, sessionToken });
  });

  // 1. Server health & capability check (never exposes secrets)
  app.get('/api/health', async (_req: Request, res: Response) => {
    const [ffmpegAvailable, ytDlpAvailable] = await Promise.all([
      checkBinary('ffmpeg'),
      checkBinary('yt-dlp'),
    ]);
    res.json({
      ok: true,
      ffmpegAvailable,
      ytDlpAvailable,
      geminiConfigured: Boolean(createGeminiClient()),
      groqConfigured: Boolean(getGroqApiKey()),
      telegramConfigured: Boolean(getTelegramBotToken()),
      edgeTtsAvailable: true,
      defaultTtsEngine: DEFAULT_TTS_ENGINE,
      defaultEdgeVoice: DEFAULT_EDGE_VOICE_ID,
    });
  });

  // 1b. Durable Live Job Progress, Session List, Resume & Cancellation endpoints
  app.get('/api/session/:sessionId/jobs', (req: Request, res: Response) => {
    const sessionId = cleanSessionId(String(req.params.sessionId || ''));
    if (!sessionId) {
      res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ' });
      return;
    }
    if (!verifySessionRequest(req, res, sessionId, false)) return;
    res.json({ jobs: durableJobs.listForSession(sessionId) });
  });

  app.get('/api/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = cleanSessionId(String(req.params.jobId || ''));
    const sessionId = cleanSessionId(String(req.query?.sessionId || req.headers['x-session-id'] || ''));
    if (!jobId || !sessionId) {
      res.status(400).json({ errorMy: 'Job ID သို့မဟုတ် Session ID မတွေ့ပါ' });
      return;
    }
    if (!verifySessionRequest(req, res, sessionId, false)) return;

    const durableSnap = durableJobs.get(jobId, sessionId);
    if (durableSnap) {
      const includeResult =
        durableSnap.status === 'completed' || String(req.query?.includeResult || '') === '1';
      const result = includeResult ? durableJobs.loadResult(sessionId, jobId) : null;
      if (result && typeof result === 'object' && sessionId) {
        const freshUrls = signSubtitleExportUrls(sessionId);
        const enriched = {
          ...result,
          ...('srtExportUrl' in result ? freshUrls : {}),
        };
        res.json({ ...durableSnap, result: enriched });
        return;
      }
      res.json(durableSnap);
      return;
    }

    const snap = perfCache.jobs.get(jobId, sessionId);
    if (!snap) {
      res.status(404).json({ errorMy: 'Job အချက်အလက် မတွေ့ပါ' });
      return;
    }
    res.json(snap);
  });

  app.post('/api/jobs/:jobId/cancel', (req: Request, res: Response) => {
    const jobId = cleanSessionId(String(req.params.jobId || ''));
    const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
    if (!jobId || !sessionId) {
      res.status(400).json({ errorMy: 'Job ID သို့မဟုတ် Session ID မတွေ့ပါ' });
      return;
    }
    if (!verifySessionRequest(req, res, sessionId, false)) return;
    const cancelledDurable = durableJobs.cancel(jobId, sessionId);
    const cancelledTransient = perfCache.jobs.cancel(jobId, sessionId);
    res.json({ ok: true, cancelled: cancelledDurable || cancelledTransient });
  });

  app.post('/api/jobs/:jobId/resume', async (req: Request, res: Response) => {
    const jobId = cleanSessionId(String(req.params.jobId || ''));
    const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
    if (!jobId || !sessionId) {
      res.status(400).json({ errorMy: 'Job ID သို့မဟုတ် Session ID မတွေ့ပါ' });
      return;
    }
    if (!verifySessionRequest(req, res, sessionId, false)) return;

    const existing = durableJobs.get(jobId, sessionId);
    if (!existing) {
      res.status(404).json({ errorMy: 'ပြန်ဆက်ရန် Job မှတ်တမ်း မတွေ့ပါ' });
      return;
    }
    if (existing.status === 'completed') {
      const result = durableJobs.loadResult(sessionId, jobId);
      res.json({ ...existing, ...(result ? { result } : {}) });
      return;
    }
    if (existing.status === 'queued' || existing.status === 'processing' || existing.status === 'validating') {
      res.status(202).json({ resumed: false, alreadyRunning: true, jobId, snapshot: existing });
      return;
    }

    const ckpt = durableJobs.loadCheckpoint(sessionId, jobId);
    const dir = getSessionDir(sessionId);
    const sourcePath = path.join(dir, 'source.mp4');

    if (existing.kind === 'transcribe') {
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'အရင်းအမြစ် ဗီဒီယိုဖိုင် မတွေ့ပါ' });
        return;
      }
      const meta = await probeVideo(sourcePath);
      const sourceSig = await getFileSignature(sourcePath);
      const isSampleSession = fs.existsSync(path.join(dir, 'is_sample.flag'));
      const groqKey = getGroqApiKey();
      const hasGeminiFallback = Boolean(createGeminiClient('v1beta') || createGeminiClient('v1'));

      const snap = durableJobs.get(jobId, sessionId)!;
      durableJobs.markProcessing(jobId, {
        labelMy: `Checkpoint (${snap.completedChunks}/${Math.max(1, snap.totalChunks)}) မှ ပြန်လည်ဆက်လက်လုပ်ဆောင်နေသည်...`,
      });

      const jobKey = beginSessionJob(sessionId);
      void runDurableTranscribeJob({
        jobId,
        sessionId,
        dir,
        sourcePath,
        sourceSig,
        isSampleSession,
        forceTranscribe: false,
        meta,
        groqKey,
        groqInvalidKeys,
        hasGeminiFallback,
        apiConcurrency: getApiConcurrency(3),
        ffmpegThreads: FFMPEG_THREADS,
        jobStore: durableJobs,
        execFileAsync,
        probeAudioDuration,
        transcribeWithGemini: transcribeAudioBufferWithGemini,
      })
        .catch((err) => {
          const classified = classifyApiError(err);
          durableJobs.fail(jobId, {
            httpStatus: classified.httpStatus,
            code: classified.code,
            recoverable: classified.recoverable,
            messageMy: classified.messageMy,
            details: classified.details,
          });
        })
        .finally(() => {
          endSessionJob(jobKey);
        });

      res.status(202).json({
        resumed: true,
        jobId,
        pollUrl: `/api/jobs/${jobId}?sessionId=${encodeURIComponent(sessionId)}`,
        snapshot: durableJobs.get(jobId, sessionId),
      });
      return;
    }

    if (existing.kind === 'translate_script') {
      const ai = createGeminiClient();
      const aiBeta = createGeminiClient('v1beta') || ai;
      if (!ai) {
        res.status(400).json({ errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ' });
        return;
      }
      const savedBody = (ckpt?.requestPayload || req.body || {}) as Record<string, unknown>;
      const candidates: GeminiCallerCandidate[] = [
        { client: ai, apiVersion: 'v1', model: 'gemini-4-hydrogen' },
        { client: aiBeta!, apiVersion: 'v1beta', model: 'gemini-4-hydrogen' },
        { client: aiBeta!, apiVersion: 'v1beta', model: 'gemini-3.1-flash-lite' },
        { client: ai, apiVersion: 'v1', model: 'gemini-3.1-flash-lite' },
      ];
      const snap = durableJobs.get(jobId, sessionId)!;
      durableJobs.markProcessing(jobId, {
        labelMy: `Checkpoint (${snap.completedChunks}/${Math.max(1, snap.totalChunks)} Chunk) မှ ဘာသာပြန်ခြင်း ပြန်ဆက်နေသည်...`,
      });

      const jobKey = beginSessionJob(sessionId);
      void runDurableScriptTranslationJob({
        jobId,
        sessionId,
        dir,
        body: savedBody,
        candidates,
        cooldowns: geminiCooldowns,
        apiConcurrency: getApiConcurrency(4),
        jobStore: durableJobs,
        persistSubtitleFiles: persistSessionSubtitleFiles,
        signSubtitleUrls: signSubtitleExportUrls,
      })
        .catch((err) => {
          const classified = classifyApiError(err);
          durableJobs.fail(jobId, {
            httpStatus: classified.httpStatus,
            code: classified.code,
            recoverable: classified.recoverable,
            messageMy: classified.messageMy,
            details: classified.details,
          });
        })
        .finally(() => {
          endSessionJob(jobKey);
        });

      res.status(202).json({
        resumed: true,
        jobId,
        pollUrl: `/api/jobs/${jobId}?sessionId=${encodeURIComponent(sessionId)}`,
        snapshot: durableJobs.get(jobId, sessionId),
      });
      return;
    }

    res.status(400).json({
      errorMy: 'ဤ Job အမျိုးအစားကို Resume လုပ်ရန် မပံ့ပိုးပါ — ထပ်မံစတင်ပေးပါ',
    });
  });

  // 2. Serve ephemeral session media files (requires signed ?st= or x-session-token)
  app.get('/api/session/:sessionId/file/:filename', (req: Request, res: Response) => {
    try {
      const sessionId = cleanSessionId(String(req.params.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;
      const dir = getSessionDir(sessionId);
      const filePath = safeResolveInsideDir(dir, String(req.params.filename || ''));
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ errorMy: 'ဖိုင်မတွေ့ပါ' });
        return;
      }
      const lower = path.basename(filePath).toLowerCase();
      res.setHeader('Accept-Ranges', 'bytes');
      if (lower.endsWith('.wav') || lower.endsWith('.jpg') || lower.endsWith('.srt') || lower.endsWith('.ass') || lower.endsWith('.vtt')) {
        res.setHeader('Cache-Control', 'no-store');
      }
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ errorMy: 'တောင်းဆိုမှု မမှန်ကန်ပါ' });
    }
  });

  // 2b. Save manually edited subtitles (text, timestamps, add/delete) and persist SRT / ASS / VTT
  app.post('/api/session/:sessionId/subtitles', (req: Request, res: Response) => {
    try {
      const sessionId = cleanSessionId(String(req.params.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;
      const dir = getSessionDir(sessionId);
      const incoming = Array.isArray(req.body?.captions) ? (req.body.captions as CaptionSegment[]) : [];
      const outWidth = Math.max(320, Math.min(3840, Number(req.body?.videoWidth || 1920)));
      const outHeight = Math.max(240, Math.min(3840, Number(req.body?.videoHeight || 1080)));
      const subPos =
        req.body?.subPos && typeof req.body.subPos === 'object'
          ? (req.body.subPos as { x: number; y: number })
          : { x: 50, y: 82 };
      const captionDecoration =
        req.body?.captionDecoration && typeof req.body.captionDecoration === 'object'
          ? (req.body.captionDecoration as Record<string, unknown>)
          : null;

      const sanitized = incoming
        .map((c, idx) => ({
          id: String(c?.id || `cap_${idx + 1}`).slice(0, 64),
          start: Number(Math.max(0, Number(c?.start || 0)).toFixed(3)),
          end: Number(Math.max(0.2, Number(c?.end || 0.25)).toFixed(3)),
          text: String(c?.text || '').slice(0, 800),
          emoji: String(c?.emoji || '').slice(0, 16),
          ...(c?.originalText ? { originalText: String(c.originalText).slice(0, 800) } : {}),
        }))
        .filter((c) => c.end > c.start);

      persistSessionSubtitleFiles(dir, sanitized, outWidth, outHeight, subPos, captionDecoration);
      const urls = signSubtitleExportUrls(sessionId);
      res.json({
        ok: true,
        captionsCount: sanitized.length,
        ...urls,
      });
    } catch {
      res.status(400).json({ errorMy: 'စာတန်းအချက်အလက် သိမ်းဆည်းမှု မမှန်ကန်ပါ' });
    }
  });

  // 2c. Export session subtitles directly as SRT, ASS, or VTT
  app.get('/api/session/:sessionId/export-subtitles', (req: Request, res: Response) => {
    try {
      const sessionId = cleanSessionId(String(req.params.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;
      const dir = getSessionDir(sessionId);
      const rawFmt = String(req.query?.format || 'srt').toLowerCase().trim();
      const format = rawFmt === 'ass' ? 'ass' : rawFmt === 'vtt' ? 'vtt' : 'srt';

      const targetPath = path.join(dir, `captions.${format}`);
      if (!fs.existsSync(targetPath) && fs.existsSync(path.join(dir, 'captions.json'))) {
        try {
          const saved = JSON.parse(fs.readFileSync(path.join(dir, 'captions.json'), 'utf8')) as CaptionSegment[];
          persistSessionSubtitleFiles(dir, saved);
        } catch {
          // ignore
        }
      }

      if (!fs.existsSync(targetPath)) {
        res.status(404).json({ errorMy: 'ဒေါင်းလုဒ်ရယူရန် စာတန်းဖိုင် မရှိသေးပါ' });
        return;
      }

      const contentType =
        format === 'vtt'
          ? 'text/vtt; charset=utf-8'
          : format === 'srt'
            ? 'application/x-subrip; charset=utf-8'
            : 'text/plain; charset=utf-8';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="alpharecap_subtitles.${format}"`);
      res.send(fs.readFileSync(targetPath, 'utf8'));
    } catch {
      res.status(400).json({ errorMy: 'စာတန်းဖိုင် Export မအောင်မြင်ပါ' });
    }
  });

  // 3. Load built-in sample movie clip into active ephemeral session
  app.post('/api/load-sample', async (req: Request, res: Response) => {
    try {
      const requestedId = cleanSessionId(String(req.body?.sessionId || ''));
      const sessionId = requestedId || crypto.randomUUID();
      if (!verifySessionRequest(req, res, sessionId, true)) return;

      const dir = getSessionDir(sessionId);
      const sampleSrc = await ensureSampleVideo();
      const targetPath = path.join(dir, 'source.mp4');
      fs.copyFileSync(sampleSrc, targetPath);
      fs.writeFileSync(path.join(dir, 'is_sample.flag'), '1', 'utf8');
      const meta = await probeVideo(targetPath);
      const sessionToken = sessionAuth.createToken(sessionId);

      res.json({
        sessionId,
        sessionToken,
        videoUrl: signSessionFileUrl(sessionId, 'source.mp4'),
        durationSeconds: meta.duration,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        aspectRatio: meta.aspectRatio,
        hasAudio: meta.hasAudio,
        title: 'Midnight Overpass (နမူနာရုပ်ရှင်)',
      });
    } catch (error) {
      console.error('Sample load error:', error);
      res.status(500).json({ errorMy: 'နမူနာဗီဒီယို ဖန်တီးရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  // 4. Upload MP4 video file (single request for <= 4MB OR chunked upload for large videos up to 2GB / 120 mins)
  app.post('/api/upload-video', upload.single('video'), async (req: Request, res: Response) => {
    const requestedId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
    const sessionId = requestedId || crypto.randomUUID();
    try {
      if (!verifySessionRequest(req, res, sessionId, true)) {
        if (req.file?.path) fs.rmSync(req.file.path, { force: true });
        return;
      }
      if (!req.file) {
        res.status(400).json({ errorMy: 'MP4 ဗီဒီယိုဖိုင် ရွေးချယ်တင်သွင်းပေးပါ' });
        return;
      }

      const magicCheck = validateUploadedFileMagicBytes(req.file.path, 'video', req.file.originalname);
      if (!magicCheck.valid) {
        fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ errorMy: magicCheck.errorMy });
        return;
      }

      const result = await withSessionJob(sessionId, async () => {
        const dir = getSessionDir(sessionId);
        fs.rmSync(path.join(dir, 'is_sample.flag'), { force: true });
        const targetPath = path.join(dir, 'source.mp4');
        const meta = await finalizeUploadedSourceVideo(req.file!.path, targetPath, req.file!.originalname);

        const durationCheck = validateVideoDuration(meta.duration);
        if (!durationCheck.valid) {
          fs.rmSync(targetPath, { force: true });
          return {
            status: 400,
            payload: {
              errorMy:
                durationCheck.errorMy ||
                `ဗီဒီယိုအရှည်သည် ${MAX_VIDEO_DURATION_SECONDS / 60} မိနစ်ထက် မကျော်ရပါ`,
            },
          };
        }

        const sessionToken = sessionAuth.createToken(sessionId);
        return {
          status: 200,
          payload: {
            sessionId,
            sessionToken,
            videoUrl: signSessionFileUrl(sessionId, 'source.mp4'),
            durationSeconds: meta.duration,
            width: meta.width,
            height: meta.height,
            fps: meta.fps,
            aspectRatio: meta.aspectRatio,
            hasAudio: meta.hasAudio,
            title: path.basename(req.file!.originalname),
          },
        };
      });

      res.status(result.status).json(result.payload);
    } catch (error) {
      if (req.file?.path) {
        fs.rmSync(req.file.path, { force: true });
      }
      console.error('Upload video error:', error);
      res.status(400).json({
        errorMy: sanitizeFfmpegErrorMessage(error, 'ဗီဒီယိုဖိုင် ဖတ်ရှုစစ်ဆေးခြင်း'),
      });
    }
  });

  // 4b. Chunked MP4 Upload endpoints (resumable status + parallel chunk receiver + fast handle merge)
  app.get('/api/upload-video/status', (req: Request, res: Response) => {
    try {
      const sessionId = cleanSessionId(String(req.query?.sessionId || req.headers['x-session-id'] || ''));
      const rawUploadId = String(req.query?.uploadId || '');
      const totalChunks = req.query?.totalChunks !== undefined ? Number(req.query.totalChunks) : undefined;
      const chunkValidation = validateChunkUploadParams({
        sessionId,
        uploadId: rawUploadId,
        totalChunks,
      });
      if (!chunkValidation.valid || !chunkValidation.cleanUploadId) {
        res.status(400).json({ uploadedChunks: [], receivedBytes: 0 });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, true)) return;

      const dir = path.join(SESSION_ROOT, sessionId);
      const chunksDir = path.join(dir, `chunks_${chunkValidation.cleanUploadId}`);
      if (!fs.existsSync(chunksDir)) {
        res.json({ uploadedChunks: [], receivedBytes: 0 });
        return;
      }

      const entries = fs.readdirSync(chunksDir);
      const uploadedChunks: number[] = [];
      let receivedBytes = 0;
      for (const name of entries) {
        const m = /^chunk_(\d+)$/.exec(name);
        if (!m) continue;
        const idx = Number(m[1]);
        const full = path.join(chunksDir, name);
        try {
          const st = fs.statSync(full);
          if (st.size > 0) {
            uploadedChunks.push(idx);
            receivedBytes += st.size;
          }
        } catch {
          // ignore
        }
      }
      uploadedChunks.sort((a, b) => a - b);
      res.json({ uploadedChunks, receivedBytes });
    } catch {
      res.json({ uploadedChunks: [], receivedBytes: 0 });
    }
  });

  app.post('/api/upload-video/chunk', upload.single('chunk'), async (req: Request, res: Response) => {
    try {
      const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
      const rawUploadId = String(req.body?.uploadId || '');
      const chunkIndex = Number(req.body?.chunkIndex);
      const totalChunks = req.body?.totalChunks !== undefined ? Number(req.body.totalChunks) : undefined;
      const chunkValidation = validateChunkUploadParams({
        sessionId,
        uploadId: rawUploadId,
        chunkIndex,
        totalChunks,
      });

      if (!chunkValidation.valid || !chunkValidation.cleanUploadId || !req.file) {
        if (req.file?.path) fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ errorMy: chunkValidation.errorMy || 'MP4 ဖိုင်အပိုင်း (Chunk) တင်သွင်းမှု မမှန်ကန်ပါ' });
        return;
      }

      if (!verifySessionRequest(req, res, sessionId, true)) {
        if (req.file?.path) fs.rmSync(req.file.path, { force: true });
        return;
      }

      const dir = getSessionDir(sessionId);
      const chunksDir = path.join(dir, `chunks_${chunkValidation.cleanUploadId}`);
      await fs.promises.mkdir(chunksDir, { recursive: true });
      const chunkDest = path.join(chunksDir, `chunk_${String(chunkIndex).padStart(6, '0')}`);
      await moveFileSafelyAsync(req.file.path, chunkDest);

      res.json({
        ok: true,
        chunkIndex,
        sessionToken: sessionAuth.createToken(sessionId),
      });
    } catch (error) {
      if (req.file?.path) fs.rmSync(req.file.path, { force: true });
      console.error('Chunk upload error:', error);
      res.status(500).json({ errorMy: 'ဗီဒီယိုဖိုင်အပိုင်း လက်ခံရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  app.post('/api/upload-video/complete', async (req: Request, res: Response) => {
    let rawMergedPath = '';
    let chunksDir = '';
    try {
      const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
      const rawUploadId = String(req.body?.uploadId || '');
      const totalChunks = Number(req.body?.totalChunks || 0);
      const filename = path.basename(String(req.body?.filename || 'uploaded.mp4'));

      const chunkValidation = validateChunkUploadParams({
        sessionId,
        uploadId: rawUploadId,
        totalChunks,
      });
      if (!chunkValidation.valid || !chunkValidation.cleanUploadId) {
        res.status(400).json({ errorMy: chunkValidation.errorMy || 'MP4 ဖိုင်ပေါင်းစည်းရန် အချက်အလက် မပြည့်စုံပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const outcome = await withSessionJob(sessionId, async () => {
        const dir = getSessionDir(sessionId);
        chunksDir = path.join(dir, `chunks_${chunkValidation.cleanUploadId}`);
        const partPaths: string[] = [];
        for (let i = 0; i < totalChunks; i++) {
          const partPath = path.join(chunksDir, `chunk_${String(i).padStart(6, '0')}`);
          if (!fs.existsSync(partPath)) {
            return {
              status: 400,
              payload: {
                errorMy: `MP4 ဖိုင်အပိုင်း (${i + 1}/${totalChunks}) မပြည့်စုံပါ — ပြန်လည်တင်သွင်းပါ`,
              },
            };
          }
          partPaths.push(partPath);
        }

        const ext = path.extname(filename).toLowerCase() || '.mp4';
        rawMergedPath = path.join(dir, `raw_upload_${chunkValidation.cleanUploadId}${ext}`);
        try {
          await mergeUploadedChunksFast(partPaths, rawMergedPath);
        } finally {
          await fs.promises.rm(chunksDir, { recursive: true, force: true }).catch(() => {});
        }

        const magicCheck = validateUploadedFileMagicBytes(rawMergedPath, 'video', filename);
        if (!magicCheck.valid) {
          fs.rmSync(rawMergedPath, { force: true });
          return { status: 400, payload: { errorMy: magicCheck.errorMy } };
        }

        fs.rmSync(path.join(dir, 'is_sample.flag'), { force: true });
        perfCache.invalidateSession(dir);
        const targetPath = path.join(dir, 'source.mp4');
        const meta = await finalizeUploadedSourceVideo(rawMergedPath, targetPath, filename);

        const durationCheck = validateVideoDuration(meta.duration);
        if (!durationCheck.valid) {
          fs.rmSync(targetPath, { force: true });
          return {
            status: 400,
            payload: {
              errorMy:
                durationCheck.errorMy ||
                `ဗီဒီယိုအရှည်သည် ${MAX_VIDEO_DURATION_SECONDS / 60} မိနစ်ထက် မကျော်ရပါ`,
            },
          };
        }

        return {
          status: 200,
          payload: {
            sessionId,
            sessionToken: sessionAuth.createToken(sessionId),
            videoUrl: signSessionFileUrl(sessionId, 'source.mp4'),
            durationSeconds: meta.duration,
            width: meta.width,
            height: meta.height,
            fps: meta.fps,
            aspectRatio: meta.aspectRatio,
            hasAudio: meta.hasAudio,
            title: filename,
          },
        };
      });

      res.status(outcome.status).json(outcome.payload);
    } catch (error) {
      if (chunksDir) fs.rmSync(chunksDir, { recursive: true, force: true });
      if (rawMergedPath) fs.rmSync(rawMergedPath, { force: true });
      console.error('Complete chunked upload error:', error);
      res.status(400).json({
        errorMy: sanitizeFfmpegErrorMessage(error, 'MP4 ဗီဒီယိုဖိုင် ပေါင်းစည်းဖတ်ရှုခြင်း'),
      });
    }
  });

  // 5. Resolve public YouTube, TikTok, Facebook, Instagram link (via yt-dlp if available)
  app.post('/api/resolve-link', async (req: Request, res: Response) => {
    try {
      if (!checkRouteRateLimit(req, res, 'resolve-link', 10, 60_000)) return;
      const url = String(req.body?.url || '').trim();
      const requestedId = cleanSessionId(String(req.body?.sessionId || ''));
      const sessionId = requestedId || crypto.randomUUID();
      if (!verifySessionRequest(req, res, sessionId, true)) return;

      const validation = validateVideoUrl(url);
      if (!validation.valid) {
        res.status(400).json({ errorMy: validation.errorMy });
        return;
      }

      const hasYtDlp = await checkBinary('yt-dlp');
      if (!hasYtDlp) {
        res.status(422).json({
          errorMy: `${validation.platform} လင့်ခ်ကို မှန်ကန်ကြောင်း စစ်ဆေးပြီးပါပြီ။ သို့သော် ဤ Server တွင် yt-dlp မပါဝင်သေးသဖြင့် MP4 ဖိုင်ကို တိုက်ရိုက်တင်သွင်းခြင်း သို့မဟုတ် Render Dockerfile ဖြင့် Deploy လုပ်၍ အသုံးပြုပါ။`,
          platform: validation.platform,
        });
        return;
      }

      const outcome = await withSessionJob(sessionId, async () => {
        const dir = getSessionDir(sessionId);
        fs.rmSync(path.join(dir, 'is_sample.flag'), { force: true });
        const targetPath = path.join(dir, 'source.mp4');

        // Check duration before downloading
        const { stdout: durOut } = await execFileAsync('yt-dlp', [
          '--no-playlist',
          '--print',
          'duration',
          '--print',
          'title',
          url,
        ]);
        const lines = durOut.trim().split('\n');
        const durationSeconds = Number(lines[0] || 0);
        const videoTitle = lines[1] || `${validation.platform} Video`;
        if (durationSeconds > 0) {
          const check = validateVideoDuration(durationSeconds);
          if (!check.valid) {
            return { status: 400, payload: { errorMy: check.errorMy } };
          }
        }

        await execFileAsync('yt-dlp', [
          '--no-playlist',
          '-f',
          'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
          '--merge-output-format',
          'mp4',
          '-o',
          targetPath,
          url,
        ]);

        const meta = await probeVideo(targetPath);
        const durCheck = validateVideoDuration(meta.duration);
        if (!durCheck.valid) {
          fs.rmSync(targetPath, { force: true });
          return { status: 400, payload: { errorMy: durCheck.errorMy } };
        }

        return {
          status: 200,
          payload: {
            sessionId,
            sessionToken: sessionAuth.createToken(sessionId),
            videoUrl: signSessionFileUrl(sessionId, 'source.mp4'),
            durationSeconds: meta.duration,
            width: meta.width,
            height: meta.height,
            fps: meta.fps,
            aspectRatio: meta.aspectRatio,
            hasAudio: meta.hasAudio,
            title: videoTitle,
            platform: validation.platform,
          },
        };
      });

      res.status(outcome.status).json(outcome.payload);
    } catch (error) {
      console.error('Resolve link error:', error);
      res.status(500).json({ errorMy: 'အများသုံးဗီဒီယိုလင့်ခ်မှ ဗီဒီယိုရယူရာတွင် မအောင်မြင်ပါ — MP4 ဖိုင်တင်သွင်းစမ်းကြည့်ပါ' });
    }
  });

  // 6. Step 2: Groq Whisper API chunked transcript extraction -> speaking & silence timeline segments
  // Supports both synchronous (200) and non-blocking async (?async=1 or body.async=true -> 202 Accepted) execution
  app.post('/api/transcribe', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'transcribe', 20, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session မတွေ့ပါ — ဗီဒီယိုကို ပြန်လည်ထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const groqKey = getGroqApiKey();
      const hasGeminiFallback = Boolean(createGeminiClient('v1beta') || createGeminiClient('v1'));
      if (!groqKey && !hasGeminiFallback) {
        res.status(400).json({
          missingKey: 'GROQ_API_KEY',
          errorMy: 'GROQ_API_KEY သို့မဟုတ် GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် ထည့်သွင်းပါ',
        });
        return;
      }

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'အရင်းအမြစ် ဗီဒီယိုဖိုင် မတွေ့ပါ' });
        return;
      }

      const forceTranscribe = req.body?.force === true;
      const asyncRequested = req.body?.async === true || String(req.query?.async || '') === '1';
      const requestedJobId = cleanSessionId(String(req.body?.jobId || ''));
      const sourceSig = await getFileSignature(sourcePath);
      const isSampleSession = fs.existsSync(path.join(dir, 'is_sample.flag'));
      const transcribeCacheKey = buildMediaCacheKey('api', dir, sourceSig, {
        route: 'transcribe',
        isSampleSession,
      });

      if (!forceTranscribe) {
        const memHit = perfCache.apiResultCache.get(transcribeCacheKey) as
          | {
              transcript: string;
              segments: VideoTimelineSegment[];
              timelineSegments: VideoTimelineSegment[];
              durationSeconds: number;
            }
          | undefined;
        if (memHit) {
          if (asyncRequested) {
            const cachedJob = durableJobs.createOrReuseJob({
              jobId: requestedJobId || undefined,
              sessionId,
              kind: 'transcribe',
              labelMy: 'Cached အသံစာသား ရရှိပြီးပါပြီ',
              totalSegments: memHit.segments.length,
            });
            const completedSnap = durableJobs.complete(
              cachedJob.snapshot.jobId,
              'Cached အသံစာသား ရရှိပြီးပါပြီ',
              memHit
            );
            res.status(202).json({
              async: true,
              cached: true,
              jobId: cachedJob.snapshot.jobId,
              status: 'completed',
              pollUrl: `/api/jobs/${cachedJob.snapshot.jobId}?sessionId=${encodeURIComponent(sessionId)}`,
              snapshot: completedSnap,
            });
            return;
          }
          res.json(memHit);
          return;
        }
      }

      const meta = await probeVideo(sourcePath);
      const { snapshot, reused } = durableJobs.createOrReuseJob({
        jobId: requestedJobId || undefined,
        sessionId,
        kind: 'transcribe',
        labelMy: 'Groq ASR ဖြင့် အသံနှင့် Timestamp များ ခွဲထုတ်ရန် ပြင်ဆင်နေသည်...',
        stage: 'queued',
        step: 1,
        totalSteps: 4,
        dedupFingerprint: forceTranscribe ? undefined : transcribeCacheKey,
      });

      const runTask = async () => {
        const payload = await runDurableTranscribeJob({
          jobId: snapshot.jobId,
          sessionId,
          dir,
          sourcePath,
          sourceSig,
          isSampleSession,
          forceTranscribe,
          meta,
          groqKey,
          groqInvalidKeys,
          hasGeminiFallback,
          apiConcurrency: getApiConcurrency(3),
          ffmpegThreads: FFMPEG_THREADS,
          jobStore: durableJobs,
          execFileAsync,
          probeAudioDuration,
          transcribeWithGemini: transcribeAudioBufferWithGemini,
        });
        perfCache.apiResultCache.set(transcribeCacheKey, payload);
        return payload;
      };

      if (asyncRequested) {
        if (!reused) {
          const bgJobKey = beginSessionJob(sessionId);
          void runTask()
            .catch((err) => {
              const classified = classifyApiError(err);
              durableJobs.fail(snapshot.jobId, {
                httpStatus: classified.httpStatus,
                code: classified.code,
                recoverable: classified.recoverable,
                messageMy: classified.messageMy,
                details: classified.details,
              });
            })
            .finally(() => {
              endSessionJob(bgJobKey);
            });
        }
        res.status(202).json({
          async: true,
          reused,
          jobId: snapshot.jobId,
          status: snapshot.status,
          pollUrl: `/api/jobs/${snapshot.jobId}?sessionId=${encodeURIComponent(sessionId)}`,
          snapshot,
        });
        return;
      }

      jobKey = beginSessionJob(sessionId);
      const resultPayload = forceTranscribe
        ? await runTask()
        : await perfCache.coalescer.run(transcribeCacheKey, runTask);

      res.json(resultPayload);
    } catch (error) {
      const classified = classifyApiError(error);
      const status =
        classified.httpStatus ||
        (classified.code === 'BAD_REQUEST'
          ? 400
          : classified.code === 'AUTH_ERROR'
            ? 401
            : classified.code === 'RATE_LIMIT'
              ? 429
              : 500);
      console.error('Transcribe error:', classified.details || error);
      res.status(status).json({
        errorCode: classified.code,
        recoverable: classified.recoverable,
        errorMy: classified.messageMy,
      });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 7. Step 3, 5, 8: Chunked Long-Video Gemini Script & Contextual Translation Pipeline
  // Supports both synchronous (200) and non-blocking async (?async=1 or body.async=true -> 202 Accepted)
  app.post('/api/generate-script', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'generate-script', 30, 60_000)) return;
      const sessionIdForAuth = cleanSessionId(String(req.body?.sessionId || ''));
      if (sessionIdForAuth && !verifySessionRequest(req, res, sessionIdForAuth, false)) return;

      const ai = createGeminiClient();
      if (!ai) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် GEMINI_API_KEY ထည့်သွင်းပါ',
        });
        return;
      }

      const transcript = String(req.body?.transcript || '').trim();
      const tool = (req.body?.tool || 'recap') as StudioTool;
      const voiceStyle = normalizeMyanmarVoiceId(req.body?.voiceStyle);
      const rawSpeedInput = req.body?.voiceSpeed ?? req.body?.speed ?? 1.0;
      const voiceSpeed: VoiceSpeed = parseVoiceSpeedInput(rawSpeedInput);
      const durationSeconds = Math.max(1, Number(req.body?.durationSeconds || 12));
      const videoWidth = Math.max(160, Number(req.body?.videoWidth || 1280));
      const videoHeight = Math.max(160, Number(req.body?.videoHeight || 720));

      const aiBeta = createGeminiClient('v1beta') || ai;
      const scriptCandidates: GeminiCallerCandidate[] = [
        { client: ai, apiVersion: 'v1', model: 'gemini-4-hydrogen' },
        { client: aiBeta, apiVersion: 'v1beta', model: 'gemini-4-hydrogen' },
        { client: aiBeta, apiVersion: 'v1beta', model: 'gemini-3.1-flash-lite' },
        { client: ai, apiVersion: 'v1', model: 'gemini-3.1-flash-lite' },
      ];

      const forceScript = req.body?.force === true;
      const asyncRequested = req.body?.async === true || String(req.query?.async || '') === '1';
      const requestedJobId = cleanSessionId(String(req.body?.jobId || ''));
      const effectiveSessionId = sessionIdForAuth || 'anon_session';
      const scriptDir = sessionIdForAuth ? getSessionDir(sessionIdForAuth) : '';
      const scriptSrcPath = scriptDir ? path.join(scriptDir, 'source.mp4') : '';
      const scriptSrcSig = scriptSrcPath && fs.existsSync(scriptSrcPath) ? await getFileSignature(scriptSrcPath) : 'nosrc';
      const scriptCacheKey = buildMediaCacheKey('api', scriptDir || 'anon', scriptSrcSig, {
        route: 'generate-script',
        tool,
        voiceStyle,
        voiceSpeed,
        durationSeconds,
        videoWidth,
        videoHeight,
        hybridMixMode: req.body?.hybridMixMode || null,
        defaultGender: req.body?.defaultGender || null,
        multiVoiceCastEnabled: req.body?.multiVoiceCastEnabled !== false,
        videoTitle: req.body?.videoTitle || '',
        transcriptHash: computeHashKey(transcript),
        segmentsHash: computeHashKey(req.body?.timelineSegments || req.body?.segments || []),
        scenesHash: computeHashKey(req.body?.scenes || []),
      });

      if (!forceScript) {
        const cachedScript = perfCache.apiResultCache.get(scriptCacheKey) as Record<string, unknown> | undefined;
        if (cachedScript) {
          const freshUrls = sessionIdForAuth ? signSubtitleExportUrls(sessionIdForAuth) : {};
          const fullCached = { ...cachedScript, ...freshUrls };
          if (asyncRequested) {
            const cachedJob = durableJobs.createOrReuseJob({
              jobId: requestedJobId || undefined,
              sessionId: effectiveSessionId,
              kind: 'translate_script',
              labelMy: 'Cached ဇာတ်ညွှန်း ရရှိပြီးပါပြီ',
            });
            const completedSnap = durableJobs.complete(
              cachedJob.snapshot.jobId,
              'Cached ဇာတ်ညွှန်း ရရှိပြီးပါပြီ',
              fullCached
            );
            res.status(202).json({
              async: true,
              cached: true,
              jobId: cachedJob.snapshot.jobId,
              status: 'completed',
              pollUrl: `/api/jobs/${cachedJob.snapshot.jobId}?sessionId=${encodeURIComponent(effectiveSessionId)}`,
              snapshot: completedSnap,
            });
            return;
          }
          res.json(fullCached);
          return;
        }
      }

      const incomingSegmentsCount = Array.isArray(req.body?.timelineSegments)
        ? (req.body.timelineSegments as Array<{ kind?: string }>).filter((s) => s.kind !== 'silence').length
        : Array.isArray(req.body?.segments)
          ? req.body.segments.length
          : 0;

      const { snapshot, reused } = durableJobs.createOrReuseJob({
        jobId: requestedJobId || undefined,
        sessionId: effectiveSessionId,
        kind: 'translate_script',
        labelMy: 'Gemini Chunk-Based ဘာသာပြန် Engine စတင်နေသည်...',
        stage: 'queued',
        step: 2,
        totalSteps: 4,
        totalSegments: incomingSegmentsCount,
        dedupFingerprint: forceScript ? undefined : scriptCacheKey,
        requestPayload: req.body as Record<string, unknown>,
      });

      const executeScriptWork = async () => {
        const outcome = await runDurableScriptTranslationJob({
          jobId: snapshot.jobId,
          sessionId: effectiveSessionId,
          dir: scriptDir,
          body: (req.body || {}) as Record<string, unknown>,
          candidates: scriptCandidates,
          cooldowns: geminiCooldowns,
          apiConcurrency: getApiConcurrency(4),
          jobStore: durableJobs,
          persistSubtitleFiles: persistSessionSubtitleFiles,
          signSubtitleUrls: signSubtitleExportUrls,
        });
        if (outcome.status === 200 && outcome.cacheable) {
          perfCache.apiResultCache.set(scriptCacheKey, outcome.body);
        }
        return outcome;
      };

      if (asyncRequested) {
        if (!reused) {
          const bgJobKey = beginSessionJob(effectiveSessionId);
          void executeScriptWork()
            .catch((err) => {
              const classified = classifyApiError(err);
              durableJobs.fail(snapshot.jobId, {
                httpStatus: classified.httpStatus,
                code: classified.code,
                recoverable: classified.recoverable,
                messageMy: classified.messageMy,
                details: classified.details,
              });
            })
            .finally(() => {
              endSessionJob(bgJobKey);
            });
        }
        res.status(202).json({
          async: true,
          reused,
          jobId: snapshot.jobId,
          status: snapshot.status,
          pollUrl: `/api/jobs/${snapshot.jobId}?sessionId=${encodeURIComponent(effectiveSessionId)}`,
          snapshot,
        });
        return;
      }

      jobKey = beginSessionJob(effectiveSessionId);
      const scriptOutcome = forceScript
        ? await executeScriptWork()
        : await perfCache.coalescer.run(scriptCacheKey, executeScriptWork);

      if (scriptOutcome.status === 200 && scriptOutcome.cacheable) {
        const freshUrls = sessionIdForAuth ? signSubtitleExportUrls(sessionIdForAuth) : {};
        res.json({ ...scriptOutcome.body, ...freshUrls });
        return;
      }
      res.status(scriptOutcome.status).json(scriptOutcome.body);
    } catch (error) {
      const classified = classifyApiError(error);
      const status =
        classified.httpStatus ||
        (classified.code === 'BAD_REQUEST'
          ? 400
          : classified.code === 'AUTH_ERROR'
            ? 401
            : classified.code === 'RATE_LIMIT'
              ? 429
              : classified.code === 'SERVER_TRANSIENT' || classified.code === 'NETWORK_ERROR'
                ? 503
                : 500);
      console.error('Gemini script error:', classified.details || (error instanceof Error ? error.message : error));
      res.status(status).json({
        errorCode: classified.code,
        recoverable: classified.recoverable,
        ...(classified.retryAfterSeconds ? { retryAfterSeconds: classified.retryAfterSeconds } : {}),
        errorMy: classified.messageMy,
      });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 7a-2. Targeted Single-Line Subtitle AI Regeneration (Regenerates ONLY 1 selected caption line cleanly)
  app.post('/api/regenerate-subtitle', async (req: Request, res: Response) => {
    try {
      if (!checkRouteRateLimit(req, res, 'regenerate-subtitle', 30, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const ai = createGeminiClient('v1beta') || createGeminiClient();
      if (!ai) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် ထည့်သွင်းပါ',
        });
        return;
      }

      const captionId = String(req.body?.captionId || '').trim();
      const incomingCaptions = Array.isArray(req.body?.captions)
        ? (req.body.captions as CaptionSegment[])
        : [];
      const targetIdx = incomingCaptions.findIndex((c) => c.id === captionId);
      if (targetIdx < 0) {
        res.status(404).json({ errorMy: 'ပြင်ဆင်မည့် စာတန်းအပိုင်း မတွေ့ပါ' });
        return;
      }

      const targetCap = incomingCaptions[targetIdx];
      const prevCap = targetIdx > 0 ? incomingCaptions[targetIdx - 1] : null;
      const nextCap = targetIdx + 1 < incomingCaptions.length ? incomingCaptions[targetIdx + 1] : null;
      const windowDur = Math.max(0.4, Number(targetCap.end || 1) - Number(targetCap.start || 0));
      const maxWords = Math.max(3, Math.round(windowDur * 2.5));
      const instruction = String(req.body?.instruction || '').trim();

      const prompt = `Rewrite/improve ONLY this single Burmese subtitle line cleanly while keeping surrounding context coherent.
Time window: [${Number(targetCap.start).toFixed(2)}s -> ${Number(targetCap.end).toFixed(2)}s] (${windowDur.toFixed(2)}s), TARGET_WORDS=${maxWords}.
${prevCap ? `Previous line: "${prevCap.text}"` : ''}
Target original English/context: "${targetCap.originalText || ''}"
Current Burmese line: "${targetCap.text}"
${nextCap ? `Next line: "${nextCap.text}"` : ''}
${instruction ? `User preference: ${instruction}` : ''}

Return STRICT JSON: { "myanmarText": string, "emoji": string } with natural spoken Burmese under 2 lines.`;

      const resp = await withTransientRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'You refine single Burmese subtitle lines crisply within their exact timestamp duration. Return strict JSON { "myanmarText": string, "emoji": string }.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                myanmarText: { type: Type.STRING },
                emoji: { type: Type.STRING },
              },
              required: ['myanmarText', 'emoji'],
            },
          },
        })
      );

      const parsed = JSON.parse((resp?.text || '{}').trim()) as { myanmarText?: string; emoji?: string };
      const updatedText = String(parsed.myanmarText || targetCap.text).replace(/\n+/g, ' ').trim();
      const updatedEmoji = String(parsed.emoji || targetCap.emoji || '🎬').trim() || '🎬';

      const videoWidth = Math.max(320, Number(req.body?.videoWidth || 1280));
      const videoHeight = Math.max(240, Number(req.body?.videoHeight || 720));
      const nextRaw = incomingCaptions.map((c, i) =>
        i === targetIdx ? { ...c, text: updatedText, emoji: updatedEmoji } : c
      );
      const finalCaptions = splitLongCaptionsToMaxTwoLines(nextRaw, { videoWidth, videoHeight });
      const dir = getSessionDir(sessionId);
      persistSessionSubtitleFiles(dir, finalCaptions, videoWidth, videoHeight);
      const exportUrls = signSubtitleExportUrls(sessionId);

      res.json({
        ok: true,
        updatedCaptionId: captionId,
        captions: finalCaptions,
        scriptMy: finalCaptions.map((c) => c.text.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '),
        ...exportUrls,
      });
    } catch (error) {
      if (isQuotaRateLimitError(error)) {
        const retrySec = extractRetryAfterSeconds(error) || 35;
        res.status(429).json({
          retryAfterSeconds: retrySec,
          errorMy: `Gemini AI ခေတ္တပြည့်နေပါသည် — ${retrySec} စက္ကန့်အကြာ ထပ်မံကြိုးစားပါ`,
        });
        return;
      }
      console.error('Regenerate single subtitle error:', error);
      res.status(500).json({ errorMy: 'စာတန်း ၁ ကြောင်း ပြန်လည်ရေးသားရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  // 7a-3. Movie Recap Targeted Single-Beat Repair (repairs ONLY 1 beat without full re-generation)
  app.post('/api/recap/repair-beat', async (req: Request, res: Response) => {
    try {
      if (!checkRouteRateLimit(req, res, 'recap-repair-beat', 20, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const ai = createGeminiClient('v1beta') || createGeminiClient();
      if (!ai) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ',
        });
        return;
      }

      const dir = getSessionDir(sessionId);
      const recapBeatsPath = path.join(dir, 'recap_beats.json');
      if (!fs.existsSync(recapBeatsPath)) {
        res.status(404).json({ errorMy: 'ပြင်ဆင်ရန် Movie Recap ဇာတ်ညွှန်းဒေတာ မတွေ့သေးပါ' });
        return;
      }

      const saved = JSON.parse(fs.readFileSync(recapBeatsPath, 'utf8')) as {
        beats: RecapBeat[];
        segments: RecapGeneratedSegment[];
        scenes: SceneSummary[];
        verifiedCharacters: VerifiedCharacterProfile[];
        characterRegistry: CharacterRegistryEntry[];
        timestampedSegments: TimestampedTranscriptItem[];
        storyAnalysisMy: string;
        durationSeconds: number;
      };

      const requestedBeatId = String(req.body?.beatId || '').trim();
      const targetBeat =
        saved.beats.find((b) => b.id === requestedBeatId) ||
        saved.beats[saved.beats.length - 1] ||
        saved.beats[0];
      if (!targetBeat) {
        res.status(404).json({ errorMy: 'ပြင်ဆင်မည့် Recap အပိုင်း မတွေ့ပါ' });
        return;
      }

      const targetSeg = saved.segments.find((s) => s.id === targetBeat.id) || {
        id: targetBeat.id,
        myanmarText: '',
        emoji: '🎬',
      };
      const targetScene =
        saved.scenes.find((sc) => sc.sceneId === targetBeat.sceneId) ||
        saved.scenes[0] ||
        null;

      const issueSummary =
        String(req.body?.issueSummary || '').trim() ||
        'Keep character names consistent, preserve chronological story accuracy, and stay closely synced to the beat word target.';

      const bundle = buildRecapSingleBeatRepairPrompt({
        beat: targetBeat,
        currentText: targetSeg.myanmarText,
        issueHintMy: issueSummary,
        scenes: targetScene ? [targetScene] : saved.scenes || [],
        characterRegistry: saved.characterRegistry || [],
        verifiedCharacters: saved.verifiedCharacters || [],
      });

      const resp = await withTransientRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: bundle.prompt,
          config: {
            systemInstruction: bundle.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                myanmarText: { type: Type.STRING },
                emoji: { type: Type.STRING },
              },
              required: ['id', 'myanmarText', 'emoji'],
            },
          },
        })
      );

      const repaired = JSON.parse((resp?.text || '{}').trim()) as {
        id?: string;
        myanmarText?: string;
        emoji?: string;
      };
      const updatedSegments = saved.segments.map((s) =>
        s.id === targetBeat.id
          ? {
              id: targetBeat.id,
              myanmarText: normalizeBurmeseText(String(repaired.myanmarText || s.myanmarText).trim()),
              emoji: String(repaired.emoji || s.emoji || '🎬').trim() || '🎬',
            }
          : s
      );

      fs.writeFileSync(
        recapBeatsPath,
        JSON.stringify({ ...saved, segments: updatedSegments, updatedAt: Date.now() }),
        'utf8'
      );

      const sceneMappings = buildRecapSceneMappings({
        beats: saved.beats,
        segments: updatedSegments,
        scenes: saved.scenes || [],
        verifiedCharacters: saved.verifiedCharacters || [],
        characterRegistry: saved.characterRegistry || [],
      });
      const qualityValidation = validateRecapQuality({
        beats: saved.beats,
        segments: updatedSegments,
        mappings: sceneMappings,
        originalVideoDuration: saved.durationSeconds || 12,
        actualTtsDuration: 0,
        videoPlaybackRate: 1.0,
        silenceCutApplied: false,
        verifiedCharacters: saved.verifiedCharacters || [],
        characterRegistry: saved.characterRegistry || [],
        timestampedSegments: saved.timestampedSegments || [],
        hasTtsAudio: false,
      });

      const rawCaptions: CaptionSegment[] = buildOriginalAudioCaptions(
        saved.beats.map((b, idx) => ({
          id: `cap_${updatedSegments[idx]?.id || b.id}`,
          start: b.start,
          end: b.end,
          text: String(updatedSegments[idx]?.myanmarText || b.contextText).trim(),
          emoji: String(updatedSegments[idx]?.emoji || '🎬').trim() || '🎬',
        }))
      );
      const captions = splitLongCaptionsToMaxTwoLines(rawCaptions, {
        videoWidth: Math.max(320, Number(req.body?.videoWidth || 1280)),
        videoHeight: Math.max(240, Number(req.body?.videoHeight || 720)),
      });
      persistSessionSubtitleFiles(dir, captions);
      const exportUrls = signSubtitleExportUrls(sessionId);

      res.json({
        ok: true,
        repairedBeatId: targetBeat.id,
        scriptMy: updatedSegments.map((s) => s.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '),
        captions,
        sceneMappings,
        characterRegistry: saved.characterRegistry || [],
        qualityValidation,
        ...exportUrls,
      });
    } catch (error) {
      if (isQuotaRateLimitError(error)) {
        const retrySec = extractRetryAfterSeconds(error) || 35;
        res.status(429).json({
          retryAfterSeconds: retrySec,
          errorMy: `Gemini AI ခေတ္တပြည့်နေပါသည် — ${retrySec} စက္ကန့်အကြာ ထပ်မံကြိုးစားပါ`,
        });
        return;
      }
      console.error('Recap single beat repair error:', error);
      res.status(500).json({ errorMy: 'Recap အပိုင်း ၁ ခု ပြင်ဆင်ရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  // 7a-4. Hybrid Pro Single-Beat AI Repair (revises narration OR dialogue beat with character continuity)
  app.post('/api/hybrid-pro/repair-beat', async (req: Request, res: Response) => {
    try {
      if (!checkRouteRateLimit(req, res, 'hybrid-repair-beat', 25, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const ai = createGeminiClient('v1beta') || createGeminiClient();
      if (!ai) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် ထည့်သွင်းပါ',
        });
        return;
      }

      const dir = getSessionDir(sessionId);
      const statePath = path.join(dir, 'hybrid_pro_state.json');
      let saved: {
        beats?: HybridProBeat[];
        scenes?: SceneSummary[];
        characterRegistry?: CharacterRegistryEntry[];
        storyAnalysisMy?: string;
        durationSeconds?: number;
      } = {};
      if (fs.existsSync(statePath)) {
        try {
          saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        } catch {
          saved = {};
        }
      }

      const incomingBeats = Array.isArray(req.body?.hybridBeats)
        ? (req.body.hybridBeats as HybridProBeat[])
        : saved.beats || [];
      if (incomingBeats.length === 0) {
        res.status(404).json({ errorMy: 'Hybrid Pro beat စာရင်း မတွေ့ရှိပါ' });
        return;
      }

      const beatId = String(req.body?.beatId || '').trim();
      const beatIdx = incomingBeats.findIndex((b) => b.id === beatId);
      const targetIdx = beatIdx >= 0 ? beatIdx : 0;
      const targetBeat = incomingBeats[targetIdx];
      const registry = Array.isArray(req.body?.characterRegistry)
        ? (req.body.characterRegistry as CharacterRegistryEntry[])
        : saved.characterRegistry || [];
      const storyOverview = String(req.body?.storyAnalysisMy || saved.storyAnalysisMy || '').trim();
      const instruction = String(req.body?.instruction || '').trim();

      const bundle = buildHybridProSingleBeatRepairPrompt({
        beat: targetBeat,
        previousBeat: targetIdx > 0 ? incomingBeats[targetIdx - 1] : null,
        nextBeat: targetIdx + 1 < incomingBeats.length ? incomingBeats[targetIdx + 1] : null,
        characterRegistry: registry,
        storyAnalysisMy: storyOverview,
        instruction,
      });

      const repairModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
      let rawText = '';
      for (const modelName of repairModels) {
        try {
          const resp = await withTransientRetry(() =>
            ai.models.generateContent({
              model: modelName,
              contents: bundle.prompt,
              config: {
                systemInstruction: bundle.systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    role: { type: Type.STRING },
                    characterName: { type: Type.STRING },
                    characterGender: { type: Type.STRING },
                    myanmarText: { type: Type.STRING },
                    emoji: { type: Type.STRING },
                  },
                  required: ['role', 'characterName', 'characterGender', 'myanmarText', 'emoji'],
                },
              },
            })
          );
          if (resp?.text?.trim()) {
            rawText = resp.text.trim();
            break;
          }
        } catch (err) {
          if (isQuotaRateLimitError(err)) continue;
          if (isModelNotFoundError(err)) continue;
          throw err;
        }
      }

      if (!rawText) {
        res.status(503).json({ errorMy: 'Gemini AI ခေတ္တမအားလပ်ပါ — ခေတ္တစောင့်ပြီး ထပ်မံနှိပ်ပေးပါ' });
        return;
      }

      const repaired = JSON.parse(rawText) as {
        role?: string;
        characterName?: string;
        characterGender?: string;
        myanmarText?: string;
        emoji?: string;
      };
      const repairedRole: HybridProBeatRole =
        String(repaired.role || targetBeat.role).trim().toLowerCase() === 'dialogue' ? 'dialogue' : 'narration';
      const repairedGender: VoiceGender =
        String(repaired.characterGender || targetBeat.characterGender).trim().toLowerCase() === 'male'
          ? 'male'
          : 'female';
      const updatedBeat: HybridProBeat = {
        ...targetBeat,
        role: repairedRole,
        characterName:
          repairedRole === 'dialogue'
            ? String(repaired.characterName || targetBeat.characterName || '').trim()
            : '',
        characterGender: repairedGender,
        myanmarText: normalizeBurmeseText(String(repaired.myanmarText || targetBeat.myanmarText).trim()),
        emoji: String(repaired.emoji || targetBeat.emoji || '🎬').trim() || '🎬',
        ttsStatus: 'pending',
      };

      const updatedBeats = incomingBeats.map((b, idx) => (idx === targetIdx ? updatedBeat : b));
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          ...saved,
          beats: updatedBeats,
          characterRegistry: registry,
          storyAnalysisMy: storyOverview,
          updatedAt: Date.now(),
        }),
        'utf8'
      );

      const rawCaptions: CaptionSegment[] = buildOriginalAudioCaptions(
        updatedBeats.map((b) => ({
          id: `cap_${b.id}`,
          start: b.start,
          end: b.end,
          text: b.myanmarText,
          emoji: b.emoji || (b.role === 'dialogue' ? '💬' : '🎬'),
          ...(b.role === 'dialogue' && b.characterName ? { originalText: b.characterName } : {}),
        }))
      );
      const captions = splitLongCaptionsToMaxTwoLines(rawCaptions, {
        videoWidth: Math.max(320, Number(req.body?.videoWidth || 1280)),
        videoHeight: Math.max(240, Number(req.body?.videoHeight || 720)),
      });
      persistSessionSubtitleFiles(dir, captions);
      const exportUrls = signSubtitleExportUrls(sessionId);

      res.json({
        ok: true,
        repairedBeatId: updatedBeat.id,
        beat: updatedBeat,
        hybridBeats: updatedBeats,
        scriptMy: normalizeBurmeseText(
          updatedBeats.map((b) => b.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' ')
        ),
        captions,
        ...exportUrls,
      });
    } catch (error) {
      if (isQuotaRateLimitError(error)) {
        const retrySec = extractRetryAfterSeconds(error) || 35;
        res.status(429).json({
          retryAfterSeconds: retrySec,
          errorMy: `Gemini AI ခေတ္တပြည့်နေပါသည် — ${retrySec} စက္ကန့်အကြာ ထပ်မံကြိုးစားပါ`,
        });
        return;
      }
      console.error('Hybrid Pro repair beat error:', error);
      res.status(500).json({ errorMy: 'Hybrid Pro beat ပြင်ဆင်ရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  // 7b. Live Free Gemini AI Voice Preview (caches short sample clips cleanly per voice + gender)
  const VOICE_PREVIEW_DIR = path.join(SAMPLE_CACHE_DIR, 'voice_previews');
  fs.mkdirSync(VOICE_PREVIEW_DIR, { recursive: true });

  app.get('/api/preview-voice/file/:filename', (req: Request, res: Response) => {
    const filename = path.basename(String(req.params.filename || '')).replace(/[^a-zA-Z0-9._-]/g, '');
    const filePath = path.join(VOICE_PREVIEW_DIR, filename);
    if (!filename || !fs.existsSync(filePath)) {
      res.status(404).json({ errorMy: 'အသံနမူနာဖိုင် မတွေ့ပါ' });
      return;
    }
    res.sendFile(filePath);
  });

  app.post('/api/preview-voice', async (req: Request, res: Response) => {
    const rawSpeed = req.body?.speed ?? req.body?.voiceSpeed ?? 1.0;
    const speed: VoiceSpeed = parseVoiceSpeedInput(rawSpeed);
    const safeSpeedTag = String(getVoiceSpeedFactor(speed).toFixed(2)).replace('.', '_');
    const rawGenderForFallback = String(req.body?.voiceGender || '').toLowerCase();
    const requestedGender: VoiceGender | null =
      rawGenderForFallback === 'male' ? 'male' : rawGenderForFallback === 'female' ? 'female' : null;
    const explicitVoiceId = req.body?.voiceId ?? req.body?.edgeVoiceId;

    const renderEdgePreviewPayload = async (customSampleText?: string) => {
      const edgeVoiceId = resolveEdgeVoiceForGender(requestedGender, explicitVoiceId);
      const edgeMeta = EDGE_BURMESE_VOICES[edgeVoiceId];
      const voiceGender = edgeMeta.gender;
      const sampleText = String(customSampleText || edgeMeta.sampleTextMy).trim();

      const filename = `preview_edge_${edgeVoiceId}_${safeSpeedTag}.wav`;
      const outPath = path.join(VOICE_PREVIEW_DIR, filename);

      let needsGenerate = !fs.existsSync(outPath) || fs.statSync(outPath).size < 2000;
      if (!needsGenerate) {
        try {
          await validateAudibleSpeechFile(outPath, 'Cached Edge Voice Preview');
        } catch {
          needsGenerate = true;
        }
      }

      if (needsGenerate) {
        const rawTmpPath = path.join(VOICE_PREVIEW_DIR, `raw_${filename}.mp3`);
        await synthesizeEdgeTtsAudioToFile(sampleText, edgeVoiceId, rawTmpPath);
        const postFilter = getAudioTtsPostFilter(speed);
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          rawTmpPath,
          ...(postFilter ? ['-af', postFilter] : []),
          '-ac',
          '1',
          '-ar',
          '48000',
          outPath,
        ]);
        fs.rmSync(rawTmpPath, { force: true });
        await validateAudibleSpeechFile(outPath, `Edge Voice Preview (${edgeVoiceId})`);
      }

      return {
        audioUrl: `/api/preview-voice/file/${filename}`,
        ttsEngine: 'edge-tts' as const,
        voiceId: edgeVoiceId,
        voiceGender,
        sampleTextMy: sampleText,
      };
    };

    try {
      if (!checkRouteRateLimit(req, res, 'preview-voice', 30, 60_000)) return;
      const ttsEngine: TtsEngineId = normalizeTtsEngineId(req.body?.ttsEngine ?? req.body?.engine);

      if (ttsEngine === 'edge-tts') {
        const payload = await renderEdgePreviewPayload(req.body?.sampleTextMy);
        res.json(payload);
        return;
      }

      const ai = createGeminiClient();
      if (!ai) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် GEMINI_API_KEY ထည့်သွင်းပါ',
        });
        return;
      }

      const voiceStyle = normalizeMyanmarVoiceId(req.body?.voiceStyle);
      const voiceMeta = getGeminiFreeVoice(voiceStyle);
      const rawGender = String(req.body?.voiceGender || 'female').toLowerCase();
      const voiceGender: VoiceGender = rawGender === 'male' ? 'male' : 'female';

      const filename = `preview_gemini_${voiceMeta.id}_${voiceGender}_${safeSpeedTag}.wav`;
      const outPath = path.join(VOICE_PREVIEW_DIR, filename);

      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 2000) {
        const rawBytes = await synthesizeGeminiTtsAudio(
          voiceMeta.sampleTextMy,
          speed,
          false,
          voiceMeta.id,
          voiceGender
        );
        const rawTmpPath = path.join(VOICE_PREVIEW_DIR, `raw_${filename}`);
        fs.writeFileSync(rawTmpPath, Buffer.from(rawBytes));
        const postFilter = getAudioTtsPostFilter(speed);
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          rawTmpPath,
          ...(postFilter ? ['-af', postFilter] : []),
          '-ac',
          '1',
          '-ar',
          '48000',
          outPath,
        ]);
        fs.rmSync(rawTmpPath, { force: true });
        await validateAudibleSpeechFile(outPath, 'Gemini Voice Preview');
      }

      res.json({
        audioUrl: `/api/preview-voice/file/${filename}`,
        ttsEngine: 'gemini-tts',
        voiceStyle: voiceMeta.id,
        voiceGender,
        sampleTextMy: voiceMeta.sampleTextMy,
      });
    } catch (error) {
      if (isAuthCredentialError(error)) {
        const authPayload = buildGeminiAuthErrorPayload(error, true);
        console.warn(
          `Voice preview auth issue (${authPayload.body.leakedKey ? 'leaked GEMINI_API_KEY' : 'invalid GEMINI_API_KEY'}) — attempting Edge Burmese Neural fallback`
        );
        try {
          const fallbackPayload = await renderEdgePreviewPayload();
          res.json({
            ...fallbackPayload,
            fallbackUsed: true,
            requestedEngine: 'gemini-tts',
            authError: true,
            leakedKey: authPayload.body.leakedKey,
            fallbackNoticeMy: authPayload.body.leakedKey
              ? 'GEMINI_API_KEY ပေါက်ကြားထားသဖြင့် API Key အသစ် ပြောင်းထည့်ရန် လိုအပ်ပါသည်။ ယာယီအနေဖြင့် Edge Burmese Neural အသံနမူနာကို ဖွင့်ပြပေးထားပါသည်။'
              : 'GEMINI_API_KEY မမှန်ကန်သဖြင့် ယာယီအနေဖြင့် Edge Burmese Neural အသံနမူနာကို ဖွင့်ပြပေးထားပါသည်။',
          });
          return;
        } catch {
          res.status(authPayload.status).json(authPayload.body);
          return;
        }
      }
      if (error instanceof EdgeTtsProviderError) {
        res.status(502).json({
          providerError: true,
          ttsEngine: 'edge-tts',
          voiceId: error.voiceId,
          errorMy: error.message,
        });
        return;
      }
      if (error instanceof TtsQuotaError) {
        res.status(429).json({
          rateLimited: true,
          retryAfterSeconds: error.retryAfterSeconds,
          errorMy: `Gemini TTS ခေတ္တပြည့်နေပါသည် — ${error.retryAfterSeconds} စက္ကန့်အကြာ ထပ်မံစမ်းသပ်ပါ`,
        });
        return;
      }
      console.error('Voice preview error:', error);
      res.status(500).json({
        errorMy:
          error instanceof Error
            ? `အသံနမူနာ ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်: ${error.message}`
            : 'AI အသံနမူနာ ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်',
      });
    }
  });

  // 8. Step 4: Per-Speaking-Segment TTS (Edge Burmese Neural API-key-free OR Gemini TTS) + Duration-Locked Sync
  app.post('/api/generate-tts', async (req: Request, res: Response) => {
    let jobKey = '';
    const rawJobId = cleanSessionId(String(req.body?.jobId || ''));
    let activeSessionId = '';
    let jobSignal: AbortSignal | undefined;
    const onResClose = () => {
      if (!res.writableFinished && rawJobId && activeSessionId) {
        perfCache.jobs.cancel(rawJobId, activeSessionId);
      }
    };
    try {
      if (!checkRouteRateLimit(req, res, 'generate-tts', 20, 60_000)) return;
      const ttsEngine: TtsEngineId = normalizeTtsEngineId(req.body?.ttsEngine ?? req.body?.engine);
      if (ttsEngine === 'gemini-tts') {
        const ai = createGeminiClient();
        if (!ai) {
          res.status(400).json({
            missingKey: 'GEMINI_API_KEY',
            errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် GEMINI_API_KEY ထည့်သွင်းပါ',
          });
          return;
        }
      }

      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      const tool = (req.body?.tool || 'dubbing') as StudioTool;
      const scriptMy = String(req.body?.scriptMy || '').trim();
      const rawSpeed = req.body?.speed ?? req.body?.voiceSpeed ?? 1.0;
      const speed: VoiceSpeed = parseVoiceSpeedInput(rawSpeed);
      const voiceStyle = normalizeMyanmarVoiceId(req.body?.voiceStyle);
      const explicitVoiceId = req.body?.voiceId ?? req.body?.edgeVoiceId;
      const incomingCaptions = Array.isArray(req.body?.captions)
        ? (req.body.captions as CaptionSegment[])
        : [];
      const incomingTimeline = Array.isArray(req.body?.timelineSegments)
        ? (req.body.timelineSegments as VideoTimelineSegment[])
        : null;
      const requestedDuration = Number(req.body?.durationSeconds || 12);

      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ — ဗီဒီယိုကို ပြန်လည်ထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;
      activeSessionId = sessionId;
      jobKey = beginSessionJob(sessionId);
      if (rawJobId) {
        jobSignal = perfCache.jobs.start(rawJobId, sessionId, 'tts', 'မြန်မာ AI အသံများ ထုတ်လုပ်နေသည်...', 2, 4);
        res.on('close', onResClose);
      }

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      const videoMeta = fs.existsSync(sourcePath) ? await probeVideo(sourcePath) : null;
      const videoDuration = Math.max(0.5, videoMeta?.duration || requestedDuration || 12);
      const finalWavPath = path.join(dir, 'tts_final.wav');

      // TOOL 3: CAPTIONS ONLY — Keep original audio; never generate AI voice or apply voice speed selection
      if (tool === 'captions') {
        if (rawJobId) perfCache.jobs.complete(rawJobId, 'စာတန်းထိုး အသင့်ဖြစ်ပါပြီ');
        res.json({
          audioUrl: null,
          syncedCaptions: incomingCaptions,
          timelineSegments: [],
          syncSummary: {
            tool: 'captions',
            segmentCount: incomingCaptions.length,
            originalVideoDuration: Number(videoDuration.toFixed(3)),
            aiVoiceDuration: 0,
            finalVideoDuration: Number(videoDuration.toFixed(3)),
            videoPlaybackRate: 1.0,
            voiceSpeed: 1.0,
          } satisfies SyncSummary,
        });
        return;
      }

      let selectedVoiceGender: VoiceGender = 'female';
      let edgeVoiceId: EdgeVoiceId | undefined;
      if (ttsEngine === 'edge-tts') {
        const rawG = String(req.body?.voiceGender ?? req.body?.gender ?? '').trim().toLowerCase();
        const inferredGender: VoiceGender | null =
          rawG === 'male' ? 'male' : rawG === 'female' ? 'female' : null;
        edgeVoiceId = resolveEdgeVoiceForGender(inferredGender, explicitVoiceId);
        selectedVoiceGender = EDGE_BURMESE_VOICES[edgeVoiceId].gender;
      } else {
        const genderValidation = validateVoiceGenderForTool(
          tool,
          req.body?.voiceGender ?? req.body?.gender
        );
        if (!genderValidation.valid) {
          res.status(400).json({ errorMy: genderValidation.errorMy });
          return;
        }
        selectedVoiceGender = genderValidation.gender ?? 'male';
      }

      const ttsPostFilter = getAudioTtsPostFilter(speed);

      const synthesizeToWavFile = async (
        textToSpeak: string,
        outputWavPath: string,
        multiSegment = false,
        tag = 'TTS',
        trimSilenceFilter?: string
      ) => {
        if (jobSignal?.aborted) {
          throw new Error('AbortError: TTS job cancelled');
        }
        if (ttsEngine === 'edge-tts' && edgeVoiceId) {
          const rawMp3Path = `${outputWavPath}.edge.mp3`;
          await synthesizeEdgeTtsAudioToFile(textToSpeak, edgeVoiceId, rawMp3Path);
          const combinedAf = [ttsPostFilter, trimSilenceFilter].filter(Boolean).join(',');
          try {
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawMp3Path,
              ...(combinedAf ? ['-af', combinedAf] : []),
              '-ac',
              '1',
              '-ar',
              '48000',
              outputWavPath,
            ]);
            try {
              await validateAudibleSpeechFile(outputWavPath, `${tag} (Edge ${edgeVoiceId})`);
            } catch (valErr) {
              if (!trimSilenceFilter) throw valErr;
              // Re-encode from local raw MP3 without silenceremove instead of repeating TTS API call
              await execFileAsync('ffmpeg', [
                '-y',
                '-threads',
                '1',
                '-i',
                rawMp3Path,
                ...(ttsPostFilter ? ['-af', ttsPostFilter] : []),
                '-ac',
                '1',
                '-ar',
                '48000',
                outputWavPath,
              ]);
              await validateAudibleSpeechFile(outputWavPath, `${tag} (Edge ${edgeVoiceId})`);
            }
          } finally {
            fs.rmSync(rawMp3Path, { force: true });
          }
          return;
        }

        const rawBytes = await synthesizeGeminiTtsAudio(
          textToSpeak,
          speed,
          multiSegment,
          voiceStyle,
          selectedVoiceGender
        );
        const rawGemPath = `${outputWavPath}.gem.wav`;
        await fs.promises.writeFile(rawGemPath, Buffer.from(rawBytes));
        const combinedAf = [ttsPostFilter, trimSilenceFilter].filter(Boolean).join(',');
        try {
          await execFileAsync('ffmpeg', [
            '-y',
            '-threads',
            '1',
            '-i',
            rawGemPath,
            ...(combinedAf ? ['-af', combinedAf] : []),
            '-ac',
            '1',
            '-ar',
            '48000',
            outputWavPath,
          ]);
          try {
            await validateAudibleSpeechFile(outputWavPath, `${tag} (Gemini TTS)`);
          } catch (valErr) {
            if (!trimSilenceFilter) throw valErr;
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawGemPath,
              ...(ttsPostFilter ? ['-af', ttsPostFilter] : []),
              '-ac',
              '1',
              '-ar',
              '48000',
              outputWavPath,
            ]);
            await validateAudibleSpeechFile(outputWavPath, `${tag} (Gemini TTS)`);
          }
        } finally {
          fs.rmSync(rawGemPath, { force: true });
        }
      };

      const synthesizeWithCustomVoice = async (
        textToSpeak: string,
        outputWavPath: string,
        overrideGender: VoiceGender,
        overrideExplicitEdgeVoiceId: unknown,
        overrideStyle: MyanmarVoiceId,
        multiSegment = false,
        tag = 'Hybrid TTS',
        trimSilenceFilter?: string
      ): Promise<string> => {
        if (jobSignal?.aborted) {
          throw new Error('AbortError: TTS job cancelled');
        }
        const combinedAf = [ttsPostFilter, trimSilenceFilter].filter(Boolean).join(',');
        if (ttsEngine === 'edge-tts') {
          const beatEdgeVoice = resolveEdgeVoiceForGender(overrideGender, overrideExplicitEdgeVoiceId);
          const rawMp3Path = `${outputWavPath}.edge.mp3`;
          await synthesizeEdgeTtsAudioToFile(textToSpeak, beatEdgeVoice, rawMp3Path);
          try {
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawMp3Path,
              ...(combinedAf ? ['-af', combinedAf] : []),
              '-ac',
              '1',
              '-ar',
              '48000',
              outputWavPath,
            ]);
            try {
              await validateAudibleSpeechFile(outputWavPath, `${tag} (Edge ${beatEdgeVoice})`);
            } catch (valErr) {
              if (!trimSilenceFilter) throw valErr;
              await execFileAsync('ffmpeg', [
                '-y',
                '-threads',
                '1',
                '-i',
                rawMp3Path,
                ...(ttsPostFilter ? ['-af', ttsPostFilter] : []),
                '-ac',
                '1',
                '-ar',
                '48000',
                outputWavPath,
              ]);
              await validateAudibleSpeechFile(outputWavPath, `${tag} (Edge ${beatEdgeVoice})`);
            }
          } finally {
            fs.rmSync(rawMp3Path, { force: true });
          }
          return beatEdgeVoice;
        }

        const rawBytes = await synthesizeGeminiTtsAudio(
          textToSpeak,
          speed,
          multiSegment,
          overrideStyle,
          overrideGender
        );
        const rawGemPath = `${outputWavPath}.gem.wav`;
        await fs.promises.writeFile(rawGemPath, Buffer.from(rawBytes));
        try {
          await execFileAsync('ffmpeg', [
            '-y',
            '-threads',
            '1',
            '-i',
            rawGemPath,
            ...(combinedAf ? ['-af', combinedAf] : []),
            '-ac',
            '1',
            '-ar',
            '48000',
            outputWavPath,
          ]);
          try {
            await validateAudibleSpeechFile(outputWavPath, `${tag} (Gemini ${overrideGender})`);
          } catch (valErr) {
            if (!trimSilenceFilter) throw valErr;
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawGemPath,
              ...(ttsPostFilter ? ['-af', ttsPostFilter] : []),
              '-ac',
              '1',
              '-ar',
              '48000',
              outputWavPath,
            ]);
            await validateAudibleSpeechFile(outputWavPath, `${tag} (Gemini ${overrideGender})`);
          }
        } finally {
          fs.rmSync(rawGemPath, { force: true });
        }
        return `gemini:${overrideStyle}:${overrideGender}`;
      };

      // TOOL 1: MOVIE RECAP — Per-beat scene-synchronized Burmese narration + dialogues with dynamic per-scene video speed sync
      if (tool === 'recap') {
        try {
          if (fs.existsSync(path.join(dir, 'timeline_plan.json'))) {
            fs.unlinkSync(path.join(dir, 'timeline_plan.json'));
          }
        } catch {
          // ignore cleanup failure
        }

        interface SavedRecapBeatState {
          beats?: RecapBeat[];
          segments?: RecapGeneratedSegment[];
          scenes?: SceneSummary[];
          verifiedCharacters?: VerifiedCharacterProfile[];
          characterRegistry?: CharacterRegistryEntry[];
          timestampedSegments?: TimestampedTranscriptItem[];
          storyAnalysisMy?: string;
          durationSeconds?: number;
        }
        let savedBeatState: SavedRecapBeatState | null = null;
        const recapBeatsPath = path.join(dir, 'recap_beats.json');
        if (fs.existsSync(recapBeatsPath)) {
          try {
            const parsedState = JSON.parse(fs.readFileSync(recapBeatsPath, 'utf8')) as SavedRecapBeatState;
            if (
              parsedState &&
              Array.isArray(parsedState.beats) &&
              parsedState.beats.length > 0 &&
              Math.abs((parsedState.durationSeconds || videoDuration) - videoDuration) < 2.0
            ) {
              savedBeatState = parsedState;
            }
          } catch {
            savedBeatState = null;
          }
        }

        let recapScenes: SceneSummary[] = Array.isArray(req.body?.scenes)
          ? (req.body.scenes as SceneSummary[])
          : savedBeatState?.scenes || [];
        let recapStoryAnalysisMy = String(
          req.body?.storyAnalysisMy || savedBeatState?.storyAnalysisMy || ''
        ).trim();
        let existingRegistry: CharacterRegistryEntry[] = Array.isArray(req.body?.characterRegistry)
          ? (req.body.characterRegistry as CharacterRegistryEntry[])
          : savedBeatState?.characterRegistry || [];
        const sceneStatePath = path.join(dir, 'scene_analysis_state.json');
        if ((recapScenes.length === 0 || !recapStoryAnalysisMy || existingRegistry.length === 0) && fs.existsSync(sceneStatePath)) {
          try {
            const sState = JSON.parse(fs.readFileSync(sceneStatePath, 'utf8')) as Partial<SceneAnalysisCheckpoint>;
            if (recapScenes.length === 0 && Array.isArray(sState.completedScenes)) {
              recapScenes = sState.completedScenes;
            }
            if (!recapStoryAnalysisMy && typeof sState.storyAnalysisMy === 'string') {
              recapStoryAnalysisMy = sState.storyAnalysisMy;
            }
            if (existingRegistry.length === 0 && Array.isArray(sState.characterRegistry)) {
              existingRegistry = sState.characterRegistry;
            }
          } catch {
            // Ignore optional scene cache error
          }
        }

        let recapTimestamped: TimestampedTranscriptItem[] =
          savedBeatState?.timestampedSegments || [];
        if (recapTimestamped.length === 0 && fs.existsSync(path.join(dir, 'timeline_groq.json'))) {
          try {
            const tl = JSON.parse(fs.readFileSync(path.join(dir, 'timeline_groq.json'), 'utf8')) as VideoTimelineSegment[];
            recapTimestamped = tl
              .filter((s) => s.kind === 'speaking' && String(s.text || '').trim().length > 0)
              .map((s) => ({
                start: Math.max(0, Number(s.start || 0)),
                end: Math.min(videoDuration, Math.max(0, Number(s.end || videoDuration))),
                text: String(s.text).trim(),
              }));
          } catch {
            recapTimestamped = [];
          }
        }

        if (recapScenes.length > 0) {
          recapScenes = assignChronologicalSceneWindows(recapScenes, videoDuration, recapTimestamped);
        }

        const beats: RecapBeat[] =
          savedBeatState?.beats && savedBeatState.beats.length > 0
            ? savedBeatState.beats
            : buildFullRecapBeats(
                recapTimestamped.length > 0
                  ? recapTimestamped
                  : incomingCaptions.map((c) => ({ start: c.start, end: c.end, text: c.text })),
                videoDuration,
                speed,
                { scenes: recapScenes, maxBeats: 24 }
              );

        const cleanScriptSpeech = sanitizeTtsSpeechText(scriptMy);
        const savedSegsText = sanitizeTtsSpeechText(
          (savedBeatState?.segments || []).map((s) => s.myanmarText).join(' ')
        );
        const captionsSpeechText = sanitizeTtsSpeechText(
          incomingCaptions.map((c) => c.text).join(' ')
        );

        const scriptMatchesSaved =
          savedBeatState?.segments &&
          savedBeatState.segments.length === beats.length &&
          (!cleanScriptSpeech ||
            Math.abs(savedSegsText.length - cleanScriptSpeech.length) <=
              Math.max(18, savedSegsText.length * 0.12));

        const captionsMatchBeats =
          incomingCaptions.length === beats.length &&
          (!cleanScriptSpeech ||
            Math.abs(captionsSpeechText.length - cleanScriptSpeech.length) <=
              Math.max(18, captionsSpeechText.length * 0.12));

        let workingSegments: RecapGeneratedSegment[];
        if (scriptMatchesSaved && savedBeatState?.segments) {
          workingSegments = savedBeatState.segments.map((s, idx) => ({
            id: beats[idx]?.id || s.id,
            myanmarText: String(s.myanmarText || '').trim(),
            emoji: String(s.emoji || '🎬').trim() || '🎬',
          }));
        } else if (captionsMatchBeats) {
          workingSegments = beats.map((b, idx) => ({
            id: b.id,
            myanmarText: String(incomingCaptions[idx]?.text || b.contextText).replace(/\n+/g, ' ').trim(),
            emoji: String(incomingCaptions[idx]?.emoji || '🎬').trim() || '🎬',
          }));
        } else {
          workingSegments = distributeEditedScriptAcrossBeats(
            scriptMy ||
              captionsSpeechText ||
              'ဒီဇာတ်ကားထဲက အဓိကအဖြစ်အပျက်ကို ကြည့်လိုက်ရအောင်။',
            beats,
            savedBeatState?.segments || []
          );
        }

        // Ensure at least one beat has speakable Burmese text
        const speakableTotal = workingSegments
          .map((s) => sanitizeTtsSpeechText(s.myanmarText))
          .filter(Boolean).length;
        if (speakableTotal === 0 && beats.length > 0) {
          workingSegments[0] = {
            id: beats[0].id,
            myanmarText: 'ဒီဇာတ်ကားထဲက အဓိကအဖြစ်အပျက်ကို ကြည့်လိုက်ရအောင်။',
            emoji: '🎬',
          };
        }

        const verifiedCharacters =
          savedBeatState?.verifiedCharacters && savedBeatState.verifiedCharacters.length > 0
            ? savedBeatState.verifiedCharacters
            : extractVerifiedCharacterClues({
                transcript: recapTimestamped.map((t) => t.text).join(' '),
                timestampedSegments: recapTimestamped,
                scenes: recapScenes,
                storyAnalysisMy: recapStoryAnalysisMy,
              });

        const characterRegistry = buildCharacterRegistry({
          transcript: recapTimestamped.map((t) => t.text).join(' '),
          timestampedSegments: recapTimestamped,
          scenes: recapScenes,
          storyAnalysisMy: recapStoryAnalysisMy,
          existingRegistry,
        });

        const recapTtsCacheDir = path.join(dir, 'tts_cache');
        fs.mkdirSync(recapTtsCacheDir, { recursive: true });
        const RECAP_TRIM_AF =
          'areverse,silenceremove=start_periods=1:start_duration=0.025:start_threshold=-56dB,areverse,afade=t=in:st=0:d=0.015,aresample=48000,aformat=channel_layouts=mono';

        const getRecapCacheHash = (lineText: string) =>
          computeHashKey({
            kind: 'recap_tts',
            ttsEngine,
            voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : voiceStyle,
            voiceGender: selectedVoiceGender,
            speed: getVoiceSpeedFactor(speed),
            lineText,
          });

        const rawBeatDurById: Record<string, number> = {};
        const synthesizeRawBeat = async (beatId: string, rawText: string): Promise<void> => {
          const preparedBody = prepareBurmeseTtsText(rawText);
          const cleanBody = sanitizeTtsSpeechText(preparedBody || rawText);
          if (!cleanBody) {
            rawBeatDurById[beatId] = 0;
            return;
          }
          const lineText = `${cleanBody.replace(/[။.!?]+$/, '')}။`;
          const rawPath = path.join(dir, `tts_recap_${beatId}_raw.wav`);
          const cacheHash = getRecapCacheHash(lineText);
          const sessionCachePath = path.join(recapTtsCacheDir, `rc_${cacheHash}.wav`);
          const globalCachePath = perfCache.getGlobalTtsPath(`rc_${cacheHash}`);

          for (const candidateCache of [sessionCachePath, globalCachePath]) {
            if (fs.existsSync(candidateCache)) {
              try {
                await validateAudibleSpeechFile(candidateCache, `Cached Recap Beat ${beatId}`);
                await fs.promises.copyFile(candidateCache, rawPath);
                rawBeatDurById[beatId] = await probeAudioDuration(rawPath);
                return;
              } catch {
                fs.rmSync(candidateCache, { force: true });
              }
            }
          }

          await synthesizeToWavFile(lineText, rawPath, false, `Recap Beat ${beatId}`, RECAP_TRIM_AF);
          rawBeatDurById[beatId] = await probeAudioDuration(rawPath);
          await fs.promises.copyFile(rawPath, sessionCachePath).catch(() => {});
          await perfCache.saveGlobalTts(`rc_${cacheHash}`, rawPath);
        };

        const synthesizeRecapBatchRaw = async (
          chunkSegs: Array<{ beatId: string; text: string }>,
          batchIdx: number
        ) => {
          const joinedText = chunkSegs
            .map((s) => `${sanitizeTtsSpeechText(s.text).replace(/[။.!?]+$/, '')}။`)
            .join('\n\n');
          const batchWavPath = path.join(dir, `tts_recap_batch_${batchIdx}.wav`);
          try {
            await synthesizeToWavFile(joinedText, batchWavPath, chunkSegs.length > 1, `Recap Batch ${batchIdx}`);
            const batchDur = await probeAudioDuration(batchWavPath);
            const silences = await detectAudioSilences(batchWavPath);
            const slices = splitAudioBoundariesForSegments(
              chunkSegs.map((s) => ({ text: s.text })),
              batchDur,
              silences
            );
            await runWithConcurrency(
              chunkSegs,
              async (item, i) => {
                const sl = slices[i];
                const sliceRawPath = path.join(dir, `tts_recap_${item.beatId}_raw.wav`);
                const sliceDur = Math.max(0.18, sl.audioEnd - sl.audioStart);
                await execFileAsync('ffmpeg', [
                  '-y',
                  '-threads',
                  '1',
                  '-i',
                  batchWavPath,
                  '-ss',
                  sl.audioStart.toFixed(3),
                  '-to',
                  Math.min(batchDur, sl.audioStart + sliceDur).toFixed(3),
                  '-ac',
                  '1',
                  '-ar',
                  '48000',
                  sliceRawPath,
                ]);
                try {
                  await validateAudibleSpeechFile(sliceRawPath, `Recap Batch Slice ${item.beatId}`);
                } catch {
                  await synthesizeRawBeat(item.beatId, item.text);
                  return;
                }
                rawBeatDurById[item.beatId] = await probeAudioDuration(sliceRawPath);
              },
              { concurrency: getFfmpegConcurrency(3), signal: jobSignal }
            );
          } finally {
            fs.rmSync(batchWavPath, { force: true });
          }
        };

        const speakablePairs = workingSegments
          .map((seg, idx) => ({
            beatId: beats[idx]?.id || seg.id,
            text: seg.myanmarText,
          }))
          .filter((p) => sanitizeTtsSpeechText(p.text).length > 0);

        if (ttsEngine === 'edge-tts') {
          let synthDone = 0;
          await runWithConcurrency(
            speakablePairs,
            async (item) => {
              await synthesizeRawBeat(item.beatId, item.text);
              synthDone += 1;
              if (rawJobId) {
                perfCache.jobs.update(rawJobId, {
                  percent: Math.min(68, 12 + Math.round((synthDone / Math.max(1, speakablePairs.length)) * 55)),
                  labelMy: `Recap အသံ ${synthDone}/${speakablePairs.length} ထုတ်လုပ်ပြီး...`,
                });
              }
            },
            { concurrency: getApiConcurrency(3), signal: jobSignal }
          );
        } else {
          let nextIdx = 0;
          if (speakablePairs.length <= 4) {
            while (nextIdx < speakablePairs.length) {
              try {
                await synthesizeRawBeat(speakablePairs[nextIdx].beatId, speakablePairs[nextIdx].text);
                nextIdx += 1;
              } catch (segErr) {
                if (segErr instanceof TtsQuotaError && speakablePairs.length - nextIdx > 1) {
                  break;
                }
                throw segErr;
              }
            }
          }
          if (nextIdx < speakablePairs.length) {
            const rem = speakablePairs.slice(nextIdx);
            let bIdx = 0;
            for (let i = 0; i < rem.length; i += 4) {
              await synthesizeRecapBatchRaw(rem.slice(i, i + 4), bIdx++);
            }
          }
        }

        const buildTextsEmojisMap = (segs: RecapGeneratedSegment[]) => {
          const textsById: Record<string, string> = {};
          const emojisById: Record<string, string> = {};
          for (let i = 0; i < beats.length; i++) {
            const b = beats[i];
            const seg = segs[i];
            textsById[b.id] = String(seg?.myanmarText || '').trim();
            emojisById[b.id] = String(seg?.emoji || '🎬').trim() || '🎬';
          }
          return { textsById, emojisById };
        };

        let { textsById, emojisById } = buildTextsEmojisMap(workingSegments);
        let preScheduleMappings = buildRecapSceneMappings({
          beats,
          segments: workingSegments,
          scenes: recapScenes,
          verifiedCharacters,
          characterRegistry,
        });
        let recapSchedule = computeVoiceSyncedVideoRecapSchedule(beats, rawBeatDurById, videoDuration, {
          textsById,
          emojisById,
          sceneMappings: preScheduleMappings,
          minGapSec: 0.14,
        });

        // Bounded 1-Pass Actual-TTS-Duration Script Re-Evaluation (Auto Expand / Tighten Overflow)
        let durationExpandedPasses = 0;
        const skipDurationExpansion = req.body?.skipDurationExpansion === true;
        const geminiForAdjust = !skipDurationExpansion ? createGeminiClient('v1beta') : null;
        const hasAdjustEvidence =
          hasSubstantiveTranscript(
            recapTimestamped.map((t) => t.text).join(' '),
            recapTimestamped
          ) ||
          recapScenes.some((s) => String(s.descriptionMy || '').trim().length >= 8) ||
          recapStoryAnalysisMy.length >= 16;

        const needsExpansionAdjust =
          hasAdjustEvidence &&
          (recapSchedule.coverageRatio < 0.78 ||
            recapSchedule.targetRecapDuration - recapSchedule.actualFittedTtsDuration >= 3.0) &&
          recapSchedule.underfilledBeatIds.length > 0;
        const needsOverflowAdjust = recapSchedule.overflowBeatIds.length > 0;

        if (geminiForAdjust && (needsExpansionAdjust || needsOverflowAdjust)) {
          try {
            const targets: RecapActualDurationAdjustTarget[] = [];
            const overflowSet = new Set(recapSchedule.overflowBeatIds);
            const underfillSet = new Set(recapSchedule.underfilledBeatIds);
            const slotByBeatId = new Map(recapSchedule.slots.map((sl) => [sl.beatId, sl]));

            for (let i = 0; i < beats.length; i++) {
              const b = beats[i];
              const isOver = overflowSet.has(b.id);
              const isUnder = underfillSet.has(b.id) && needsExpansionAdjust;
              if (!isOver && !isUnder) continue;
              const sl = slotByBeatId.get(b.id);
              if (!sl) continue;

              const matchingTranscriptLines = recapTimestamped
                .filter((t) => t.end > b.start - 0.5 && t.start < b.end + 0.5 && String(t.text || '').trim())
                .map((t) => `[${t.start.toFixed(1)}s-${t.end.toFixed(1)}s] "${t.text.trim()}"`);
              const matchingSceneNotes = recapScenes
                .filter(
                  (sc) =>
                    sc.timestamp >= b.start - 1.0 &&
                    sc.timestamp <= b.end + 1.0 &&
                    (String(sc.descriptionMy || '').trim() || String(sc.onScreenText || '').trim())
                )
                .map((sc) => {
                  const onScreenPart = sc.onScreenText ? ` [ON-SCREEN: "${sc.onScreenText.trim()}"]` : '';
                  return `[${sc.timestamp.toFixed(1)}s] ${String(sc.descriptionMy || '').trim()}${onScreenPart}`;
                });

              if (!isOver && matchingTranscriptLines.length === 0 && matchingSceneNotes.length === 0 && !b.contextText) {
                continue;
              }

              targets.push({
                beat: b,
                mode: isOver ? 'tighten' : 'expand',
                currentText: workingSegments[i]?.myanmarText || '',
                currentEmoji: workingSegments[i]?.emoji || '🎬',
                actualTtsSeconds: sl.rawVoiceDuration,
                targetTtsSeconds: sl.targetBeatDuration,
                maxWindowSeconds: Number((b.end - b.start).toFixed(2)),
                matchingTranscriptLines,
                matchingSceneNotes,
                previousBeatText: i > 0 ? workingSegments[i - 1]?.myanmarText || '' : '',
                nextBeatText: i + 1 < beats.length ? workingSegments[i + 1]?.myanmarText || '' : '',
              });
              if (targets.length >= 8) break;
            }

            if (targets.length > 0) {
              const adjustBundle = buildRecapDurationAdjustmentPrompt({
                durationSeconds: videoDuration,
                actualTotalTtsSeconds: recapSchedule.actualFittedTtsDuration,
                targetTotalTtsSeconds: recapSchedule.targetRecapDuration,
                targets,
                storyAnalysisMy: recapStoryAnalysisMy,
                verifiedCharacters,
                characterRegistry,
              });

              const adjustCandidates = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
              let adjustedRawText = '';
              for (const modelName of adjustCandidates) {
                if (geminiCooldowns.isCoolingDown(`quota:${modelName}`)) continue;
                try {
                  const adjResp = await geminiForAdjust.models.generateContent({
                    model: modelName,
                    contents: adjustBundle.prompt,
                    config: {
                      systemInstruction: adjustBundle.systemInstruction,
                      responseMimeType: 'application/json',
                      responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                          segments: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                id: { type: Type.STRING },
                                myanmarText: { type: Type.STRING },
                                emoji: { type: Type.STRING },
                              },
                              required: ['id', 'myanmarText', 'emoji'],
                            },
                          },
                        },
                        required: ['segments'],
                      },
                    },
                  });
                  if (adjResp?.text?.trim()) {
                    adjustedRawText = adjResp.text.trim();
                    break;
                  }
                } catch (adjErr) {
                  if (isQuotaRateLimitError(adjErr)) {
                    geminiCooldowns.markCoolingDown(`quota:${modelName}`, extractRetryAfterSeconds(adjErr) || 35);
                  }
                }
              }

              if (adjustedRawText) {
                const adjJson = JSON.parse(adjustedRawText) as {
                  segments?: Array<{ id?: string; myanmarText?: string; emoji?: string }>;
                };
                const adjById = new Map(
                  (adjJson.segments || [])
                    .filter((s) => s?.id && sanitizeTtsSpeechText(String(s.myanmarText || '')).length > 0)
                    .map((s) => [String(s.id), s])
                );

                let changedCount = 0;
                for (let i = 0; i < beats.length; i++) {
                  const bId = beats[i].id;
                  const upd = adjById.get(bId);
                  if (!upd) continue;
                  const nextText = String(upd.myanmarText || '').trim();
                  if (!nextText || nextText === workingSegments[i]?.myanmarText) continue;
                  const prevText = workingSegments[i]?.myanmarText || '';
                  const prevRawDur = rawBeatDurById[bId] ?? 0;
                  workingSegments[i] = {
                    id: bId,
                    myanmarText: nextText,
                    emoji: String(upd.emoji || workingSegments[i]?.emoji || '🎬').trim() || '🎬',
                  };
                  try {
                    await synthesizeRawBeat(bId, nextText);
                    changedCount += 1;
                  } catch {
                    // Revert cleanly on re-synthesis failure
                    workingSegments[i].myanmarText = prevText;
                    rawBeatDurById[bId] = prevRawDur;
                  }
                }

                if (changedCount > 0) {
                  ({ textsById, emojisById } = buildTextsEmojisMap(workingSegments));
                  preScheduleMappings = buildRecapSceneMappings({
                    beats,
                    segments: workingSegments,
                    scenes: recapScenes,
                    verifiedCharacters,
                    characterRegistry,
                  });
                  recapSchedule = computeVoiceSyncedVideoRecapSchedule(beats, rawBeatDurById, videoDuration, {
                    textsById,
                    emojisById,
                    sceneMappings: preScheduleMappings,
                    minGapSec: 0.14,
                  });
                  durationExpandedPasses = 1;
                }
              }
            }
          } catch {
            // Preserve valid initial TTS schedule cleanly if optional duration re-eval pass fails
          }
        }

        // Render fitted per-beat WAV slots concurrently inside exact [actualStart, actualEnd] scene windows
        const slotsToFit = recapSchedule.slots.filter((slot) => {
          if (slot.fittedDuration <= 0) return false;
          return fs.existsSync(path.join(dir, `tts_recap_${slot.beatId}_raw.wav`));
        });

        await runWithConcurrency(
          slotsToFit,
          async (slot) => {
            const rawBeatPath = path.join(dir, `tts_recap_${slot.beatId}_raw.wav`);
            const fittedBeatPath = path.join(dir, `tts_recap_${slot.beatId}.wav`);
            const fadeOutStart = Math.max(0.02, Number((slot.fittedDuration - 0.015).toFixed(3)));
            const fadeFilter =
              slot.fittedDuration > 0.08
                ? `,afade=t=in:st=0:d=0.012,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.015`
                : '';
            const afChain = slot.atempoFilter
              ? `${slot.atempoFilter},aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}${fadeFilter}`
              : `aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}${fadeFilter}`;

            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawBeatPath,
              '-af',
              afChain,
              '-ac',
              '1',
              '-ar',
              '48000',
              fittedBeatPath,
            ]);
            fs.rmSync(rawBeatPath, { force: true });
          },
          { concurrency: getFfmpegConcurrency(3), signal: jobSignal }
        );

        const recapInputs: string[] = ['-y'];
        const recapFilterParts: string[] = [];
        let recapInputIdx = 0;
        const recapConcatLabels: string[] = [];
        let audioCursor = 0;
        let pieceIdx = 0;

        for (const slot of slotsToFit) {
          const fittedBeatPath = path.join(dir, `tts_recap_${slot.beatId}.wav`);
          if (!fs.existsSync(fittedBeatPath)) continue;

          if (slot.actualStart > audioCursor + 0.015) {
            const gapDur = Number((slot.actualStart - audioCursor).toFixed(3));
            recapFilterParts.push(`anullsrc=r=48000:cl=mono:d=${gapDur.toFixed(3)}[ra_${pieceIdx}]`);
            recapConcatLabels.push(`[ra_${pieceIdx}]`);
            pieceIdx += 1;
            audioCursor = slot.actualStart;
          }

          recapInputs.push('-i', fittedBeatPath);
          recapFilterParts.push(
            `[${recapInputIdx}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}[ra_${pieceIdx}]`
          );
          recapConcatLabels.push(`[ra_${pieceIdx}]`);
          recapInputIdx += 1;
          pieceIdx += 1;
          audioCursor = Number((audioCursor + slot.fittedDuration).toFixed(3));
        }

        // Clean up any leftover unrendered raw beat WAVs
        for (const b of beats) {
          const leftover = path.join(dir, `tts_recap_${b.id}_raw.wav`);
          if (fs.existsSync(leftover)) fs.rmSync(leftover, { force: true });
        }

        if (recapSchedule.totalOutputDuration > audioCursor + 0.015) {
          const tailDur = Number((recapSchedule.totalOutputDuration - audioCursor).toFixed(3));
          recapFilterParts.push(`anullsrc=r=48000:cl=mono:d=${tailDur.toFixed(3)}[ra_${pieceIdx}]`);
          recapConcatLabels.push(`[ra_${pieceIdx}]`);
          pieceIdx += 1;
        }

        const recapMasterFilter =
          'highpass=f=75,acompressor=threshold=-20dB:ratio=2.2:attack=12:release=140,alimiter=limit=0.95';
        if (recapConcatLabels.length === 0) {
          throw new Error('No Movie Recap audio slots produced');
        } else if (recapConcatLabels.length === 1) {
          recapFilterParts.push(`${recapConcatLabels[0]}${recapMasterFilter}[r_out]`);
        } else {
          recapFilterParts.push(
            `${recapConcatLabels.join('')}concat=n=${recapConcatLabels.length}:v=0:a=1[r_concat]`,
            `[r_concat]${recapMasterFilter}[r_out]`
          );
        }

        await execFileAsync('ffmpeg', [
          ...recapInputs,
          '-filter_complex',
          recapFilterParts.join(';'),
          '-map',
          '[r_out]',
          '-t',
          recapSchedule.totalOutputDuration.toFixed(3),
          finalWavPath,
        ]);
        await validateAudibleSpeechFile(finalWavPath, 'Movie Recap Assembled Track');

        const syncedCaptions = splitLongCaptionsToMaxTwoLines(recapSchedule.syncedCaptions, {
          videoWidth: videoMeta?.width || 1280,
          videoHeight: videoMeta?.height || 720,
        });

        const sceneMappings: RecapSceneMapping[] = buildRecapSceneMappings({
          beats,
          segments: workingSegments,
          scenes: recapScenes,
          verifiedCharacters,
          characterRegistry,
          schedule: recapSchedule,
        });
        const qualityValidation: RecapQualityValidation = validateRecapQuality({
          beats,
          segments: workingSegments,
          mappings: sceneMappings,
          originalVideoDuration: videoDuration,
          actualTtsDuration: recapSchedule.actualFittedTtsDuration,
          videoPlaybackRate: recapSchedule.videoPlaybackRate,
          silenceCutApplied: false,
          verifiedCharacters,
          characterRegistry,
          timestampedSegments: recapTimestamped,
          hasTtsAudio: true,
        });

        try {
          fs.writeFileSync(
            path.join(dir, 'recap_tts_state.json'),
            JSON.stringify({
              beats,
              segments: workingSegments,
              slots: recapSchedule.slots,
              sceneMappings,
              characterRegistry,
              qualityValidation,
              videoPlaybackRate: recapSchedule.videoPlaybackRate,
              setptsFactor: recapSchedule.setptsFactor,
              originalVideoDuration: recapSchedule.originalVideoDuration,
              totalOutputDuration: recapSchedule.totalOutputDuration,
              targetRecapDuration: recapSchedule.targetRecapDuration,
              actualTtsDuration: recapSchedule.actualFittedTtsDuration,
              durationDiffSeconds: recapSchedule.durationDiffSeconds,
              durationExpandedPasses,
              generatedAt: Date.now(),
            }),
            'utf8'
          );
        } catch {
          // Ignore optional state persistence failure
        }

        const recapSyncSummary: SyncSummary = {
          tool: 'recap',
          segmentCount: syncedCaptions.length,
          originalVideoDuration: recapSchedule.originalVideoDuration,
          aiVoiceDuration: recapSchedule.actualFittedTtsDuration,
          finalVideoDuration: recapSchedule.totalOutputDuration,
          targetRecapDuration: recapSchedule.targetRecapDuration,
          durationDiffSeconds: recapSchedule.durationDiffSeconds,
          durationExpandedPasses,
          videoPlaybackRate: recapSchedule.videoPlaybackRate,
          voiceSpeed: speed,
          voiceGender: selectedVoiceGender,
          ttsEngine,
          ...(edgeVoiceId ? { voiceId: edgeVoiceId } : {}),
          recapSceneMappings: sceneMappings,
          characterRegistry,
          qualityValidation,
        };

        persistSessionSubtitleFiles(
          dir,
          syncedCaptions,
          videoMeta?.width || 1280,
          videoMeta?.height || 720
        );
        const recapSubtitleUrls = signSubtitleExportUrls(sessionId);

        res.json({
          audioUrl: signSessionFileUrl(sessionId, 'tts_final.wav'),
          scriptMy: workingSegments.map((s) => s.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '),
          syncedCaptions,
          timelineSegments: [],
          syncSummary: recapSyncSummary,
          sceneMappings,
          characterRegistry,
          qualityValidation,
          ...recapSubtitleUrls,
        });
        return;
      }

      // TOOL 4: HYBRID PRO — Multi-Voice Character AI Dubbing + Cinematic Movie Recap Narration
      if (tool === 'hybrid_pro') {
        const multiVoiceCastEnabled = req.body?.multiVoiceCastEnabled !== false;
        const mixMode: HybridMixMode = normalizeHybridMixMode(req.body?.hybridMixMode);
        const hybridStatePath = path.join(dir, 'hybrid_pro_state.json');
        let savedState: {
          beats?: HybridProBeat[];
          scenes?: SceneSummary[];
          characterRegistry?: CharacterRegistryEntry[];
          storyAnalysisMy?: string;
        } = {};
        if (fs.existsSync(hybridStatePath)) {
          try {
            savedState = JSON.parse(fs.readFileSync(hybridStatePath, 'utf8'));
          } catch {
            savedState = {};
          }
        }

        const incomingBeats = Array.isArray(req.body?.hybridBeats)
          ? (req.body.hybridBeats as HybridProBeat[])
          : savedState.beats || [];

        let workingBeats: HybridProBeat[] =
          incomingBeats.length > 0
            ? incomingBeats.map((b, idx) => ({
                ...b,
                index: idx,
                role: b.role === 'dialogue' ? 'dialogue' : 'narration',
                characterGender: b.characterGender === 'male' ? 'male' : 'female',
                myanmarText: normalizeBurmeseText(String(b.myanmarText || '').trim()),
                emoji: String(b.emoji || (b.role === 'dialogue' ? '💬' : '🎬')).trim() || '🎬',
              }))
            : buildHybridProTimelineBeats({
                scenes: savedState.scenes || [],
                characterRegistry: savedState.characterRegistry || [],
                durationSeconds: videoDuration,
                voiceSpeed: speed,
                mixMode,
                defaultGender: selectedVoiceGender,
              });

        const speakableCheck = workingBeats.filter((b) => sanitizeTtsSpeechText(b.myanmarText).length > 0).length;
        if (speakableCheck === 0 && workingBeats.length > 0) {
          workingBeats[0] = {
            ...workingBeats[0],
            myanmarText: scriptMy || 'ဒီဇာတ်ကားထဲက အဓိကအဖြစ်အပျက်ကို ကြည့်လိုက်ရအောင်။',
          };
        }

        const ttsCacheDir = path.join(dir, 'tts_cache');
        fs.mkdirSync(ttsCacheDir, { recursive: true });
        const HYBRID_TRIM_AF =
          'areverse,silenceremove=start_periods=1:start_duration=0.025:start_threshold=-54dB,areverse,afade=t=in:st=0:d=0.015,aresample=48000,aformat=channel_layouts=mono';

        const rawBeatDurById: Record<string, number> = {};
        const voiceLabelByBeatId: Record<string, string> = {};

        const processHybridBeat = async (beat: HybridProBeat): Promise<void> => {
          const preparedBody = prepareBurmeseTtsText(beat.myanmarText);
          const cleanBody = sanitizeTtsSpeechText(preparedBody || beat.myanmarText);
          if (!cleanBody) {
            rawBeatDurById[beat.id] = 0;
            return;
          }
          const lineText = `${cleanBody.replace(/[။.!?]+$/, '')}။`;
          const isCharDialogue = beat.role === 'dialogue' && multiVoiceCastEnabled;
          const beatGender: VoiceGender = isCharDialogue ? beat.characterGender : selectedVoiceGender;
          const beatExplicitEdge = isCharDialogue ? undefined : explicitVoiceId;
          const beatStyle: MyanmarVoiceId = isCharDialogue ? 'dramatic_story' : voiceStyle;
          const resolvedEdgeVoice =
            ttsEngine === 'edge-tts' ? resolveEdgeVoiceForGender(beatGender, beatExplicitEdge) : '';
          const voiceLabel =
            ttsEngine === 'edge-tts' ? resolvedEdgeVoice : `gemini:${beatStyle}:${beatGender}`;
          voiceLabelByBeatId[beat.id] = voiceLabel;

          const cacheKey = crypto
            .createHash('sha256')
            .update(
              JSON.stringify({
                ttsEngine,
                voiceLabel,
                beatGender,
                speed: getVoiceSpeedFactor(speed),
                lineText,
              })
            )
            .digest('hex')
            .slice(0, 24);
          const cachePath = path.join(ttsCacheDir, `hp_${cacheKey}.wav`);
          const globalCachePath = perfCache.getGlobalTtsPath(`hp_${cacheKey}`);
          const rawPath = path.join(dir, `tts_hybrid_${beat.id}_raw.wav`);

          for (const candidateCache of [cachePath, globalCachePath]) {
            if (fs.existsSync(candidateCache)) {
              try {
                await validateAudibleSpeechFile(candidateCache, `Cached Hybrid Beat ${beat.id}`);
                await fs.promises.copyFile(candidateCache, rawPath);
                rawBeatDurById[beat.id] = await probeAudioDuration(rawPath);
                return;
              } catch {
                fs.rmSync(candidateCache, { force: true });
              }
            }
          }

          await synthesizeWithCustomVoice(
            lineText,
            rawPath,
            beatGender,
            beatExplicitEdge,
            beatStyle,
            false,
            `Hybrid Beat ${beat.id}`,
            HYBRID_TRIM_AF
          );
          await fs.promises.copyFile(rawPath, cachePath).catch(() => {});
          await perfCache.saveGlobalTts(`hp_${cacheKey}`, rawPath);
          rawBeatDurById[beat.id] = await probeAudioDuration(rawPath);
        };

        if (ttsEngine === 'edge-tts') {
          let doneCount = 0;
          await runWithConcurrency(
            workingBeats,
            async (beat) => {
              await processHybridBeat(beat);
              doneCount += 1;
              if (rawJobId) {
                perfCache.jobs.update(rawJobId, {
                  percent: Math.min(72, 12 + Math.round((doneCount / Math.max(1, workingBeats.length)) * 58)),
                  labelMy: `Hybrid Pro အသံ ${doneCount}/${workingBeats.length} ထုတ်လုပ်ပြီး...`,
                });
              }
            },
            { concurrency: getApiConcurrency(3), signal: jobSignal }
          );
        } else {
          for (const beat of workingBeats) {
            await processHybridBeat(beat);
          }
        }

        const hybridSchedule = computeHybridProRenderSchedule(workingBeats, rawBeatDurById, videoDuration, {
          minGapSec: 0.1,
          voiceLabelByBeatId,
        });
        const slotById = new Map(hybridSchedule.slots.map((sl) => [sl.beatId, sl]));

        const hybridSlotsToFit = hybridSchedule.slots.filter((slot) => {
          if (slot.fittedDuration <= 0) return false;
          return fs.existsSync(path.join(dir, `tts_hybrid_${slot.beatId}_raw.wav`));
        });

        await runWithConcurrency(
          hybridSlotsToFit,
          async (slot) => {
            const rawPath = path.join(dir, `tts_hybrid_${slot.beatId}_raw.wav`);
            const fittedPath = path.join(dir, `tts_hybrid_${slot.beatId}.wav`);
            const fadeOutStart = Math.max(0.02, Number((slot.fittedDuration - 0.015).toFixed(3)));
            const fadeFilter =
              slot.fittedDuration > 0.08
                ? `,afade=t=in:st=0:d=0.012,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.015`
                : '';
            const afChain = slot.atempoFilter
              ? `${slot.atempoFilter},aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}${fadeFilter}`
              : `aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}${fadeFilter}`;

            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              rawPath,
              '-af',
              afChain,
              '-ac',
              '1',
              '-ar',
              '48000',
              fittedPath,
            ]);
            fs.rmSync(rawPath, { force: true });
          },
          { concurrency: getFfmpegConcurrency(3), signal: jobSignal }
        );

        const hybridInputs: string[] = ['-y'];
        const hybridFilterParts: string[] = [];
        let hybridInputIdx = 0;
        const hybridConcatLabels: string[] = [];
        let audioCursor = 0;
        let pieceIdx = 0;

        for (const slot of hybridSlotsToFit) {
          const fittedPath = path.join(dir, `tts_hybrid_${slot.beatId}.wav`);
          if (!fs.existsSync(fittedPath)) continue;

          if (slot.actualStart > audioCursor + 0.015) {
            const gapDur = Number((slot.actualStart - audioCursor).toFixed(3));
            hybridFilterParts.push(`anullsrc=r=48000:cl=mono:d=${gapDur.toFixed(3)}[ha_${pieceIdx}]`);
            hybridConcatLabels.push(`[ha_${pieceIdx}]`);
            pieceIdx += 1;
            audioCursor = slot.actualStart;
          }

          hybridInputs.push('-i', fittedPath);
          hybridFilterParts.push(
            `[${hybridInputIdx}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,apad=whole_dur=${slot.fittedDuration.toFixed(3)},atrim=0:${slot.fittedDuration.toFixed(3)}[ha_${pieceIdx}]`
          );
          hybridConcatLabels.push(`[ha_${pieceIdx}]`);
          hybridInputIdx += 1;
          pieceIdx += 1;
          audioCursor = Number((audioCursor + slot.fittedDuration).toFixed(3));
        }

        for (const b of workingBeats) {
          const leftover = path.join(dir, `tts_hybrid_${b.id}_raw.wav`);
          if (fs.existsSync(leftover)) fs.rmSync(leftover, { force: true });
        }

        if (hybridSchedule.totalOutputDuration > audioCursor + 0.015) {
          const tailDur = Number((hybridSchedule.totalOutputDuration - audioCursor).toFixed(3));
          hybridFilterParts.push(`anullsrc=r=48000:cl=mono:d=${tailDur.toFixed(3)}[ha_${pieceIdx}]`);
          hybridConcatLabels.push(`[ha_${pieceIdx}]`);
          pieceIdx += 1;
        }

        const hybridMasterFilter =
          'highpass=f=75,acompressor=threshold=-20dB:ratio=2.2:attack=12:release=140,alimiter=limit=0.95';
        if (hybridConcatLabels.length === 0) {
          throw new Error('No Hybrid Pro audio slots produced');
        } else if (hybridConcatLabels.length === 1) {
          hybridFilterParts.push(`${hybridConcatLabels[0]}${hybridMasterFilter}[h_out]`);
        } else {
          hybridFilterParts.push(
            `${hybridConcatLabels.join('')}concat=n=${hybridConcatLabels.length}:v=0:a=1[h_concat]`,
            `[h_concat]${hybridMasterFilter}[h_out]`
          );
        }

        await execFileAsync('ffmpeg', [
          ...hybridInputs,
          '-filter_complex',
          hybridFilterParts.join(';'),
          '-map',
          '[h_out]',
          '-t',
          hybridSchedule.totalOutputDuration.toFixed(3),
          finalWavPath,
        ]);
        await validateAudibleSpeechFile(finalWavPath, 'Hybrid Pro Multi-Voice Track');

        const updatedBeats: HybridProBeat[] = workingBeats.map((b) => {
          const sl = slotById.get(b.id);
          return {
            ...b,
            ttsVoiceUsed: sl?.ttsVoiceUsed || voiceLabelByBeatId[b.id] || b.characterGender,
            aiVoiceDuration: sl ? sl.fittedDuration : 0,
            setptsFactor: sl ? sl.setptsFactor : 1.0,
            videoPlaybackRate: sl ? sl.videoPlaybackRate : 1.0,
            outputStart: sl ? sl.actualStart : 0,
            outputEnd: sl ? sl.actualEnd : 0,
            ttsStatus: sl && sl.fittedDuration > 0 ? 'synced' : 'pending',
          };
        });

        const syncedCaptions = splitLongCaptionsToMaxTwoLines(hybridSchedule.syncedCaptions, {
          videoWidth: videoMeta?.width || 1280,
          videoHeight: videoMeta?.height || 720,
        });
        persistSessionSubtitleFiles(
          dir,
          syncedCaptions,
          videoMeta?.width || 1280,
          videoMeta?.height || 720
        );

        try {
          fs.writeFileSync(
            path.join(dir, 'hybrid_pro_tts_state.json'),
            JSON.stringify({
              slots: hybridSchedule.slots,
              beats: updatedBeats,
              mixMode,
              multiVoiceCastEnabled,
              totalOutputDuration: hybridSchedule.totalOutputDuration,
              originalVideoDuration: hybridSchedule.originalVideoDuration,
              generatedAt: Date.now(),
            }),
            'utf8'
          );
          fs.writeFileSync(
            hybridStatePath,
            JSON.stringify({
              ...savedState,
              beats: updatedBeats,
              mixMode,
              multiVoiceCastEnabled,
              updatedAt: Date.now(),
            }),
            'utf8'
          );
        } catch {
          // Ignore optional state persistence failure
        }

        const hybridPlanValidation = validateHybridProPlan(updatedBeats);
        const hybridSyncSummary: SyncSummary = {
          tool: 'hybrid_pro',
          segmentCount: syncedCaptions.length,
          originalVideoDuration: hybridSchedule.originalVideoDuration,
          aiVoiceDuration: hybridSchedule.actualFittedTtsDuration,
          finalVideoDuration: hybridSchedule.totalOutputDuration,
          videoPlaybackRate: hybridSchedule.overallPlaybackRate,
          voiceSpeed: speed,
          voiceGender: selectedVoiceGender,
          ttsEngine,
          ...(edgeVoiceId ? { voiceId: edgeVoiceId } : {}),
          hybridBeatCount: updatedBeats.length,
          hybridNarrationCount: hybridPlanValidation.narrationCount,
          hybridDialogueCount: hybridPlanValidation.dialogueCount,
          hybridMixMode: mixMode,
          multiVoiceCastEnabled,
        };

        res.json({
          audioUrl: signSessionFileUrl(sessionId, `tts_final.wav?t=${Date.now()}`),
          scriptMy: updatedBeats.map((b) => b.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' '),
          hybridBeats: updatedBeats,
          syncedCaptions,
          timelineSegments: [],
          syncSummary: hybridSyncSummary,
          ...signSubtitleExportUrls(sessionId),
        });
        return;
      }

      // TOOL 2: MYANMAR DUBBING — Single locked Burmese voice across ALL speaking segments + silence preserved strictly at 1.0x
      let workingTimeline: VideoTimelineSegment[] = [];
      if (incomingTimeline && incomingTimeline.length > 0) {
        workingTimeline = incomingTimeline;
      } else if (fs.existsSync(path.join(dir, 'timeline_groq.json'))) {
        try {
          workingTimeline = JSON.parse(fs.readFileSync(path.join(dir, 'timeline_groq.json'), 'utf8')) as VideoTimelineSegment[];
        } catch {
          workingTimeline = [];
        }
      }
      if (workingTimeline.length === 0) {
        workingTimeline =
          incomingCaptions.length > 0
            ? buildTimelineFromGroq(
                incomingCaptions.map((c) => ({ start: c.start, end: c.end, text: c.text })),
                [],
                videoDuration
              )
            : scriptMy
              ? buildTimelineFromGroq([{ start: 0, end: videoDuration, text: scriptMy }], [], videoDuration)
              : buildTimelineFromGroq([], [], videoDuration);
      }

      const editedByCapId = new Map<string, CaptionSegment>();
      for (const c of incomingCaptions) {
        editedByCapId.set(c.id, c);
      }
      workingTimeline = enforceSingleVoiceForDubbingSegments(
        workingTimeline.map((seg) => {
          if (seg.kind === 'silence') {
            return { ...seg, myanmarText: '', emoji: '', aiVoiceDuration: 0, setptsFactor: 1.0, videoPlaybackRate: 1.0 };
          }
          const directEdit = editedByCapId.get(`cap_${seg.id}`) || editedByCapId.get(seg.id);
          const splitEdits = incomingCaptions.filter(
            (c) => c.id.startsWith(`cap_${seg.id}_p`) || c.id.startsWith(`${seg.id}_p`)
          );
          const combinedSplitText =
            splitEdits.length > 0
              ? splitEdits.map((c) => c.text.replace(/\r?\n+/g, ' ').trim()).filter(Boolean).join(' ')
              : '';
          const rawCandidateText = (
            combinedSplitText ||
            directEdit?.text?.replace(/\r?\n+/g, ' ').trim() ||
            seg.myanmarText ||
            seg.text ||
            ''
          ).trim();
          const speakableText = sanitizeTtsSpeechText(rawCandidateText);
          if (!speakableText) {
            return {
              ...seg,
              kind: 'silence' as const,
              myanmarText: '',
              emoji: '',
              aiVoiceDuration: 0,
              setptsFactor: 1.0,
              videoPlaybackRate: 1.0,
            };
          }
          const emoji = (splitEdits[0]?.emoji || directEdit?.emoji || seg.emoji || '🎬').trim();
          return { ...seg, myanmarText: speakableText, emoji };
        }),
        selectedVoiceGender
      );

      const speakingSegments = workingTimeline.filter(
        (s) => s.kind === 'speaking' && sanitizeTtsSpeechText(s.myanmarText || s.text).length > 0
      );

      // Never generate fake silent audio as successful speech when no speaking text exists
      if (speakingSegments.length === 0) {
        res.status(400).json({
          errorMy: 'အသံသွင်းရန် မြန်မာစကားပြောအပိုင်း မတွေ့ရှိပါ — စာသားပါဝင်သော စကားပြောအပိုင်း လိုအပ်ပါသည်',
        });
        return;
      }

      // Phase A: Synthesize ALL speaking segments cleanly at ONE consistent user voiceSpeed
      // using per-segment SHA-256 WAV caching + Burmese syllable timing pre-check.
      const ttsCacheDir = path.join(dir, 'tts_cache');
      fs.mkdirSync(ttsCacheDir, { recursive: true });
      const getDubbingCachePath = (lineText: string) => {
        const keyMaterial = JSON.stringify({
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : voiceStyle,
          voiceGender: selectedVoiceGender,
          speed: getVoiceSpeedFactor(speed),
          lineText,
        });
        const hash = crypto.createHash('sha256').update(keyMaterial).digest('hex').slice(0, 24);
        return path.join(ttsCacheDir, `${hash}.wav`);
      };

      const rawVoiceDurationsById: Record<string, number> = {};
      const ttsStatusById: Record<string, VideoTimelineSegment['ttsStatus']> = {};
      const syllableChecksById: Record<string, ReturnType<typeof checkDubbingSegmentSyllableFit>> = {};

      for (const seg of speakingSegments) {
        const cleanBody = sanitizeTtsSpeechText(seg.myanmarText || seg.text);
        syllableChecksById[seg.id] = checkDubbingSegmentSyllableFit(
          cleanBody,
          Math.max(0.2, seg.end - seg.start),
          getVoiceSpeedFactor(speed)
        );
      }

      const DUB_TRIM_AF =
        'areverse,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-50dB,areverse,aresample=48000,aformat=channel_layouts=mono';

      // Start silence detection concurrently with Phase A TTS synthesis
      const dubSilencesPromise = videoMeta?.hasAudio
        ? detectAudioSilencesWithConfig(
            sourcePath,
            DEFAULT_AUTO_SILENCE_CUT_CONFIG.noiseThresholdDb,
            0.35
          )
        : Promise.resolve([]);

      const getDubCacheHash = (lineText: string) =>
        computeHashKey({
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : voiceStyle,
          voiceGender: selectedVoiceGender,
          speed: getVoiceSpeedFactor(speed),
          lineText,
        });

      const synthesizeRawSegment = async (seg: VideoTimelineSegment): Promise<void> => {
        const cleanBody = sanitizeTtsSpeechText(seg.myanmarText || seg.text);
        if (!cleanBody) return;
        const lineText = `${cleanBody.replace(/[။.!?]+$/, '')}။`;
        const trimmedSegPath = path.join(dir, `tts_${seg.id}_raw.wav`);
        const cacheHash = getDubCacheHash(lineText);
        const cachePath = getDubbingCachePath(lineText);
        const globalCachePath = perfCache.getGlobalTtsPath(`dub_${cacheHash}`);

        for (const candidateCache of [cachePath, globalCachePath]) {
          if (fs.existsSync(candidateCache)) {
            try {
              await validateAudibleSpeechFile(candidateCache, `Cached Dubbing Segment ${seg.id}`);
              await fs.promises.copyFile(candidateCache, trimmedSegPath);
              rawVoiceDurationsById[seg.id] = await probeAudioDuration(trimmedSegPath);
              ttsStatusById[seg.id] = 'generated';
              return;
            } catch {
              fs.rmSync(candidateCache, { force: true });
            }
          }
        }

        await synthesizeToWavFile(lineText, trimmedSegPath, false, `Dubbing Segment ${seg.id}`, DUB_TRIM_AF);
        await fs.promises.copyFile(trimmedSegPath, cachePath).catch(() => {});
        await perfCache.saveGlobalTts(`dub_${cacheHash}`, trimmedSegPath);
        rawVoiceDurationsById[seg.id] = await probeAudioDuration(trimmedSegPath);
        ttsStatusById[seg.id] = 'generated';
      };

      const synthesizeBatchSegmentsRaw = async (segs: VideoTimelineSegment[], batchIdx: number) => {
        const joinedText = segs
          .map((s) => `${sanitizeTtsSpeechText(s.myanmarText || s.text).replace(/[။.!?]+$/, '')}။`)
          .join('\n\n');
        const batchWavPath = path.join(dir, `tts_batch_${batchIdx}.wav`);
        try {
          await synthesizeToWavFile(joinedText, batchWavPath, segs.length > 1, `Dubbing Batch ${batchIdx}`);
          const batchDur = await probeAudioDuration(batchWavPath);
          const silences = await detectAudioSilences(batchWavPath);
          const slices = splitAudioBoundariesForSegments(
            segs.map((s) => ({ text: s.myanmarText || s.text })),
            batchDur,
            silences
          );
          await runWithConcurrency(
            segs,
            async (seg, i) => {
              const cleanBody = sanitizeTtsSpeechText(seg.myanmarText || seg.text);
              const lineText = `${cleanBody.replace(/[။.!?]+$/, '')}။`;
              const cachePath = getDubbingCachePath(lineText);
              const cacheHash = getDubCacheHash(lineText);
              const sl = slices[i];
              const sliceRawPath = path.join(dir, `tts_${seg.id}_raw.wav`);
              const sliceDur = Math.max(0.18, sl.audioEnd - sl.audioStart);
              await execFileAsync('ffmpeg', [
                '-y',
                '-threads',
                '1',
                '-i',
                batchWavPath,
                '-ss',
                sl.audioStart.toFixed(3),
                '-to',
                Math.min(batchDur, sl.audioStart + sliceDur).toFixed(3),
                '-ac',
                '1',
                '-ar',
                '48000',
                sliceRawPath,
              ]);
              try {
                await validateAudibleSpeechFile(sliceRawPath, `Dubbing Batch Slice ${seg.id}`);
              } catch {
                await synthesizeRawSegment(seg);
                return;
              }
              await fs.promises.copyFile(sliceRawPath, cachePath).catch(() => {});
              await perfCache.saveGlobalTts(`dub_${cacheHash}`, sliceRawPath);
              rawVoiceDurationsById[seg.id] = await probeAudioDuration(sliceRawPath);
              ttsStatusById[seg.id] = 'generated';
            },
            { concurrency: getFfmpegConcurrency(3), signal: jobSignal }
          );
        } finally {
          fs.rmSync(batchWavPath, { force: true });
        }
      };

      if (ttsEngine === 'edge-tts') {
        let dubDone = 0;
        await runWithConcurrency(
          speakingSegments,
          async (seg) => {
            await synthesizeRawSegment(seg);
            dubDone += 1;
            if (rawJobId) {
              perfCache.jobs.update(rawJobId, {
                percent: Math.min(72, 12 + Math.round((dubDone / Math.max(1, speakingSegments.length)) * 58)),
                labelMy: `AI Dubbing အသံ ${dubDone}/${speakingSegments.length} ထုတ်လုပ်ပြီး...`,
              });
            }
          },
          { concurrency: getApiConcurrency(3), signal: jobSignal }
        );
      } else {
        let nextSegIdx = 0;
        if (speakingSegments.length <= 4) {
          while (nextSegIdx < speakingSegments.length) {
            try {
              await synthesizeRawSegment(speakingSegments[nextSegIdx]);
              nextSegIdx += 1;
            } catch (segErr) {
              if (segErr instanceof TtsQuotaError && speakingSegments.length - nextSegIdx > 1) {
                break;
              }
              throw segErr;
            }
          }
        }

        if (nextSegIdx < speakingSegments.length) {
          const remaining = speakingSegments.slice(nextSegIdx);
          let batchIdx = 0;
          for (let i = 0; i < remaining.length; i += 4) {
            const chunk = remaining.slice(i, i + 4);
            await synthesizeBatchSegmentsRaw(chunk, batchIdx++);
          }
        }
      }

      // Phase B: Automatically cut ALL silent / audio-less intervals (zero 1.0x silence kept!)
      // and schedule ONLY spoken segments back-to-back in exact sync with their Burmese AI voice.
      const detectedDubSilences = await dubSilencesPromise;
      const dubbingCut = buildDubbingSilenceCutPlan({
        timeline: workingTimeline,
        detectedSilences: detectedDubSilences,
        totalDuration: videoDuration,
        minInternalSilenceSec: 0.35,
        speechPaddingSec: 0.05,
      });
      const schedule = computeSilenceCutDubbingSchedule(
        workingTimeline,
        rawVoiceDurationsById,
        dubbingCut
      );

      if (schedule.slots.length === 0) {
        throw new Error('No dubbing audio slots produced');
      }

      const slotById = new Map(schedule.slots.map((sl) => [sl.segmentId, sl]));
      const voiceDurationsById: Record<string, number> = {};

      await runWithConcurrency(
        schedule.slots,
        async (slot) => {
          const rawSegPath = path.join(dir, `tts_${slot.segmentId}_raw.wav`);
          const segWavPath = path.join(dir, `tts_${slot.segmentId}.wav`);
          const afChain = slot.voiceAtempoFilter
            ? `${slot.voiceAtempoFilter},aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}`
            : `aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}`;
          await execFileAsync('ffmpeg', [
            '-y',
            '-threads',
            '1',
            '-i',
            rawSegPath,
            '-af',
            afChain,
            '-ac',
            '1',
            '-ar',
            '48000',
            segWavPath,
          ]);
          fs.rmSync(rawSegPath, { force: true });
          await validateAudibleSpeechFile(segWavPath, `Dubbing Slot ${slot.segmentId}`);
          voiceDurationsById[slot.segmentId] = slot.fittedVoiceDuration;
          ttsStatusById[slot.segmentId] = 'synced';
        },
        { concurrency: getFfmpegConcurrency(3), signal: jobSignal }
      );

      // Update timeline segments: silent segments are marked cut (0.0x), speaking segments are voice-synced
      const plannedTimeline: VideoTimelineSegment[] = workingTimeline.map((seg) => {
        if (seg.kind === 'silence') {
          return {
            ...seg,
            myanmarText: '',
            emoji: '',
            aiVoiceDuration: 0,
            setptsFactor: 0,
            videoPlaybackRate: 0,
            outputStart: 0,
            outputEnd: 0,
            ttsStatus: 'synced' as const,
          };
        }
        const slot = slotById.get(seg.id);
        const syl = syllableChecksById[seg.id];
        return {
          ...seg,
          aiVoiceDuration: slot ? slot.fittedVoiceDuration : 0,
          setptsFactor: slot ? slot.videoSetptsFactor : 1.0,
          videoPlaybackRate: slot ? slot.videoPlaybackRate : 1.0,
          outputStart: slot ? slot.outputStart : 0,
          outputEnd: slot ? slot.outputEnd : 0,
          ttsStatus: ttsStatusById[seg.id] || (slot ? 'synced' : 'failed'),
          ...(syl && syl.tightFit && syl.adviceMy ? { ttsErrorMy: syl.adviceMy } : {}),
        };
      });
      fs.writeFileSync(path.join(dir, 'timeline_plan.json'), JSON.stringify(plannedTimeline), 'utf8');
      fs.writeFileSync(
        path.join(dir, 'dubbing_tts_state.json'),
        JSON.stringify({
          slots: schedule.slots,
          cutPlan: dubbingCut.cutPlan,
          keptRangesBySegmentId: dubbingCut.keptRangesBySegmentId,
          totalFinalDuration: schedule.totalFinalDuration,
          generatedAt: Date.now(),
        }),
        'utf8'
      );

      // Assemble compact continuous dubbing preview track from speaking slots ONLY (zero 1.0x silent gaps!)
      const previewInputs: string[] = ['-y'];
      const previewFilterParts: string[] = [];
      let pInputIdx = 0;
      const concatAudioLabels: string[] = [];

      for (let idx = 0; idx < schedule.slots.length; idx++) {
        const slot = schedule.slots[idx];
        const segWav = path.join(dir, `tts_${slot.segmentId}.wav`);
        if (fs.existsSync(segWav)) {
          previewInputs.push('-i', segWav);
          previewFilterParts.push(
            `[${pInputIdx}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}[pa_${idx}]`
          );
          concatAudioLabels.push(`[pa_${idx}]`);
          pInputIdx += 1;
        }
      }

      if (concatAudioLabels.length === 0) {
        throw new Error('No dubbing audio slots produced');
      } else if (concatAudioLabels.length === 1) {
        previewFilterParts.push(`${concatAudioLabels[0]}acopy[p_out]`);
      } else {
        previewFilterParts.push(`${concatAudioLabels.join('')}concat=n=${concatAudioLabels.length}:v=0:a=1[p_out]`);
      }

      await execFileAsync('ffmpeg', [
        ...previewInputs,
        '-filter_complex',
        previewFilterParts.join(';'),
        '-map',
        '[p_out]',
        '-t',
        schedule.totalFinalDuration.toFixed(3),
        finalWavPath,
      ]);
      await validateAudibleSpeechFile(finalWavPath, 'Final Assembled Dubbing Track');

      const syncSummary: SyncSummary = {
        tool: 'dubbing',
        segmentCount: plannedTimeline.length,
        speakingSegmentCount: schedule.slots.length,
        silenceSegmentCount: plannedTimeline.filter((s) => s.kind === 'silence').length,
        preservedSilenceDuration: 0,
        silenceCutRemovedSeconds: dubbingCut.cutPlan.removedDuration,
        silenceCutRemovedCount: dubbingCut.cutPlan.removedSilences.length,
        originalVideoDuration: Number(videoDuration.toFixed(3)),
        aiVoiceDuration: schedule.totalAiVoiceDuration,
        finalVideoDuration: schedule.totalFinalDuration,
        videoPlaybackRate: schedule.avgSpeakingPlaybackRate,
        voiceSpeed: speed,
        voiceGender: selectedVoiceGender,
        ttsEngine,
        ...(edgeVoiceId ? { voiceId: edgeVoiceId } : {}),
      };

      const syncedSplitCaptions = splitLongCaptionsToMaxTwoLines(schedule.syncedCaptions, {
        videoWidth: videoMeta?.width || 1280,
        videoHeight: videoMeta?.height || 720,
      });
      persistSessionSubtitleFiles(
        dir,
        syncedSplitCaptions,
        videoMeta?.width || 1280,
        videoMeta?.height || 720
      );
      const dubbingSubtitleUrls = signSubtitleExportUrls(sessionId);

      if (rawJobId) perfCache.jobs.complete(rawJobId, 'AI အသံထုတ်လုပ်မှု ပြီးစီးပါပြီ');
      res.json({
        audioUrl: signSessionFileUrl(sessionId, 'tts_final.wav'),
        syncedCaptions: syncedSplitCaptions,
        timelineSegments: plannedTimeline,
        silenceCutPlan: dubbingCut.cutPlan,
        syncSummary,
        ...dubbingSubtitleUrls,
      });
    } catch (error) {
      if (isAbortError(error) || jobSignal?.aborted) {
        if (rawJobId) perfCache.jobs.fail(rawJobId, 'လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်');
        if (!res.headersSent) {
          res.status(499).json({ cancelled: true, errorMy: 'လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်' });
        }
        return;
      }
      if (error instanceof EdgeTtsProviderError) {
        if (rawJobId) perfCache.jobs.fail(rawJobId, error.message);
        res.status(502).json({
          providerError: true,
          ttsEngine: 'edge-tts',
          voiceId: error.voiceId,
          errorMy: error.message,
        });
        return;
      }
      if (error instanceof TtsQuotaError || isQuotaRateLimitError(error)) {
        const retrySec =
          error instanceof TtsQuotaError ? error.retryAfterSeconds : extractRetryAfterSeconds(error) || 35;
        const qMsg = `Gemini TTS အခမဲ့အသုံးပြုမှု အကြိမ်ရေ ပြည့်သွားပါသည် — ကျေးဇူးပြု၍ ${retrySec} စက္ကန့်ခန့် စောင့်ပြီးမှ ထပ်မံကြိုးစားပါ`;
        if (rawJobId) perfCache.jobs.fail(rawJobId, qMsg);
        res.status(429).json({
          retryAfterSeconds: retrySec,
          errorMy: qMsg,
        });
        return;
      }
      if (isAuthCredentialError(error)) {
        const authPayload = buildGeminiAuthErrorPayload(error, true);
        console.warn(`Gemini TTS auth issue: ${authPayload.body.leakedKey ? 'leaked GEMINI_API_KEY' : 'invalid GEMINI_API_KEY'}`);
        if (rawJobId) perfCache.jobs.fail(rawJobId, authPayload.body.errorMy);
        res.status(authPayload.status).json(authPayload.body);
        return;
      }
      console.error('Gemini TTS error:', error instanceof Error ? error.message : error);
      const isNetwork = isTransientNetworkError(error);
      const errMy = isNetwork
        ? 'Gemini TTS ဆာဗာနှင့် ချိတ်ဆက်မှု ယာယီပြတ်တောက်သွားပါသည် — ခေတ္တစောင့်ပြီး ထပ်မံကြိုးစားပါ'
        : 'Gemini TTS မြန်မာအသံ ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်';
      if (rawJobId) perfCache.jobs.fail(rawJobId, errMy);
      res.status(isNetwork ? 503 : 500).json({ errorMy: errMy });
    } finally {
      res.off('close', onResClose);
      endSessionJob(jobKey);
    }
  });

  // 8-bis. Single-Segment AI Dubbing Retry / Regenerate (preserves single locked voice & re-uses cached untouched segments)
  app.post('/api/dubbing/regenerate-segment', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'dubbing-regenerate-segment', 25, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const segmentId = String(req.body?.segmentId || '').trim();
      const newText = String(req.body?.text || '').trim();
      const ttsEngine: TtsEngineId = normalizeTtsEngineId(req.body?.ttsEngine ?? req.body?.engine);
      if (ttsEngine === 'gemini-tts' && !createGeminiClient()) {
        res.status(400).json({
          missingKey: 'GEMINI_API_KEY',
          errorMy: 'GEMINI_API_KEY မသတ်မှတ်ရသေးပါ',
        });
        return;
      }

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      const videoMeta = fs.existsSync(sourcePath) ? await probeVideo(sourcePath) : null;
      const videoDuration = Math.max(0.5, videoMeta?.duration || Number(req.body?.durationSeconds || 12));

      let workingTimeline: VideoTimelineSegment[] = Array.isArray(req.body?.timelineSegments)
        ? (req.body.timelineSegments as VideoTimelineSegment[])
        : [];
      if (workingTimeline.length === 0 && fs.existsSync(path.join(dir, 'timeline_plan.json'))) {
        try {
          workingTimeline = JSON.parse(fs.readFileSync(path.join(dir, 'timeline_plan.json'), 'utf8')) as VideoTimelineSegment[];
        } catch {
          workingTimeline = [];
        }
      }

      const targetIdx = workingTimeline.findIndex((s) => s.id === segmentId && s.kind === 'speaking');
      if (targetIdx < 0) {
        res.status(404).json({ errorMy: 'ပြန်လည်ထုတ်လုပ်မည့် Dubbing စကားပြောအပိုင်း မတွေ့ပါ' });
        return;
      }

      jobKey = beginSessionJob(sessionId);
      const rawSpeed = req.body?.speed ?? req.body?.voiceSpeed ?? 1.0;
      const speed: VoiceSpeed = parseVoiceSpeedInput(rawSpeed);
      const voiceStyle = normalizeMyanmarVoiceId(req.body?.voiceStyle);
      const explicitVoiceId = req.body?.voiceId ?? req.body?.edgeVoiceId;
      let selectedVoiceGender: VoiceGender = 'female';
      let edgeVoiceId: EdgeVoiceId | undefined;
      if (ttsEngine === 'edge-tts') {
        const rawG = String(req.body?.voiceGender ?? req.body?.gender ?? '').trim().toLowerCase();
        edgeVoiceId = resolveEdgeVoiceForGender(
          rawG === 'male' ? 'male' : rawG === 'female' ? 'female' : null,
          explicitVoiceId
        );
        selectedVoiceGender = EDGE_BURMESE_VOICES[edgeVoiceId].gender;
      } else {
        const gVal = validateVoiceGenderForTool('dubbing', req.body?.voiceGender ?? req.body?.gender);
        if (!gVal.valid) {
          res.status(400).json({ errorMy: gVal.errorMy });
          return;
        }
        selectedVoiceGender = gVal.gender ?? 'female';
      }

      const updatedTimeline = enforceSingleVoiceForDubbingSegments(
        workingTimeline.map((seg, i) =>
          i === targetIdx
            ? {
                ...seg,
                myanmarText: sanitizeTtsSpeechText(newText || seg.myanmarText || seg.text),
                ...(req.body?.emoji ? { emoji: String(req.body.emoji).trim() } : {}),
              }
            : seg
        ),
        selectedVoiceGender
      );

      const speakingSegments = updatedTimeline.filter(
        (s) => s.kind === 'speaking' && sanitizeTtsSpeechText(s.myanmarText || s.text).length > 0
      );
      if (speakingSegments.length === 0) {
        res.status(400).json({ errorMy: 'စကားပြောစာသား မတွေ့ပါ' });
        return;
      }

      const ttsCacheDir = path.join(dir, 'tts_cache');
      fs.mkdirSync(ttsCacheDir, { recursive: true });
      const ttsPostFilter = getAudioTtsPostFilter(speed);
      const rawVoiceDurationsById: Record<string, number> = {};

      const regenSilencesPromise = videoMeta?.hasAudio
        ? detectAudioSilencesWithConfig(
            sourcePath,
            DEFAULT_AUTO_SILENCE_CUT_CONFIG.noiseThresholdDb,
            0.35
          )
        : Promise.resolve([]);
      const REGEN_TRIM_AF =
        'areverse,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-50dB,areverse,aresample=48000,aformat=channel_layouts=mono';

      const synthRegenSegment = async (seg: VideoTimelineSegment) => {
        const cleanBody = sanitizeTtsSpeechText(seg.myanmarText || seg.text);
        const lineText = `${cleanBody.replace(/[။.!?]+$/, '')}။`;
        const cacheHash = computeHashKey({
          ttsEngine,
          voiceId: ttsEngine === 'edge-tts' ? edgeVoiceId : voiceStyle,
          voiceGender: selectedVoiceGender,
          speed: getVoiceSpeedFactor(speed),
          lineText,
        });
        const cachePath = path.join(ttsCacheDir, `${cacheHash}.wav`);
        const globalCachePath = perfCache.getGlobalTtsPath(`dub_${cacheHash}`);
        const rawSegPath = path.join(dir, `tts_${seg.id}_raw.wav`);

        // For the targeted regenerated segment, force fresh synthesis when force=true or missing from cache
        const shouldRegenerateFresh = seg.id === segmentId && req.body?.force !== false;
        if (!shouldRegenerateFresh) {
          for (const candidateCache of [cachePath, globalCachePath]) {
            if (fs.existsSync(candidateCache)) {
              try {
                await validateAudibleSpeechFile(candidateCache, `Cached Segment ${seg.id}`);
                await fs.promises.copyFile(candidateCache, rawSegPath);
                rawVoiceDurationsById[seg.id] = await probeAudioDuration(rawSegPath);
                return;
              } catch {
                fs.rmSync(candidateCache, { force: true });
              }
            }
          }
        }

        const combinedAf = [ttsPostFilter, REGEN_TRIM_AF].filter(Boolean).join(',');
        if (ttsEngine === 'edge-tts' && edgeVoiceId) {
          const rawMp3Path = `${rawSegPath}.edge.mp3`;
          await synthesizeEdgeTtsAudioToFile(lineText, edgeVoiceId, rawMp3Path);
          try {
            await execFileAsync('ffmpeg', [
              '-y', '-threads', '1', '-i', rawMp3Path,
              ...(combinedAf ? ['-af', combinedAf] : []),
              '-ac', '1', '-ar', '48000', rawSegPath,
            ]);
          } finally {
            fs.rmSync(rawMp3Path, { force: true });
          }
        } else {
          const rawBytes = await synthesizeGeminiTtsAudio(
            lineText, speed, false, voiceStyle, selectedVoiceGender
          );
          const rawGemPath = `${rawSegPath}.gem.wav`;
          await fs.promises.writeFile(rawGemPath, Buffer.from(rawBytes));
          try {
            await execFileAsync('ffmpeg', [
              '-y', '-threads', '1', '-i', rawGemPath,
              ...(combinedAf ? ['-af', combinedAf] : []),
              '-ac', '1', '-ar', '48000', rawSegPath,
            ]);
          } finally {
            fs.rmSync(rawGemPath, { force: true });
          }
        }

        await validateAudibleSpeechFile(rawSegPath, `Regenerated Dubbing Segment ${seg.id}`);
        await fs.promises.copyFile(rawSegPath, cachePath).catch(() => {});
        await perfCache.saveGlobalTts(`dub_${cacheHash}`, rawSegPath);
        rawVoiceDurationsById[seg.id] = await probeAudioDuration(rawSegPath);
      };

      if (ttsEngine === 'edge-tts') {
        await runWithConcurrency(speakingSegments, synthRegenSegment, { concurrency: getApiConcurrency(3) });
      } else {
        for (const seg of speakingSegments) {
          await synthRegenSegment(seg);
        }
      }

      const detectedDubSilences = await regenSilencesPromise;
      const dubbingCut = buildDubbingSilenceCutPlan({
        timeline: updatedTimeline,
        detectedSilences: detectedDubSilences,
        totalDuration: videoDuration,
        minInternalSilenceSec: 0.35,
        speechPaddingSec: 0.05,
      });
      const schedule = computeSilenceCutDubbingSchedule(
        updatedTimeline,
        rawVoiceDurationsById,
        dubbingCut
      );
      if (schedule.slots.length === 0) {
        res.status(400).json({ errorMy: 'စကားပြောအပိုင်း အသံထုတ်လုပ်၍ မရပါ' });
        return;
      }
      const slotById = new Map(schedule.slots.map((sl) => [sl.segmentId, sl]));

      await runWithConcurrency(
        schedule.slots,
        async (slot) => {
          const rawSegPath = path.join(dir, `tts_${slot.segmentId}_raw.wav`);
          const segWavPath = path.join(dir, `tts_${slot.segmentId}.wav`);
          const afChain = slot.voiceAtempoFilter
            ? `${slot.voiceAtempoFilter},aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}`
            : `aresample=48000,aformat=channel_layouts=mono,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}`;
          await execFileAsync('ffmpeg', [
            '-y', '-threads', '1', '-i', rawSegPath, '-af', afChain, '-ac', '1', '-ar', '48000', segWavPath,
          ]);
          fs.rmSync(rawSegPath, { force: true });
        },
        { concurrency: getFfmpegConcurrency(3) }
      );

      const previewInputs: string[] = ['-y'];
      const previewFilterParts: string[] = [];
      let pInputIdx = 0;
      const concatAudioLabels: string[] = [];
      for (let idx = 0; idx < schedule.slots.length; idx++) {
        const slot = schedule.slots[idx];
        const segWav = path.join(dir, `tts_${slot.segmentId}.wav`);
        if (fs.existsSync(segWav)) {
          previewInputs.push('-i', segWav);
          previewFilterParts.push(
            `[${pInputIdx}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,apad=whole_dur=${slot.fittedVoiceDuration.toFixed(3)},atrim=0:${slot.fittedVoiceDuration.toFixed(3)}[pa_${idx}]`
          );
          concatAudioLabels.push(`[pa_${idx}]`);
          pInputIdx += 1;
        }
      }
      previewFilterParts.push(
        concatAudioLabels.length === 1
          ? `${concatAudioLabels[0]}acopy[p_out]`
          : `${concatAudioLabels.join('')}concat=n=${concatAudioLabels.length}:v=0:a=1[p_out]`
      );
      const finalWavPath = path.join(dir, 'tts_final.wav');
      await execFileAsync('ffmpeg', [
        ...previewInputs,
        '-filter_complex',
        previewFilterParts.join(';'),
        '-map',
        '[p_out]',
        '-t',
        schedule.totalFinalDuration.toFixed(3),
        finalWavPath,
      ]);
      await validateAudibleSpeechFile(finalWavPath, 'Rebuilt Dubbing Track');

      const plannedTimeline: VideoTimelineSegment[] = updatedTimeline.map((seg) => {
        if (seg.kind === 'silence') {
          return {
            ...seg,
            myanmarText: '',
            emoji: '',
            aiVoiceDuration: 0,
            setptsFactor: 0,
            videoPlaybackRate: 0,
            outputStart: 0,
            outputEnd: 0,
            ttsStatus: 'synced' as const,
          };
        }
        const slot = slotById.get(seg.id);
        const syl = checkDubbingSegmentSyllableFit(
          sanitizeTtsSpeechText(seg.myanmarText || seg.text),
          Math.max(0.2, seg.end - seg.start),
          getVoiceSpeedFactor(speed)
        );
        return {
          ...seg,
          aiVoiceDuration: slot ? slot.fittedVoiceDuration : 0,
          setptsFactor: slot ? slot.videoSetptsFactor : 1.0,
          videoPlaybackRate: slot ? slot.videoPlaybackRate : 1.0,
          outputStart: slot ? slot.outputStart : 0,
          outputEnd: slot ? slot.outputEnd : 0,
          ttsStatus: slot ? 'synced' : 'failed',
          ...(syl.tightFit && syl.adviceMy ? { ttsErrorMy: syl.adviceMy } : { ttsErrorMy: undefined }),
        };
      });
      fs.writeFileSync(path.join(dir, 'timeline_plan.json'), JSON.stringify(plannedTimeline), 'utf8');
      fs.writeFileSync(
        path.join(dir, 'dubbing_tts_state.json'),
        JSON.stringify({
          slots: schedule.slots,
          cutPlan: dubbingCut.cutPlan,
          keptRangesBySegmentId: dubbingCut.keptRangesBySegmentId,
          totalFinalDuration: schedule.totalFinalDuration,
          generatedAt: Date.now(),
        }),
        'utf8'
      );

      const syncedCaptions = splitLongCaptionsToMaxTwoLines(schedule.syncedCaptions, {
        videoWidth: videoMeta?.width || 1280,
        videoHeight: videoMeta?.height || 720,
      });
      persistSessionSubtitleFiles(dir, syncedCaptions, videoMeta?.width || 1280, videoMeta?.height || 720);
      const syncSummary: SyncSummary = {
        tool: 'dubbing',
        segmentCount: plannedTimeline.length,
        speakingSegmentCount: schedule.slots.length,
        silenceSegmentCount: plannedTimeline.filter((s) => s.kind === 'silence').length,
        preservedSilenceDuration: 0,
        silenceCutRemovedSeconds: dubbingCut.cutPlan.removedDuration,
        silenceCutRemovedCount: dubbingCut.cutPlan.removedSilences.length,
        originalVideoDuration: Number(videoDuration.toFixed(3)),
        aiVoiceDuration: schedule.totalAiVoiceDuration,
        finalVideoDuration: schedule.totalFinalDuration,
        videoPlaybackRate: schedule.avgSpeakingPlaybackRate,
        voiceSpeed: speed,
        voiceGender: selectedVoiceGender,
        ttsEngine,
        ...(edgeVoiceId ? { voiceId: edgeVoiceId } : {}),
      };

      res.json({
        ok: true,
        segmentId,
        audioUrl: signSessionFileUrl(sessionId, `tts_final.wav?t=${Date.now()}`),
        syncedCaptions,
        timelineSegments: plannedTimeline,
        silenceCutPlan: dubbingCut.cutPlan,
        syncSummary,
        ...signSubtitleExportUrls(sessionId),
      });
    } catch (error) {
      if (error instanceof EdgeTtsProviderError) {
        res.status(502).json({ providerError: true, errorMy: error.message });
        return;
      }
      if (error instanceof TtsQuotaError || isQuotaRateLimitError(error)) {
        const retrySec = error instanceof TtsQuotaError ? error.retryAfterSeconds : extractRetryAfterSeconds(error) || 35;
        res.status(429).json({
          retryAfterSeconds: retrySec,
          errorMy: `Gemini TTS ခေတ္တပြည့်နေပါသည် — ${retrySec} စက္ကန့်အကြာ ထပ်မံကြိုးစားပါ`,
        });
        return;
      }
      if (isAuthCredentialError(error)) {
        const authPayload = buildGeminiAuthErrorPayload(error, true);
        console.warn(`Dubbing segment regenerate auth issue: ${authPayload.body.leakedKey ? 'leaked GEMINI_API_KEY' : 'invalid GEMINI_API_KEY'}`);
        res.status(authPayload.status).json(authPayload.body);
        return;
      }
      console.error('Dubbing single-segment regenerate error:', error);
      res.status(500).json({ errorMy: 'Dubbing အပိုင်း ၁ ခု အသံပြန်ထုတ်ရာတွင် အမှားဖြစ်ပွားပါသည်' });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 8a. Automatic Movie Recap Scene Analysis (Gemini Primary -> Groq Vision Automatic Fallback with Frame Deduplication & Resume)
  app.post('/api/analyze-scenes', async (req: Request, res: Response) => {
    const wantsStream =
      req.query.stream === '1' ||
      String(req.headers.accept || '').toLowerCase().includes('application/x-ndjson');

    const emitEvent = (payload: Record<string, unknown>) => {
      if (wantsStream && !res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'analyze-scenes', 20, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || '').trim());
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ — ဗီဒီယိုကို ဦးစွာထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'စစ်ဆေးရန် ဗီဒီယိုဖိုင် မတွေ့ပါ — အဆင့် ၁ တွင် ဗီဒီယိုထည့်သွင်းပါ' });
        return;
      }
      jobKey = beginSessionJob(sessionId);

      const forceRestart = req.body?.forceRestart === true;
      const simulateGeminiQuota = req.body?.simulateGeminiQuota === true;
      const videoTitle = String(req.body?.videoTitle || '').trim();
      let transcriptText = String(req.body?.transcript || '').trim();
      let transcriptSegmentsInput = Array.isArray(req.body?.segments)
        ? (req.body.segments as Array<{ start: number; end: number; text: string }>)
        : [];

      if (wantsStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }

      const sourceStat = fs.statSync(sourcePath);
      const videoSignature = `${sourceStat.size}:${Math.floor(sourceStat.mtimeMs)}`;
      const checkpointPath = path.join(dir, 'scene_analysis_state.json');

      // Load or validate checkpoint
      let checkpoint: SceneAnalysisCheckpoint | null = null;
      if (!forceRestart && fs.existsSync(checkpointPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as SceneAnalysisCheckpoint;
          if (parsed && parsed.videoSignature === videoSignature && Array.isArray(parsed.frames) && parsed.frames.length > 0) {
            checkpoint = parsed;
          }
        } catch {
          checkpoint = null;
        }
      }

      const meta = await probeVideo(sourcePath);
      const groqKey = getGroqApiKey();
      const geminiClientBeta = createGeminiClient('v1beta');
      const geminiClientV1 = createGeminiClient('v1');

      if (!geminiClientBeta && !geminiClientV1 && !groqKey) {
        const msg = 'GEMINI_API_KEY သို့မဟုတ် GROQ_API_KEY မသတ်မှတ်ရသေးပါ';
        if (wantsStream) {
          emitEvent({ type: 'error', errorMy: msg, scenes: [] });
          res.end();
        } else {
          res.status(400).json({ errorMy: msg });
        }
        return;
      }

      // Start on Gemini primary if configured and not cooling down from scene quota
      const geminiSceneCooldownActive =
        geminiCooldowns.isCoolingDown('scene_quota:gemini-4-hydrogen') &&
        geminiCooldowns.isCoolingDown('scene_quota:gemini-3.1-flash-lite');

      const groqUsable = Boolean(groqKey && !groqInvalidKeys.has(groqKey));
      let activeProvider: SceneAnalysisProvider =
        (geminiClientBeta || geminiClientV1) && !geminiSceneCooldownActive ? 'gemini' : groqUsable ? 'groq' : 'gemini';
      let fallbackUsed = Boolean(checkpoint?.fallbackUsed) || activeProvider === 'groq';
      let groqVisionModelUsed: string | null = checkpoint?.groqVisionModel || null;

      emitEvent({
        type: 'status',
        activeProvider,
        statusMy: formatSceneProviderStatusMy(
          activeProvider,
          activeProvider === 'groq' ? 'switching' : 'analyzing'
        ),
        fallbackUsed,
        scenes: checkpoint?.completedScenes || [],
        completedCount: checkpoint?.completedScenes?.length || 0,
        totalCount: checkpoint?.frames?.length || 0,
      });

      // Load transcript context from cache or extract if audio exists and not yet cached
      const cachedTimelinePath = path.join(dir, 'timeline_groq.json');
      if (transcriptSegmentsInput.length === 0 && fs.existsSync(cachedTimelinePath)) {
        try {
          const cachedTl = JSON.parse(fs.readFileSync(cachedTimelinePath, 'utf8')) as VideoTimelineSegment[];
          transcriptSegmentsInput = cachedTl
            .filter((s) => s.kind === 'speaking' && String(s.text || '').trim())
            .map((s) => ({ start: s.start, end: s.end, text: s.text }));
          if (!transcriptText) {
            transcriptText = transcriptSegmentsInput.map((s) => s.text).join(' ').trim();
          }
        } catch {
          // Ignore malformed cache
        }
      }

      if (
        transcriptSegmentsInput.length === 0 &&
        meta.hasAudio &&
        !fs.existsSync(path.join(dir, 'is_sample.flag'))
      ) {
        const sharedAudioPath = path.join(dir, 'extracted_audio.mp3');
        const sharedAudioSigPath = path.join(dir, 'audio_src_sig.txt');
        const canReuseSharedAudio =
          fs.existsSync(sharedAudioPath) &&
          fs.existsSync(sharedAudioSigPath) &&
          fs.readFileSync(sharedAudioSigPath, 'utf8').trim() === videoSignature &&
          fs.statSync(sharedAudioPath).size > 256;
        const sceneAudioPath = canReuseSharedAudio ? sharedAudioPath : path.join(dir, 'scene_audio_tmp.mp3');
        try {
          if (!canReuseSharedAudio) {
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              String(FFMPEG_THREADS),
              '-i',
              sourcePath,
              '-vn',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-b:a',
              '20k',
              '-t',
              '900',
              sceneAudioPath,
            ]);
          }
          const audioSize = fs.existsSync(sceneAudioPath) ? fs.statSync(sceneAudioPath).size : 0;
          if (audioSize > 0 && audioSize <= 24 * 1024 * 1024) {
            const audioBuf = await fs.promises.readFile(sceneAudioPath);
            if (groqKey && !groqInvalidKeys.has(groqKey)) {
              const form = new FormData();
              form.append('file', new Blob([new Uint8Array(audioBuf)], { type: 'audio/mpeg' }), 'audio.mp3');
              form.append('model', 'whisper-large-v3-turbo');
              form.append('response_format', 'verbose_json');
              form.append('timestamp_granularities[]', 'segment');
              const trRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
                method: 'POST',
                headers: { Authorization: `Bearer ${groqKey}` },
                body: form,
              });
              if (trRes.status === 401 || trRes.status === 403) {
                groqInvalidKeys.add(groqKey);
              } else if (trRes.ok) {
                const trJson = (await trRes.json()) as { text?: string; segments?: GroqSegmentTimestamp[] };
                transcriptText = String(trJson.text || '').trim();
                transcriptSegmentsInput = (trJson.segments || [])
                  .filter((s) => String(s.text || '').trim())
                  .map((s) => ({ start: Number(s.start || 0), end: Number(s.end || 0), text: String(s.text).trim() }));
              }
            }

            if (
              transcriptSegmentsInput.length === 0 &&
              (geminiClientBeta || geminiClientV1) &&
              audioSize <= 12 * 1024 * 1024
            ) {
              const gemTr = await transcribeAudioBufferWithGemini(audioBuf, Math.min(900, meta.duration));
              transcriptText = gemTr.text;
              transcriptSegmentsInput = gemTr.segments.map((s) => ({
                start: s.start,
                end: s.end,
                text: s.text,
              }));
            }
          }
        } catch {
          // Visual scene analysis continues smoothly even if audio transcription fails or hits limit
        } finally {
          if (!canReuseSharedAudio) {
            fs.rmSync(sceneAudioPath, { force: true });
          }
        }
      }

      // Extract representative frames via FFmpeg & deduplicate visually identical frames
      let targetFrames: ExtractedFrameMeta[] = [];
      if (
        checkpoint &&
        checkpoint.frames.every((f) => fs.existsSync(path.join(dir, f.filename)))
      ) {
        targetFrames = checkpoint.frames.map((f) => ({
          index: f.index,
          timestamp: f.timestamp,
          imageUrl: ensureSignedSessionUrl(sessionId, f.imageUrl),
          jpgPath: path.join(dir, f.filename),
        }));
      } else {
        const candidateTimes = computeRepresentativeFrameTimestamps(meta.duration, {
          minFrames: 5,
          maxFrames: meta.duration >= 90 ? 24 : 16,
          intervalSeconds: meta.duration >= 90 ? Math.max(5.5, meta.duration / 24) : 2.2,
        });

        const extractedMaybe = await runWithConcurrency(
          candidateTimes,
          async (ts, i): Promise<ExtractedFrameMeta | null> => {
            const filename = `scene_raw_${i.toString().padStart(3, '0')}.jpg`;
            const jpgPath = path.join(dir, filename);
            const ppmPath = path.join(dir, `scene_raw_${i.toString().padStart(3, '0')}.ppm`);
            try {
              await execFileAsync('ffmpeg', [
                '-y',
                '-threads',
                '1',
                '-ss',
                ts.toFixed(2),
                '-i',
                sourcePath,
                '-filter_complex',
                '[0:v]split=2[vj][vp];[vj]scale=960:-2[vjpg];[vp]scale=64:36[vppm]',
                '-map',
                '[vjpg]',
                '-frames:v',
                '1',
                '-q:v',
                '3',
                jpgPath,
                '-map',
                '[vppm]',
                '-frames:v',
                '1',
                ppmPath,
              ]);
              if (fs.existsSync(jpgPath)) {
                const ppmBytes = fs.existsSync(ppmPath) ? await fs.promises.readFile(ppmPath) : null;
                fs.rmSync(ppmPath, { force: true });
                return {
                  index: i,
                  timestamp: ts,
                  imageUrl: signSessionFileUrl(sessionId, filename),
                  jpgPath,
                  ppmBytes,
                };
              }
            } catch {
              fs.rmSync(ppmPath, { force: true });
            }
            return null;
          },
          { concurrency: getFfmpegConcurrency(3) }
        );
        const rawFrames: ExtractedFrameMeta[] = extractedMaybe.filter(
          (f): f is NonNullable<typeof f> => f !== null
        );

        const deduped = deduplicateExtractedFrames(rawFrames, 0.04, 4);
        const keptPaths = new Set(deduped.map((d) => d.jpgPath));
        for (const rf of rawFrames) {
          if (!keptPaths.has(rf.jpgPath)) {
            fs.rmSync(rf.jpgPath, { force: true });
          }
        }

        const versionTag = Date.now();
        targetFrames = deduped.map((f, idx) => {
          const finalName = `scene_${idx.toString().padStart(3, '0')}.jpg`;
          const finalPath = path.join(dir, finalName);
          moveFileSafely(f.jpgPath, finalPath);
          return {
            index: idx,
            timestamp: f.timestamp,
            imageUrl: signSessionFileUrl(sessionId, `${finalName}?v=${versionTag}`),
            jpgPath: finalPath,
          };
        });
      }

      if (targetFrames.length === 0) {
        const msg = 'ဗီဒီယိုမှ Scene ဖရိန်များ ထုတ်ယူ၍မရပါ';
        if (wantsStream) {
          emitEvent({ type: 'error', errorMy: msg, scenes: [] });
          res.end();
        } else {
          res.status(500).json({ errorMy: msg });
        }
        return;
      }

      // If already completed cleanly from cache for this exact video signature, return immediately
      if (
        !forceRestart &&
        checkpoint?.status === 'completed' &&
        checkpoint.completedScenes.length >= targetFrames.length &&
        checkpoint.storyAnalysisMy
      ) {
        const windowedCachedScenes = assignChronologicalSceneWindows(
          checkpoint.completedScenes.map((sc) => ({
            ...sc,
            imageUrl: ensureSignedSessionUrl(sessionId, sc.imageUrl),
          })),
          meta.duration,
          transcriptSegmentsInput
        );
        const cachedRegistry =
          Array.isArray(checkpoint.characterRegistry) && checkpoint.characterRegistry.length > 0
            ? checkpoint.characterRegistry
            : buildCharacterRegistry({
                transcript: transcriptText,
                timestampedSegments: transcriptSegmentsInput,
                scenes: windowedCachedScenes,
                storyAnalysisMy: checkpoint.storyAnalysisMy,
                videoTitle,
              });
        const donePayload = {
          activeProvider: checkpoint.activeProvider,
          providerStatusMy: formatSceneProviderStatusMy(checkpoint.activeProvider, 'completed'),
          fallbackUsed: checkpoint.fallbackUsed,
          groqVisionModel: checkpoint.groqVisionModel,
          scenes: windowedCachedScenes,
          storyAnalysisMy: checkpoint.storyAnalysisMy,
          characterRegistry: cachedRegistry,
          completedCount: windowedCachedScenes.length,
          totalCount: targetFrames.length,
          resumable: false,
        };
        if (wantsStream) {
          emitEvent({ type: 'complete', ...donePayload });
          res.end();
        } else {
          res.json(donePayload);
        }
        return;
      }

      let completedScenes: SceneSummary[] = mergeScenesChronologically(
        [],
        checkpoint?.completedScenes || []
      );
      let characterRegistry: CharacterRegistryEntry[] = Array.isArray(checkpoint?.characterRegistry)
        ? checkpoint.characterRegistry
        : [];

      const persistCheckpoint = (
        status: SceneAnalysisCheckpoint['status'],
        storyAnalysisMy = '',
        lastErrorMy?: string
      ) => {
        const nextCheckpoint: SceneAnalysisCheckpoint = {
          videoSignature,
          frames: targetFrames.map((f) => ({
            index: f.index,
            timestamp: f.timestamp,
            imageUrl: f.imageUrl,
            filename: path.basename(f.jpgPath),
          })),
          completedScenes,
          storyAnalysisMy,
          characterRegistry,
          activeProvider,
          fallbackUsed,
          groqVisionModel: groqVisionModelUsed,
          status,
          ...(lastErrorMy ? { lastErrorMy } : {}),
          updatedAt: Date.now(),
        };
        fs.writeFileSync(checkpointPath, JSON.stringify(nextCheckpoint), 'utf8');
      };

      const buildBatchPromptText = (batchFrames: ExtractedFrameMeta[]) => {
        const minTs = Math.max(0, batchFrames[0].timestamp - 1.5);
        const maxTs = batchFrames[batchFrames.length - 1].timestamp + 1.5;
        const windowTranscript = transcriptSegmentsInput
          .filter((s) => s.end >= minTs && s.start <= maxTs)
          .map((s) => `[${s.start.toFixed(1)}s-${s.end.toFixed(1)}s] ${s.text}`)
          .join('\n');

        const accumulatedProfiles = extractVerifiedCharacterClues({
          transcript: transcriptText,
          timestampedSegments: transcriptSegmentsInput,
          scenes: completedScenes,
          videoTitle,
        });
        const knownCharacterBlock = formatCharacterRegistryPromptBlock(
          characterRegistry,
          accumulatedProfiles
        );

        const priorSummary =
          completedScenes.length > 0
            ? completedScenes
                .slice(-3)
                .map((s) => {
                  const chNote =
                    Array.isArray(s.characters) && s.characters.length > 0
                      ? ` [Characters: ${s.characters.join(', ')}]`
                      : '';
                  return `- Frame #${s.index} (${s.timestamp.toFixed(1)}s): ${s.descriptionMy}${chNote}`;
                })
                .join('\n')
            : '';

        return `Analyze ONLY these ${batchFrames.length} chronological video frames extracted from the uploaded video (${videoTitle || 'Uploaded Video'}).
Frame indices and exact timestamps:
${batchFrames.map((f) => `- frameIndex=${f.index}, timestamp=${f.timestamp.toFixed(2)}s`).join('\n')}
${windowTranscript ? `\nAudio Transcript around this time window:\n${windowTranscript}\n` : ''}
${knownCharacterBlock ? `\n${knownCharacterBlock}\n` : ''}
${priorSummary ? `\nPrevious Chronological Scenes Already Analyzed:\n${priorSummary}\n` : ''}
STRICT ANALYSIS, ON-SCREEN TEXT PRIORITY & NATURAL NAMING RULES:
1. Examine each attached image carefully: transcribe ALL clearly readable on-screen video text ("onScreenText") including hardcoded subtitles, title cards, nameplates, ID badges, signs, texts, and credits!
2. Prioritize character names and key story lines found in "onScreenText" + the audio transcript and Character Registry above:
   - Whenever a character has a verified real name (First + Last name + title/rank/honorific) in on-screen text, subtitles, dialogue, or credits, ALWAYS extract and use their COMPLETE FULL NAME and natural Burmese transliteration (never shorten or guess unverified names).
   - If a character's real name is NOT yet verified, identify them using an accurate, evidence-backed contextual Burmese designation (e.g., "ဆိုင်ရှင်", "စားသောက်ဆိုင်ပိုင်ရှင်", "မန်နေဂျာ", "ရဲအရာရှိ", "ဆရာဝန်", "အမျိုးသားဝန်ထမ်း", "အဓိကဇာတ်ကောင်", "သူ့ရဲ့အဖော်") OR a clear, consistent visual description (e.g., "အညိုရောင်ဝတ်စုံနဲ့ အမျိုးသား", "အနီရောင်အင်္ကျီနဲ့ အမျိုးသမီး"). NEVER invent occupations or relationships without visual/dialogue evidence.
   - STRICTLY FORBIDDEN: NEVER output temporary detection labels such as "Man 1", "Man 2", "Woman 1", "Person A", "Person B", "Character 1", "အမျိုးသား (၁)", "အမျိုးသား ၂", "အမျိုးသမီး (၁)", or "လူ (၁)" in "descriptionMy", "characters", "storyEvent", or "characterRegistryHints".
3. Maintain strict chronological order for every frameIndex listed above.
4. Write 1 clear, grammatically accurate natural spoken Burmese storytelling sentence per frame ("descriptionMy"), plus "onScreenText" (exact visible video text/subtitles/nameplates/credits if any), "characters" (array of verified full names or natural Burmese contextual/visual designations), "characterRegistryHints" (structured array of visible characters with "nameOrRole", optional "originalName", "burmeseName", "occupationOrTitle", "relationship", "visualDescription", "confidence": "high"|"medium"|"low"), "actions", and "storyEvent".
5. Do NOT invent dialogue, names, relationships, objects, characters, or events that are not supported by the attached frames or transcript.
6. Return STRICT valid JSON matching: { "scenes": [ { "frameIndex": number, "descriptionMy": string, "onScreenText"?: string, "characters"?: string[], "characterRegistryHints"?: [{ "nameOrRole": string, "originalName"?: string, "burmeseName"?: string, "aliases"?: string[], "occupationOrTitle"?: string, "relationship"?: string, "visualDescription"?: string, "confidence"?: "high" | "medium" | "low" }], "actions"?: string[], "storyEvent"?: string } ] }.`;
      };

      const runGeminiSceneBatch = async (batchFrames: ExtractedFrameMeta[]): Promise<SceneSummary[]> => {
        const candidates: Array<{ client: GoogleGenAI | null; apiVersion: 'v1beta' | 'v1'; model: string }> = [
          { client: geminiClientBeta, apiVersion: 'v1beta', model: 'gemini-4-hydrogen' },
          { client: geminiClientV1, apiVersion: 'v1', model: 'gemini-4-hydrogen' },
          { client: geminiClientBeta, apiVersion: 'v1beta', model: 'gemini-3.1-flash-lite' },
        ];

        const batchPrompt = buildBatchPromptText(batchFrames);
        const parts = batchFrames.flatMap((fb) => [
          { text: `Frame #${fb.index} (at ${fb.timestamp.toFixed(2)}s):` },
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: fs.readFileSync(fb.jpgPath).toString('base64'),
            },
          },
        ]);
        parts.push({ text: batchPrompt });

        let sawQuota = false;
        let lastErr: unknown = null;

        for (const cand of candidates) {
          if (!cand.client) continue;
          const quotaKey = `scene_quota:${cand.model}`;
          const notFoundKey = `notfound:${cand.apiVersion}:${cand.model}`;
          if (geminiCooldowns.isCoolingDown(notFoundKey)) continue;
          if (geminiCooldowns.isCoolingDown(quotaKey)) {
            sawQuota = true;
            continue;
          }

          try {
            const resp = await withTransientRetry(
              () =>
                cand.client!.models.generateContent({
                  model: cand.model,
                  contents: { parts },
                  config: {
                    systemInstruction:
                      'You are a precise Myanmar film scene analyst. Analyze only the provided timestamped frames and optional transcript. Return strict JSON listing chronological Myanmar scene descriptions, visible characters, actions, and story events without inventing unseen details.',
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        scenes: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              frameIndex: { type: Type.INTEGER },
                              descriptionMy: { type: Type.STRING },
                              onScreenText: { type: Type.STRING },
                              storyEvent: { type: Type.STRING },
                              characters: {
                                type: Type.ARRAY,
                                items: { type: Type.STRING },
                              },
                              characterRegistryHints: {
                                type: Type.ARRAY,
                                items: {
                                  type: Type.OBJECT,
                                  properties: {
                                    nameOrRole: { type: Type.STRING },
                                    originalName: { type: Type.STRING },
                                    burmeseName: { type: Type.STRING },
                                    aliases: {
                                      type: Type.ARRAY,
                                      items: { type: Type.STRING },
                                    },
                                    occupationOrTitle: { type: Type.STRING },
                                    relationship: { type: Type.STRING },
                                    visualDescription: { type: Type.STRING },
                                    confidence: { type: Type.STRING },
                                  },
                                },
                              },
                              actions: {
                                type: Type.ARRAY,
                                items: { type: Type.STRING },
                              },
                            },
                            required: ['frameIndex', 'descriptionMy'],
                          },
                        },
                      },
                      required: ['scenes'],
                    },
                  },
                }),
              2,
              500
            );
            const rawText = String(resp?.text || '').trim();
            if (!rawText) continue;
            const parsed = JSON.parse(rawText) as {
              scenes?: Array<{
                frameIndex?: number;
                descriptionMy?: string;
                onScreenText?: string;
                storyEvent?: string;
                characters?: string[];
                characterRegistryHints?: SceneCharacterHint[];
                actions?: string[];
              }>;
            };
            const byIdx = new Map<
              number,
              {
                descriptionMy: string;
                onScreenText?: string;
                storyEvent?: string;
                characters?: string[];
                characterRegistryHints?: SceneCharacterHint[];
                actions?: string[];
              }
            >();
            for (const s of parsed.scenes || []) {
              if (typeof s.frameIndex === 'number' && String(s.descriptionMy || '').trim()) {
                const cleanOnScreen = String(s.onScreenText || '').replace(/\s+/g, ' ').trim();
                byIdx.set(s.frameIndex, {
                  descriptionMy: normalizeBurmeseText(String(s.descriptionMy)),
                  ...(cleanOnScreen ? { onScreenText: cleanOnScreen } : {}),
                  ...(String(s.storyEvent || '').trim()
                    ? { storyEvent: normalizeBurmeseText(String(s.storyEvent)) }
                    : {}),
                  ...(Array.isArray(s.characters) && s.characters.length > 0
                    ? { characters: s.characters.map((c) => String(c || '').trim()).filter(Boolean) }
                    : {}),
                  ...(Array.isArray(s.characterRegistryHints) && s.characterRegistryHints.length > 0
                    ? { characterRegistryHints: s.characterRegistryHints }
                    : {}),
                  ...(Array.isArray(s.actions) && s.actions.length > 0
                    ? { actions: s.actions.map((a) => String(a || '').trim()).filter(Boolean) }
                    : {}),
                });
              }
            }
            return batchFrames.map((f, localIdx) => {
              const hit = byIdx.get(f.index);
              const fallback = parsed.scenes?.[localIdx];
              const fallbackOnScreen = String(fallback?.onScreenText || '').replace(/\s+/g, ' ').trim();
              return {
                index: f.index,
                timestamp: f.timestamp,
                imageUrl: f.imageUrl,
                descriptionMy:
                  hit?.descriptionMy ||
                  normalizeBurmeseText(String(fallback?.descriptionMy || '')) ||
                  `အချိန် ${f.timestamp.toFixed(1)}s မြင်ကွင်း`,
                ...(hit?.onScreenText || fallbackOnScreen
                  ? { onScreenText: hit?.onScreenText || fallbackOnScreen }
                  : {}),
                ...(hit?.storyEvent ? { storyEvent: hit.storyEvent } : {}),
                ...(hit?.characters ? { characters: hit.characters } : {}),
                ...(hit?.characterRegistryHints ? { characterRegistryHints: hit.characterRegistryHints } : {}),
                ...(hit?.actions ? { actions: hit.actions } : {}),
                provider: 'gemini' as const,
              };
            });
          } catch (err) {
            lastErr = err;
            if (isGeminiQuotaExhaustedError(err)) {
              sawQuota = true;
              const retrySec = extractRetryAfterSeconds(err) || 60;
              geminiCooldowns.markCoolingDown(quotaKey, retrySec);
              continue;
            }
            if (isModelNotFoundError(err)) {
              geminiCooldowns.markCoolingDown(notFoundKey, 6 * 3600);
              continue;
            }
            if (isTransientNetworkError(err)) {
              continue;
            }
            const info = classifySceneProviderError('gemini', err);
            throw new SceneProviderBatchError('gemini', false, info.errorMy, String(err));
          }
        }

        if (sawQuota) {
          throw new SceneProviderBatchError(
            'gemini',
            true,
            'Gemini API 429 Quota ပြည့်သွားပါသည် (RESOURCE_EXHAUSTED)'
          );
        }
        const info = classifySceneProviderError('gemini', lastErr);
        throw new SceneProviderBatchError('gemini', false, info.errorMy, String(lastErr || info.errorMy));
      };

      const runGroqVisionBatch = async (
        batchFrames: ExtractedFrameMeta[]
      ): Promise<{ scenes: SceneSummary[]; modelUsed: string }> => {
        if (!groqKey || groqInvalidKeys.has(groqKey)) {
          throw new SceneProviderBatchError(
            'groq',
            false,
            groqKey
              ? 'Groq AI API Key မှားယွင်းနေပါသည် သို့မဟုတ် သက်တမ်းကုန်နေပါသည် (401 Invalid API Key)'
              : 'GROQ_API_KEY မသတ်မှတ်ရသေးပါ — Groq AI Fallback ကို အသုံးပြု၍မရပါ'
          );
        }
        const availableIds = await getGroqAvailableModelIds(groqKey);
        if (groqInvalidKeys.has(groqKey)) {
          throw new SceneProviderBatchError(
            'groq',
            false,
            'Groq AI API Key မှားယွင်းနေပါသည် သို့မဟုတ် သက်တမ်းကုန်နေပါသည် (401 Invalid API Key)'
          );
        }
        const visionModels = selectGroqVisionModelCandidates(availableIds);
        if (visionModels.length === 0) {
          throw new SceneProviderBatchError(
            'groq',
            false,
            'လက်ရှိ Groq AI အကောင့်တွင် Vision Model မတွေ့ရှိပါ'
          );
        }

        const batchPrompt = buildBatchPromptText(batchFrames);
        const contentParts: Array<
          | { type: 'text'; text: string }
          | { type: 'image_url'; image_url: { url: string } }
        > = [{ type: 'text', text: batchPrompt }];

        for (const fb of batchFrames) {
          const b64 = fs.readFileSync(fb.jpgPath).toString('base64');
          contentParts.push({
            type: 'text',
            text: `Frame frameIndex=${fb.index} at timestamp=${fb.timestamp.toFixed(2)}s:`,
          });
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${b64}` },
          });
        }

        let sawGroqQuota = false;
        let lastGroqErr: unknown = null;

        for (const modelId of visionModels) {
          try {
            const gRes = await withTransientRetry(
              () =>
                fetch('https://api.groq.com/openai/v1/chat/completions', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${groqKey}`,
                  },
                  body: JSON.stringify({
                    model: modelId,
                    messages: [
                      {
                        role: 'system',
                        content:
                          'You are a precise Myanmar film scene analyst. Analyze only the provided timestamped video frame images and optional transcript. Return STRICT JSON only matching { "scenes": [{ "frameIndex": number, "descriptionMy": string, "onScreenText"?: string, "characters"?: string[], "characterRegistryHints"?: [{ "nameOrRole": string, "originalName"?: string, "burmeseName"?: string, "occupationOrTitle"?: string, "relationship"?: string, "visualDescription"?: string, "confidence"?: "high"|"medium"|"low" }], "actions"?: string[], "storyEvent"?: string }] } extracting visible on-screen subtitles/nameplates/credits into onScreenText and writing grammatically accurate natural Burmese descriptions preserving COMPLETE full names or evidence-backed contextual/visual designations (NEVER "Man 1", "Person A", or "အမျိုးသား (၁)").',
                      },
                      {
                        role: 'user',
                        content: contentParts,
                      },
                    ],
                    temperature: 0.2,
                    max_completion_tokens: 900,
                    response_format: { type: 'json_object' },
                  }),
                }),
              2,
              600
            );

            if (!gRes.ok) {
              const errText = await gRes.text();
              const errObj = new Error(`Groq ${gRes.status} (${modelId}): ${errText}`);
              console.warn('[Groq Vision candidate failed]', errObj.message.slice(0, 220));
              lastGroqErr = errObj;
              if (gRes.status === 401 || gRes.status === 403 || isProviderAuthError(errObj)) {
                groqInvalidKeys.add(groqKey);
                break;
              }
              if (gRes.status === 429 || isGeminiQuotaExhaustedError(errObj)) {
                sawGroqQuota = true;
                continue;
              }
              if (gRes.status === 404 || gRes.status === 400) {
                // Model unavailable or rejects multimodal format — try next verified Groq vision model
                continue;
              }
              continue;
            }

            const gData = (await gRes.json()) as {
              choices?: Array<{ message?: { content?: string } }>;
            };
            const rawContent = String(gData.choices?.[0]?.message?.content || '')
              .trim()
              .replace(/^```json\s*/i, '')
              .replace(/^```\s*/i, '')
              .replace(/\s*```$/i, '')
              .trim();
            if (!rawContent) continue;

            const parsed = JSON.parse(rawContent) as {
              scenes?: Array<{
                frameIndex?: number;
                descriptionMy?: string;
                onScreenText?: string;
                storyEvent?: string;
                characters?: string[];
                characterRegistryHints?: SceneCharacterHint[];
                actions?: string[];
              }>;
            };
            const byIdx = new Map<
              number,
              {
                descriptionMy: string;
                onScreenText?: string;
                storyEvent?: string;
                characters?: string[];
                characterRegistryHints?: SceneCharacterHint[];
                actions?: string[];
              }
            >();
            for (const s of parsed.scenes || []) {
              if (typeof s.frameIndex === 'number' && String(s.descriptionMy || '').trim()) {
                const cleanOnScreen = String(s.onScreenText || '').replace(/\s+/g, ' ').trim();
                byIdx.set(s.frameIndex, {
                  descriptionMy: normalizeBurmeseText(String(s.descriptionMy)),
                  ...(cleanOnScreen ? { onScreenText: cleanOnScreen } : {}),
                  ...(String(s.storyEvent || '').trim()
                    ? { storyEvent: normalizeBurmeseText(String(s.storyEvent)) }
                    : {}),
                  ...(Array.isArray(s.characters) && s.characters.length > 0
                    ? { characters: s.characters.map((c) => String(c || '').trim()).filter(Boolean) }
                    : {}),
                  ...(Array.isArray(s.characterRegistryHints) && s.characterRegistryHints.length > 0
                    ? { characterRegistryHints: s.characterRegistryHints }
                    : {}),
                  ...(Array.isArray(s.actions) && s.actions.length > 0
                    ? { actions: s.actions.map((a) => String(a || '').trim()).filter(Boolean) }
                    : {}),
                });
              }
            }

            const mapped = batchFrames.map((f, localIdx) => {
              const hit = byIdx.get(f.index);
              const fallback = parsed.scenes?.[localIdx];
              const fallbackOnScreen = String(fallback?.onScreenText || '').replace(/\s+/g, ' ').trim();
              return {
                index: f.index,
                timestamp: f.timestamp,
                imageUrl: f.imageUrl,
                descriptionMy:
                  hit?.descriptionMy ||
                  normalizeBurmeseText(String(fallback?.descriptionMy || '')) ||
                  `အချိန် ${f.timestamp.toFixed(1)}s မြင်ကွင်း`,
                ...(hit?.onScreenText || fallbackOnScreen
                  ? { onScreenText: hit?.onScreenText || fallbackOnScreen }
                  : {}),
                ...(hit?.storyEvent ? { storyEvent: hit.storyEvent } : {}),
                ...(hit?.characters ? { characters: hit.characters } : {}),
                ...(hit?.characterRegistryHints ? { characterRegistryHints: hit.characterRegistryHints } : {}),
                ...(hit?.actions ? { actions: hit.actions } : {}),
                provider: 'groq' as const,
              };
            });
            return { scenes: mapped, modelUsed: modelId };
          } catch (err) {
            console.warn('[Groq Vision candidate exception]', modelId, err instanceof Error ? err.message.slice(0, 300) : String(err));
            lastGroqErr = err;
            if (isGeminiQuotaExhaustedError(err)) {
              sawGroqQuota = true;
              continue;
            }
          }
        }

        const rawGroqCause =
          lastGroqErr instanceof Error ? lastGroqErr.message.slice(0, 260) : String(lastGroqErr || '').slice(0, 260);
        if (sawGroqQuota) {
          throw new SceneProviderBatchError(
            'groq',
            true,
            `Groq AI Vision Quota / Rate Limit ပြည့်သွားပါသည် — ခေတ္တစောင့်ပြီး ထပ်မံစစ်ဆေးပါ${rawGroqCause ? ` (${rawGroqCause})` : ''}`,
            rawGroqCause
          );
        }
        const info = classifySceneProviderError('groq', lastGroqErr);
        throw new SceneProviderBatchError('groq', false, info.errorMy, rawGroqCause || info.errorMy);
      };

      const batches = partitionFramesIntoBatches(targetFrames, GROQ_VISION_MAX_IMAGES_PER_REQUEST);
      const startBatchIdx = computeResumeBatchIndex(
        targetFrames,
        completedScenes,
        GROQ_VISION_MAX_IMAGES_PER_REQUEST
      );

      let geminiErrorDetail = '';
      let groqErrorDetail = '';

      // Bounded loop across remaining batches — NEVER enters infinite retry loops
      for (let bIdx = startBatchIdx; bIdx < batches.length; bIdx++) {
        const batch = batches[bIdx];
        // Skip frames already completed inside a partial batch
        const doneSet = new Set(completedScenes.map((s) => s.index));
        const pendingFrames = batch.filter((f) => !doneSet.has(f.index));
        if (pendingFrames.length === 0) continue;

        let batchSucceeded = false;

        if (activeProvider === 'gemini') {
          try {
            // Optional realistic failover test: allow batch 0 to succeed on Gemini when >1 batches exist, then simulate 429 on batch 1 (or batch 0 if single batch)
            if (simulateGeminiQuota && (batches.length === 1 || bIdx > startBatchIdx)) {
              throw new SceneProviderBatchError(
                'gemini',
                true,
                'Gemini API 429 Quota ပြည့်သွားပါသည် (RESOURCE_EXHAUSTED)',
                '429 RESOURCE_EXHAUSTED: Simulated quota limit'
              );
            }
            const batchScenes = await runGeminiSceneBatch(pendingFrames);
            completedScenes = mergeScenesChronologically(completedScenes, batchScenes);
            characterRegistry = buildCharacterRegistry({
              transcript: transcriptText,
              timestampedSegments: transcriptSegmentsInput,
              scenes: completedScenes,
              videoTitle,
              existingRegistry: characterRegistry,
            });
            persistCheckpoint('in_progress');
            batchSucceeded = true;

            emitEvent({
              type: 'progress',
              activeProvider: 'gemini',
              statusMy: PROVIDER_STATUS_MY.geminiActive,
              fallbackUsed,
              scenes: completedScenes,
              characterRegistry,
              completedCount: completedScenes.length,
              totalCount: targetFrames.length,
            });
          } catch (gErr) {
            const pErr =
              gErr instanceof SceneProviderBatchError
                ? gErr
                : new SceneProviderBatchError('gemini', isGeminiQuotaExhaustedError(gErr), classifySceneProviderError('gemini', gErr).errorMy);
            geminiErrorDetail = pErr.errorMy;

            // Automatic Fallback to Groq Vision when Gemini hits 429 RESOURCE_EXHAUSTED or daily quota
            if (pErr.isQuota && groqKey) {
              activeProvider = 'groq';
              fallbackUsed = true;
              persistCheckpoint('in_progress', '', pErr.errorMy);
              emitEvent({
                type: 'provider_switch',
                activeProvider: 'groq',
                statusMy: PROVIDER_STATUS_MY.switchingToGroq,
                fallbackUsed: true,
                scenes: completedScenes,
                completedCount: completedScenes.length,
                totalCount: targetFrames.length,
              });
            } else {
              persistCheckpoint('error', '', pErr.errorMy);
              const errMsg = groqKey ? pErr.errorMy : `${pErr.errorMy} (GROQ_API_KEY မရှိသဖြင့် Fallback မလုပ်နိုင်ပါ)`;
              if (wantsStream) {
                emitEvent({
                  type: 'error',
                  activeProvider,
                  fallbackUsed,
                  errorMy: errMsg,
                  scenes: completedScenes,
                  completedCount: completedScenes.length,
                  totalCount: targetFrames.length,
                  resumable: true,
                });
                res.end();
              } else {
                res.status(pErr.isQuota ? 429 : 502).json({
                  errorMy: errMsg,
                  activeProvider,
                  fallbackUsed,
                  scenes: completedScenes,
                  completedCount: completedScenes.length,
                  totalCount: targetFrames.length,
                  resumable: true,
                });
              }
              return;
            }
          }
        }

        if (!batchSucceeded && activeProvider === 'groq') {
          try {
            const { scenes: groqScenes, modelUsed } = await runGroqVisionBatch(pendingFrames);
            groqVisionModelUsed = modelUsed;
            completedScenes = mergeScenesChronologically(completedScenes, groqScenes);
            characterRegistry = buildCharacterRegistry({
              transcript: transcriptText,
              timestampedSegments: transcriptSegmentsInput,
              scenes: completedScenes,
              videoTitle,
              existingRegistry: characterRegistry,
            });
            persistCheckpoint('in_progress');
            batchSucceeded = true;

            emitEvent({
              type: 'progress',
              activeProvider: 'groq',
              statusMy: PROVIDER_STATUS_MY.switchingToGroq,
              fallbackUsed: true,
              groqVisionModel: modelUsed,
              scenes: completedScenes,
              characterRegistry,
              completedCount: completedScenes.length,
              totalCount: targetFrames.length,
            });
          } catch (qErr) {
            const pErr =
              qErr instanceof SceneProviderBatchError
                ? qErr
                : new SceneProviderBatchError('groq', isGeminiQuotaExhaustedError(qErr), classifySceneProviderError('groq', qErr).errorMy);
            groqErrorDetail = pErr.errorMy;
            persistCheckpoint('error', '', pErr.errorMy);

            const combinedErrMy = geminiErrorDetail
              ? `${PROVIDER_STATUS_MY.bothUnavailable} (${geminiErrorDetail} · ${groqErrorDetail})`
              : pErr.errorMy;

            if (wantsStream) {
              emitEvent({
                type: 'error',
                activeProvider: 'groq',
                fallbackUsed: true,
                groqVisionModel: groqVisionModelUsed,
                errorMy: combinedErrMy,
                geminiError: geminiErrorDetail || undefined,
                groqError: groqErrorDetail || undefined,
                scenes: completedScenes,
                completedCount: completedScenes.length,
                totalCount: targetFrames.length,
                resumable: true,
              });
              res.end();
            } else {
              res.status(pErr.isQuota ? 429 : 502).json({
                errorMy: combinedErrMy,
                activeProvider: 'groq',
                fallbackUsed: true,
                groqVisionModel: groqVisionModelUsed,
                geminiError: geminiErrorDetail || undefined,
                groqError: groqErrorDetail || undefined,
                scenes: completedScenes,
                completedCount: completedScenes.length,
                totalCount: targetFrames.length,
                resumable: true,
              });
            }
            return;
          }
        }
      }

      // Synthesize concise chronological Myanmar Story Analysis from all verified scenes + transcript
      let storyAnalysisMy = completedScenes.map((s) => s.descriptionMy).join(' ').trim();
      characterRegistry = buildCharacterRegistry({
        transcript: transcriptText,
        timestampedSegments: transcriptSegmentsInput,
        scenes: completedScenes,
        videoTitle,
        existingRegistry: characterRegistry,
      });
      const verifiedStoryRoster = formatCharacterRegistryPromptBlock(
        characterRegistry,
        extractVerifiedCharacterClues({
          transcript: transcriptText,
          timestampedSegments: transcriptSegmentsInput,
          scenes: completedScenes,
          videoTitle,
        })
      );
      const summaryInput = `Chronological video scenes (${completedScenes.length}):\n${completedScenes
        .map((s) => {
          const chTag = Array.isArray(s.characters) && s.characters.length > 0 ? ` [Characters: ${s.characters.join(', ')}]` : '';
          const osTag = s.onScreenText ? ` [OnScreen: "${s.onScreenText}"]` : '';
          return `- [${s.timestamp.toFixed(1)}s] ${s.descriptionMy}${chTag}${osTag}`;
        })
        .join('\n')}${verifiedStoryRoster ? `\n\n${verifiedStoryRoster}` : ''}${transcriptText ? `\n\nTranscript highlights:\n${transcriptText.slice(0, 1800)}` : ''}\n\nWrite a cohesive 2-3 sentence grammatically accurate Myanmar chronological Story Analysis summarizing the characters using their verified Character Registry real names (or contextual designations like "ဆိုင်ရှင်"/"ရဲအရာရှိ"/visual descriptions when unnamed — NEVER "Man 1", "Person A", or "အမျိုးသား (၁)"), prioritizing on-screen video text/subtitles, conflict, key events, and emotional arc faithfully without inventing unseen names or events.`;

      let tryGroqStorySummary = activeProvider === 'groq';
      if (activeProvider === 'gemini' && !simulateGeminiQuota && geminiClientBeta) {
        try {
          const sumRes = await geminiClientBeta.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: summaryInput,
          });
          if (sumRes?.text?.trim()) {
            storyAnalysisMy = normalizeBurmeseText(sumRes.text);
          }
        } catch (sumErr) {
          if (isGeminiQuotaExhaustedError(sumErr) && groqKey && !groqInvalidKeys.has(groqKey)) {
            tryGroqStorySummary = true;
          }
        }
      }

      if (tryGroqStorySummary && groqKey && !groqInvalidKeys.has(groqKey)) {
        try {
          const textModel = 'llama-3.3-70b-versatile';
          const gSumRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${groqKey}`,
            },
            body: JSON.stringify({
              model: textModel,
              messages: [
                {
                  role: 'system',
                  content:
                    'Write a cohesive 2-3 sentence Myanmar (Burmese) chronological story summary strictly grounded in the provided scenes and transcript.',
                },
                { role: 'user', content: summaryInput },
              ],
              temperature: 0.25,
              max_completion_tokens: 400,
            }),
          });
          if (gSumRes.status === 401 || gSumRes.status === 403) {
            groqInvalidKeys.add(groqKey);
          } else if (gSumRes.ok) {
            const gSumJson = (await gSumRes.json()) as {
              choices?: Array<{ message?: { content?: string } }>;
            };
            const textOut = String(gSumJson.choices?.[0]?.message?.content || '').trim();
            if (textOut) {
              storyAnalysisMy = normalizeBurmeseText(textOut);
              activeProvider = 'groq';
              fallbackUsed = true;
            }
          }
        } catch {
          // Keep chronological scene summary already built from verified scenes
        }
      }

      fallbackUsed = completedScenes.some((s) => s.provider === 'groq') || Boolean(groqVisionModelUsed);
      if (!fallbackUsed && completedScenes.some((s) => s.provider === 'gemini')) {
        activeProvider = 'gemini';
      }

      completedScenes = assignChronologicalSceneWindows(
        completedScenes,
        meta.duration,
        transcriptSegmentsInput
      );

      characterRegistry = buildCharacterRegistry({
        transcript: transcriptText,
        timestampedSegments: transcriptSegmentsInput,
        scenes: completedScenes,
        storyAnalysisMy,
        videoTitle,
        existingRegistry: characterRegistry,
      });

      persistCheckpoint('completed', storyAnalysisMy);

      const finalPayload = {
        activeProvider,
        providerStatusMy: formatSceneProviderStatusMy(activeProvider, 'completed'),
        fallbackUsed,
        groqVisionModel: groqVisionModelUsed,
        scenes: completedScenes,
        storyAnalysisMy,
        characterRegistry,
        transcript: transcriptText,
        segments: transcriptSegmentsInput,
        completedCount: completedScenes.length,
        totalCount: targetFrames.length,
        resumable: false,
      };

      if (wantsStream) {
        emitEvent({ type: 'complete', ...finalPayload });
        res.end();
      } else {
        res.json(finalPayload);
      }
    } catch (error) {
      console.error('Analyze scenes error:', error);
      const errorMy = 'ဗီဒီယို Scene စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည် — ထပ်မံကြိုးစားပါ';
      if (wantsStream && !res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'error', errorMy })}\n`);
        res.end();
      } else {
        res.status(500).json({ errorMy });
      }
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 8b. Video Content-Driven Thumbnail Analysis (extracts real candidate frames & identifies subject/headline)
  app.post('/api/analyze-thumbnail', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'analyze-thumbnail', 30, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ — ဗီဒီယိုကို ဦးစွာထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'စစ်ဆေးရန် ဗီဒီယိုဖိုင် မတွေ့ပါ — အဆင့် ၁ တွင် ဗီဒီယိုထည့်သွင်းပါ' });
        return;
      }
      jobKey = beginSessionJob(sessionId);

      const aspectRatio: ThumbnailAspectRatio = normalizeThumbnailAspectRatio(
        typeof req.body?.aspectRatio === 'string' ? req.body.aspectRatio : '16:9'
      );
      const transcript = String(req.body?.transcript || '').trim();
      const scriptMy = String(req.body?.scriptMy || '').trim();
      const videoTitle = String(req.body?.videoTitle || '').trim();
      const forceThumb = req.body?.force === true;

      const sourceSig = await getFileSignature(sourcePath);
      const thumbCacheKey = buildMediaCacheKey('api', dir, sourceSig, {
        route: 'analyze-thumbnail',
        aspectRatio,
        videoTitle,
        transcriptHash: computeHashKey(transcript.slice(0, 600)),
        scriptHash: computeHashKey(scriptMy.slice(0, 500)),
      });

      if (!forceThumb) {
        const cachedThumb = perfCache.apiResultCache.get(thumbCacheKey) as
          | ReturnType<typeof sanitizeThumbnailAnalysisResponse>
          | undefined;
        if (cachedThumb && cachedThumb.frameUrl) {
          res.json({
            ...cachedThumb,
            frameUrl: ensureSignedSessionUrl(sessionId, cachedThumb.frameUrl),
          });
          return;
        }
      }

      const runThumbAnalysis = async () => {
        const meta = await probeVideo(sourcePath);
        const candidateTimestamps = computeCandidateFrameTimestamps(meta.duration, 4);
        const vTag = Date.now();

        // Extract real JPEG frames concurrently at candidate timestamps
        const extractedFrames = await runWithConcurrency(
          candidateTimestamps,
          async (ts, i) => {
            const frameName = `thumb_cand_${i}.jpg`;
            const framePath = path.join(dir, frameName);
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-ss',
              ts.toFixed(2),
              '-i',
              sourcePath,
              '-vframes',
              '1',
              '-vf',
              'scale=480:-2',
              '-q:v',
              '3',
              framePath,
            ]);
            if (!fs.existsSync(framePath)) return null;
            const bytes = await fs.promises.readFile(framePath);
            const url = signSessionFileUrl(sessionId, `${frameName}?v=${vTag}`);
            return { timestamp: ts, bytes, url };
          },
          { concurrency: getFfmpegConcurrency(3) }
        );
        const validFrames = extractedFrames.filter((f): f is NonNullable<typeof f> => f !== null);
        const frameBuffers = validFrames.map((f, idx) => ({ index: idx, ...f }));

        if (frameBuffers.length === 0) {
          return { errorStatus: 500 as const, errorMy: 'ဗီဒီယိုမှ ရုပ်ပုံဖရိန်များ ထုတ်ယူ၍မရပါ' };
        }

        const usedTimestamps = frameBuffers.map((f) => f.timestamp);
        const usedUrls = frameBuffers.map((f) => f.url);

        // Default heuristic fallback picks the frame with richest visual entropy (largest JPEG payload)
        let sharpestIdx = 0;
        let maxBytes = -1;
        frameBuffers.forEach((f, idx) => {
          if (f.bytes.length > maxBytes) {
            maxBytes = f.bytes.length;
            sharpestIdx = idx;
          }
        });

        const cleanTitleFallback =
          videoTitle.replace(/\s*\([^)]*\)/g, '').trim() || 'အထူးရုပ်ရှင်အနှစ်ချုပ်';

        const ai = createGeminiClient();
        if (!ai) {
          const heuristic = sanitizeThumbnailAnalysisResponse(
            {
              bestFrameIndex: sharpestIdx,
              subjectCategory: 'surprising_scene',
              subjectSummaryMy: 'ဗီဒီယိုအတွင်းမှ အထင်ရှားဆုံး မြင်ကွင်းဖရိန်',
              headlineMy: cleanTitleFallback,
              focusX: 50,
              focusY: 45,
              accentTheme: 'gold',
            },
            usedTimestamps,
            usedUrls,
            aspectRatio,
            cleanTitleFallback,
            false
          );
          return { result: heuristic };
        }

        const contextLines = [
          videoTitle ? `Video Title / Filename: ${videoTitle}` : '',
          transcript ? `Transcript excerpt: ${transcript.slice(0, 600)}` : '',
          scriptMy ? `Myanmar Recap Script excerpt: ${scriptMy.slice(0, 500)}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const analysisPrompt = `Analyze ONLY the attached candidate video frames (${frameBuffers.length} real frames extracted at timestamps ${usedTimestamps.map((t, i) => `#${i}=${t}s`).join(', ')}).
${contextLines ? `\nVideo Context:\n${contextLines}\n` : ''}
Target Platform Aspect Ratio: ${aspectRatio}.

STRICT CONTENT-DRIVEN THUMBNAIL RULES:
1. Identify the main subject ACTUALLY visible in the video:
   - Must be exactly one of: "person", "product", "food", "travel_scene", "tech_device", "action_moment", "surprising_scene".
2. Pick "bestFrameIndex" (0 to ${frameBuffers.length - 1}): the single sharpest, most attractive, expressive, scroll-stopping frame directly from these attached video images.
3. Describe what is ACTUALLY shown in that chosen frame in "subjectSummaryMy" (1 concise Myanmar sentence). Do NOT invent people, products, faces, or objects that are not visible in the video frames.
4. Write "headlineMy": a short, bold, clickable Myanmar headline (STRICTLY <= 24 characters total) that directly matches what this specific video is about. Avoid generic clickbait phrases unrelated to the frames.
5. Set "focusX" (15..85) and "focusY" (15..85) as percentage coordinates of the main subject's center in the chosen frame so ${aspectRatio} cropping centers tightly on the real subject.
6. Set "textPosition" to "top" or "bottom" on whichever edge leaves the main subject unobstructed.
7. Pick "accentTheme" ("gold" | "crimson" | "electric_blue" | "emerald") for maximum high-contrast legibility against the frame's colors.`;

        const visionParts = frameBuffers.flatMap((fb, idx) => [
          { text: `Candidate Frame #${idx} (at ${fb.timestamp}s):` },
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: fb.bytes.toString('base64'),
            },
          },
        ]);
        visionParts.push({ text: analysisPrompt });

        const aiBeta = createGeminiClient('v1beta') || ai;
        const visionConfig = {
          systemInstruction:
            'You are a visual video thumbnail director. Analyze only the provided video frames cleanly. Never hallucinate faces, items, or products absent from the frames. Return valid JSON matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bestFrameIndex: { type: Type.INTEGER },
              subjectCategory: { type: Type.STRING },
              subjectSummaryMy: { type: Type.STRING },
              headlineMy: { type: Type.STRING },
              focusX: { type: Type.NUMBER },
              focusY: { type: Type.NUMBER },
              textPosition: { type: Type.STRING },
              accentTheme: { type: Type.STRING },
            },
            required: [
              'bestFrameIndex',
              'subjectCategory',
              'subjectSummaryMy',
              'headlineMy',
              'focusX',
              'focusY',
              'textPosition',
              'accentTheme',
            ],
          },
        };

        const visionCandidates: Array<{ client: GoogleGenAI; apiVersion: 'v1beta' | 'v1'; model: string }> = [
          { client: aiBeta, apiVersion: 'v1beta', model: 'gemini-3.1-flash-lite' },
          { client: aiBeta, apiVersion: 'v1beta', model: 'gemini-4-hydrogen' },
        ];

        let visionResponse: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>> | null = null;
        let usedVision = false;
        for (const vc of visionCandidates) {
          const quotaKey = `quota:${vc.model}`;
          const notFoundKey = `notfound:${vc.apiVersion}:${vc.model}`;
          if (geminiCooldowns.isCoolingDown(quotaKey) || geminiCooldowns.isCoolingDown(notFoundKey)) {
            continue;
          }

          try {
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Vision analysis timeout')), 12000)
            );
            visionResponse = await Promise.race([
              vc.client.models.generateContent({
                model: vc.model,
                contents: { parts: visionParts },
                config: visionConfig,
              }),
              timeoutPromise,
            ]);
            if (visionResponse?.text) {
              usedVision = true;
              break;
            }
          } catch (vcErr) {
            if (isQuotaRateLimitError(vcErr)) {
              const retrySec = extractRetryAfterSeconds(vcErr) || 60;
              geminiCooldowns.markCoolingDown(quotaKey, retrySec);
            } else if (isModelNotFoundError(vcErr)) {
              geminiCooldowns.markCoolingDown(notFoundKey, 6 * 3600);
            }
          }
        }

        let rawJson: RawVisionThumbnailResponse = {
          bestFrameIndex: sharpestIdx,
          subjectCategory: 'surprising_scene',
          subjectSummaryMy: 'ဗီဒီယိုအတွင်းမှ အထင်ရှားဆုံး မြင်ကွင်းဖရိန်',
          headlineMy: cleanTitleFallback,
          focusX: 50,
          focusY: 45,
          accentTheme: 'gold',
        };

        if (usedVision && visionResponse?.text) {
          try {
            const cleanedJson = visionResponse.text
              .trim()
              .replace(/^```json\s*/i, '')
              .replace(/^```\s*/i, '')
              .replace(/\s*```$/i, '')
              .trim();
            rawJson = JSON.parse(cleanedJson) as RawVisionThumbnailResponse;
          } catch {
            usedVision = false;
          }
        }

        const sanitized = sanitizeThumbnailAnalysisResponse(
          rawJson,
          usedTimestamps,
          usedUrls,
          aspectRatio,
          cleanTitleFallback,
          usedVision
        );

        perfCache.apiResultCache.set(thumbCacheKey, sanitized);
        return { result: sanitized };
      };

      const outcome = forceThumb
        ? await runThumbAnalysis()
        : await perfCache.coalescer.run(thumbCacheKey, runThumbAnalysis);

      if ('errorStatus' in outcome && outcome.errorStatus) {
        res.status(outcome.errorStatus).json({ errorMy: outcome.errorMy });
        return;
      }

      res.json({
        ...outcome.result,
        frameUrl: ensureSignedSessionUrl(sessionId, outcome.result.frameUrl),
      });
    } catch (error) {
      console.error('Analyze thumbnail error:', error);
      res.status(500).json({ errorMy: 'ဗီဒီယိုအကြောင်းအရာ စစ်ဆေးပြီး Thumbnail ဖန်တီးရာတွင် အမှားဖြစ်ပွားပါသည်' });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 8c. Automatic Background Detection for Hardcoded Text, Logo, Watermark & Fixed Graphics (No Manual Mask Editing)
  app.post('/api/detect-auto-blur', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'detect-auto-blur', 30, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ — ဗီဒီယိုကို ဦးစွာထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'စစ်ဆေးရန် ဗီဒီယိုဖိုင် မတွေ့ပါ' });
        return;
      }
      jobKey = beginSessionJob(sessionId);
      const forceBlurDetect = req.body?.force === true;
      const sourceSig = await getFileSignature(sourcePath);
      const blurCacheKey = buildMediaCacheKey('api', dir, sourceSig, { route: 'detect-auto-blur' });

      if (!forceBlurDetect) {
        const cachedBlur = perfCache.apiResultCache.get(blurCacheKey) as
          | { regions: AutoBlurRegion[]; width: number; height: number }
          | undefined;
        if (cachedBlur) {
          res.json(cachedBlur);
          return;
        }
      }

      const detectBlurPayload = async () => {
        const meta = await probeVideo(sourcePath);
        const dur = Math.max(1, meta.duration);
        const sampleTimes = [0.15, 0.5, 0.85].map((r) => Math.max(0.05, Math.min(dur - 0.1, dur * r)));

        // Single-pass split=2 JPG + PPM extraction executed concurrently
        const extractedPairs = await runWithConcurrency(
          sampleTimes,
          async (ts, i) => {
            const jpgPath = path.join(dir, `ab_frame_${i}.jpg`);
            const ppmPath = path.join(dir, `ab_frame_${i}.ppm`);
            try {
              await execFileAsync('ffmpeg', [
                '-y',
                '-threads',
                '1',
                '-ss',
                ts.toFixed(2),
                '-i',
                sourcePath,
                '-filter_complex',
                '[0:v]split=2[vj][vp];[vj]scale=640:-2[vjpg];[vp]scale=160:90[vppm]',
                '-map',
                '[vjpg]',
                '-frames:v',
                '1',
                '-q:v',
                '4',
                jpgPath,
                '-map',
                '[vppm]',
                '-frames:v',
                '1',
                ppmPath,
              ]);
              const jpgBuf = fs.existsSync(jpgPath) ? await fs.promises.readFile(jpgPath) : null;
              const ppmBuf = fs.existsSync(ppmPath) ? await fs.promises.readFile(ppmPath) : null;
              return { jpgBuf, ppmBuf };
            } catch {
              return { jpgBuf: null, ppmBuf: null };
            } finally {
              fs.rmSync(jpgPath, { force: true });
              fs.rmSync(ppmPath, { force: true });
            }
          },
          { concurrency: getFfmpegConcurrency(3) }
        );

        const jpegFrames: Buffer[] = [];
        const ppmFrames: Uint8Array[] = [];
        for (const pair of extractedPairs) {
          if (pair.jpgBuf) jpegFrames.push(pair.jpgBuf);
          if (pair.ppmBuf) ppmFrames.push(pair.ppmBuf);
        }

        let detectedRegions: AutoBlurRegion[] = [];
        const ai = createGeminiClient('v1beta');

        if (ai && jpegFrames.length > 0) {
          const detectionPrompt = `Inspect these ${jpegFrames.length} frames sampled across the uploaded video.
Detect ONLY existing hardcoded/baked-in elements overlaid on the video:
- "text": hardcoded subtitles, captions, channel titles, or text bars
- "logo": TV station bugs or channel logos
- "watermark": social handles, TikTok/CapCut/app watermarks, or website URLs
- "graphic": fixed graphic banners, borders, or corner stickers

Return tight normalized bounding boxes in percentages (0..100) relative to the video frame:
- xPct: left edge percentage (0..100)
- yPct: top edge percentage (0..100)
- widthPct: box width percentage (2..95)
- heightPct: box height percentage (2..45)
- kind: "text" | "logo" | "watermark" | "graphic"

Do NOT invent overlays if none are visible; return an empty "regions" array when clean.`;

          const parts = jpegFrames.flatMap((buf, idx) => [
            { text: `Frame ${idx + 1}:` },
            { inlineData: { mimeType: 'image/jpeg', data: buf.toString('base64') } },
          ]);
          parts.push({ text: detectionPrompt });

          const candidates = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
          for (const model of candidates) {
            const quotaKey = `quota:${model}`;
            const notFoundKey = `notfound:v1beta:${model}`;
            if (geminiCooldowns.isCoolingDown(quotaKey) || geminiCooldowns.isCoolingDown(notFoundKey)) {
              continue;
            }
            try {
              const timeoutPromise = new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('Auto-blur vision timeout')), 12000)
              );
              const resp = await Promise.race([
                ai.models.generateContent({
                  model,
                  contents: { parts },
                  config: {
                    systemInstruction:
                      'You are a precise computer-vision overlay detector. Output strict JSON listing only real hardcoded text, logos, watermarks, or fixed graphic overlays visible inside the frames.',
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        regions: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              xPct: { type: Type.NUMBER },
                              yPct: { type: Type.NUMBER },
                              widthPct: { type: Type.NUMBER },
                              heightPct: { type: Type.NUMBER },
                              kind: { type: Type.STRING },
                            },
                            required: ['xPct', 'yPct', 'widthPct', 'heightPct', 'kind'],
                          },
                        },
                      },
                      required: ['regions'],
                    },
                  },
                }),
                timeoutPromise,
              ]);
              if (resp?.text) {
                const cleaned = resp.text
                  .trim()
                  .replace(/^```json\s*/i, '')
                  .replace(/^```\s*/i, '')
                  .replace(/\s*```$/i, '')
                  .trim();
                const parsed = JSON.parse(cleaned) as { regions?: unknown };
                detectedRegions = sanitizeAutoBlurRegions(parsed.regions);
                break;
              }
            } catch (err) {
              if (isQuotaRateLimitError(err)) {
                geminiCooldowns.markCoolingDown(quotaKey, extractRetryAfterSeconds(err) || 60);
              } else if (isModelNotFoundError(err)) {
                geminiCooldowns.markCoolingDown(notFoundKey, 6 * 3600);
              }
            }
          }
        }

        if (detectedRegions.length === 0 && ppmFrames.length >= 2) {
          detectedRegions = detectStaticOverlayRegionsFromPpmFrames(ppmFrames);
        }

        // Built-in sample demo clip fallback so sample preview visibly showcases auto-blur on corner watermark + lower subtitle zone
        if (detectedRegions.length === 0 && fs.existsSync(path.join(dir, 'is_sample.flag'))) {
          detectedRegions = sanitizeAutoBlurRegions([
            { id: 'auto_wm_1', xPct: 74, yPct: 6, widthPct: 20, heightPct: 9, kind: 'watermark' },
            { id: 'auto_txt_1', xPct: 22, yPct: 83, widthPct: 56, heightPct: 10, kind: 'text' },
          ]);
        }

        await fs.promises.writeFile(path.join(dir, 'auto_blur_regions.json'), JSON.stringify(detectedRegions), 'utf8');
        const payload = {
          regions: detectedRegions,
          width: meta.width,
          height: meta.height,
        };
        perfCache.apiResultCache.set(blurCacheKey, payload);
        return payload;
      };

      const blurPayload = forceBlurDetect
        ? await detectBlurPayload()
        : await perfCache.coalescer.run(blurCacheKey, detectBlurPayload);

      res.json(blurPayload);
    } catch (error) {
      console.error('Detect auto-blur error:', error);
      res.json({ regions: [] });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 8d. Automatic Silence / Audio-less Segment Detection for Auto-Cut
  app.post('/api/detect-silences', async (req: Request, res: Response) => {
    let jobKey = '';
    try {
      if (!checkRouteRateLimit(req, res, 'detect-silences', 30, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      if (!sessionId) {
        res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ — ဗီဒီယိုကို ဦးစွာထည့်သွင်းပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const dir = getSessionDir(sessionId);
      const sourcePath = path.join(dir, 'source.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ errorMy: 'စစ်ဆေးရန် ဗီဒီယိုဖိုင် မတွေ့ပါ' });
        return;
      }
      jobKey = beginSessionJob(sessionId);

      const tool = String(req.body?.tool || '').trim();
      const cfg = sanitizeAutoSilenceCutConfig({
        ...((req.body && typeof req.body === 'object') ? req.body : {}),
        enabled: true,
      });
      const meta = await probeVideo(sourcePath);

      let dubTimeline: VideoTimelineSegment[] = Array.isArray(req.body?.timelineSegments)
        ? (req.body.timelineSegments as VideoTimelineSegment[])
        : [];
      if (tool === 'dubbing' && dubTimeline.length === 0) {
        const planPath = path.join(dir, 'timeline_plan.json');
        const groqPath = path.join(dir, 'timeline_groq.json');
        const readPath = fs.existsSync(planPath) ? planPath : fs.existsSync(groqPath) ? groqPath : '';
        if (readPath) {
          try {
            dubTimeline = JSON.parse(fs.readFileSync(readPath, 'utf8')) as VideoTimelineSegment[];
          } catch {
            dubTimeline = [];
          }
        }
      }

      const silences = meta.hasAudio
        ? await detectAudioSilencesWithConfig(
            sourcePath,
            cfg.noiseThresholdDb,
            tool === 'dubbing' ? Math.min(0.35, cfg.minSilenceDuration) : cfg.minSilenceDuration
          )
        : [];

      if (tool === 'dubbing' && dubTimeline.length > 0) {
        const dubPlan = buildDubbingSilenceCutPlan({
          timeline: dubTimeline,
          detectedSilences: silences,
          totalDuration: meta.duration,
          minInternalSilenceSec: Math.min(0.35, cfg.minSilenceDuration),
          speechPaddingSec: Math.min(0.1, cfg.paddingSeconds),
        }).cutPlan;
        res.json({
          hasAudio: meta.hasAudio,
          config: cfg,
          plan: dubPlan,
        });
        return;
      }

      if (!meta.hasAudio) {
        const emptyPlan = computeKeepAudioSegmentsFromSilences(meta.duration, [], {
          ...cfg,
          enabled: false,
        });
        res.json({
          hasAudio: false,
          config: cfg,
          plan: emptyPlan,
          messageMy:
            tool === 'dubbing'
              ? 'ဤဗီဒီယိုတွင် Audio Track မပါဝင်သော်လည်း Dubbing ထုတ်လုပ်ချိန်တွင် တိတ်ဆိတ်/အသံမပါသော အပိုင်းများကို အလိုအလျောက် ဖြတ်ထုတ်ပေးမည်'
              : 'ဤဗီဒီယိုတွင် Audio Track မပါဝင်ပါ',
        });
        return;
      }

      const plan = computeKeepAudioSegmentsFromSilences(meta.duration, silences, cfg);

      res.json({
        hasAudio: true,
        config: cfg,
        plan,
      });
    } catch (error) {
      console.error('Detect silences error:', error);
      res.status(500).json({
        errorMy: 'ဗီဒီယိုထဲမှ အသံမပါသော အပိုင်းများ စစ်ဆေးရာတွင် အမှားဖြစ်ပွားပါသည်',
      });
    } finally {
      endSessionJob(jobKey);
    }
  });

  // 9. Step 6, 7, 8, 9: Final Video Render (Audio Crossfade + Logo Overlay + Animated Captions + 4K Export + Thumbnail)
  app.post(
    '/api/render-video',
    upload.fields([
      { name: 'logo', maxCount: 1 },
      { name: 'thumbnail', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      let jobKey = '';
      const rawJobId = cleanSessionId(String(req.body?.jobId || ''));
      let activeSessionId = '';
      let jobSignal: AbortSignal | undefined;
      const tempFilesToClean: string[] = [];
      const onResClose = () => {
        if (!res.writableFinished && rawJobId && activeSessionId) {
          perfCache.jobs.cancel(rawJobId, activeSessionId);
        }
      };
      try {
        if (!checkRouteRateLimit(req, res, 'render-video', 15, 60_000)) return;
        const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
        if (!sessionId) {
          res.status(400).json({ errorMy: 'Session ID မတွေ့ပါ' });
          return;
        }
        if (!verifySessionRequest(req, res, sessionId, false)) return;

        const dir = getSessionDir(sessionId);
        const sourcePath = path.join(dir, 'source.mp4');
        if (!fs.existsSync(sourcePath)) {
          res.status(404).json({ errorMy: 'အရင်းအမြစ် ဗီဒီယိုဖိုင် မတွေ့ပါ' });
          return;
        }

        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const logoFile = files?.logo?.[0];
        const uploadedThumb = files?.thumbnail?.[0];
        if (logoFile) tempFilesToClean.push(logoFile.path);
        if (uploadedThumb) tempFilesToClean.push(uploadedThumb.path);
        if (logoFile) {
          const logoMagic = validateUploadedFileMagicBytes(logoFile.path, 'image', logoFile.originalname);
          if (!logoMagic.valid) {
            res.status(400).json({ errorMy: logoMagic.errorMy || 'Logo ပုံဖိုင် format မမှန်ကန်ပါ — PNG, JPG သို့မဟုတ် WEBP ပုံသာ တင်သွင်းပါ' });
            return;
          }
        }
        if (uploadedThumb) {
          const thumbMagic = validateUploadedFileMagicBytes(uploadedThumb.path, 'image', uploadedThumb.originalname);
          if (!thumbMagic.valid) {
            res.status(400).json({ errorMy: thumbMagic.errorMy || 'Thumbnail ပုံဖိုင် format မမှန်ကန်ပါ' });
            return;
          }
        }

        activeSessionId = sessionId;
        jobKey = beginSessionJob(sessionId);
        if (rawJobId) {
          jobSignal = perfCache.jobs.start(rawJobId, sessionId, 'render', 'ဗီဒီယို Render ပြုလုပ်နေသည်...', 4, 4);
          res.on('close', onResClose);
        }

        const tool = (req.body?.tool || 'recap') as StudioTool;
        const rawResolution = String(req.body?.resolution || '1080p').toLowerCase();
        const resolution: ExportResolution =
          rawResolution === '4k' ? '4k' : rawResolution === '720p' ? '720p' : '1080p';
        const musicMood = (req.body?.musicMood || 'thriller') as MusicMood;
        const crossfadeSec = Math.min(4, Math.max(0.5, Number(req.body?.crossfadeSeconds || 2)));
        const sfxEnabled = String(req.body?.sfxEnabled || 'true') === 'true';
        const preserveBackgroundAudio = String(req.body?.preserveBackgroundAudio ?? 'true') !== 'false';
        const captionsEnabled = resolveCaptionsEnabledFlag(req.body?.captionsEnabled, true);
        const logoEnabled = String(req.body?.logoEnabled || 'false') === 'true';
        const logoScale = Math.min(35, Math.max(6, Number(req.body?.logoScale || 14)));
        const subPos = JSON.parse(String(req.body?.subPos || '{"x":50,"y":82}')) as { x: number; y: number };
        const logoPos = JSON.parse(String(req.body?.logoPos || '{"x":86,"y":12}')) as { x: number; y: number };
        const captions = JSON.parse(String(req.body?.captions || '[]')) as CaptionSegment[];
        const burnSubtitles = shouldBurnSubtitlesInRender(captionsEnabled, captions);
        let captionDecoration: Record<string, unknown> | null = null;
        if (typeof req.body?.captionDecoration === 'string' && req.body.captionDecoration.trim()) {
          try {
            captionDecoration = JSON.parse(req.body.captionDecoration) as Record<string, unknown>;
          } catch {
            captionDecoration = null;
          }
        }
        const thumbnailTitle = truncateThumbnailTitle(String(req.body?.thumbnailTitle || 'အံ့ဩစရာဇာတ်သိမ်း'));
        const thumbnailAspectRatio = normalizeThumbnailAspectRatio(
          typeof req.body?.thumbnailAspectRatio === 'string' ? req.body.thumbnailAspectRatio : '16:9'
        );
        const thumbDims = getThumbnailDimensions(thumbnailAspectRatio);

        const meta = await probeVideo(sourcePath);
        const isPortrait = meta.height > meta.width;
        const outWidth =
          resolution === '4k'
            ? isPortrait
              ? 2160
              : 3840
            : resolution === '720p'
              ? isPortrait
                ? 720
                : 1280
              : isPortrait
                ? 1080
                : 1920;
        const outHeight =
          resolution === '4k'
            ? isPortrait
              ? 3840
              : 2160
            : resolution === '720p'
              ? isPortrait
                ? 1280
                : 720
              : isPortrait
                ? 1920
                : 1080;

        const timelinePlanPath = path.join(dir, 'timeline_plan.json');
        let timelineSegments: VideoTimelineSegment[] = [];
        if (typeof req.body?.timelineSegments === 'string' && req.body.timelineSegments.trim()) {
          try {
            timelineSegments = JSON.parse(req.body.timelineSegments) as VideoTimelineSegment[];
          } catch {
            timelineSegments = [];
          }
        } else if (fs.existsSync(timelinePlanPath)) {
          try {
            timelineSegments = JSON.parse(fs.readFileSync(timelinePlanPath, 'utf8')) as VideoTimelineSegment[];
          } catch {
            timelineSegments = [];
          }
        }

        const ttsPath = path.join(dir, 'tts_final.wav');
        const hasTts = fs.existsSync(ttsPath) && (tool === 'recap' || tool === 'dubbing' || tool === 'hybrid_pro');
        if (hasTts) {
          await validateAudibleSpeechFile(ttsPath, 'Render TTS Audio Validation');
        }
        // In AI Dubbing, silence / audio-less intervals are ALWAYS cut automatically (NEVER kept at 1.0x).
        if (timelineSegments.length === 0 && tool === 'dubbing') {
          const groqPath = path.join(dir, 'timeline_groq.json');
          if (fs.existsSync(groqPath)) {
            try {
              timelineSegments = JSON.parse(fs.readFileSync(groqPath, 'utf8')) as VideoTimelineSegment[];
            } catch {
              timelineSegments = [];
            }
          }
        }

        const hasPerSegmentDubbingWavs =
          tool === 'dubbing' &&
          hasTts &&
          timelineSegments.some(
            (s) => s.kind === 'speaking' && fs.existsSync(path.join(dir, `tts_${s.id}.wav`))
          );

        let autoSilenceCutConfig: AutoSilenceCutConfig = {
          ...DEFAULT_AUTO_SILENCE_CUT_CONFIG,
          enabled: true,
        };
        if (typeof req.body?.autoSilenceCutConfig === 'string' && req.body.autoSilenceCutConfig.trim()) {
          try {
            autoSilenceCutConfig = sanitizeAutoSilenceCutConfig({
              ...JSON.parse(req.body.autoSilenceCutConfig),
              enabled: true,
            });
          } catch {
            autoSilenceCutConfig = { ...DEFAULT_AUTO_SILENCE_CUT_CONFIG, enabled: true };
          }
        }
        let silenceCutPlan: SilenceCutPlan | null = null;
        let dubbingKeptRangesBySegId: Record<string, Array<{ start: number; end: number; duration: number }>> = {};
        const dubbingTtsStatePath = path.join(dir, 'dubbing_tts_state.json');
        const dubbingTtsStateExists = fs.existsSync(dubbingTtsStatePath);

        if (tool === 'dubbing' && hasPerSegmentDubbingWavs && dubbingTtsStateExists) {
          try {
            const dubState = JSON.parse(fs.readFileSync(dubbingTtsStatePath, 'utf8')) as {
              cutPlan?: SilenceCutPlan;
              keptRangesBySegmentId?: Record<string, Array<{ start: number; end: number; duration: number }>>;
            };
            if (dubState.cutPlan) {
              silenceCutPlan = dubState.cutPlan;
            }
            if (dubState.keptRangesBySegmentId && typeof dubState.keptRangesBySegmentId === 'object') {
              dubbingKeptRangesBySegId = dubState.keptRangesBySegmentId;
            }
          } catch {
            silenceCutPlan = null;
          }
        }

        if (tool !== 'recap' && tool !== 'hybrid_pro' && !silenceCutPlan) {
          const detectedSilences = meta.hasAudio
            ? await detectAudioSilencesWithConfig(
                sourcePath,
                autoSilenceCutConfig.noiseThresholdDb,
                tool === 'dubbing'
                  ? Math.min(0.35, autoSilenceCutConfig.minSilenceDuration)
                  : autoSilenceCutConfig.minSilenceDuration
              )
            : [];

          if (tool === 'dubbing' && timelineSegments.length > 0) {
            const dubCut = buildDubbingSilenceCutPlan({
              timeline: timelineSegments,
              detectedSilences,
              totalDuration: meta.duration,
              minInternalSilenceSec: Math.min(0.35, autoSilenceCutConfig.minSilenceDuration),
              speechPaddingSec: 0.05,
            });
            silenceCutPlan = dubCut.cutPlan;
            dubbingKeptRangesBySegId = dubCut.keptRangesBySegmentId;
          } else if (meta.hasAudio) {
            silenceCutPlan = computeKeepAudioSegmentsFromSilences(
              meta.duration,
              detectedSilences,
              autoSilenceCutConfig
            );
          }
        }

        const effectiveCaptions =
          tool === 'dubbing' && hasPerSegmentDubbingWavs && dubbingTtsStateExists
            ? captions
            : silenceCutPlan?.didCut && tool !== 'recap' && tool !== 'hybrid_pro'
              ? remapCaptionsForSilenceCut(captions, silenceCutPlan.keptSegments)
              : captions;
        const effectiveBurnSubtitles = shouldBurnSubtitlesInRender(captionsEnabled, effectiveCaptions);

        // Generate ASS subtitle file only when captions burn-in is enabled and non-empty
        const assPath = path.join(dir, 'captions.ass');
        if (effectiveBurnSubtitles) {
          const assContent = generateAssSubtitles(
            effectiveCaptions,
            outWidth,
            outHeight,
            subPos,
            captionDecoration
          );
          fs.writeFileSync(assPath, assContent, 'utf8');
        }

        // Build FFmpeg render graph
        const inputs: string[] = ['-y', '-i', sourcePath];
        let nextInputIdx = 1;

        let logoIdx = -1;
        if (logoEnabled && logoFile && fs.existsSync(logoFile.path)) {
          inputs.push('-i', logoFile.path);
          logoIdx = nextInputIdx++;
        }

        const useSegmentedDubbingRender = hasPerSegmentDubbingWavs;

        const filterParts: string[] = [];
        const escapedAssPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');

        let dur = Math.max(0.5, meta.duration);
        let joinedAudioLabel = '';
        let singleTtsIdx = -1;

        let autoBlurConfig = DEFAULT_AUTO_BLUR_CONFIG;
        if (typeof req.body?.autoBlurConfig === 'string' && req.body.autoBlurConfig.trim()) {
          try {
            autoBlurConfig = sanitizeAutoBlurConfig(JSON.parse(req.body.autoBlurConfig));
          } catch {
            autoBlurConfig = DEFAULT_AUTO_BLUR_CONFIG;
          }
        }
        let autoBlurRegions: AutoBlurRegion[] = [];
        if (typeof req.body?.autoBlurRegions === 'string' && req.body.autoBlurRegions.trim()) {
          try {
            autoBlurRegions = sanitizeAutoBlurRegions(JSON.parse(req.body.autoBlurRegions));
          } catch {
            autoBlurRegions = [];
          }
        }

        let cutAudioLabel = '';
        let dubbingBgAudioLabel = '';

        if (useSegmentedDubbingRender) {
          // AI Dubbing Silence-Cut Render:
          // Strictly drop ALL `kind === 'silence'` segments and ALL internal silent/audio-less intervals;
          // concatenate ONLY spoken segments, speed-synced 1:1 with each dubbed Burmese AI voice slot.
          const activeSpeakingSegs = timelineSegments.filter(
            (s) => s.kind === 'speaking' && fs.existsSync(path.join(dir, `tts_${s.id}.wav`))
          );
          const segCount = activeSpeakingSegs.length;
          const keepDubbedBg = meta.hasAudio && preserveBackgroundAudio;

          interface DubRenderPiece {
            seg: VideoTimelineSegment;
            ranges: Array<{ start: number; end: number; duration: number }>;
            keptOrigDur: number;
            voiceDur: number;
            segWav: string;
          }

          const voiceDurations = await runWithConcurrency(
            activeSpeakingSegs,
            async (seg) => probeAudioDuration(path.join(dir, `tts_${seg.id}.wav`)),
            { concurrency: 4, signal: jobSignal }
          );

          const renderPieces: DubRenderPiece[] = [];
          let totalVideoPieces = 0;

          for (let i = 0; i < activeSpeakingSegs.length; i++) {
            const seg = activeSpeakingSegs[i];
            const safeMaxStart = Math.max(0, meta.duration - 0.15);
            const segStart = Math.max(0, Math.min(safeMaxStart, Number(seg.start || 0)));
            const segEnd = Math.min(meta.duration, Math.max(segStart + 0.15, Number(seg.end || meta.duration)));
            const fallbackRange = [{ start: segStart, end: segEnd, duration: Math.max(0.15, segEnd - segStart) }];
            const rawRanges = dubbingKeptRangesBySegId[seg.id];
            const ranges =
              Array.isArray(rawRanges) && rawRanges.length > 0
                ? rawRanges.filter((r) => r.end > r.start + 0.05)
                : fallbackRange;
            const finalRanges = ranges.length > 0 ? ranges : fallbackRange;
            const keptOrigDur = Math.max(
              0.1,
              finalRanges.reduce((sum, r) => sum + Math.max(0.05, r.end - r.start), 0)
            );
            const segWav = path.join(dir, `tts_${seg.id}.wav`);
            const voiceDur = voiceDurations[i];
            totalVideoPieces += finalRanges.length;
            renderPieces.push({ seg, ranges: finalRanges, keptOrigDur, voiceDur, segWav });
          }

          if (totalVideoPieces === 1) {
            filterParts.push(`[0:v]fps=25,format=yuv420p,setsar=1[vin_0]`);
          } else {
            const splitLabels = Array.from({ length: totalVideoPieces }, (_, k) => `[vin_${k}]`).join('');
            filterParts.push(`[0:v]fps=25,format=yuv420p,setsar=1,split=${totalVideoPieces}${splitLabels}`);
          }

          if (keepDubbedBg) {
            if (totalVideoPieces === 1) {
              filterParts.push(`[0:a]aresample=48000,aformat=channel_layouts=stereo[abgin_0]`);
            } else {
              const aSplitLabels = Array.from({ length: totalVideoPieces }, (_, k) => `[abgin_${k}]`).join('');
              filterParts.push(`[0:a]aresample=48000,aformat=channel_layouts=stereo,asplit=${totalVideoPieces}${aSplitLabels}`);
            }
          }

          let pieceCursor = 0;
          let computedTotalDur = 0;
          const concatPairs: string[] = [];
          const bgConcatLabels: string[] = [];

          for (let i = 0; i < renderPieces.length; i++) {
            const { ranges, keptOrigDur, voiceDur, segWav } = renderPieces[i];
            const setpts = Math.min(10.0, Math.max(0.1, voiceDur / keptOrigDur));
            const segInputIdx = nextInputIdx++;
            inputs.push('-i', segWav);

            let segRawVideoLabel = `[sv_raw_${i}]`;
            if (ranges.length === 1) {
              const r = ranges[0];
              filterParts.push(
                `[vin_${pieceCursor}]trim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},setpts=PTS-STARTPTS${segRawVideoLabel}`
              );
              pieceCursor += 1;
            } else {
              const subLabels: string[] = [];
              for (let j = 0; j < ranges.length; j++) {
                const r = ranges[j];
                const subL = `[sv_sub_${i}_${j}]`;
                filterParts.push(
                  `[vin_${pieceCursor}]trim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},setpts=PTS-STARTPTS${subL}`
                );
                subLabels.push(subL);
                pieceCursor += 1;
              }
              filterParts.push(`${subLabels.join('')}concat=n=${subLabels.length}:v=1:a=0${segRawVideoLabel}`);
            }

            filterParts.push(
              `${segRawVideoLabel}setpts=${setpts.toFixed(6)}*(PTS-STARTPTS),fps=25,tpad=stop_mode=clone:stop_duration=0.25,trim=duration=${voiceDur.toFixed(3)},setpts=PTS-STARTPTS[sv_${i}]`
            );
            filterParts.push(
              `[${segInputIdx}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,apad=whole_dur=${voiceDur.toFixed(3)},atrim=0:${voiceDur.toFixed(3)}[sa_${i}]`
            );

            if (keepDubbedBg) {
              const bgStartPiece = pieceCursor - ranges.length;
              let segRawBgLabel = `[sbg_raw_${i}]`;
              if (ranges.length === 1) {
                const r = ranges[0];
                filterParts.push(
                  `[abgin_${bgStartPiece}]atrim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},asetpts=PTS-STARTPTS${segRawBgLabel}`
                );
              } else {
                const bgSubLabels: string[] = [];
                for (let j = 0; j < ranges.length; j++) {
                  const r = ranges[j];
                  const subL = `[sbg_sub_${i}_${j}]`;
                  filterParts.push(
                    `[abgin_${bgStartPiece + j}]atrim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},asetpts=PTS-STARTPTS${subL}`
                  );
                  bgSubLabels.push(subL);
                }
                filterParts.push(`${bgSubLabels.join('')}concat=n=${bgSubLabels.length}:v=0:a=1${segRawBgLabel}`);
              }
              const bgTempo = buildAtempoFilterChain(keptOrigDur / Math.max(0.1, voiceDur));
              const bgAf =
                bgTempo !== 'atempo=1.0'
                  ? `${bgTempo},aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${voiceDur.toFixed(3)},atrim=0:${voiceDur.toFixed(3)}`
                  : `aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${voiceDur.toFixed(3)},atrim=0:${voiceDur.toFixed(3)}`;
              filterParts.push(`${segRawBgLabel}${bgAf}[sbg_${i}]`);
              bgConcatLabels.push(`[sbg_${i}]`);
            }

            computedTotalDur += voiceDur;
            concatPairs.push(`[sv_${i}][sa_${i}]`);
          }

          dur = Math.max(0.5, computedTotalDur);

          let joinedVideoLabel = '[v_joined]';
          if (segCount === 1) {
            joinedVideoLabel = '[sv_0]';
            filterParts.push(`[sa_0]acopy[a_tts]`);
          } else {
            filterParts.push(
              `${concatPairs.join('')}concat=n=${segCount}:v=1:a=1[v_joined][a_tts]`
            );
          }

          if (keepDubbedBg && bgConcatLabels.length > 0) {
            if (bgConcatLabels.length === 1) {
              filterParts.push(`${bgConcatLabels[0]}acopy[a_bg_dub]`);
            } else {
              filterParts.push(`${bgConcatLabels.join('')}concat=n=${bgConcatLabels.length}:v=0:a=1[a_bg_dub]`);
            }
            dubbingBgAudioLabel = '[a_bg_dub]';
          }

          const blurFilters = buildAutoBlurFfmpegFilter({
            inputLabel: joinedVideoLabel,
            outputLabel: '[v_blurred]',
            videoWidth: meta.width,
            videoHeight: meta.height,
            regions: autoBlurRegions,
            config: autoBlurConfig,
          });
          let preScaleLabel = joinedVideoLabel;
          if (blurFilters.length > 0) {
            filterParts.push(...blurFilters);
            preScaleLabel = '[v_blurred]';
          }

          filterParts.push(
            `${preScaleLabel}scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=#090b10,setsar=1${effectiveBurnSubtitles ? `,subtitles='${escapedAssPath}'` : ''}[v_sub]`
          );
          joinedAudioLabel = '[a_tts]';
        } else {
          // Recap (Per-Scene AI Voice-Synced Speed) / Caption-only single-stream path
          let aiVoiceDuration = 0;
          if (hasTts) {
            inputs.push('-i', ttsPath);
            singleTtsIdx = nextInputIdx++;
            aiVoiceDuration = await probeAudioDuration(ttsPath);
          }

          if (tool === 'recap') {
            // Pre-Render Movie Recap Quality Validation Gate & Load Voice-Synced Scene Slots
            let recapSlots: LockedVideoRecapSlot[] = [];
            const recapTtsStatePath = path.join(dir, 'recap_tts_state.json');
            if (fs.existsSync(recapTtsStatePath)) {
              try {
                const state = JSON.parse(fs.readFileSync(recapTtsStatePath, 'utf8')) as {
                  qualityValidation?: RecapQualityValidation;
                  slots?: LockedVideoRecapSlot[];
                };
                if (state.qualityValidation && !state.qualityValidation.canRender) {
                  res.status(422).json({
                    errorMy:
                      state.qualityValidation.criticalErrors[0] ||
                      'Movie Recap စံနှုန်းစစ်ဆေးချက် မအောင်မြင်ပါ — Render မပြုလုပ်မီ ဇာတ်ညွှန်းနှင့် အသံကို ပြန်စစ်ပါ',
                    qualityValidation: state.qualityValidation,
                  });
                  return;
                }
                if (Array.isArray(state.slots)) {
                  recapSlots = state.slots;
                }
              } catch {
                // Continue cleanly to whole-video AI voice speed fallback if state JSON unreadable
              }
            }
            if (hasTts && aiVoiceDuration <= 0.2) {
              res.status(422).json({
                errorMy: 'Movie Recap AI အသံဖိုင် မပြည့်စုံပါ — အသံကို ပြန်လည်ထုတ်လုပ်ပြီးမှ Export ပြုလုပ်ပါ',
              });
              return;
            }

            const validRecapSlots = hasTts
              ? recapSlots.filter(
                  (sl) =>
                    Number.isFinite(sl.sceneStart) &&
                    Number.isFinite(sl.sceneEnd) &&
                    sl.sceneEnd > sl.sceneStart + 0.05 &&
                    Number.isFinite(sl.actualStart) &&
                    Number.isFinite(sl.actualEnd) &&
                    sl.actualEnd > sl.actualStart + 0.05
                )
              : [];

            if (hasTts && validRecapSlots.length >= 1) {
              // Render EVERY scene segment independently at its voice-matched speed so narration and visuals stay 100% synced
              const recapVideoLabels: string[] = [];
              let totalRecapDur = 0;

              for (let i = 0; i < validRecapSlots.length; i++) {
                const slot = validRecapSlots[i];
                const sceneStart = Math.max(0, Math.min(meta.duration - 0.1, Number(slot.sceneStart || 0)));
                const sceneEnd = Math.min(meta.duration, Math.max(sceneStart + 0.1, Number(slot.sceneEnd || meta.duration)));
                const sceneDur = Math.max(0.1, sceneEnd - sceneStart);
                const slotDur = Math.max(0.15, Number(slot.actualEnd) - Number(slot.actualStart));
                const slotSetpts = Math.min(6.0, Math.max(0.15, slotDur / sceneDur));

                const segInputIdx = nextInputIdx++;
                inputs.push('-ss', sceneStart.toFixed(3), '-t', sceneDur.toFixed(3), '-i', sourcePath);

                filterParts.push(
                  `[${segInputIdx}:v]fps=25,format=yuv420p,setsar=1,setpts=${slotSetpts.toFixed(6)}*(PTS-STARTPTS),fps=25,tpad=stop_mode=clone:stop_duration=0.25,trim=duration=${slotDur.toFixed(3)},setpts=PTS-STARTPTS[rv_${i}]`
                );
                recapVideoLabels.push(`[rv_${i}]`);
                totalRecapDur += slotDur;
              }

              dur = Math.max(0.5, totalRecapDur);
              if (validRecapSlots.length === 1) {
                filterParts.push(`${recapVideoLabels[0]}setpts=PTS-STARTPTS[v_timed]`);
              } else {
                filterParts.push(
                  `${recapVideoLabels.join('')}concat=n=${validRecapSlots.length}:v=1:a=0[v_timed]`
                );
              }
            } else if (hasTts) {
              // Fallback: uniform video speed sync matching AI voice total duration
              const recapSyncPlan = computeVideoSpeedSyncPlan(meta.duration, aiVoiceDuration);
              dur = recapSyncPlan.aiVoiceDuration;
              filterParts.push(
                `[0:v]setpts=${recapSyncPlan.setptsFactor.toFixed(6)}*PTS,fps=25,format=yuv420p,setsar=1[v_timed]`
              );
            } else {
              dur = Math.max(0.5, meta.duration);
              filterParts.push(`[0:v]format=yuv420p,setsar=1[v_timed]`);
            }
          } else if (tool === 'hybrid_pro') {
            let hybridSlots: HybridProRenderSlot[] = [];
            const hybridTtsStatePath = path.join(dir, 'hybrid_pro_tts_state.json');
            if (fs.existsSync(hybridTtsStatePath)) {
              try {
                const state = JSON.parse(fs.readFileSync(hybridTtsStatePath, 'utf8')) as {
                  slots?: HybridProRenderSlot[];
                };
                if (Array.isArray(state.slots)) {
                  hybridSlots = state.slots;
                }
              } catch {
                hybridSlots = [];
              }
            }
            const validHybridSlots = hasTts
              ? hybridSlots.filter(
                  (sl) =>
                    Number.isFinite(sl.sceneStart) &&
                    Number.isFinite(sl.sceneEnd) &&
                    sl.sceneEnd > sl.sceneStart + 0.05 &&
                    Number.isFinite(sl.actualStart) &&
                    Number.isFinite(sl.actualEnd) &&
                    sl.actualEnd > sl.actualStart + 0.05
                )
              : [];

            if (hasTts && validHybridSlots.length >= 1) {
              const hybridVideoLabels: string[] = [];
              const hybridBgLabels: string[] = [];
              const keepHybridBg = meta.hasAudio && preserveBackgroundAudio;
              let totalHybridDur = 0;

              for (let i = 0; i < validHybridSlots.length; i++) {
                const slot = validHybridSlots[i];
                const sceneStart = Math.max(0, Math.min(meta.duration - 0.1, Number(slot.sceneStart || 0)));
                const sceneEnd = Math.min(meta.duration, Math.max(sceneStart + 0.1, Number(slot.sceneEnd || meta.duration)));
                const sceneDur = Math.max(0.1, sceneEnd - sceneStart);
                const slotDur = Math.max(0.15, Number(slot.actualEnd) - Number(slot.actualStart));
                const slotSetpts = Math.min(6.0, Math.max(0.15, slotDur / sceneDur));

                const segInputIdx = nextInputIdx++;
                inputs.push('-ss', sceneStart.toFixed(3), '-t', sceneDur.toFixed(3), '-i', sourcePath);

                filterParts.push(
                  `[${segInputIdx}:v]fps=25,format=yuv420p,setsar=1,setpts=${slotSetpts.toFixed(6)}*(PTS-STARTPTS),fps=25,tpad=stop_mode=clone:stop_duration=0.25,trim=duration=${slotDur.toFixed(3)},setpts=PTS-STARTPTS[hv_${i}]`
                );
                hybridVideoLabels.push(`[hv_${i}]`);

                if (keepHybridBg) {
                  const bgTempo = buildAtempoFilterChain(sceneDur / slotDur);
                  const roleVol = slot.role === 'dialogue' ? 0.34 : 0.18;
                  const fadeOutStart = Math.max(0.02, Number((slotDur - 0.03).toFixed(3)));
                  const bgAf =
                    bgTempo !== 'atempo=1.0'
                      ? `${bgTempo},volume=${roleVol.toFixed(2)},aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${slotDur.toFixed(3)},atrim=0:${slotDur.toFixed(3)},afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.03`
                      : `volume=${roleVol.toFixed(2)},aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${slotDur.toFixed(3)},atrim=0:${slotDur.toFixed(3)},afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.03`;
                  filterParts.push(`[${segInputIdx}:a]${bgAf}[hbg_${i}]`);
                  hybridBgLabels.push(`[hbg_${i}]`);
                }

                totalHybridDur += slotDur;
              }

              dur = Math.max(0.5, totalHybridDur);
              if (validHybridSlots.length === 1) {
                filterParts.push(`${hybridVideoLabels[0]}setpts=PTS-STARTPTS[v_timed]`);
              } else {
                filterParts.push(
                  `${hybridVideoLabels.join('')}concat=n=${validHybridSlots.length}:v=1:a=0[v_timed]`
                );
              }
              if (keepHybridBg && hybridBgLabels.length > 0) {
                if (hybridBgLabels.length === 1) {
                  filterParts.push(`${hybridBgLabels[0]}acopy[a_bg_hybrid]`);
                } else {
                  filterParts.push(`${hybridBgLabels.join('')}concat=n=${hybridBgLabels.length}:v=0:a=1[a_bg_hybrid]`);
                }
                dubbingBgAudioLabel = '[a_bg_hybrid]';
              }
            } else if (hasTts) {
              const hybridSyncPlan = computeVideoSpeedSyncPlan(meta.duration, aiVoiceDuration);
              dur = hybridSyncPlan.aiVoiceDuration;
              filterParts.push(
                `[0:v]setpts=${hybridSyncPlan.setptsFactor.toFixed(6)}*PTS,fps=25,format=yuv420p,setsar=1[v_timed]`
              );
            } else {
              dur = Math.max(0.5, meta.duration);
              filterParts.push(`[0:v]format=yuv420p,setsar=1[v_timed]`);
            }
          } else {
            let sourceDurForSync = meta.duration;
            let videoInputForTiming = '[0:v]';
            let alreadyNormalizedCut = false;

            if (silenceCutPlan?.didCut) {
              const needsSrcAudio = tool === 'captions' && meta.hasAudio;
              filterParts.push(
                ...buildSilenceCutFfmpegFilter({
                  keptSegments: silenceCutPlan.keptSegments,
                  includeSourceAudio: needsSrcAudio,
                  videoInputLabel: '[0:v]',
                  outVideoLabel: '[v_cut]',
                  outAudioLabel: '[a_cut]',
                })
              );
              sourceDurForSync = silenceCutPlan.trimmedDuration;
              videoInputForTiming = '[v_cut]';
              alreadyNormalizedCut = true;
              if (needsSrcAudio) {
                cutAudioLabel = '[a_cut]';
              }
            }

            const videoSyncPlan = hasTts
              ? computeVideoSpeedSyncPlan(sourceDurForSync, aiVoiceDuration)
              : null;
            dur = videoSyncPlan ? videoSyncPlan.aiVoiceDuration : Math.max(0.5, sourceDurForSync);

            // Normalize pixel format & SAR consistently before Auto Blur crop/boxblur/overlay
            if (videoSyncPlan) {
              filterParts.push(
                `${videoInputForTiming}setpts=${videoSyncPlan.setptsFactor.toFixed(6)}*PTS,fps=25,format=yuv420p,setsar=1[v_timed]`
              );
            } else if (!alreadyNormalizedCut) {
              filterParts.push(`[0:v]format=yuv420p,setsar=1[v_timed]`);
            }
          }

          let preScaleLabel =
            tool !== 'recap' && tool !== 'hybrid_pro' && silenceCutPlan?.didCut && !hasTts ? '[v_cut]' : '[v_timed]';

          const blurFilters = buildAutoBlurFfmpegFilter({
            inputLabel: preScaleLabel,
            outputLabel: '[v_blurred]',
            videoWidth: meta.width,
            videoHeight: meta.height,
            regions: autoBlurRegions,
            config: autoBlurConfig,
          });
          if (blurFilters.length > 0) {
            filterParts.push(...blurFilters);
            preScaleLabel = '[v_blurred]';
          }

          filterParts.push(
            `${preScaleLabel}scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=#090b10,setsar=1${effectiveBurnSubtitles ? `,subtitles='${escapedAssPath}'` : ''}[v_sub]`
          );
        }

        // Synthesize ambient BGM bed and transition SFX bed concurrently
        let bgmIdx = -1;
        let sfxIdx = -1;
        const safeCrossfade = Math.min(crossfadeSec, Math.max(0.2, dur * 0.4));
        const shouldSynthBgm = musicMood !== 'none' && tool !== 'captions';
        const shouldSynthSfx = sfxEnabled && (tool === 'recap' || tool === 'hybrid_pro') && dur >= 2;
        const bgmPath = path.join(dir, 'bgm_bed.wav');
        const sfxPath = path.join(dir, 'sfx_bed.wav');

        await Promise.all([
          shouldSynthBgm
            ? (async () => {
                tempFilesToClean.push(bgmPath);
                const baseFreq = musicMood === 'thriller' ? 98 : musicMood === 'action' ? 130.8 : 110;
                const harmFreq = musicMood === 'thriller' ? 146.8 : musicMood === 'action' ? 196 : 164.8;
                await execFileAsync('ffmpeg', [
                  '-y',
                  '-threads',
                  '1',
                  '-f',
                  'lavfi',
                  '-i',
                  `sine=frequency=${baseFreq}:duration=${dur.toFixed(3)}`,
                  '-f',
                  'lavfi',
                  '-i',
                  `sine=frequency=${harmFreq}:duration=${dur.toFixed(3)}`,
                  '-filter_complex',
                  `[0:a]volume=0.14[a0];[1:a]volume=0.09[a1];[a0][a1]amix=inputs=2:duration=first,lowpass=f=650,afade=t=in:st=0:d=${safeCrossfade.toFixed(2)},afade=t=out:st=${Math.max(0.1, dur - safeCrossfade).toFixed(2)}:d=${safeCrossfade.toFixed(2)}[out]`,
                  '-map',
                  '[out]',
                  bgmPath,
                ]);
              })()
            : Promise.resolve(),
          shouldSynthSfx
            ? (async () => {
                tempFilesToClean.push(sfxPath);
                const mid = Math.max(0.6, Math.min(dur - 0.95, dur / 2));
                await execFileAsync('ffmpeg', [
                  '-y',
                  '-threads',
                  '1',
                  '-f',
                  'lavfi',
                  '-i',
                  `anoisesrc=color=pink:duration=0.9`,
                  '-filter_complex',
                  `[0:a]bandpass=f=480:width_type=h:w=320,afade=t=in:st=0:d=0.35,afade=t=out:st=0.45:d=0.45,volume=0.18,adelay=${Math.round(mid * 1000)}|${Math.round(mid * 1000)},apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[out]`,
                  '-map',
                  '[out]',
                  sfxPath,
                ]);
              })()
            : Promise.resolve(),
        ]);

        if (shouldSynthBgm) {
          inputs.push('-i', bgmPath);
          bgmIdx = nextInputIdx++;
        }
        if (shouldSynthSfx) {
          inputs.push('-i', sfxPath);
          sfxIdx = nextInputIdx++;
        }

        let finalVideoLabel = 'v_sub';
        if (logoIdx >= 0) {
          const logoWidthPx = Math.round((logoScale / 100) * outWidth);
          const lx = `max(12\\,min(W-w-12\\,${Math.round((logoPos.x / 100) * outWidth)}-w/2))`;
          const ly = `max(12\\,min(H-h-12\\,${Math.round((logoPos.y / 100) * outHeight)}-h/2))`;
          filterParts.push(`[${logoIdx}:v]scale=${logoWidthPx}:-1[logo_scaled]`);
          filterParts.push(`[v_sub][logo_scaled]overlay=x=${lx}:y=${ly}[v_out]`);
          finalVideoLabel = 'v_out';
        }

        // Smooth Audio Crossfade & Ducking Pipeline synced to final combined timeline
        let finalAudioLabel = '';
        if (tool === 'captions') {
          if (meta.hasAudio) {
            const srcAudio = cutAudioLabel || '[0:a]';
            filterParts.push(`${srcAudio}afade=t=in:st=0:d=0.25,afade=t=out:st=${Math.max(0.1, dur - 0.35).toFixed(2)}:d=0.35,atrim=0:${dur.toFixed(3)}[a_out]`);
            finalAudioLabel = 'a_out';
          }
        } else {
          const audioMixInputs: string[] = [];
          let dubTtsSourceLabel = '';
          if (joinedAudioLabel) {
            dubTtsSourceLabel = joinedAudioLabel;
          } else if (hasTts && singleTtsIdx >= 0) {
            filterParts.push(`[${singleTtsIdx}:a]aresample=48000,afade=t=in:st=0:d=0.03,apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[a_tts]`);
            dubTtsSourceLabel = '[a_tts]';
          }

          if (dubTtsSourceLabel && (tool === 'dubbing' || tool === 'hybrid_pro') && dubbingBgAudioLabel) {
            // Preserve background sound/music bed gently attenuated and ducked underneath AI Burmese dubbing voice
            filterParts.push(`${dubTtsSourceLabel}aresample=48000,aformat=channel_layouts=stereo,asplit=2[a_tts_mix][a_tts_sc]`);
            filterParts.push(`${dubbingBgAudioLabel}aresample=48000,aformat=channel_layouts=stereo,volume=0.20,atrim=0:${dur.toFixed(3)}[a_bg_att]`);
            filterParts.push(`[a_bg_att][a_tts_sc]sidechaincompress=threshold=0.025:ratio=5:attack=35:release=250[a_bg_ducked]`);
            audioMixInputs.push('[a_tts_mix]', '[a_bg_ducked]');
          } else if (dubTtsSourceLabel) {
            audioMixInputs.push(dubTtsSourceLabel);
          }

          if (bgmIdx >= 0) {
            const bgmGain = hasTts ? 0.28 : 0.75;
            filterParts.push(`[${bgmIdx}:a]aresample=48000,volume=${bgmGain},atrim=0:${dur.toFixed(3)}[a_bgm]`);
            audioMixInputs.push('[a_bgm]');
          }
          if (sfxIdx >= 0) {
            filterParts.push(`[${sfxIdx}:a]aresample=48000,atrim=0:${dur.toFixed(3)}[a_sfx]`);
            audioMixInputs.push('[a_sfx]');
          }
          if (audioMixInputs.length === 0 && meta.hasAudio) {
            filterParts.push(`[0:a]aresample=48000,afade=t=in:st=0:d=0.25,atrim=0:${dur.toFixed(3)}[a_out]`);
            finalAudioLabel = 'a_out';
          } else if (audioMixInputs.length === 1) {
            filterParts.push(`${audioMixInputs[0]}acopy[a_out]`);
            finalAudioLabel = 'a_out';
          } else if (audioMixInputs.length > 1) {
            filterParts.push(
              `${audioMixInputs.join('')}amix=inputs=${audioMixInputs.length}:duration=longest:dropout_transition=${safeCrossfade.toFixed(2)},dynaudnorm=f=150:g=15,atrim=0:${dur.toFixed(3)}[a_out]`
            );
            finalAudioLabel = 'a_out';
          }
        }

        const outputPath = path.join(dir, `final_${resolution}.mp4`);
        const ffmpegArgs = [
          ...inputs,
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          `[${finalVideoLabel}]`,
          ...(finalAudioLabel
            ? ['-map', `[${finalAudioLabel}]`, '-c:a', 'aac', '-b:a', resolution === '720p' ? '128k' : '192k']
            : ['-an']),
          '-c:v',
          'libx264',
          '-preset',
          resolution === '4k' || resolution === '720p' ? 'ultrafast' : 'superfast',
          '-crf',
          resolution === '4k' ? '20' : resolution === '720p' ? '23' : '21',
          '-pix_fmt',
          'yuv420p',
          '-t',
          dur.toFixed(3),
          '-movflags',
          '+faststart',
          outputPath,
        ];

        await runFfmpegWithProgress(['-threads', String(FFMPEG_THREADS), ...ffmpegArgs], {
          totalDurationSec: dur,
          signal: jobSignal,
          onProgress: (info) => {
            if (!rawJobId) return;
            const scaledPct = Math.min(96, 10 + Math.round(info.percent * 0.85));
            perfCache.jobs.update(rawJobId, {
              percent: scaledPct,
              speedX: info.speedX,
              labelMy: `ဗီဒီယို Render ပြုလုပ်နေသည်... ${scaledPct}%`,
            });
          },
        });
        const renderedMetadata = await verifyRenderedVideo(outputPath, Boolean(finalAudioLabel));
        persistSessionSubtitleFiles(dir, effectiveCaptions, outWidth, outHeight, subPos, captionDecoration);

        // Save or generate content-driven thumbnail preserving exact chosen platform aspect ratio
        const thumbPath = path.join(dir, 'thumbnail.jpg');
        const thumbScaleCrop = `scale=${thumbDims.width}:${thumbDims.height}:force_original_aspect_ratio=increase,crop=${thumbDims.width}:${thumbDims.height}`;
        if (uploadedThumb && fs.existsSync(uploadedThumb.path)) {
          await execFileAsync('ffmpeg', [
            '-y',
            '-threads',
            '1',
            '-i',
            uploadedThumb.path,
            '-vf',
            thumbScaleCrop,
            '-q:v',
            '2',
            thumbPath,
          ]);
        } else {
          try {
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-ss',
              String(Math.min(2, dur * 0.25)),
              '-i',
              outputPath,
              '-vframes',
              '1',
              '-vf',
              thumbScaleCrop,
              '-q:v',
              '2',
              thumbPath,
            ]);
          } catch {
            // Fallback to first keyframe if mid-video seek missed a frame on short renders
            await execFileAsync('ffmpeg', [
              '-y',
              '-threads',
              '1',
              '-i',
              outputPath,
              '-vframes',
              '1',
              '-vf',
              thumbScaleCrop,
              '-q:v',
              '2',
              thumbPath,
            ]);
          }
        }

        if (rawJobId) perfCache.jobs.complete(rawJobId, 'ဗီဒီယို Export အဆင်သင့်ဖြစ်ပါပြီ');
        res.json({
          outputVideoUrl: signSessionFileUrl(sessionId, `final_${resolution}.mp4`),
          thumbnailUrl: signSessionFileUrl(sessionId, `thumbnail.jpg?v=${Date.now()}`),
          thumbnailTitle,
          thumbnailAspectRatio,
          resolution,
          silenceCutPlan,
          renderedMetadata,
          ...signSubtitleExportUrls(sessionId),
        });
      } catch (error) {
        if (isAbortError(error) || jobSignal?.aborted) {
          if (rawJobId) perfCache.jobs.fail(rawJobId, 'လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်');
          if (!res.headersSent) {
            res.status(499).json({ cancelled: true, errorMy: 'လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်' });
          }
          return;
        }
        const safeErr = sanitizeFfmpegErrorMessage(error);
        console.error('Render error:', safeErr);
        if (rawJobId) perfCache.jobs.fail(rawJobId, 'ဗီဒီယို အပြီးသတ်ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်');
        res.status(500).json({ errorMy: 'ဗီဒီယို အပြီးသတ်ထုတ်လုပ်ရာတွင် အမှားဖြစ်ပွားပါသည်' });
      } finally {
        res.off('close', onResClose);
        for (const p of tempFilesToClean) {
          fs.rmSync(p, { force: true });
        }
        endSessionJob(jobKey);
      }
    }
  );

  // 9b. Fast Thumbnail Update Endpoint (updates saved thumbnail.jpg when user switches aspect ratio in Step 6)
  app.post('/api/render-thumbnail', upload.single('thumbnail'), async (req: Request, res: Response) => {
    const tempUploadPath = req.file?.path || '';
    try {
      if (!checkRouteRateLimit(req, res, 'render-thumbnail', 30, 60_000)) return;
      const sessionId = cleanSessionId(String(req.body?.sessionId || req.headers['x-session-id'] || ''));
      if (!sessionId || !req.file) {
        res.status(400).json({ errorMy: 'Thumbnail ဖိုင် သို့မဟုတ် Session ID မတွေ့ပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) {
        return;
      }
      const thumbMagic = validateUploadedFileMagicBytes(req.file.path, 'image', req.file.originalname);
      if (!thumbMagic.valid) {
        res.status(400).json({ errorMy: thumbMagic.errorMy || 'Thumbnail ပုံဖိုင် format မမှန်ကန်ပါ' });
        return;
      }
      const dir = getSessionDir(sessionId);
      const thumbnailAspectRatio = normalizeThumbnailAspectRatio(
        typeof req.body?.thumbnailAspectRatio === 'string' ? req.body.thumbnailAspectRatio : '16:9'
      );
      const thumbDims = getThumbnailDimensions(thumbnailAspectRatio);
      const thumbPath = path.join(dir, 'thumbnail.jpg');

      await execFileAsync('ffmpeg', [
        '-y',
        '-threads',
        '1',
        '-i',
        req.file.path,
        '-vf',
        `scale=${thumbDims.width}:${thumbDims.height}:force_original_aspect_ratio=increase,crop=${thumbDims.width}:${thumbDims.height}`,
        '-q:v',
        '2',
        thumbPath,
      ]);

      res.json({
        thumbnailUrl: signSessionFileUrl(sessionId, `thumbnail.jpg?v=${Date.now()}`),
        thumbnailAspectRatio,
      });
    } catch (error) {
      console.error('Render thumbnail error:', sanitizeFfmpegErrorMessage(error));
      res.status(500).json({ errorMy: 'Thumbnail ပုံ အသစ်ပြောင်းလဲရာတွင် အမှားဖြစ်ပွားပါသည်' });
    } finally {
      if (tempUploadPath) {
        fs.rmSync(tempUploadPath, { force: true });
      }
    }
  });

  // 10. Step 10: Send finished video + viral thumbnail directly to user's Telegram bot
  app.post('/api/telegram/send', async (req: Request, res: Response) => {
    try {
      if (!checkRouteRateLimit(req, res, 'telegram-send', 10, 60_000)) return;
      const botToken = getTelegramBotToken();
      if (!botToken) {
        res.status(400).json({
          missingKey: 'TELEGRAM_BOT_TOKEN',
          errorMy: 'TELEGRAM_BOT_TOKEN မသတ်မှတ်ရသေးပါ — Server Environment Variable တွင် ထည့်သွင်းပါ',
        });
        return;
      }

      const sessionId = cleanSessionId(String(req.body?.sessionId || ''));
      const chatId = String(req.body?.chatId || '').trim();
      const rawResolution = String(req.body?.resolution || '1080p').toLowerCase();
      const resolution: ExportResolution =
        rawResolution === '4k' ? '4k' : rawResolution === '720p' ? '720p' : '1080p';
      const thumbnailTitle = truncateThumbnailTitle(String(req.body?.thumbnailTitle || 'AlphaRecap Studio'));

      if (!sessionId || !chatId) {
        res.status(400).json({ errorMy: 'Telegram Chat ID ထည့်သွင်းပေးပါ' });
        return;
      }
      if (!verifySessionRequest(req, res, sessionId, false)) return;

      const dir = getSessionDir(sessionId);
      const videoPath = path.join(dir, `final_${resolution}.mp4`);
      const thumbPath = path.join(dir, 'thumbnail.jpg');

      if (!fs.existsSync(videoPath)) {
        res.status(404).json({ errorMy: 'ပေးပို့ရန် အပြီးသတ် ဗီဒီယိုဖိုင် မတွေ့သေးပါ — ဦးစွာ ဗီဒီယိုထုတ်လုပ်ပါ' });
        return;
      }

      // Send thumbnail photo first if available
      if (fs.existsSync(thumbPath)) {
        const thumbBytes = fs.readFileSync(thumbPath);
        const photoRes = await withTransientRetry(() => {
          const photoForm = new FormData();
          photoForm.append('chat_id', chatId);
          photoForm.append('caption', `🎬 ${thumbnailTitle}\n✨ AlphaRecap Studio မှ ဖန်တီးထားသော Viral Thumbnail`);
          photoForm.append('photo', new Blob([thumbBytes], { type: 'image/jpeg' }), 'thumbnail.jpg');
          return fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
            method: 'POST',
            body: photoForm,
          });
        });
        if (!photoRes.ok) {
          const errText = await photoRes.text();
          console.error('Telegram sendPhoto failed:', errText);
          res.status(400).json({ errorMy: 'Telegram သို့ Thumbnail ပို့ရာတွင် မအောင်မြင်ပါ — Chat ID နှင့် Bot /start လုပ်ထားမှု စစ်ဆေးပါ' });
          return;
        }
      }

      // Send finished MP4 video
      const videoBytes = fs.readFileSync(videoPath);
      const videoRes = await withTransientRetry(() => {
        const videoForm = new FormData();
        videoForm.append('chat_id', chatId);
        videoForm.append('caption', `🔥 ${thumbnailTitle} (${resolution.toUpperCase()})`);
        videoForm.append('supports_streaming', 'true');
        videoForm.append('video', new Blob([videoBytes], { type: 'video/mp4' }), `alpharecap_${resolution}.mp4`);
        return fetch(`https://api.telegram.org/bot${botToken}/sendVideo`, {
          method: 'POST',
          body: videoForm,
        });
      });

      if (!videoRes.ok) {
        const errText = await videoRes.text();
        console.error('Telegram sendVideo failed:', errText);
        res.status(400).json({ errorMy: 'Telegram သို့ ဗီဒီယိုပေးပို့ရာတွင် မအောင်မြင်ပါ — Chat ID မှန်ကန်ကြောင်း စစ်ဆေးပါ' });
        return;
      }

      res.json({
        ok: true,
        messageMy: 'ဗီဒီယိုနှင့် Viral Thumbnail ကို Telegram Bot သို့ အောင်မြင်စွာ ပေးပို့ပြီးပါပြီ!',
      });
    } catch (error) {
      console.error('Telegram send error:', error);
      res.status(500).json({ errorMy: 'Telegram ချိတ်ဆက်ပေးပို့ရာတွင် အမှားဖြစ်ပွားပါသည်' });
    }
  });

  // 11. Credit purchase submission (records pending verification — NEVER auto-credits from unverified reference strings)
  app.post('/api/credits/purchase', (req: Request, res: Response) => {
    if (!checkRouteRateLimit(req, res, 'credits-purchase', 15, 60_000)) return;
    const packageId = String(req.body?.packageId || '');
    const paymentMethod = String(req.body?.paymentMethod || '');
    const referenceNo = String(req.body?.referenceNo || '').trim();

    const pkg = CREDIT_PACKAGES.find((p) => p.id === packageId);
    if (!pkg) {
      res.status(400).json({ errorMy: 'Credit Package ရွေးချယ်မှု မမှန်ကန်ပါ' });
      return;
    }
    if (paymentMethod !== 'kbzpay' && paymentMethod !== 'promptpay') {
      res.status(400).json({ errorMy: 'KBZPay သို့မဟုတ် PromptPay ငွေပေးချေမှုနည်းလမ်း ရွေးချယ်ပါ' });
      return;
    }
    if (referenceNo.length < 6) {
      res.status(400).json({ errorMy: 'ငွေလွှဲပြေစာ နံပါတ် (Transaction ID) အနည်းဆုံး ၆ လုံး ထည့်သွင်းပါ' });
      return;
    }

    const submission = creditLedger.submitPendingPurchase({
      packageId: pkg.id,
      packageNameMy: pkg.nameMy,
      credits: pkg.credits,
      paymentMethod,
      referenceNo,
    });
    if (!submission.ok) {
      res.status(submission.statusCode).json({
        errorMy: submission.errorMy || 'ဤငွေလွှဲပြေစာ နံပါတ်ကို မှတ်တမ်းတင်ပြီးသား ဖြစ်ပါသည်',
      });
      return;
    }

    res.json({
      ok: true,
      status: submission.record.status,
      purchaseId: submission.record.purchaseId,
      addedCredits: 0,
      pendingCredits: pkg.credits,
      packageName: pkg.nameMy,
      messageMy: `ငွေလွှဲပြေစာ (${submission.record.referenceNoNormalized}) ကို လက်ခံမှတ်တမ်းတင်ပြီးပါပြီ (Pending Verification) — စစ်ဆေးအတည်ပြုပြီးမှ Credits များ ထည့်သွင်းပေးပါမည်`,
    });
  });

  // 11b. Operator / Admin payment verification endpoint (protected by constant-time ADMIN_API_SECRET)
  app.post('/api/credits/verify', (req: Request, res: Response) => {
    if (!checkRouteRateLimit(req, res, 'credits-verify', 20, 60_000)) return;
    const expectedSecret = String(process.env.ADMIN_API_SECRET || '').trim();
    if (!expectedSecret) {
      res.status(503).json({
        errorMy: 'ADMIN_API_SECRET မသတ်မှတ်ရသေးသဖြင့် ငွေလွှဲအတည်ပြုစနစ် မဖွင့်ရသေးပါ',
      });
      return;
    }

    const providedSecret = String(req.headers['x-admin-secret'] || req.body?.adminSecret || '').trim();
    if (!safeCompareHexOrString(expectedSecret, providedSecret)) {
      res.status(403).json({ errorMy: 'Admin အတည်ပြု Secret မမှန်ကန်ပါ' });
      return;
    }

    const purchaseId = String(req.body?.purchaseId || '').trim();
    const approve = req.body?.approve !== false;
    const outcome = creditLedger.verifyPurchase(purchaseId, approve);
    if (!outcome.ok) {
      res.status(outcome.statusCode).json({ errorMy: outcome.errorMy || 'ဝယ်ယူမှုမှတ်တမ်း မတွေ့ပါ' });
      return;
    }

    res.json({
      ok: true,
      purchaseId: outcome.record.purchaseId,
      status: outcome.record.status,
      addedCredits: outcome.record.status === 'verified' ? outcome.record.credits : 0,
      messageMy:
        outcome.record.status === 'verified'
          ? `${outcome.record.credits} Credits ကို စစ်ဆေးအတည်ပြုပြီး ထည့်သွင်းပေးလိုက်ပါပြီ`
          : 'ငွေလွှဲမှတ်တမ်းကို ပယ်ဖျက်လိုက်ပါပြီ',
    });
  });

  // 11c. Check purchase verification status cleanly
  app.get('/api/credits/status/:purchaseId', (req: Request, res: Response) => {
    const rec = creditLedger.getPurchase(String(req.params.purchaseId || '').trim());
    if (!rec) {
      res.status(404).json({ errorMy: 'ဝယ်ယူမှုမှတ်တမ်း မတွေ့ပါ' });
      return;
    }
    res.json({
      purchaseId: rec.purchaseId,
      status: rec.status,
      credits: rec.credits,
      packageId: rec.packageId,
      paymentMethod: rec.paymentMethod,
      submittedAt: rec.submittedAt,
      verifiedAt: rec.verifiedAt ?? null,
    });
  });

  // 12. Immediate ephemeral cleanup when user closes or navigates away
  app.post('/api/session/cleanup', (req: Request, res: Response) => {
    const sessionId = cleanSessionId(String(req.body?.sessionId || req.query?.sessionId || ''));
    const rawForce = req.body?.force ?? req.query?.force;
    const force = rawForce === true || rawForce === '1' || rawForce === 'true';
    if (sessionId && sessionExists(sessionId)) {
      if (!verifySessionRequest(req, res, sessionId, false)) return;
      if (force) {
        durableJobs.purgeSession(sessionId);
      }
      cleanupSessionDir(sessionId, !force);
    } else if (sessionId && force) {
      durableJobs.purgeSession(sessionId);
    }
    res.json({ ok: true, cleaned: Boolean(sessionId) });
  });

  // Ensure unmatched /api/* routes always return JSON 404 rather than falling through to Vite/SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ errorMy: 'API လမ်းကြောင်း မတွေ့ရှိပါ (404)' });
  });

  // Structured JSON error middleware for /api/* (e.g. Multer/CORS errors never leak HTML 500 pages)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof Error && err.message === 'CORS_ORIGIN_NOT_ALLOWED') {
      res.status(403).json({ errorMy: 'ခွင့်မပြုထားသော Origin မှ တောင်းဆိုမှု ဖြစ်ပါသည်' });
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ errorMy: 'ဗီဒီယိုဖိုင် အရွယ်အစား 2GB ထက် ကျော်လွန်နေပါသည်' });
        return;
      }
      res.status(400).json({ errorMy: `ဖိုင်တင်သွင်းမှု အမှား (${err.code}) — ထပ်မံကြိုးစားပါ` });
      return;
    }
    console.error('Unhandled /api error:', sanitizeFfmpegErrorMessage(err));
    res.status(500).json({ errorMy: 'ဆာဗာ လုပ်ဆောင်ချက်အတွင်း အမှားဖြစ်ပွားပါသည်' });
  });

  // Serve Vite in dev or dist/ in production
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`AlphaRecap Studio server listening on http://localhost:${PORT}`);
  });
  server.requestTimeout = 0;
  server.headersTimeout = 120000;
}

startServer().catch((err) => {
  console.error('Failed to start AlphaRecap Studio server:', err);
  process.exit(1);
});
