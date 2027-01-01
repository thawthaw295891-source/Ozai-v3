import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import {
  buildTimelineFromGroq,
  normalizeTranscriptSegments,
  buildFullRecapBeats,
  applyMyanmarScriptToTimeline,
  buildOriginalAudioCaptions,
  type GroqSegmentTimestamp,
  type GroqWordTimestamp,
} from '../../src/utils/audioSync';
import {
  auditRecapCharacterConsistency,
  buildCharacterRegistry,
  buildRecapAutoExpansionPrompt,
  buildRecapCharacterConsistencyPrompt,
  buildRecapMixedNarrationPrompt,
  buildRecapSceneMappings,
  extractVerifiedCharacterClues,
  formatCharacterRegistryPromptBlock,
  formatTimestampedTranscriptContext,
  hasSubstantiveTranscript,
  normalizeBurmeseText,
  RECAP_STORY_STAGE_LABELS,
  selectRecapBeatsForAutoExpansion,
  validateAndRefineRecapSegments,
  validateRecapQuality,
  type TimestampedTranscriptItem,
} from '../../src/utils/recapScript';
import {
  buildHybridProScriptPrompt,
  buildHybridProTimelineBeats,
  normalizeHybridMixMode,
} from '../../src/utils/hybridPro';
import {
  assignChronologicalSceneWindows,
  type SceneAnalysisCheckpoint,
} from '../../src/utils/sceneAnalysis';
import {
  getGeminiFreeVoice,
  getVoiceSpeedFactor,
  normalizeMyanmarVoiceId,
  parseVoiceSpeedInput,
  splitLongCaptionsToMaxTwoLines,
  truncateThumbnailTitle,
} from '../../src/utils/studioLogic';
import {
  classifyApiError,
  computeLongVideoRecapMaxBeats,
  executeChunkedTranslation,
  extractJsonObjectSafe,
  HttpStatusError,
  type ChunkableSegmentInput,
  type ChunkTranslatorContext,
  type TranslatedSegmentItem,
  type TranslationChunk,
} from '../../src/utils/translationEngine';
import {
  extractRetryAfterSeconds,
  isModelNotFoundError,
  isQuotaRateLimitError,
  ModelCooldownTracker,
} from '../../src/utils/retry';
import { runWithConcurrency } from '../../src/utils/workflowQueue';
import type {
  CaptionSegment,
  CharacterRegistryEntry,
  HybridMixMode,
  HybridProBeat,
  HybridProBeatRole,
  RecapQualityValidation,
  RecapSceneMapping,
  SceneSummary,
  StudioTool,
  VideoTimelineSegment,
  VoiceGender,
  VoiceSpeed,
} from '../../src/types/studio';
import type { DurableJobStore } from './jobStore';

export interface GeminiCallerCandidate {
  client: GoogleGenAI;
  apiVersion: 'v1' | 'v1beta';
  model: string;
}

export interface ChunkedGeminiCallConfig {
  candidates: GeminiCallerCandidate[];
  cooldowns: ModelCooldownTracker;
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  signal?: AbortSignal;
}

export async function invokeGeminiJsonSingleCall(
  cfg: ChunkedGeminiCallConfig
): Promise<{
  data: Record<string, unknown>;
  modelUsed: string;
  responseTimeMs: number;
}> {
  let lastErr: unknown = null;
  let sawQuota = false;

  for (const cand of cfg.candidates) {
    if (cfg.signal?.aborted) {
      throw cfg.signal.reason instanceof Error
        ? cfg.signal.reason
        : new Error('Cancelled by user');
    }

    const quotaKey = `quota:${cand.model}`;
    const notFoundKey = `notfound:${cand.apiVersion}:${cand.model}`;
    if (cfg.cooldowns.isCoolingDown(notFoundKey)) continue;
    if (cfg.cooldowns.isCoolingDown(quotaKey)) {
      sawQuota = true;
      continue;
    }

    const t0 = Date.now();
    try {
      const GEMINI_CALL_TIMEOUT_MS = 35_000;
      const callPromise = cand.client.models.generateContent({
        model: cand.model,
        contents: cfg.prompt,
        config: {
          systemInstruction: cfg.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: cfg.responseSchema,
          maxOutputTokens: 8192,
          temperature: 0.25,
        },
      });
      const resp = await new Promise<Awaited<typeof callPromise>>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new HttpStatusError(504, `GEMINI_504: Request timed out after ${GEMINI_CALL_TIMEOUT_MS}ms`));
        }, GEMINI_CALL_TIMEOUT_MS);
        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(
            cfg.signal?.reason instanceof Error ? cfg.signal.reason : new Error('Cancelled by user')
          );
        };
        if (cfg.signal) {
          if (cfg.signal.aborted) {
            onAbort();
            return;
          }
          cfg.signal.addEventListener('abort', onAbort, { once: true });
        }
        callPromise.then(
          (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cfg.signal?.removeEventListener('abort', onAbort);
            resolve(val);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cfg.signal?.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      });
      const rawText = String(resp?.text || '').trim();
      const parsed = extractJsonObjectSafe(rawText);
      return {
        data: parsed,
        modelUsed: cand.model,
        responseTimeMs: Date.now() - t0,
      };
    } catch (err) {
      lastErr = err;
      const classified = classifyApiError(err);

      // Fail fast on non-recoverable 400/401/403 or explicit cancellation
      if (classified.cancelled || classified.failFast) {
        throw err;
      }

      if (classified.code === 'RATE_LIMIT' || isQuotaRateLimitError(err)) {
        sawQuota = true;
        const retrySec =
          classified.retryAfterSeconds ?? extractRetryAfterSeconds(err) ?? 20;
        cfg.cooldowns.markCoolingDown(quotaKey, Math.min(60, retrySec));
        continue;
      }

      if (isModelNotFoundError(err)) {
        cfg.cooldowns.markCoolingDown(notFoundKey, 6 * 3600);
        continue;
      }

      // Let outer chunked translation engine handle adaptive bisection (413/JSON_TRUNCATED)
      // or exponential backoff retry (500/502/503/504/network)
      if (classified.shouldSplitChunk) {
        throw err;
      }
    }
  }

  if (sawQuota && !lastErr) {
    throw new HttpStatusError(
      429,
      '429 RESOURCE_EXHAUSTED: Gemini rate limit across active models',
      { retryAfterSeconds: 20 }
    );
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('No Gemini script model available');
}

export interface GroqAudioChunkCheckpoint {
  chunkIndex: number;
  offsetSec: number;
  text: string;
  segments: GroqSegmentTimestamp[];
  words: GroqWordTimestamp[];
}

export async function runDurableTranscribeJob(params: {
  jobId: string;
  sessionId: string;
  dir: string;
  sourcePath: string;
  sourceSig: string;
  isSampleSession: boolean;
  forceTranscribe: boolean;
  meta: { duration: number; hasAudio: boolean };
  groqKey: string | null;
  groqInvalidKeys: Set<string>;
  hasGeminiFallback: boolean;
  apiConcurrency: number;
  ffmpegThreads: number;
  jobStore: DurableJobStore;
  execFileAsync: (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;
  probeAudioDuration: (audioPath: string) => Promise<number>;
  transcribeWithGemini: (
    buf: Buffer,
    durSec: number
  ) => Promise<{ text: string; segments: GroqSegmentTimestamp[]; words: GroqWordTimestamp[] }>;
}): Promise<{
  transcript: string;
  segments: VideoTimelineSegment[];
  timelineSegments: VideoTimelineSegment[];
  durationSeconds: number;
}> {
  const {
    jobId,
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
    apiConcurrency,
    ffmpegThreads,
    jobStore,
    execFileAsync,
    probeAudioDuration,
    transcribeWithGemini,
  } = params;

  const signal = jobStore.markProcessing(jobId, {
    stage: 'audio_extract',
    step: 1,
    totalSteps: 4,
    percent: 5,
    stagePercent: 10,
    currentProvider: groqKey && !groqInvalidKeys.has(groqKey) ? 'groq' : 'gemini',
    labelMy: 'ဗီဒီယိုမှ အသံလမ်းကြောင်း ထုတ်ယူစစ်ဆေးနေသည်...',
  });

  if (!meta.hasAudio) {
    const timelineSegments = isSampleSession
      ? buildTimelineFromGroq(
          [
            { start: 0.8, end: 3.6, text: 'Detective waits alone on the dark rainy bridge.' },
            { start: 5.2, end: 8.2, text: 'Someone silently watches from the shadows.' },
            { start: 9.4, end: 11.4, text: 'The hidden truth flips the entire case.' },
          ],
          [],
          meta.duration,
          { maxSpeakingSegments: Math.max(240, Math.ceil(meta.duration * 0.6)) }
        )
      : buildTimelineFromGroq([], [], meta.duration);

    const speakingSegments = timelineSegments.filter((s) => s.kind === 'speaking');
    await fs.promises.writeFile(
      path.join(dir, 'timeline_groq.json'),
      JSON.stringify(timelineSegments),
      'utf8'
    );
    const payload = {
      transcript: speakingSegments.map((s) => s.text).join(' ') || '',
      segments: speakingSegments,
      timelineSegments,
      durationSeconds: meta.duration,
    };
    jobStore.complete(jobId, 'အသံစာသား ခွဲခြမ်းစိတ်ဖြာမှု ပြီးစီးပါပြီ', payload);
    return payload;
  }

  const audioExtractPath = path.join(dir, 'extracted_audio.mp3');
  const audioSigPath = path.join(dir, 'audio_src_sig.txt');
  const hasValidExtractedAudio =
    !forceTranscribe &&
    fs.existsSync(audioExtractPath) &&
    fs.existsSync(audioSigPath) &&
    fs.readFileSync(audioSigPath, 'utf8').trim() === sourceSig &&
    fs.statSync(audioExtractPath).size > 256;

  if (!hasValidExtractedAudio) {
    await execFileAsync('ffmpeg', [
      '-y',
      '-threads',
      String(ffmpegThreads),
      '-i',
      sourcePath,
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '24k',
      audioExtractPath,
    ]);
    await fs.promises.writeFile(audioSigPath, sourceSig, 'utf8');
  }

  if (signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
  }

  // Max chunk size 15 MB & 900s (15 min) guarantees BOTH Groq (25MB) AND Gemini fallback (18MB) succeed reliably
  const MAX_CHUNK_BYTES = 15 * 1024 * 1024;
  const MAX_CHUNK_DURATION_SEC = 900;
  const extractedStat = fs.statSync(audioExtractPath);

  const transcribeBufferWithRetries = async (
    buf: Buffer,
    filename: string,
    chunkDurSec: number,
    chunkLabel: string
  ): Promise<{ text: string; segments: GroqSegmentTimestamp[]; words: GroqWordTimestamp[] }> => {
    let lastErr: unknown = null;
    let totalRetries = 0;

    if (groqKey && !groqInvalidKeys.has(groqKey)) {
      // Fail over quickly to Gemini Audio ASR when available instead of burning 5-60s waiting on a degraded Groq endpoint
      const maxAttempts = hasGeminiFallback ? 2 : 4;
      const baseBackoffMs = hasGeminiFallback ? 350 : 700;
      const GROQ_ATTEMPT_TIMEOUT_MS = 22_000;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (signal.aborted) {
          throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
        }
        const t0 = Date.now();
        const attemptController = new AbortController();
        const onParentAbort = () => attemptController.abort(signal.reason);
        signal.addEventListener('abort', onParentAbort, { once: true });
        const attemptTimer = setTimeout(
          () => attemptController.abort(new HttpStatusError(504, `GROQ_504: Request timed out after ${GROQ_ATTEMPT_TIMEOUT_MS}ms`)),
          GROQ_ATTEMPT_TIMEOUT_MS
        );
        try {
          const formData = new FormData();
          formData.append('file', new Blob([new Uint8Array(buf)], { type: 'audio/mpeg' }), filename);
          formData.append('model', 'whisper-large-v3-turbo');
          formData.append('response_format', 'verbose_json');
          formData.append('timestamp_granularities[]', 'segment');
          formData.append('timestamp_granularities[]', 'word');

          const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey}` },
            body: formData,
            signal: attemptController.signal,
          });

          const latencyMs = Date.now() - t0;
          if (groqRes.ok) {
            const json = (await groqRes.json()) as {
              text?: string;
              segments?: GroqSegmentTimestamp[];
              words?: GroqWordTimestamp[];
            };
            jobStore.update(jobId, {
              currentProvider: 'groq',
              apiResponseTimeMs: latencyMs,
              retryCount: totalRetries,
            });
            return {
              text: String(json.text || '').trim(),
              segments: Array.isArray(json.segments) ? json.segments : [],
              words: Array.isArray(json.words) ? json.words : [],
            };
          }

          const errBody = await groqRes.text();
          const retryAfterHdr = Number(groqRes.headers.get('retry-after') || '0');
          const httpErr = new HttpStatusError(
            groqRes.status,
            `GROQ_${groqRes.status}: ${errBody.slice(0, 220)}`,
            {
              retryAfterSeconds: Number.isFinite(retryAfterHdr) && retryAfterHdr > 0 ? retryAfterHdr : undefined,
              responseBody: errBody.slice(0, 300),
            }
          );
          lastErr = httpErr;

          if (groqRes.status === 401 || groqRes.status === 403) {
            groqInvalidKeys.add(groqKey);
            break; // Immediately failover to Gemini fallback if configured, or error cleanly
          }
          if (groqRes.status === 400 || groqRes.status === 413) {
            break; // Non-retryable as-is
          }

          // Retryable: 408 / 429 / 500 / 502 / 503 / 504
          if (attempt < maxAttempts) {
            totalRetries += 1;
            const waitMs = hasGeminiFallback
              ? baseBackoffMs
              : Math.min(
                  15_000,
                  Math.max(
                    retryAfterHdr > 0 ? retryAfterHdr * 1000 : 0,
                    baseBackoffMs * Math.pow(2, attempt - 1)
                  )
                );
            jobStore.update(jobId, {
              retryCount: totalRetries,
              labelMy: `Groq ASR (${chunkLabel}) Rate Limit/Timeout — ${(waitMs / 1000).toFixed(1)}s စောင့်ပြီး ပြန်ကြိုးစားနေသည်...`,
            });
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
        } catch (netErr) {
          lastErr = netErr;
          if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : netErr;
          const isTimeoutErr =
            attemptController.signal.aborted && !signal.aborted;
          const classified = classifyApiError(isTimeoutErr ? new HttpStatusError(504, 'GROQ_504: timeout') : netErr);
          if (classified.cancelled) throw netErr;
          if (classified.recoverable && attempt < maxAttempts) {
            totalRetries += 1;
            const waitMs = baseBackoffMs * Math.pow(2, attempt - 1);
            jobStore.update(jobId, { retryCount: totalRetries });
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          break;
        } finally {
          clearTimeout(attemptTimer);
          signal.removeEventListener('abort', onParentAbort);
        }
      }
    }

    if (hasGeminiFallback && buf.byteLength <= 18 * 1024 * 1024) {
      try {
        const t0 = Date.now();
        jobStore.update(jobId, {
          currentProvider: 'gemini',
          labelMy: `Groq ASR အဆင်မပြေသဖြင့် Gemini Audio Fallback ဖြင့် (${chunkLabel}) စာသားထုတ်နေသည်...`,
        });
        const gemRes = await transcribeWithGemini(buf, chunkDurSec);
        jobStore.update(jobId, {
          currentProvider: 'gemini',
          apiResponseTimeMs: Date.now() - t0,
        });
        return gemRes;
      } catch (gemErr) {
        lastErr = gemErr;
      }
    }

    if (isSampleSession) {
      return { text: '', segments: [], words: [] };
    }
    throw lastErr instanceof Error ? lastErr : new HttpStatusError(502, 'GROQ_502');
  };

  let combinedText = '';
  let allSegments: GroqSegmentTimestamp[] = [];
  let allWords: GroqWordTimestamp[] = [];

  const needsChunking = extractedStat.size > MAX_CHUNK_BYTES || meta.duration > MAX_CHUNK_DURATION_SEC;

  if (!needsChunking) {
    jobStore.update(jobId, {
      stage: 'groq_asr',
      totalChunks: 1,
      completedChunks: 0,
      percent: 35,
      stagePercent: 30,
      labelMy: 'Groq Whisper ဖြင့် စကားပြောစာသားနှင့် Timestamp များ ထုတ်ယူနေသည်...',
    });
    const buf = await fs.promises.readFile(audioExtractPath);
    const singleData = await transcribeBufferWithRetries(buf, 'audio.mp3', meta.duration, '1/1');
    combinedText = singleData.text;
    allSegments = singleData.segments;
    allWords = singleData.words;
    jobStore.update(jobId, {
      completedChunks: 1,
      percent: 90,
      stagePercent: 90,
    });
  } else {
    // Check if audio chunks already exist from a resumable run; otherwise split cleanly
    let chunkFiles = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('audio_chunk_') && f.endsWith('.mp3'))
      .sort();

    if (forceTranscribe || chunkFiles.length === 0) {
      for (const f of chunkFiles) {
        fs.rmSync(path.join(dir, f), { force: true });
      }
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        audioExtractPath,
        '-f',
        'segment',
        '-segment_time',
        String(MAX_CHUNK_DURATION_SEC),
        '-c',
        'copy',
        path.join(dir, 'audio_chunk_%03d.mp3'),
      ]);
      chunkFiles = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith('audio_chunk_') && f.endsWith('.mp3'))
        .sort();
    }

    const chunkDurations = await runWithConcurrency(
      chunkFiles,
      async (chunkFile) => probeAudioDuration(path.join(dir, chunkFile)),
      { concurrency: Math.min(4, Math.max(1, chunkFiles.length)), signal }
    );

    const offsets: number[] = [];
    let runningOffset = 0;
    for (const d of chunkDurations) {
      offsets.push(runningOffset);
      runningOffset += d;
    }

    const existingCkpt = forceTranscribe
      ? null
      : jobStore.loadCheckpoint<GroqAudioChunkCheckpoint>(sessionId, jobId);
    const savedAudioChunks = existingCkpt?.completedChunks || {};
    let completedAudioChunks = 0;

    jobStore.update(jobId, {
      stage: 'audio_chunking',
      totalChunks: chunkFiles.length,
      completedChunks: Object.keys(savedAudioChunks).length,
      percent: 15,
      labelMy: `ဗီဒီယိုရှည် အသံဖိုင်ကို အပိုင်း (${chunkFiles.length}) ပိုင်းခွဲ၍ Groq ASR ဖြင့် စစ်ဆေးနေသည်...`,
    });

    const chunkResults = await runWithConcurrency(
      chunkFiles,
      async (chunkFile, idx) => {
        const ckptKey = `audio_${String(idx).padStart(4, '0')}`;
        const cachedChunk = savedAudioChunks[ckptKey];
        if (cachedChunk && typeof cachedChunk.text === 'string') {
          completedAudioChunks += 1;
          return cachedChunk;
        }

        const chunkPath = path.join(dir, chunkFile);
        const chunkBuf = await fs.promises.readFile(chunkPath);
        const data = await transcribeBufferWithRetries(
          chunkBuf,
          chunkFile,
          chunkDurations[idx],
          `${idx + 1}/${chunkFiles.length}`
        );

        const record: GroqAudioChunkCheckpoint = {
          chunkIndex: idx,
          offsetSec: offsets[idx],
          text: data.text,
          segments: data.segments,
          words: data.words,
        };
        jobStore.appendChunkCheckpoint(sessionId, jobId, ckptKey, record);
        completedAudioChunks += 1;

        const pct = Math.min(92, 15 + Math.round((completedAudioChunks / chunkFiles.length) * 75));
        jobStore.update(jobId, {
          stage: 'groq_asr',
          completedChunks: completedAudioChunks,
          totalChunks: chunkFiles.length,
          percent: pct,
          stagePercent: Math.round((completedAudioChunks / chunkFiles.length) * 100),
          labelMy: `Groq ASR အသံအပိုင်း (${completedAudioChunks}/${chunkFiles.length}) ပြီးစီးပါပြီ...`,
        });

        return record;
      },
      { concurrency: apiConcurrency, signal }
    );

    // Clean up temporary audio chunk mp3s ONLY after all chunks succeeded!
    for (const chunkFile of chunkFiles) {
      fs.rmSync(path.join(dir, chunkFile), { force: true });
    }

    const sortedResults = [...chunkResults].sort((a, b) => a.chunkIndex - b.chunkIndex);
    const textParts: string[] = [];
    for (const r of sortedResults) {
      if (r.text) textParts.push(r.text.trim());
      for (const s of r.segments || []) {
        allSegments.push({ ...s, start: s.start + r.offsetSec, end: s.end + r.offsetSec });
      }
      for (const w of r.words || []) {
        allWords.push({ ...w, start: w.start + r.offsetSec, end: w.end + r.offsetSec });
      }
    }
    combinedText = textParts.join(' ').trim();
  }

  // Root-Cause-2 Fix: scale maxSpeakingSegments with duration so 1h-2h movies NEVER squash 100+ mins into segment #120
  const dynamicMaxSpeaking = Math.max(240, Math.ceil(meta.duration * 0.65));
  let timelineSegments = buildTimelineFromGroq(allSegments, allWords, meta.duration, {
    maxSpeakingSegments: dynamicMaxSpeaking,
  });

  const detectedSpeechDur = timelineSegments
    .filter((s) => s.kind === 'speaking')
    .reduce((acc, s) => acc + s.duration, 0);

  if (isSampleSession && detectedSpeechDur < 1.5) {
    const dur = Math.max(4, meta.duration);
    timelineSegments = buildTimelineFromGroq(
      [
        { start: Math.min(0.8, dur * 0.08), end: Math.min(3.6, dur * 0.31), text: 'Detective waits alone on the dark rainy bridge.' },
        { start: Math.min(5.2, dur * 0.43), end: Math.min(8.2, dur * 0.68), text: 'Someone silently watches from the shadows.' },
        { start: Math.min(9.4, dur * 0.78), end: Math.min(11.4, dur * 0.94), text: 'The hidden truth flips the entire case.' },
      ],
      [],
      dur
    );
  }

  const speakingSegments = timelineSegments.filter((s) => s.kind === 'speaking');
  await fs.promises.writeFile(
    path.join(dir, 'timeline_groq.json'),
    JSON.stringify(timelineSegments),
    'utf8'
  );

  const payload = {
    transcript: combinedText || speakingSegments.map((s) => s.text).join(' '),
    segments: speakingSegments,
    timelineSegments,
    durationSeconds: meta.duration,
  };
  jobStore.complete(jobId, 'အသံနှင့် Timestamp ခွဲထုတ်မှု ပြီးစီးပါပြီ', payload);
  return payload;
}

export interface DurableScriptPipelineParams {
  jobId: string;
  sessionId: string;
  dir: string;
  body: Record<string, unknown>;
  candidates: GeminiCallerCandidate[];
  cooldowns: ModelCooldownTracker;
  apiConcurrency: number;
  jobStore: DurableJobStore;
  persistSubtitleFiles: (dir: string, captions: CaptionSegment[], w: number, h: number) => void;
  signSubtitleUrls: (sessionId: string) => Record<string, string>;
}

export async function runDurableScriptTranslationJob(
  params: DurableScriptPipelineParams
): Promise<{ status: number; body: Record<string, unknown>; cacheable?: boolean }> {
  const {
    jobId,
    sessionId,
    dir,
    body,
    candidates,
    cooldowns,
    apiConcurrency,
    jobStore,
    persistSubtitleFiles,
    signSubtitleUrls,
  } = params;

  const signal = jobStore.markProcessing(jobId, {
    stage: 'chunk_partition',
    step: 2,
    totalSteps: 4,
    percent: 8,
    currentProvider: 'gemini',
    labelMy: 'ဇာတ်ညွှန်းနှင့် စကားပြောအပိုင်းများကို Chunk ခွဲ၍ ပြင်ဆင်နေသည်...',
  });

  const transcript = String(body?.transcript || '').trim();
  const tool = (body?.tool || 'recap') as StudioTool;
  const voiceStyle = normalizeMyanmarVoiceId(body?.voiceStyle);
  const voiceMeta = getGeminiFreeVoice(voiceStyle);
  const rawSpeedInput = body?.voiceSpeed ?? body?.speed ?? 1.0;
  const voiceSpeed: VoiceSpeed = parseVoiceSpeedInput(rawSpeedInput);
  const durationSeconds = Math.max(1, Number(body?.durationSeconds || 12));
  const videoWidth = Math.max(160, Number(body?.videoWidth || 1280));
  const videoHeight = Math.max(160, Number(body?.videoHeight || 720));
  const incomingTimeline = Array.isArray(body?.timelineSegments)
    ? (body.timelineSegments as VideoTimelineSegment[])
    : null;
  const rawSegments = Array.isArray(body?.segments)
    ? (body.segments as Array<{ start: number; end: number; text: string }>)
    : [{ start: 0, end: durationSeconds, text: transcript }];

  const baseTimeline: VideoTimelineSegment[] =
    incomingTimeline && incomingTimeline.length > 0
      ? incomingTimeline
      : buildTimelineFromGroq(rawSegments, [], durationSeconds, {
          maxSpeakingSegments: Math.max(240, Math.ceil(durationSeconds * 0.65)),
        });

  const speakingSegments = baseTimeline.filter(
    (s) => s.kind === 'speaking' && String(s.text || '').trim().length > 0
  );

  const loadOptionalSessionContext = () => {
    let timestampedSegments: TimestampedTranscriptItem[] = Array.isArray(body?.segments)
      ? (body.segments as Array<{ start: number; end: number; text: string }>)
          .filter((s) => String(s?.text || '').trim().length > 0)
          .map((s) => ({
            start: Math.max(0, Number(s.start || 0)),
            end: Math.min(durationSeconds, Math.max(0, Number(s.end || durationSeconds))),
            text: String(s.text || '').trim(),
          }))
      : [];
    let resolvedTranscript = transcript;

    if (dir && !hasSubstantiveTranscript(resolvedTranscript, timestampedSegments)) {
      try {
        const cachedTimelinePath = path.join(dir, 'timeline_groq.json');
        if (fs.existsSync(cachedTimelinePath)) {
          const cachedTl = JSON.parse(fs.readFileSync(cachedTimelinePath, 'utf8')) as VideoTimelineSegment[];
          const cachedSpeaking = cachedTl
            .filter((s) => s.kind === 'speaking' && String(s.text || '').trim().length > 0)
            .map((s) => ({
              start: Math.max(0, Number(s.start || 0)),
              end: Math.min(durationSeconds, Math.max(0, Number(s.end || durationSeconds))),
              text: String(s.text).trim(),
            }));
          if (cachedSpeaking.length > 0) {
            timestampedSegments = cachedSpeaking;
            if (!resolvedTranscript) {
              resolvedTranscript = cachedSpeaking.map((s) => s.text).join(' ').trim();
            }
          }
        }
      } catch {
        // ignore optional cache read error
      }
    }

    let scenes: SceneSummary[] = Array.isArray(body?.scenes)
      ? (body.scenes as SceneSummary[])
      : [];
    let storyAnalysisMy = String(body?.storyAnalysisMy || '').trim();
    let existingRegistry: CharacterRegistryEntry[] = Array.isArray(body?.characterRegistry)
      ? (body.characterRegistry as CharacterRegistryEntry[])
      : [];

    if (dir && (scenes.length === 0 || !storyAnalysisMy || existingRegistry.length === 0)) {
      try {
        const statePath = path.join(dir, 'scene_analysis_state.json');
        if (fs.existsSync(statePath)) {
          const savedState = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<SceneAnalysisCheckpoint>;
          if (scenes.length === 0 && Array.isArray(savedState.completedScenes)) {
            scenes = savedState.completedScenes;
          }
          if (!storyAnalysisMy && typeof savedState.storyAnalysisMy === 'string') {
            storyAnalysisMy = savedState.storyAnalysisMy;
          }
          if (existingRegistry.length === 0 && Array.isArray(savedState.characterRegistry)) {
            existingRegistry = savedState.characterRegistry;
          }
        }
      } catch {
        // ignore optional state error
      }
    }

    if (scenes.length > 0) {
      scenes = assignChronologicalSceneWindows(scenes, durationSeconds, timestampedSegments);
    }

    return { timestampedSegments, resolvedTranscript, scenes, storyAnalysisMy, existingRegistry };
  };

  const checkpoint = jobStore.loadCheckpoint<TranslatedSegmentItem[]>(sessionId, jobId);
  const initialCompletedChunks = checkpoint?.completedChunks || {};

  const standardSegmentsSchema = {
    type: Type.OBJECT,
    properties: {
      thumbnailTitleMy: { type: Type.STRING },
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
  };

  const hybridSegmentsSchema = {
    type: Type.OBJECT,
    properties: {
      thumbnailTitleMy: { type: Type.STRING },
      segments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            role: { type: Type.STRING },
            characterName: { type: Type.STRING },
            characterGender: { type: Type.STRING },
            myanmarText: { type: Type.STRING },
            emoji: { type: Type.STRING },
          },
          required: ['id', 'role', 'characterName', 'characterGender', 'myanmarText', 'emoji'],
        },
      },
    },
    required: ['segments'],
  };

  const windowTranscriptSlice = (
    allLines: TimestampedTranscriptItem[],
    startSec: number,
    endSec: number,
    padSec = 15
  ): string => {
    if (allLines.length === 0) return '';
    const winStart = Math.max(0, startSec - padSec);
    const winEnd = endSec + padSec;
    const subset = allLines.filter((s) => s.end >= winStart && s.start <= winEnd);
    const target = subset.length > 0 ? subset : allLines.slice(0, 12);
    return formatTimestampedTranscriptContext(target, durationSeconds, 45);
  };

  // ==================== TOOL 4: HYBRID PRO (CHUNKED) ====================
  if (tool === 'hybrid_pro') {
    const mixMode: HybridMixMode = normalizeHybridMixMode(body?.hybridMixMode);
    const defaultGender: VoiceGender = String(body?.defaultGender || '').toLowerCase() === 'male' ? 'male' : 'female';
    const multiVoiceCastEnabled = body?.multiVoiceCastEnabled !== false;

    const ctxData = loadOptionalSessionContext();
    const characterRegistry = buildCharacterRegistry({
      transcript: ctxData.resolvedTranscript,
      timestampedSegments: ctxData.timestampedSegments,
      scenes: ctxData.scenes,
      storyAnalysisMy: ctxData.storyAnalysisMy,
      videoTitle: String(body?.videoTitle || '').trim(),
      existingRegistry: ctxData.existingRegistry,
    });

    const initialBeats = buildHybridProTimelineBeats({
      transcriptSegments: ctxData.timestampedSegments.map((s, idx) => ({
        id: `hp_t_${idx + 1}`,
        start: s.start,
        end: s.end,
        text: s.text,
      })),
      timelineSegments: speakingSegments,
      scenes: ctxData.scenes,
      characterRegistry,
      durationSeconds,
      voiceSpeed,
      mixMode,
      defaultGender,
      maxBeats: computeLongVideoRecapMaxBeats(durationSeconds),
    });

    const numericSpeed = getVoiceSpeedFactor(voiceSpeed);
    const speedNote =
      voiceSpeed === 'slow' || numericSpeed < 0.95
        ? 'USER SELECTED SLOW VOICE SPEED: Write vivid, unhurried cinematic storytelling and natural dialogue fitting each beat window.'
        : numericSpeed >= 1.15
          ? `USER SELECTED ${numericSpeed.toFixed(1)}X VOICE SPEED: Write crisp, direct, punchy Burmese narration and in-character dialogue lines around TARGET_WORDS.`
          : 'Write engaging, balanced-pace Burmese Movie Recap narration + expressive in-character dialogue lines fitting each beat window.';

    const chunkInputs: ChunkableSegmentInput[] = initialBeats.map((b, idx) => ({
      id: b.id,
      start: b.start,
      end: b.end,
      maxWords: Math.max(4, Math.round(b.duration * 2.5)),
      text: b.originalText || b.sceneDescriptionMy || b.onScreenText || `Beat ${idx + 1}`,
      meta: { beatIndex: idx },
    }));

    const isShortClip = initialBeats.length <= 16 && ctxData.resolvedTranscript.length <= 4000;
    const singlePromptBundle = isShortClip
      ? buildHybridProScriptPrompt({
          beats: initialBeats,
          durationSeconds,
          mixMode,
          voiceStyleName: voiceMeta.nameMy,
          voiceStyleDesc: voiceMeta.descMy,
          speedNote,
          transcript: ctxData.resolvedTranscript,
          scenes: ctxData.scenes,
          storyAnalysisMy: ctxData.storyAnalysisMy,
          characterRegistry,
        })
      : null;

    jobStore.update(jobId, {
      stage: 'chunk_translating',
      totalSegments: chunkInputs.length,
      completedSegments: 0,
      remainingSegments: chunkInputs.length,
      labelMy: `Hybrid Pro ဇာတ်ညွှန်း (${chunkInputs.length} အပိုင်း) ကို Chunk စနစ်ဖြင့် ဘာသာပြန်နေသည်...`,
    });

    const execRes = await executeChunkedTranslation({
      items: chunkInputs,
      partitionOptions: {
        maxSegmentsPerChunk: isShortClip ? 24 : 14,
        maxInputTokens: 2800,
        maxCharsPerChunk: 6200,
        maxEstimatedOutputTokens: 3600,
      },
      concurrency: apiConcurrency,
      characterNames: characterRegistry.map((c) => c.verifiedOriginalName || c.burmeseName).filter(Boolean),
      signal,
      initialCompletedChunks,
      translateChunk: async (chunk, context) => {
        if (singlePromptBundle && chunk.chunkIndex === 0 && chunk.items.length === initialBeats.length) {
          const callRes = await invokeGeminiJsonSingleCall({
            candidates,
            cooldowns,
            systemInstruction: singlePromptBundle.systemInstruction,
            prompt: singlePromptBundle.prompt,
            responseSchema: hybridSegmentsSchema,
            signal,
          });
          return {
            segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as ChunkableSegmentInput[] as never,
            thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
            provider: 'gemini',
            responseTimeMs: callRes.responseTimeMs,
          };
        }

        const beatById = new Map(initialBeats.map((b) => [b.id, b]));
        const chunkBeats = chunk.items.map((it) => beatById.get(it.id)!).filter(Boolean);
        const windowTranscript = windowTranscriptSlice(ctxData.timestampedSegments, chunk.startSec, chunk.endSec);
        const prevBlock =
          context.previousTranslations.length > 0
            ? `Previous continuity lines (keep character names & story tone consistent):\n${context.previousTranslations
                .map((p) => `- ${p.id}: "${p.myanmarText}"`)
                .join('\n')}`
            : '';

        const chunkPromptBundle = buildHybridProScriptPrompt({
          beats: chunkBeats,
          durationSeconds,
          mixMode,
          voiceStyleName: voiceMeta.nameMy,
          voiceStyleDesc: voiceMeta.descMy,
          speedNote: `${speedNote}\n${prevBlock}`.trim(),
          transcript: windowTranscript,
          scenes: ctxData.scenes.filter((sc) => sc.timestamp >= chunk.startSec - 20 && sc.timestamp <= chunk.endSec + 20),
          storyAnalysisMy: ctxData.storyAnalysisMy,
          characterRegistry,
        });

        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: chunkPromptBundle.systemInstruction,
          prompt: chunkPromptBundle.prompt,
          responseSchema: hybridSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      repairMissing: async (missingItems) => {
        const repairPrompt = `Translate/write ONLY these missing Hybrid Pro segments preserving exact ids:\n${missingItems
          .map((m) => `- id="${m.id}" [${m.start.toFixed(1)}s->${m.end.toFixed(1)}s]: "${m.text}"`)
          .join('\n')}\nReturn JSON { "segments": [{ "id", "role", "characterName", "characterGender", "myanmarText", "emoji" }] }.`;
        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: 'Complete ONLY the missing Burmese Hybrid Pro dialogue/narration lines accurately.',
          prompt: repairPrompt,
          responseSchema: hybridSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      onChunkCompleted: ({ chunkId, chunkItems, completedChunks, totalChunks, completedSegments, totalSegments, responseTimeMs }) => {
        jobStore.appendChunkCheckpoint(sessionId, jobId, chunkId, chunkItems);
        const pct = Math.min(92, 10 + Math.round((completedSegments / Math.max(1, totalSegments)) * 82));
        jobStore.update(jobId, {
          completedChunks,
          totalChunks,
          completedSegments,
          remainingSegments: Math.max(0, totalSegments - completedSegments),
          translationPercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          percent: pct,
          stagePercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          currentProvider: 'gemini',
          apiResponseTimeMs: responseTimeMs ?? null,
          labelMy: `Hybrid Pro ဘာသာပြန် (${completedSegments}/${totalSegments} အပိုင်း · Chunk ${completedChunks}/${totalChunks}) ပြီးစီး...`,
        });
      },
      onRetry: ({ chunkId, attempt, delayMs, classified }) => {
        const snap = jobStore.get(jobId);
        jobStore.update(jobId, {
          retryCount: (snap?.retryCount || 0) + 1,
          labelMy: `Chunk ${chunkId} ပြန်လည်ကြိုးစားနေသည် (Attempt ${attempt}, ${(delayMs / 1000).toFixed(1)}s): ${classified.messageMy}`,
        });
      },
    });

    const mergedById = new Map(execRes.mergedSegments.map((s) => [s.id, s]));
    const finalBeats: HybridProBeat[] = initialBeats.map((beat) => {
      const gen = mergedById.get(beat.id);
      const genRole: HybridProBeatRole =
        gen?.role === 'dialogue' ? 'dialogue' : gen?.role === 'narration' ? 'narration' : beat.role;
      const genGender: VoiceGender =
        gen?.characterGender === 'male' ? 'male' : gen?.characterGender === 'female' ? 'female' : beat.characterGender;
      const cleanName = String(gen?.characterName || beat.characterName || '').trim();
      const normalizedText = normalizeBurmeseText(
        String(gen?.myanmarText || beat.originalText || beat.sceneDescriptionMy || 'ဇာတ်လမ်းအဆက်ကို ကြည့်လိုက်ရအောင်။').trim()
      );
      return {
        ...beat,
        role: genRole,
        characterName: genRole === 'dialogue' ? cleanName || beat.characterName || '' : '',
        characterGender: genGender,
        myanmarText: normalizedText,
        emoji: String(gen?.emoji || (genRole === 'dialogue' ? '💬' : '🎬')).trim() || (genRole === 'dialogue' ? '💬' : '🎬'),
        ttsStatus: 'pending',
      };
    });

    const rawHybridCaptions: CaptionSegment[] = buildOriginalAudioCaptions(
      finalBeats.map((b) => ({
        id: `cap_${b.id}`,
        start: b.start,
        end: b.end,
        text: b.myanmarText,
        emoji: b.emoji || (b.role === 'dialogue' ? '💬' : '🎬'),
        ...(b.role === 'dialogue' && b.characterName ? { originalText: b.characterName } : {}),
      }))
    );
    const hybridCaptions = splitLongCaptionsToMaxTwoLines(rawHybridCaptions, { videoWidth, videoHeight });

    if (dir) {
      try {
        fs.writeFileSync(
          path.join(dir, 'hybrid_pro_state.json'),
          JSON.stringify({
            beats: finalBeats,
            scenes: ctxData.scenes,
            characterRegistry,
            timestampedSegments: ctxData.timestampedSegments,
            storyAnalysisMy: ctxData.storyAnalysisMy,
            mixMode,
            multiVoiceCastEnabled,
            defaultGender,
            durationSeconds,
            updatedAt: Date.now(),
          }),
          'utf8'
        );
      } catch {
        // ignore optional write error
      }
      persistSubtitleFiles(dir, hybridCaptions, videoWidth, videoHeight);
    }

    const bodyOut: Record<string, unknown> = {
      scriptMy: normalizeBurmeseText(
        finalBeats.map((b) => b.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' ')
      ),
      thumbnailTitleMy: truncateThumbnailTitle(
        normalizeBurmeseText(String(execRes.thumbnailTitleMy || 'အံ့ဩစရာဇာတ်လမ်း')) || 'အံ့ဩစရာဇာတ်လမ်း'
      ),
      captions: hybridCaptions,
      hybridBeats: finalBeats,
      characterRegistry,
      scenes: ctxData.scenes,
      storyAnalysisMy: ctxData.storyAnalysisMy,
      hybridMixMode: mixMode,
      multiVoiceCastEnabled,
      timelineSegments: [],
      ...(sessionId ? signSubtitleUrls(sessionId) : {}),
    };
    jobStore.complete(jobId, 'Hybrid Pro ဇာတ်ညွှန်း ဘာသာပြန် ပြီးစီးပါပြီ', bodyOut);
    return { status: 200, cacheable: true, body: bodyOut };
  }

  // ==================== TOOL 1: MOVIE RECAP (CHUNKED) ====================
  if (tool === 'recap') {
    const ctxData = loadOptionalSessionContext();
    const beatsInputSegments =
      ctxData.timestampedSegments.length > 0
        ? ctxData.timestampedSegments
        : ctxData.resolvedTranscript
          ? [{ start: 0, end: durationSeconds, text: ctxData.resolvedTranscript }]
          : rawSegments;

    const beats = buildFullRecapBeats(beatsInputSegments, durationSeconds, voiceSpeed, {
      scenes: ctxData.scenes,
      maxBeats: computeLongVideoRecapMaxBeats(durationSeconds),
    });

    const explicitCharInputs = [
      ...(Array.isArray(body?.characters) ? (body.characters as string[]) : []),
      ...beats.flatMap((b) => (Array.isArray(b.characters) ? b.characters : [])),
    ];

    const verifiedCharacters = extractVerifiedCharacterClues({
      transcript: ctxData.resolvedTranscript,
      timestampedSegments: ctxData.timestampedSegments,
      scenes: ctxData.scenes,
      storyAnalysisMy: ctxData.storyAnalysisMy,
      videoTitle: String(body?.videoTitle || '').trim(),
      explicitCharacters: explicitCharInputs,
    });

    const characterRegistry = buildCharacterRegistry({
      transcript: ctxData.resolvedTranscript,
      timestampedSegments: ctxData.timestampedSegments,
      scenes: ctxData.scenes,
      storyAnalysisMy: ctxData.storyAnalysisMy,
      videoTitle: String(body?.videoTitle || '').trim(),
      existingRegistry: ctxData.existingRegistry,
      explicitCharacters: explicitCharInputs,
    });

    const numericRecapSpeed = getVoiceSpeedFactor(voiceSpeed);
    const recapSpeedNote =
      voiceSpeed === 'slow' || numericRecapSpeed < 0.95
        ? 'USER SELECTED SLOW VOICE SPEED: Write vivid, atmospheric, unhurried storytelling + natural character dialogue lines around TARGET_WORDS per beat.'
        : numericRecapSpeed >= 1.15
          ? `USER SELECTED ${numericRecapSpeed.toFixed(1)}X VOICE SPEED: Write clean, direct, punchy storytelling + natural character dialogue sentences around TARGET_WORDS per beat.`
          : 'Write engaging, natural-paced Myanmar movie recap narration blending storytelling and meaningful character dialogue around TARGET_WORDS per beat.';

    const chunkInputs: ChunkableSegmentInput[] = beats.map((b) => ({
      id: b.id,
      start: b.start,
      end: b.end,
      maxWords: b.maxMyanmarWords,
      text: b.contextText,
    }));

    const isShortSinglePass = beats.length <= 16 && ctxData.resolvedTranscript.length <= 4500;
    const formatBeatsText = (subset: typeof beats) =>
      subset
        .map((b) => {
          const stageLabel = b.storyStage ? `STAGE=${RECAP_STORY_STAGE_LABELS[b.storyStage].en}, ` : '';
          const charLabel =
            Array.isArray(b.characters) && b.characters.length > 0
              ? `, CHARACTERS=[${b.characters.join(', ')}]`
              : '';
          const onScreenNote = b.onScreenText ? ` | ON_SCREEN_TEXT: "${b.onScreenText}"` : '';
          const sceneNote = b.sceneDescriptionMy ? ` | SCENE: ${b.sceneDescriptionMy}` : '';
          return `- Beat id="${b.id}" (${b.sceneId || 'scene'}) [${b.start.toFixed(2)}s -> ${b.end.toFixed(2)}s, ${stageLabel}TARGET_WORDS=${b.maxMyanmarWords}${charLabel}]: "${b.contextText}"${onScreenNote}${sceneNote}`;
        })
        .join('\n');

    const beatById = new Map(beats.map((b) => [b.id, b]));
    const fullRecapBundle = isShortSinglePass
      ? buildRecapMixedNarrationPrompt({
          durationSeconds,
          transcript: ctxData.resolvedTranscript,
          timestampedSegments: ctxData.timestampedSegments,
          voiceStyleName: voiceMeta.nameMy,
          voiceStyleTag: voiceMeta.tagMy,
          voiceStyleDesc: voiceMeta.descMy,
          speedNote: recapSpeedNote,
          beatListText: formatBeatsText(beats),
          beatCount: beats.length,
          scenes: ctxData.scenes,
          storyAnalysisMy: ctxData.storyAnalysisMy,
          verifiedCharacters,
          characterRegistry,
        })
      : null;

    jobStore.update(jobId, {
      stage: 'chunk_translating',
      totalSegments: chunkInputs.length,
      completedSegments: 0,
      remainingSegments: chunkInputs.length,
      labelMy: `Movie Recap ဇာတ်ညွှန်း (${chunkInputs.length} အပိုင်း) ကို Chunk စနစ်ဖြင့် ရေးသားနေသည်...`,
    });

    const execRes = await executeChunkedTranslation({
      items: chunkInputs,
      partitionOptions: {
        maxSegmentsPerChunk: isShortSinglePass ? 24 : 14,
        maxInputTokens: 2800,
        maxCharsPerChunk: 6200,
        maxEstimatedOutputTokens: 3600,
      },
      concurrency: apiConcurrency,
      characterNames: characterRegistry.map((c) => c.verifiedOriginalName || c.burmeseName).filter(Boolean),
      signal,
      initialCompletedChunks,
      translateChunk: async (chunk, context) => {
        if (fullRecapBundle && chunk.chunkIndex === 0 && chunk.items.length === beats.length) {
          const callRes = await invokeGeminiJsonSingleCall({
            candidates,
            cooldowns,
            systemInstruction: fullRecapBundle.systemInstruction,
            prompt: fullRecapBundle.prompt,
            responseSchema: standardSegmentsSchema,
            signal,
          });
          return {
            segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
            thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
            provider: 'gemini',
            responseTimeMs: callRes.responseTimeMs,
          };
        }

        const chunkBeats = chunk.items.map((it) => beatById.get(it.id)!).filter(Boolean);
        const winSegments = ctxData.timestampedSegments.filter(
          (s) => s.end >= chunk.startSec - 15 && s.start <= chunk.endSec + 15
        );
        const winTranscript = winSegments.map((s) => s.text).join(' ').trim();
        const prevBlock =
          context.previousTranslations.length > 0
            ? `\nPrevious narration lines (maintain continuity & character names):\n${context.previousTranslations
                .map((p) => `- ${p.id}: "${p.myanmarText}"`)
                .join('\n')}`
            : '';

        const chunkBundle = buildRecapMixedNarrationPrompt({
          durationSeconds,
          transcript: winTranscript || chunk.items.map((it) => it.text).join(' '),
          timestampedSegments: winSegments,
          voiceStyleName: voiceMeta.nameMy,
          voiceStyleTag: voiceMeta.tagMy,
          voiceStyleDesc: voiceMeta.descMy,
          speedNote: `${recapSpeedNote}${prevBlock}`,
          beatListText: formatBeatsText(chunkBeats),
          beatCount: chunkBeats.length,
          scenes: ctxData.scenes.filter((sc) => sc.timestamp >= chunk.startSec - 20 && sc.timestamp <= chunk.endSec + 20),
          storyAnalysisMy: ctxData.storyAnalysisMy,
          verifiedCharacters,
          characterRegistry,
        });

        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: chunkBundle.systemInstruction,
          prompt: chunkBundle.prompt,
          responseSchema: standardSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      repairMissing: async (missingItems) => {
        const repairPrompt = `Write natural Myanmar Movie Recap segments ONLY for these missing beat IDs:\n${missingItems
          .map((m) => `- id="${m.id}" [${m.start.toFixed(1)}s->${m.end.toFixed(1)}s, TARGET_WORDS=${m.maxWords || 15}]: "${m.text}"`)
          .join('\n')}\nReturn JSON { "segments": [{ "id", "myanmarText", "emoji" }] }.`;
        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: 'Complete ONLY missing Myanmar Movie Recap beats faithfully.',
          prompt: repairPrompt,
          responseSchema: standardSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      onChunkCompleted: ({ chunkId, chunkItems, completedChunks, totalChunks, completedSegments, totalSegments, responseTimeMs }) => {
        jobStore.appendChunkCheckpoint(sessionId, jobId, chunkId, chunkItems);
        const pct = Math.min(84, 10 + Math.round((completedSegments / Math.max(1, totalSegments)) * 74));
        jobStore.update(jobId, {
          completedChunks,
          totalChunks,
          completedSegments,
          remainingSegments: Math.max(0, totalSegments - completedSegments),
          translationPercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          percent: pct,
          stagePercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          currentProvider: 'gemini',
          apiResponseTimeMs: responseTimeMs ?? null,
          labelMy: `Movie Recap (${completedSegments}/${totalSegments} Beats · Chunk ${completedChunks}/${totalChunks}) ပြီးစီး...`,
        });
      },
      onRetry: ({ chunkId, attempt, delayMs, classified }) => {
        const snap = jobStore.get(jobId);
        jobStore.update(jobId, {
          retryCount: (snap?.retryCount || 0) + 1,
          labelMy: `Chunk ${chunkId} ပြန်လည်ကြိုးစားနေသည် (Attempt ${attempt}, ${(delayMs / 1000).toFixed(1)}s): ${classified.messageMy}`,
        });
      },
    });

    const initialValidation = validateAndRefineRecapSegments({
      beats,
      rawSegments: execRes.mergedSegments.map((s) => ({
        id: s.id,
        myanmarText: s.myanmarText,
        emoji: s.emoji,
      })),
      videoDurationSeconds: durationSeconds,
      voiceSpeed,
    });

    let finalRecapSegments = initialValidation.segments;

    // Auto-expansion pass (in bounded batches for long videos)
    const expansionCheck = selectRecapBeatsForAutoExpansion({
      beats,
      segments: finalRecapSegments,
      videoDurationSeconds: durationSeconds,
      voiceSpeed,
      timestampedSegments: ctxData.timestampedSegments,
      scenes: ctxData.scenes,
      transcript: ctxData.resolvedTranscript,
      storyAnalysisMy: ctxData.storyAnalysisMy,
    });

    if (expansionCheck.shouldExpand && expansionCheck.candidates.length > 0 && !signal.aborted) {
      try {
        jobStore.update(jobId, {
          stage: 'validating',
          status: 'validating',
          percent: 88,
          labelMy: 'Recap စကားလုံးကြာချိန်နှင့် Character အမည်များ ကိုက်ညီမှု စစ်ဆေးညှိနှိုင်းနေသည်...',
        });
        const expandCandidates = expansionCheck.candidates.slice(0, 14);
        const expandBundle = buildRecapAutoExpansionPrompt({
          durationSeconds,
          targetDurationSeconds: expansionCheck.estimate.targetDurationSeconds,
          currentEstimatedSeconds: expansionCheck.estimate.estimatedDurationSeconds,
          candidates: expandCandidates,
          storyAnalysisMy: ctxData.storyAnalysisMy,
          verifiedCharacters,
          characterRegistry,
        });
        const expCall = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: expandBundle.systemInstruction,
          prompt: expandBundle.prompt,
          responseSchema: standardSegmentsSchema,
          signal,
        });
        const expSegments = Array.isArray(expCall.data.segments)
          ? (expCall.data.segments as Array<{ id?: string; myanmarText?: string; emoji?: string }>)
          : [];
        const expandedById = new Map(
          expSegments
            .filter((s) => s?.id && String(s.myanmarText || '').trim().length > 0)
            .map((s) => [String(s.id), s])
        );
        if (expandedById.size > 0) {
          const candidateMerged = finalRecapSegments.map((seg) => {
            const exp = expandedById.get(seg.id);
            if (!exp || !String(exp.myanmarText || '').trim()) return seg;
            return {
              id: seg.id,
              myanmarText: String(exp.myanmarText).trim(),
              emoji: String(exp.emoji || seg.emoji || '🎬').trim() || '🎬',
            };
          });
          const postExp = validateAndRefineRecapSegments({
            beats,
            rawSegments: candidateMerged,
            videoDurationSeconds: durationSeconds,
            voiceSpeed,
          });
          if (
            postExp.estimatedDurationSeconds >= initialValidation.estimatedDurationSeconds &&
            postExp.coverageRatio <= 1.25
          ) {
            finalRecapSegments = postExp.segments;
          }
        }
      } catch {
        // Keep validated initial segments if optional expansion fails
      }
    }

    // Character consistency pass (only on <= 28 beats to keep prompt bounded)
    const consistencyAudit = auditRecapCharacterConsistency(
      finalRecapSegments,
      verifiedCharacters,
      characterRegistry
    );
    if (consistencyAudit.needsConsistencyPass && finalRecapSegments.length <= 28 && !signal.aborted) {
      try {
        const consistencyBundle = buildRecapCharacterConsistencyPrompt({
          beats,
          segments: finalRecapSegments,
          verifiedCharacters,
          characterRegistry,
          audit: consistencyAudit,
          timestampedSegments: ctxData.timestampedSegments,
          scenes: ctxData.scenes,
        });
        const conCall = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: consistencyBundle.systemInstruction,
          prompt: consistencyBundle.prompt,
          responseSchema: standardSegmentsSchema,
          signal,
        });
        const refinedList = Array.isArray(conCall.data.segments)
          ? (conCall.data.segments as Array<{ id?: string; myanmarText?: string; emoji?: string }>)
          : [];
        if (refinedList.length === finalRecapSegments.length) {
          const postCon = validateAndRefineRecapSegments({
            beats,
            rawSegments: refinedList,
            videoDurationSeconds: durationSeconds,
            voiceSpeed,
          });
          const postAudit = auditRecapCharacterConsistency(
            postCon.segments,
            verifiedCharacters,
            characterRegistry
          );
          const improvedIdentity =
            postAudit.bannedLabelHits.length < consistencyAudit.bannedLabelHits.length ||
            postAudit.usedKnownNames.length > consistencyAudit.usedKnownNames.length ||
            postAudit.missedFullNames.length < consistencyAudit.missedFullNames.length ||
            postAudit.missedRegistryDesignations.length < consistencyAudit.missedRegistryDesignations.length ||
            postAudit.pronounHeavyBeatIds.length < consistencyAudit.pronounHeavyBeatIds.length;
          if (
            improvedIdentity &&
            postCon.coverageRatio >= Math.min(0.75, initialValidation.coverageRatio * 0.85) &&
            postCon.coverageRatio <= 1.25
          ) {
            finalRecapSegments = postCon.segments;
          }
        }
      } catch {
        // Keep validated segments cleanly
      }
    }

    if (dir) {
      try {
        fs.writeFileSync(
          path.join(dir, 'recap_beats.json'),
          JSON.stringify({
            beats,
            segments: finalRecapSegments,
            scenes: ctxData.scenes,
            verifiedCharacters,
            characterRegistry,
            timestampedSegments: ctxData.timestampedSegments,
            storyAnalysisMy: ctxData.storyAnalysisMy,
            durationSeconds,
            updatedAt: Date.now(),
          }),
          'utf8'
        );
      } catch {
        // ignore optional write error
      }
    }

    const rawRecapCaptions: CaptionSegment[] = buildOriginalAudioCaptions(
      beats.map((orig, idx) => ({
        id: `cap_${finalRecapSegments[idx]?.id || orig.id}`,
        start: orig.start,
        end: orig.end,
        text: String(finalRecapSegments[idx]?.myanmarText || orig.contextText).trim(),
        emoji: String(finalRecapSegments[idx]?.emoji || '🎬').trim() || '🎬',
      }))
    );
    const directRecapCaptions = splitLongCaptionsToMaxTwoLines(rawRecapCaptions, {
      videoWidth,
      videoHeight,
    });

    const sceneMappings: RecapSceneMapping[] = buildRecapSceneMappings({
      beats,
      segments: finalRecapSegments,
      scenes: ctxData.scenes,
      verifiedCharacters,
      characterRegistry,
    });
    const qualityValidation: RecapQualityValidation = validateRecapQuality({
      beats,
      segments: finalRecapSegments,
      mappings: sceneMappings,
      originalVideoDuration: durationSeconds,
      actualTtsDuration: 0,
      videoPlaybackRate: 1.0,
      silenceCutApplied: false,
      verifiedCharacters,
      characterRegistry,
      timestampedSegments: ctxData.timestampedSegments,
      hasTtsAudio: false,
    });

    if (dir) {
      persistSubtitleFiles(dir, directRecapCaptions, videoWidth, videoHeight);
    }

    const bodyOut: Record<string, unknown> = {
      scriptMy: normalizeBurmeseText(
        finalRecapSegments.map((s) => s.myanmarText.replace(/\n+/g, ' ').trim()).filter(Boolean).join(' ')
      ),
      thumbnailTitleMy: truncateThumbnailTitle(
        normalizeBurmeseText(String(execRes.thumbnailTitleMy || 'မထင်မှတ်ထားတဲ့အလှည့်')) || 'မထင်မှတ်ထားတဲ့အလှည့်'
      ),
      captions: directRecapCaptions,
      timelineSegments: [],
      sceneMappings,
      characterRegistry,
      qualityValidation,
      ...(sessionId ? signSubtitleUrls(sessionId) : {}),
    };
    jobStore.complete(jobId, 'Movie Recap ဇာတ်ညွှန်း ပြီးစီးပါပြီ', bodyOut);
    return { status: 200, cacheable: true, body: bodyOut };
  }

  // ==================== TOOL 3: CAPTIONS ONLY (CHUNKED) ====================
  if (tool === 'captions') {
    if (speakingSegments.length === 0) {
      const emptyOut = {
        scriptMy: '',
        thumbnailTitleMy: 'မူရင်းအသံ စာတန်းထိုး',
        captions: [],
        timelineSegments: [],
      };
      jobStore.complete(jobId, 'စာတန်းထိုး ပြင်ဆင်မှု ပြီးစီးပါပြီ', emptyOut);
      return { status: 200, cacheable: true, body: emptyOut };
    }

    const normalized = normalizeTranscriptSegments(
      speakingSegments.map((s) => ({ start: s.start, end: s.end, text: s.text })),
      durationSeconds
    );
    const targetItems: ChunkableSegmentInput[] = speakingSegments.map((s, idx) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      maxWords: normalized[idx]?.maxMyanmarWords ?? Math.max(3, Math.round(s.duration * 2.4)),
      text: s.text,
    }));

    const capSystemInstruction =
      'You are a Myanmar dynamic subtitle translator for social video. Keep meaning faithful to the original spoken audio and keep subtitles crisp, punchy, and readable within original timestamps. Never exceed 24 characters for thumbnailTitleMy.';

    jobStore.update(jobId, {
      stage: 'chunk_translating',
      totalSegments: targetItems.length,
      completedSegments: 0,
      remainingSegments: targetItems.length,
      labelMy: `မြန်မာစာတန်း (${targetItems.length} ကြောင်း) ကို Chunk စနစ်ဖြင့် ဘာသာပြန်နေသည်...`,
    });

    const buildCaptionsChunkPrompt = (
      chunk: TranslationChunk<ChunkableSegmentInput>,
      context: ChunkTranslatorContext,
      includeTitle: boolean
    ) => {
      const lines = chunk.items
        .map(
          (s) =>
            `- Caption id="${s.id}" [${s.start.toFixed(2)}s -> ${s.end.toFixed(2)}s, MAX_WORDS=${s.maxWords ?? Math.max(3, Math.min(20, Math.round((s.end - s.start) * 2.5)))}]: "${s.text}"`
        )
        .join('\n');
      const prevCtx =
        context.previousTranslations.length > 0
          ? `Recent prior subtitles for continuity:\n${context.previousTranslations
              .map((p) => `- ${p.id}: "${p.myanmarText}"`)
              .join('\n')}\n\n`
          : '';
      return `Translate/adapt ONLY these original spoken lines into concise, punchy Myanmar dynamic subtitles (NO extra narration, keep original pacing).

${prevCtx}Spoken Segments (${chunk.items.length} items, chunk ${chunk.chunkIndex + 1}):
${lines}

Requirements:
1. "segments": Array with EXACTLY ${chunk.items.length} items matching each input id in order. Each item MUST have: id (exact input id), myanmarText (concise Myanmar subtitle), emoji (1 matching emoji like 💬, 🎬, ⚡).
${includeTitle ? '2. "thumbnailTitleMy": A viral Myanmar thumbnail title STRICTLY under 25 characters (maximum 24 characters).' : ''}`;
    };

    const execRes = await executeChunkedTranslation({
      items: targetItems,
      partitionOptions: {
        maxSegmentsPerChunk: 22,
        maxInputTokens: 2500,
        maxCharsPerChunk: 5800,
        maxEstimatedOutputTokens: 3200,
      },
      concurrency: apiConcurrency,
      signal,
      initialCompletedChunks,
      translateChunk: async (chunk, context) => {
        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: capSystemInstruction,
          prompt: buildCaptionsChunkPrompt(chunk, context, chunk.chunkIndex === 0),
          responseSchema: standardSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      repairMissing: async (missingItems, context) => {
        const fakeChunk: TranslationChunk<ChunkableSegmentInput> = {
          chunkIndex: 0,
          chunkId: 'repair',
          items: missingItems,
          estimatedInputTokens: 1000,
          estimatedOutputTokens: 1000,
          startSec: missingItems[0].start,
          endSec: missingItems[missingItems.length - 1].end,
        };
        const callRes = await invokeGeminiJsonSingleCall({
          candidates,
          cooldowns,
          systemInstruction: capSystemInstruction,
          prompt: buildCaptionsChunkPrompt(fakeChunk, context, false),
          responseSchema: standardSegmentsSchema,
          signal,
        });
        return {
          segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
          provider: 'gemini',
          responseTimeMs: callRes.responseTimeMs,
        };
      },
      onChunkCompleted: ({ chunkId, chunkItems, completedChunks, totalChunks, completedSegments, totalSegments, responseTimeMs }) => {
        jobStore.appendChunkCheckpoint(sessionId, jobId, chunkId, chunkItems);
        const pct = Math.min(95, 10 + Math.round((completedSegments / Math.max(1, totalSegments)) * 85));
        jobStore.update(jobId, {
          completedChunks,
          totalChunks,
          completedSegments,
          remainingSegments: Math.max(0, totalSegments - completedSegments),
          translationPercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          percent: pct,
          stagePercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
          currentProvider: 'gemini',
          apiResponseTimeMs: responseTimeMs ?? null,
          labelMy: `Dynamic Captions (${completedSegments}/${totalSegments} ကြောင်း · Chunk ${completedChunks}/${totalChunks}) ဘာသာပြန်ပြီးစီး...`,
        });
      },
      onRetry: ({ chunkId, attempt, delayMs, classified }) => {
        const snap = jobStore.get(jobId);
        jobStore.update(jobId, {
          retryCount: (snap?.retryCount || 0) + 1,
          labelMy: `Chunk ${chunkId} ပြန်လည်ကြိုးစားနေသည် (Attempt ${attempt}, ${(delayMs / 1000).toFixed(1)}s): ${classified.messageMy}`,
        });
      },
    });

    const rawDirectCaptions: CaptionSegment[] = buildOriginalAudioCaptions(
      execRes.mergedSegments.map((item, idx) => ({
        id: `cap_${idx + 1}`,
        start: item.start,
        end: item.end,
        text: item.myanmarText || targetItems[idx]?.text || '',
        emoji: item.emoji || '💬',
      }))
    );
    const directCaptions = splitLongCaptionsToMaxTwoLines(rawDirectCaptions, {
      videoWidth,
      videoHeight,
    });

    if (dir) {
      persistSubtitleFiles(dir, directCaptions, videoWidth, videoHeight);
    }

    const bodyOut: Record<string, unknown> = {
      scriptMy: directCaptions.map((c) => c.text.replace(/\n+/g, ' ')).join(' '),
      thumbnailTitleMy: truncateThumbnailTitle(
        normalizeBurmeseText(String(execRes.thumbnailTitleMy || 'မူရင်းအသံ စာတန်းထိုး')) || 'မူရင်းအသံ စာတန်းထိုး'
      ),
      captions: directCaptions,
      timelineSegments: [],
      ...(sessionId ? signSubtitleUrls(sessionId) : {}),
    };
    jobStore.complete(jobId, 'Dynamic စာတန်းထိုး ဘာသာပြန် ပြီးစီးပါပြီ', bodyOut);
    return { status: 200, cacheable: true, body: bodyOut };
  }

  // ==================== TOOL 2: MYANMAR DUBBING (CHUNKED) ====================
  if (speakingSegments.length === 0) {
    const silentOnly = applyMyanmarScriptToTimeline(baseTimeline, []);
    const emptyOut = {
      scriptMy: '',
      thumbnailTitleMy: 'အသံတိတ်မြင်ကွင်း',
      captions: [],
      timelineSegments: silentOnly,
    };
    jobStore.complete(jobId, 'Dubbing ဇာတ်ညွှန်း ပြင်ဆင်မှု ပြီးစီးပါပြီ', emptyOut);
    return { status: 200, cacheable: true, body: emptyOut };
  }

  const normalizedSpeaking = normalizeTranscriptSegments(
    speakingSegments.map((s) => ({ start: s.start, end: s.end, text: s.text })),
    durationSeconds
  );
  const targetItems: ChunkableSegmentInput[] = speakingSegments.map((s, idx) => {
    const baseWords = normalizedSpeaking[idx]?.maxMyanmarWords ?? Math.max(3, Math.round(s.duration * 2.5));
    return {
      id: s.id,
      start: s.start,
      end: s.end,
      maxWords: Math.max(2, baseWords),
      text: s.text,
    };
  });

  const dubbingSystemInstruction =
    'You are a professional Myanmar dubbing script writer. Read every spoken segment carefully and translate/adapt every dialogue line completely into natural spoken Burmese suitable for cohesive one-voice narration. Match each segment TARGET_WORDS budget so audio and video remain synchronized. Never include speaker labels, stage directions, or brackets. Never exceed 24 characters for thumbnailTitleMy.';

  const buildDubbingChunkPrompt = (
    chunk: TranslationChunk<ChunkableSegmentInput>,
    context: ChunkTranslatorContext,
    includeTitle: boolean
  ) => {
    const segmentSpecText = chunk.items
      .map(
        (s) =>
          `- Segment id="${s.id}" [${s.start.toFixed(2)}s -> ${s.end.toFixed(2)}s, window=${(s.end - s.start).toFixed(2)}s, TARGET_WORDS=${s.maxWords ?? 6}]: "${s.text}"`
      )
      .join('\n');

    const prevCtx =
      context.previousTranslations.length > 0
        ? `Previous continuous dubbed lines (keep names & tone cohesive):\n${context.previousTranslations
            .map((p) => `- ${p.id}: "${p.myanmarText}"`)
            .join('\n')}\n\n`
        : '';

    const charHint =
      context.characterNames.length > 0
        ? `Known Character Names (preserve exact spelling): ${context.characterNames.join(', ')}\n\n`
        : '';

    return `Translate ONLY these chronological speaking segments (${chunk.startSec.toFixed(2)}s -> ${chunk.endSec.toFixed(2)}s of ${durationSeconds.toFixed(2)}s total) into natural spoken Burmese for one-voice dubbing.

${charHint}${prevCtx}Speaking Segments (${chunk.items.length} items):
${segmentSpecText}

Requirements:
1. "segments": Array with EXACTLY ${chunk.items.length} items matching each input segment id in order. Each item MUST have: id (string matching input id), myanmarText (natural one-voice Myanmar dubbing line near TARGET_WORDS), emoji (1 matching emoji like 🔥, 😱, 🎬, 💬).
${includeTitle ? '2. "thumbnailTitleMy": A viral Myanmar thumbnail title STRICTLY under 25 characters (maximum 24 characters).' : ''}`;
  };

  jobStore.update(jobId, {
    stage: 'chunk_translating',
    totalSegments: targetItems.length,
    completedSegments: 0,
    remainingSegments: targetItems.length,
    labelMy: `AI Dubbing စကားပြော (${targetItems.length} အပိုင်း) ကို Chunk စနစ်ဖြင့် ဘာသာပြန်နေသည်...`,
  });

  const dubbingCharacters = extractVerifiedCharacterClues({
    transcript,
    timestampedSegments: speakingSegments.map((s) => ({ start: s.start, end: s.end, text: s.text })),
    videoTitle: String(body?.videoTitle || '').trim(),
  }).map((c) => c.canonicalName);

  const execRes = await executeChunkedTranslation({
    items: targetItems,
    partitionOptions: {
      maxSegmentsPerChunk: 18,
      maxInputTokens: 2500,
      maxCharsPerChunk: 5800,
      maxEstimatedOutputTokens: 3200,
    },
    concurrency: apiConcurrency,
    characterNames: dubbingCharacters,
    signal,
    initialCompletedChunks,
    translateChunk: async (chunk, context) => {
      const callRes = await invokeGeminiJsonSingleCall({
        candidates,
        cooldowns,
        systemInstruction: dubbingSystemInstruction,
        prompt: buildDubbingChunkPrompt(chunk, context, chunk.chunkIndex === 0),
        responseSchema: standardSegmentsSchema,
        signal,
      });
      return {
        segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
        thumbnailTitleMy: typeof callRes.data.thumbnailTitleMy === 'string' ? callRes.data.thumbnailTitleMy : undefined,
        provider: 'gemini',
        responseTimeMs: callRes.responseTimeMs,
      };
    },
    repairMissing: async (missingItems, context) => {
      const fakeChunk: TranslationChunk<ChunkableSegmentInput> = {
        chunkIndex: 0,
        chunkId: 'repair',
        items: missingItems,
        estimatedInputTokens: 1000,
        estimatedOutputTokens: 1000,
        startSec: missingItems[0].start,
        endSec: missingItems[missingItems.length - 1].end,
      };
      const callRes = await invokeGeminiJsonSingleCall({
        candidates,
        cooldowns,
        systemInstruction: dubbingSystemInstruction,
        prompt: buildDubbingChunkPrompt(fakeChunk, context, false),
        responseSchema: standardSegmentsSchema,
        signal,
      });
      return {
        segments: (Array.isArray(callRes.data.segments) ? callRes.data.segments : []) as never,
        provider: 'gemini',
        responseTimeMs: callRes.responseTimeMs,
      };
    },
    onChunkCompleted: ({ chunkId, chunkItems, completedChunks, totalChunks, completedSegments, totalSegments, responseTimeMs }) => {
      jobStore.appendChunkCheckpoint(sessionId, jobId, chunkId, chunkItems);
      const pct = Math.min(95, 10 + Math.round((completedSegments / Math.max(1, totalSegments)) * 85));
      jobStore.update(jobId, {
        completedChunks,
        totalChunks,
        completedSegments,
        remainingSegments: Math.max(0, totalSegments - completedSegments),
        translationPercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
        percent: pct,
        stagePercent: Math.round((completedSegments / Math.max(1, totalSegments)) * 100),
        currentProvider: 'gemini',
        apiResponseTimeMs: responseTimeMs ?? null,
        labelMy: `AI Dubbing ဘာသာပြန် (${completedSegments}/${totalSegments} အပိုင်း · Chunk ${completedChunks}/${totalChunks}) ပြီးစီး...`,
      });
    },
    onRetry: ({ chunkId, attempt, delayMs, classified }) => {
      const snap = jobStore.get(jobId);
      jobStore.update(jobId, {
        retryCount: (snap?.retryCount || 0) + 1,
        labelMy: `Chunk ${chunkId} ပြန်လည်ကြိုးစားနေသည် (Attempt ${attempt}, ${(delayMs / 1000).toFixed(1)}s): ${classified.messageMy}`,
      });
    },
  });

  const scriptedTimeline = applyMyanmarScriptToTimeline(
    baseTimeline,
    execRes.mergedSegments.map((seg, idx) => ({
      id: seg.id || speakingSegments[idx]?.id,
      myanmarText: seg.myanmarText || speakingSegments[idx]?.text || '',
      emoji: seg.emoji || '🎬',
    }))
  );

  const rawLockedCaptions: CaptionSegment[] = scriptedTimeline
    .filter((s) => s.kind === 'speaking' && s.myanmarText.trim().length > 0)
    .map((s) => ({
      id: `cap_${s.id}`,
      start: s.start,
      end: s.end,
      text: s.myanmarText,
      emoji: s.emoji || '🎬',
    }));
  const lockedCaptions = splitLongCaptionsToMaxTwoLines(rawLockedCaptions, {
    videoWidth,
    videoHeight,
  });

  if (dir) {
    persistSubtitleFiles(dir, lockedCaptions, videoWidth, videoHeight);
  }

  const bodyOut: Record<string, unknown> = {
    scriptMy: lockedCaptions.map((c) => c.text.replace(/\n+/g, ' ')).join(' '),
    thumbnailTitleMy: truncateThumbnailTitle(
      normalizeBurmeseText(String(execRes.thumbnailTitleMy || 'မထင်မှတ်ထားတဲ့အလှည့်')) || 'မထင်မှတ်ထားတဲ့အလှည့်'
    ),
    captions: lockedCaptions,
    timelineSegments: scriptedTimeline,
    ...(sessionId ? signSubtitleUrls(sessionId) : {}),
  };
  jobStore.complete(jobId, 'AI Dubbing ဇာတ်ညွှန်း ဘာသာပြန် ပြီးစီးပါပြီ', bodyOut);
  return { status: 200, cacheable: true, body: bodyOut };
}
