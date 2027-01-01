import type {
  AutoSilenceCutConfig,
  CaptionSegment,
  KeepAudioSegment,
  RecapSceneMapping,
  RecapStoryStage,
  SceneSummary,
  SilenceCutPlan,
  TranscriptSegment,
  VideoTimelineSegment,
  VoiceSpeed,
} from '../types/studio';

export interface NormalizedSegment extends TranscriptSegment {
  duration: number;
  maxMyanmarWords: number;
}

export interface SegmentSyncPlan {
  start: number;
  end: number;
  targetDuration: number;
  rawDuration: number;
  tempoRatio: number;
  atempoFilter: string;
  delayMs: number;
}

/**
 * Builds an FFmpeg-safe atempo filter chain where every stage lies within [0.5, 2.0].
 * Supports arbitrary stretch/compression ratios (e.g., 0.25x to 4.0x+).
 */
export function buildAtempoFilterChain(rawRatio: number): string {
  const safeRatio = Math.min(4.0, Math.max(0.25, Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1.0));
  if (Math.abs(safeRatio - 1.0) < 0.015) {
    return 'atempo=1.0';
  }

  const stages: number[] = [];
  let remaining = safeRatio;

  while (remaining > 2.0) {
    stages.push(2.0);
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    stages.push(0.5);
    remaining /= 0.5;
  }
  stages.push(Number(remaining.toFixed(4)));

  return stages.map((s) => `atempo=${s.toFixed(4)}`).join(',');
}

export function resolveVoiceSpeedNumeric(speed: VoiceSpeed = 1.0): number {
  if (typeof speed === 'number' && Number.isFinite(speed)) {
    return Math.round(Math.min(2.0, Math.max(0.5, speed)) * 100) / 100;
  }
  if (speed === 'slow') return 0.85;
  if (speed === 'fast') return 1.22;
  if (speed === '2x') return 2.0;
  if (speed === 'normal') return 1.0;
  const parsed = Number(String(speed || '').replace(/x$/i, ''));
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.round(Math.min(2.0, Math.max(0.5, parsed)) * 100) / 100;
  }
  return 1.0;
}

/**
 * Returns FFmpeg WSOLA pitch-preserving atempo filter applied to generated Gemini AI voice audio.
 * Supports Slow (0.85x), Normal (1.0x -> null), Fast (1.22x), and continuous 1.0x..2.0x speeds.
 */
export function getAudioTtsPostFilter(speed: VoiceSpeed = 1.0): string | null {
  const factor = resolveVoiceSpeedNumeric(speed);
  if (Math.abs(factor - 1.0) < 0.02) {
    return null;
  }
  if (Math.abs(factor - 2.0) < 0.01) {
    return 'atempo=2.0';
  }
  return `atempo=${factor.toFixed(2)}`;
}

/**
 * Normalizes Groq Whisper segments so boundaries are non-overlapping, clamped to [0, totalDuration],
 * and assigned a proportional Myanmar word budget so Gemini scripts fit the time window.
 */
export function normalizeTranscriptSegments(
  rawSegments: Array<{ start: number; end: number; text: string }>,
  totalDuration: number
): NormalizedSegment[] {
  const safeTotal = Math.max(1, Number.isFinite(totalDuration) ? totalDuration : 12);
  const filtered = rawSegments
    .filter((s) => String(s.text || '').trim().length > 0)
    .sort((a, b) => Number(a.start) - Number(b.start));

  if (filtered.length === 0) {
    const dur = safeTotal;
    return [
      {
        id: 'seg_1',
        start: 0,
        end: Number(dur.toFixed(2)),
        text: 'Visual scene sequence',
        duration: Number(dur.toFixed(2)),
        maxMyanmarWords: Math.max(4, Math.round(dur * 2.4)),
      },
    ];
  }

  const result: NormalizedSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < filtered.length; i++) {
    const raw = filtered[i];
    const nextStart = i + 1 < filtered.length ? Number(filtered[i + 1].start) : safeTotal;
    const start = Math.max(cursor, Math.min(safeTotal - 0.3, Number(raw.start || 0)));
    const rawEnd = Math.max(start + 0.35, Number(raw.end || start + 2));
    const end = Math.min(safeTotal, Math.max(start + 0.35, Math.min(rawEnd, nextStart > start + 0.35 ? nextStart : rawEnd)));
    const duration = Math.max(0.35, end - start);
    cursor = end;

    result.push({
      id: `seg_${i + 1}`,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text: String(raw.text).trim(),
      duration: Number(duration.toFixed(2)),
      maxMyanmarWords: Math.max(3, Math.round(duration * 2.4)),
    });
  }

  return result;
}

/**
 * Computes exact time-stretch/compression parameters to match raw Gemini TTS audio
 * to the original video segment's [start, end] time window.
 */
export function computeSegmentSyncPlan(
  segmentStart: number,
  segmentEnd: number,
  rawTtsDuration: number,
  userSpeed: VoiceSpeed = 'normal'
): SegmentSyncPlan {
  const start = Math.max(0, segmentStart);
  const targetDuration = Math.max(0.35, segmentEnd - start);
  const raw = Math.max(0.2, rawTtsDuration);

  // Base ratio aligns raw TTS duration strictly to the video window duration.
  // Subtle speed preference bias (+/-8%) only if it doesn't exceed the segment window.
  let ratio = raw / targetDuration;
  if (userSpeed === 'fast' && ratio < 1.0) {
    ratio = Math.min(1.12, ratio * 1.08);
  } else if (userSpeed === 'slow' && ratio > 1.05) {
    ratio = Math.max(1.0, ratio * 0.96);
  }

  // Never let synced audio overflow past the segment boundary:
  // If raw / ratio > targetDuration, force ratio >= raw / targetDuration.
  const minRatioToFit = raw / targetDuration;
  if (ratio < minRatioToFit) {
    ratio = minRatioToFit;
  }

  const clampedRatio = Math.min(4.0, Math.max(0.25, ratio));

  return {
    start: Number(start.toFixed(2)),
    end: Number((start + Math.min(targetDuration, raw / clampedRatio)).toFixed(2)),
    targetDuration: Number(targetDuration.toFixed(2)),
    rawDuration: Number(raw.toFixed(2)),
    tempoRatio: Number(clampedRatio.toFixed(4)),
    atempoFilter: buildAtempoFilterChain(clampedRatio),
    delayMs: Math.round(start * 1000),
  };
}

/**
 * Produces dynamic captions whose start/end timestamps match the synced audio segments exactly.
 */
export function buildSyncedCaptionsFromSegments(
  segments: Array<{ id?: string; start: number; end: number; text: string; emoji?: string; originalText?: string }>
): CaptionSegment[] {
  return segments
    .filter((s) => String(s.text || '').trim().length > 0)
    .map((s, idx) => ({
      id: s.id || `cap_${idx + 1}`,
      start: Number(Math.max(0, s.start).toFixed(2)),
      end: Number(Math.max(s.start + 0.3, s.end).toFixed(2)),
      text: String(s.text).trim(),
      emoji: String(s.emoji || '🎬').trim(),
      ...(s.originalText ? { originalText: String(s.originalText).trim() } : {}),
    }));
}

export interface SilenceInterval {
  start: number;
  end: number;
  duration: number;
  midpoint: number;
}

export interface AudioSliceBoundary {
  audioStart: number;
  audioEnd: number;
}

/**
 * Parses FFmpeg silencedetect stderr output into ordered silence intervals.
 */
export function parseSilenceDetectOutput(stderr: string): SilenceInterval[] {
  const silences: SilenceInterval[] = [];
  let pendingStart: number | null = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      const s = Number(startMatch[1]);
      if (Number.isFinite(s)) {
        pendingStart = s;
      }
      continue;
    }

    const endMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (endMatch) {
      const end = Number(endMatch[1]);
      const duration = Number(endMatch[2]);
      const start = pendingStart !== null ? pendingStart : Math.max(0, end - duration);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        silences.push({
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          duration: Number(duration.toFixed(3)),
          midpoint: Number(((start + end) / 2).toFixed(3)),
        });
      }
      pendingStart = null;
    }
  }

  return silences.sort((a, b) => a.start - b.start);
}

/**
 * Splits a single synthesized TTS WAV file across N text segments using detected silent pauses
 * near weighted grapheme boundaries (1 Gemini TTS API call -> N time-aligned audio slices).
 */
export function splitAudioBoundariesForSegments(
  segments: Array<{ text: string }>,
  totalAudioDuration: number,
  silences: SilenceInterval[]
): AudioSliceBoundary[] {
  const safeTotal = Math.max(0.4, Number.isFinite(totalAudioDuration) ? totalAudioDuration : 1.0);
  const count = segments.length;
  if (count <= 1) {
    return [{ audioStart: 0, audioEnd: Number(safeTotal.toFixed(3)) }];
  }

  const weights = segments.map((s) => Math.max(4, Array.from(String(s.text || '').trim()).length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  // Compute expected cumulative cut points for k = 1 .. count - 1
  const expectedCuts: number[] = [];
  let accum = 0;
  for (let i = 0; i < count - 1; i++) {
    accum += weights[i];
    expectedCuts.push((accum / totalWeight) * safeTotal);
  }

  // Filter interior pauses (ignore leading/trailing silence at very start or end of file)
  const interiorSilences = silences.filter(
    (s) => s.midpoint > 0.15 && s.midpoint < safeTotal - 0.15 && s.duration >= 0.12
  );

  const avgSlice = safeTotal / count;
  const searchRadius = Math.max(0.6, avgSlice * 0.65);

  const cuts: Array<{ endPrev: number; startNext: number }> = [];
  let minCursor = 0.2;
  let lastUsedSilenceIdx = -1;

  for (let k = 0; k < expectedCuts.length; k++) {
    const remainingSlices = count - (k + 1);
    const maxAllowed = Math.max(minCursor + 0.1, safeTotal - remainingSlices * 0.2);
    const expected = expectedCuts[k];

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let sIdx = lastUsedSilenceIdx + 1; sIdx < interiorSilences.length; sIdx++) {
      const sil = interiorSilences[sIdx];
      if (sil.midpoint <= minCursor || sil.midpoint >= maxAllowed) continue;
      const dist = Math.abs(sil.midpoint - expected);
      if (dist <= searchRadius) {
        // Favor silences closer to expected cut and longer pauses
        const score = dist - Math.min(0.4, sil.duration * 0.5);
        if (score < bestScore) {
          bestScore = score;
          bestIdx = sIdx;
        }
      }
    }

    if (bestIdx >= 0) {
      const matched = interiorSilences[bestIdx];
      lastUsedSilenceIdx = bestIdx;
      const endPrev = Math.min(maxAllowed, Math.max(minCursor, matched.start + 0.03));
      const startNext = Math.min(maxAllowed, Math.max(endPrev, matched.end - 0.03));
      cuts.push({
        endPrev: Number(endPrev.toFixed(3)),
        startNext: Number(startNext.toFixed(3)),
      });
      minCursor = startNext + 0.2;
    } else {
      const clampedCut = Math.min(maxAllowed, Math.max(minCursor, expected));
      cuts.push({
        endPrev: Number(clampedCut.toFixed(3)),
        startNext: Number(clampedCut.toFixed(3)),
      });
      minCursor = clampedCut + 0.2;
    }
  }

  const boundaries: AudioSliceBoundary[] = [];
  let currentStart = 0;
  for (let k = 0; k < cuts.length; k++) {
    const end = Math.max(currentStart + 0.12, cuts[k].endPrev);
    boundaries.push({
      audioStart: Number(currentStart.toFixed(3)),
      audioEnd: Number(Math.min(safeTotal, end).toFixed(3)),
    });
    currentStart = cuts[k].startNext;
  }
  boundaries.push({
    audioStart: Number(Math.min(safeTotal - 0.12, currentStart).toFixed(3)),
    audioEnd: Number(safeTotal.toFixed(3)),
  });

  return boundaries;
}

export interface VideoSpeedSyncPlan {
  originalVideoDuration: number;
  aiVoiceDuration: number;
  setptsFactor: number;
  videoPlaybackRate: number;
}

/**
 * Computes FFmpeg setpts multiplier so the video playback speed follows the untouched AI voice duration
 * (setpts = aiVoiceDuration / originalVideoDuration). AI voice is never stretched or compressed.
 */
export function computeVideoSpeedSyncPlan(
  originalVideoDuration: number,
  aiVoiceDuration: number
): VideoSpeedSyncPlan {
  const safeVideoDur = Math.max(0.5, Number.isFinite(originalVideoDuration) ? originalVideoDuration : 12);
  const safeVoiceDur = Math.max(0.5, Number.isFinite(aiVoiceDuration) ? aiVoiceDuration : safeVideoDur);
  const setptsFactor = safeVoiceDur / safeVideoDur;
  const videoPlaybackRate = safeVideoDur / safeVoiceDur;

  return {
    originalVideoDuration: Number(safeVideoDur.toFixed(3)),
    aiVoiceDuration: Number(safeVoiceDur.toFixed(3)),
    setptsFactor: Number(setptsFactor.toFixed(6)),
    videoPlaybackRate: Number(videoPlaybackRate.toFixed(2)),
  };
}

export interface GroqWordTimestamp {
  word: string;
  start: number;
  end: number;
}

export interface GroqSegmentTimestamp {
  start: number;
  end: number;
  text: string;
  no_speech_prob?: number;
  avg_logprob?: number;
}

const NOISE_ONLY_PATTERN = /^(?:[\[\(]\s*(?:music|applause|laughter|silence|noise|sfx|sound)\s*[\]\)]|[.\s,!?-]+)$/i;

function isMeaningfulSpeechSegment(seg: GroqSegmentTimestamp): boolean {
  const txt = String(seg.text || '').trim();
  if (!txt || NOISE_ONLY_PATTERN.test(txt)) return false;
  if (typeof seg.no_speech_prob === 'number') {
    if (seg.no_speech_prob >= 0.72) return false;
    if (seg.no_speech_prob >= 0.52 && typeof seg.avg_logprob === 'number' && seg.avg_logprob < -1.1) {
      return false;
    }
  }
  return true;
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function makeSilenceSegment(id: string, start: number, end: number): VideoTimelineSegment {
  const s = round3(start);
  const e = round3(end);
  const dur = round3(Math.max(0.05, e - s));
  return {
    id,
    kind: 'silence',
    start: s,
    end: e,
    duration: dur,
    text: '',
    myanmarText: '',
    emoji: '',
    aiVoiceDuration: 0,
    setptsFactor: 1.0,
    videoPlaybackRate: 1.0,
    outputStart: s,
    outputEnd: e,
  };
}

/**
 * Splits a full [0, totalDuration] video into contiguous non-overlapping 'speaking' and 'silence'
 * segments using Groq Whisper segment & word timestamps.
 */
export function buildTimelineFromGroq(
  rawSegments: GroqSegmentTimestamp[],
  rawWords: GroqWordTimestamp[],
  totalDuration: number,
  options?: { minSilenceGapSec?: number; wordPauseSplitSec?: number; maxSpeakingSegments?: number }
): VideoTimelineSegment[] {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(totalDuration) ? totalDuration : 12));
  const minSilenceGap = options?.minSilenceGapSec ?? 0.28;
  const wordPauseSplit = options?.wordPauseSplitSec ?? 0.45;
  const maxSpeaking = options?.maxSpeakingSegments ?? 120;

  // 1. Collect clean speaking intervals from Groq segments (refined by Groq word pauses if available)
  const validSegments = [...rawSegments]
    .filter(isMeaningfulSpeechSegment)
    .map((s) => ({
      start: Math.max(0, Math.min(safeTotal, Number(s.start || 0))),
      end: Math.max(0, Math.min(safeTotal, Number(s.end || 0))),
      text: String(s.text || '').trim(),
    }))
    .filter((s) => s.end > s.start + 0.08)
    .sort((a, b) => a.start - b.start);

  const validWords = [...rawWords]
    .map((w) => ({
      word: String(w.word || '').trim(),
      start: Math.max(0, Math.min(safeTotal, Number(w.start || 0))),
      end: Math.max(0, Math.min(safeTotal, Number(w.end || 0))),
    }))
    .filter((w) => w.word.length > 0 && w.end >= w.start)
    .sort((a, b) => a.start - b.start);

  let speechBlocks: Array<{ start: number; end: number; text: string }> = [];

  if (validWords.length > 0) {
    // Group Groq words into speaking chunks split whenever there is a pause >= wordPauseSplit
    let curWords = [validWords[0]];
    for (let i = 1; i < validWords.length; i++) {
      const prev = validWords[i - 1];
      const curr = validWords[i];
      if (curr.start - prev.end >= wordPauseSplit) {
        speechBlocks.push({
          start: curWords[0].start,
          end: Math.max(curWords[0].start + 0.25, prev.end),
          text: curWords.map((w) => w.word).join(' ').trim(),
        });
        curWords = [curr];
      } else {
        curWords.push(curr);
      }
    }
    const lastW = curWords[curWords.length - 1];
    speechBlocks.push({
      start: curWords[0].start,
      end: Math.max(curWords[0].start + 0.25, lastW.end),
      text: curWords.map((w) => w.word).join(' ').trim(),
    });
  } else {
    speechBlocks = validSegments;
  }

  // If still zero speaking intervals, the entire video is natural silence at 1.0x speed
  if (speechBlocks.length === 0) {
    return [makeSilenceSegment('seg_1', 0, safeTotal)];
  }

  // Merge micro-gaps smaller than minSilenceGap between consecutive speaking blocks
  // and enforce non-overlapping monotonically increasing boundaries
  const mergedSpeech: Array<{ start: number; end: number; text: string }> = [];
  for (const blk of speechBlocks) {
    const start = Math.max(0, Math.min(safeTotal - 0.25, blk.start));
    const end = Math.min(safeTotal, Math.max(start + 0.25, blk.end));
    const prev = mergedSpeech[mergedSpeech.length - 1];
    if (prev && (start - prev.end < minSilenceGap || mergedSpeech.length >= maxSpeaking)) {
      prev.end = Math.max(prev.end, end);
      prev.text = `${prev.text} ${blk.text}`.trim();
    } else {
      mergedSpeech.push({ start, end, text: blk.text });
    }
  }

  // Assemble full contiguous [0, safeTotal] timeline interleaving 'silence' and 'speaking' segments
  const timeline: VideoTimelineSegment[] = [];
  let cursor = 0;
  let seqIdx = 1;

  for (let i = 0; i < mergedSpeech.length; i++) {
    const sp = mergedSpeech[i];
    const gapBefore = sp.start - cursor;
    let speechStart = sp.start;

    if (gapBefore >= minSilenceGap) {
      timeline.push(makeSilenceSegment(`seg_${seqIdx++}`, cursor, sp.start));
    } else {
      // Absorb tiny sub-threshold leading gap seamlessly so no 2-frame glitch occurs
      speechStart = cursor;
    }

    // Pull tiny trailing tail into last speaking segment if trailing gap < minSilenceGap
    const isLast = i === mergedSpeech.length - 1;
    let speechEnd = Math.min(safeTotal, Math.max(speechStart + 0.25, sp.end));
    if (isLast && safeTotal - speechEnd < minSilenceGap) {
      speechEnd = safeTotal;
    }

    const dur = round3(Math.max(0.25, speechEnd - speechStart));
    timeline.push({
      id: `seg_${seqIdx++}`,
      kind: 'speaking',
      start: round3(speechStart),
      end: round3(speechEnd),
      duration: dur,
      text: sp.text,
      myanmarText: '',
      emoji: '🎬',
      aiVoiceDuration: 0,
      setptsFactor: 1.0,
      videoPlaybackRate: 1.0,
      outputStart: round3(speechStart),
      outputEnd: round3(speechEnd),
    });

    cursor = round3(speechEnd);
  }

  if (safeTotal - cursor >= minSilenceGap) {
    timeline.push(makeSilenceSegment(`seg_${seqIdx++}`, cursor, safeTotal));
  } else if (timeline.length > 0 && cursor < safeTotal) {
    const lastSeg = timeline[timeline.length - 1];
    lastSeg.end = safeTotal;
    lastSeg.duration = round3(safeTotal - lastSeg.start);
    lastSeg.outputEnd = safeTotal;
  }

  return timeline;
}

/**
 * Applies Gemini-generated Myanmar Dubbing script STRICTLY to speaking segments.
 * Guarantees every silence segment has empty myanmarText & emoji and zero AI voice.
 */
export function applyMyanmarScriptToTimeline(
  timeline: VideoTimelineSegment[],
  generatedSpeaking: Array<{ id?: string; myanmarText?: string; emoji?: string }>
): VideoTimelineSegment[] {
  const byId = new Map<string, { myanmarText?: string; emoji?: string }>();
  for (const item of generatedSpeaking) {
    if (item.id) byId.set(item.id, item);
  }

  let speakOrderIdx = 0;
  return timeline.map((seg) => {
    if (seg.kind === 'silence') {
      return {
        ...seg,
        myanmarText: '',
        emoji: '',
        aiVoiceDuration: 0,
        setptsFactor: 1.0,
        videoPlaybackRate: 1.0,
      };
    }

    const match = byId.get(seg.id) || generatedSpeaking[speakOrderIdx];
    speakOrderIdx += 1;
    const cleanedText = String(match?.myanmarText || seg.myanmarText || seg.text).trim();
    const cleanedEmoji = String(match?.emoji || seg.emoji || '🎬').trim() || '🎬';
    return {
      ...seg,
      myanmarText: cleanedText,
      emoji: cleanedEmoji,
    };
  });
}

export interface SegmentAwareTimelinePlan {
  segments: VideoTimelineSegment[];
  syncedCaptions: CaptionSegment[];
  totalOriginalDuration: number;
  totalFinalDuration: number;
  totalAiVoiceDuration: number;
  totalPreservedSilenceDuration: number;
  speakingSegmentCount: number;
  silenceSegmentCount: number;
  avgSpeakingPlaybackRate: number;
}

/**
 * Scales the Myanmar word budget per speaking segment according to the selected VoiceSpeed
 * so Fast voice generates crisp compact lines (<1.0x duration -> >1.0x speaking video speed)
 * and Slow voice generates expressive unhurried lines (>1.0x duration -> <1.0x speaking video speed).
 */
export function scaleWordBudgetForVoiceSpeed(baseMaxWords: number, speed: VoiceSpeed = 1.0): number {
  const safeBase = Math.max(3, Math.round(baseMaxWords || 6));
  if (speed === 'fast') {
    return Math.max(2, Math.round(safeBase * 0.6));
  }
  if (speed === 'slow') {
    return Math.max(4, Math.round(safeBase * 1.45));
  }
  // For continuous WSOLA speeds (1.0x..2.0x), natural phrase count ensures WSOLA compresses cleanly to exact target speed
  return safeBase;
}

export interface RecapBeat {
  id: string;
  start: number;
  end: number;
  duration: number;
  contextText: string;
  maxMyanmarWords: number;
  sceneId?: string;
  storyStage?: RecapStoryStage;
  sceneDescriptionMy?: string;
  onScreenText?: string;
  characters?: string[];
}

/**
 * Tool 1 (Movie Recap): partitions the ENTIRE video [0, totalDuration] into continuous storytelling beats
 * (does NOT skip silence gaps) anchored to real chronological scene windows when available,
 * and scaling beat resolution smoothly for multi-minute videos (e.g., 2m53s / 173s).
 */
export function buildFullRecapBeats(
  rawSegments: Array<{ start: number; end: number; text: string }>,
  totalDuration: number,
  voiceSpeed: VoiceSpeed = 'normal',
  options?: { scenes?: SceneSummary[]; maxBeats?: number }
): RecapBeat[] {
  const safeTotal = round3(Math.max(1.0, Number.isFinite(totalDuration) ? totalDuration : 12));
  const maxBeats = Math.max(4, Math.min(120, options?.maxBeats ?? 24));
  const rawScenes = Array.isArray(options?.scenes) ? options!.scenes! : [];

  const cleanInputs = rawSegments
    .filter((s) => String(s.text || '').trim().length > 0)
    .map((s) => ({
      start: Math.max(0, Number(s.start || 0)),
      end: Math.min(safeTotal, Math.max(Number(s.start || 0), Number(s.end || safeTotal))),
      text: String(s.text).trim(),
    }));

  // Assign recap story stage proportionally across chronological beats (always ending in full_ending)
  const assignStage = (idx: number, count: number): RecapStoryStage => {
    if (count <= 1) return 'full_ending';
    if (idx === count - 1) return 'full_ending';
    if (idx === 0) return 'opening_hook';
    if (count === 2) return 'full_ending';
    const ratio = idx / (count - 1);
    if (ratio < 0.14) return 'story_background';
    if (ratio < 0.25) return 'character_intro';
    if (ratio < 0.38) return 'main_conflict';
    if (ratio < 0.56) return 'story_development';
    if (ratio < 0.70) return 'important_dialogue';
    if (ratio < 0.84) return 'twists_reveals';
    return 'climax';
  };

  if (rawScenes.length >= 2) {
    const sortedScenes = [...rawScenes].sort((a, b) => a.timestamp - b.timestamp);
    // Compute contiguous scene windows across [0 .. safeTotal]
    let windows = sortedScenes.map((sc, i) => {
      const prevTs = i > 0 ? sortedScenes[i - 1].timestamp : 0;
      const nextTs = i + 1 < sortedScenes.length ? sortedScenes[i + 1].timestamp : safeTotal;
      const start =
        typeof sc.startTime === 'number' && Number.isFinite(sc.startTime)
          ? Math.max(0, Math.min(safeTotal, sc.startTime))
          : i === 0
            ? 0
            : (prevTs + sc.timestamp) / 2;
      const end =
        typeof sc.endTime === 'number' && Number.isFinite(sc.endTime) && sc.endTime > start
          ? Math.min(safeTotal, sc.endTime)
          : i === sortedScenes.length - 1
            ? safeTotal
            : Math.max(start + 0.4, (sc.timestamp + nextTs) / 2);
      return {
        sceneId: sc.sceneId || `scene_${i + 1}`,
        start: round3(start),
        end: round3(end),
        descriptionMy: String(sc.descriptionMy || '').trim(),
        onScreenText: String(sc.onScreenText || '').trim(),
        characters: Array.isArray(sc.characters) ? sc.characters.filter(Boolean) : [],
      };
    });

    // Enforce monotonic contiguous boundaries covering [0 .. safeTotal]
    windows[0].start = 0;
    for (let i = 1; i < windows.length; i++) {
      windows[i].start = windows[i - 1].end;
      if (windows[i].end <= windows[i].start + 0.4) {
        windows[i].end = round3(Math.min(safeTotal, windows[i].start + 0.4));
      }
    }
    windows[windows.length - 1].end = safeTotal;

    // Coalesce if scenes exceed maxBeats by merging shortest adjacent pair
    while (windows.length > maxBeats) {
      let shortestIdx = 0;
      let shortestDur = Infinity;
      for (let i = 0; i < windows.length - 1; i++) {
        const pairDur = windows[i + 1].end - windows[i].start;
        if (pairDur < shortestDur) {
          shortestDur = pairDur;
          shortestIdx = i;
        }
      }
      const a = windows[shortestIdx];
      const b = windows[shortestIdx + 1];
      windows.splice(shortestIdx, 2, {
        sceneId: `${a.sceneId}+${b.sceneId}`,
        start: a.start,
        end: b.end,
        descriptionMy: [a.descriptionMy, b.descriptionMy].filter(Boolean).join(' '),
        onScreenText: [...new Set([a.onScreenText, b.onScreenText].filter(Boolean))].join(' | '),
        characters: [...new Set([...a.characters, ...b.characters])],
      });
    }

    return windows.map((w, i) => {
      const dur = round3(Math.max(0.5, w.end - w.start));
      const overlappingText = cleanInputs
        .filter((s) => s.end > w.start && s.start < w.end)
        .map((s) => s.text)
        .join(' ')
        .trim();
      const baseWords = Math.max(4, Math.round(dur * 2.5));
      const combinedPrimary = [
        w.onScreenText ? `[ON-SCREEN: ${w.onScreenText}]` : '',
        overlappingText,
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
      return {
        id: `beat_${i + 1}`,
        sceneId: w.sceneId,
        start: w.start,
        end: w.end,
        duration: dur,
        contextText:
          combinedPrimary ||
          w.descriptionMy ||
          `Scene part ${i + 1} (${w.start.toFixed(1)}s - ${w.end.toFixed(1)}s)`,
        sceneDescriptionMy: w.descriptionMy || undefined,
        ...(w.onScreenText ? { onScreenText: w.onScreenText } : {}),
        characters: w.characters.length > 0 ? w.characters : undefined,
        storyStage: assignStage(i, windows.length),
        maxMyanmarWords: scaleWordBudgetForVoiceSpeed(baseWords, voiceSpeed),
      };
    });
  }

  // Fallback chronological partition: keep <=32s identical to legacy behavior,
  // and scale smoothly up to maxBeats for longer multi-minute videos (e.g., 173s -> 22 beats)
  const rawBeatTarget =
    safeTotal <= 32
      ? Math.round(safeTotal / 4)
      : Math.max(8, Math.round(safeTotal / 8));
  const targetBeatCount = Math.min(maxBeats, Math.max(2, rawBeatTarget));
  const beatDur = safeTotal / targetBeatCount;

  const beats: RecapBeat[] = [];
  for (let i = 0; i < targetBeatCount; i++) {
    const start = round3(i * beatDur);
    const end = i === targetBeatCount - 1 ? safeTotal : round3((i + 1) * beatDur);
    const dur = round3(Math.max(0.5, end - start));

    const overlappingText = cleanInputs
      .filter((s) => s.end > start && s.start < end)
      .map((s) => s.text)
      .join(' ')
      .trim();

    const baseWords = Math.max(4, Math.round(dur * 2.5));
    beats.push({
      id: `beat_${i + 1}`,
      sceneId: `scene_${i + 1}`,
      start,
      end,
      duration: dur,
      storyStage: assignStage(i, targetBeatCount),
      contextText: overlappingText || `Scene part ${i + 1} (${start.toFixed(1)}s - ${end.toFixed(1)}s)`,
      maxMyanmarWords: scaleWordBudgetForVoiceSpeed(baseWords, voiceSpeed),
    });
  }

  return beats;
}

/**
 * Tool 1 (Movie Recap): distributes continuous recap beats proportionally across the final AI voice
 * duration [0, totalTargetDuration] by character weight so captions match the whole-video AI narration.
 */
export function buildProportionalCaptionsForDuration(
  items: Array<{ id?: string; text: string; emoji?: string }>,
  totalTargetDuration: number
): CaptionSegment[] {
  const clean = items.filter((it) => String(it.text || '').trim().length > 0);
  if (clean.length === 0) return [];

  const safeTotal = Math.max(0.5, Number.isFinite(totalTargetDuration) ? totalTargetDuration : 12);
  const weights = clean.map((it) => Math.max(4, Array.from(String(it.text).trim()).length));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let cursor = 0;
  return clean.map((it, idx) => {
    const portion = (weights[idx] / totalWeight) * safeTotal;
    const start = round3(cursor);
    const end = idx === clean.length - 1 ? round3(safeTotal) : round3(Math.min(safeTotal, cursor + portion));
    cursor = end;
    return {
      id: it.id || `cap_${idx + 1}`,
      start,
      end: round3(Math.max(start + 0.25, end)),
      text: String(it.text).trim(),
      emoji: String(it.emoji || '🎬').trim() || '🎬',
    };
  });
}

/**
 * Tool 3 (Captions Only): builds synced dynamic Myanmar captions strictly locked to original
 * speaking timestamps without altering speed or adding AI voice.
 */
export function buildOriginalAudioCaptions(
  segments: Array<{ id?: string; start: number; end: number; text: string; emoji?: string; originalText?: string }>
): CaptionSegment[] {
  return buildSyncedCaptionsFromSegments(segments);
}

/**
 * Tool 2 (Myanmar Dubbing): computes per-segment video speed factors ONLY for speaking segments
 * to match each speaking segment's AI voice duration. Silence segments ALWAYS stay strictly at 1.0x.
 */
export function computeSegmentAwareTimelinePlan(
  timeline: VideoTimelineSegment[],
  voiceDurationsById: Record<string, number>,
  voiceSpeed: VoiceSpeed = 'normal'
): SegmentAwareTimelinePlan {
  let outCursor = 0;
  let totalOrig = 0;
  let totalAiVoice = 0;
  let totalSilence = 0;
  let speakCount = 0;
  let silenceCount = 0;
  let origSpeakingDurSum = 0;

  const plannedSegments: VideoTimelineSegment[] = [];
  const syncedCaptions: CaptionSegment[] = [];

  for (const seg of timeline) {
    const origDur = Math.max(0.05, Number(seg.duration || seg.end - seg.start));
    totalOrig += origDur;

    if (seg.kind === 'silence') {
      silenceCount += 1;
      totalSilence += origDur;
      const outStart = round3(outCursor);
      const outEnd = round3(outCursor + origDur);
      outCursor = outEnd;
      plannedSegments.push({
        ...seg,
        myanmarText: '',
        emoji: '',
        aiVoiceDuration: 0,
        setptsFactor: 1.0,
        videoPlaybackRate: 1.0,
        outputStart: outStart,
        outputEnd: outEnd,
      });
      continue;
    }

    speakCount += 1;
    origSpeakingDurSum += origDur;
    const measuredVoice = Number(voiceDurationsById[seg.id] ?? seg.aiVoiceDuration ?? 0);
    const hasVoice = Number.isFinite(measuredVoice) && measuredVoice > 0.05;
    const numericRate = resolveVoiceSpeedNumeric(voiceSpeed);
    const fallbackFactor =
      voiceSpeed === 'slow'
        ? 1.35
        : voiceSpeed === 'fast'
          ? 0.72
          : numericRate > 1.01
            ? 1.0 / numericRate
            : 1.0;
    const targetDur = hasVoice ? measuredVoice : origDur * fallbackFactor;
    const setptsFactor = Math.min(10.0, Math.max(0.1, targetDur / origDur));
    const playbackRate = origDur / targetDur;

    if (hasVoice) {
      totalAiVoice += targetDur;
    }

    const outStart = round3(outCursor);
    const outEnd = round3(outCursor + targetDur);
    outCursor = outEnd;

    plannedSegments.push({
      ...seg,
      aiVoiceDuration: round3(hasVoice ? targetDur : 0),
      setptsFactor: Number(setptsFactor.toFixed(6)),
      videoPlaybackRate: Number(playbackRate.toFixed(2)),
      outputStart: outStart,
      outputEnd: outEnd,
    });

    const captionText = String(seg.myanmarText || seg.text || '').trim();
    if (captionText) {
      syncedCaptions.push({
        id: `cap_${seg.id}`,
        start: round3(outStart),
        end: round3(Math.max(outStart + 0.25, outEnd)),
        text: captionText,
        emoji: seg.emoji || '🎬',
      });
    }
  }

  const avgSpeakingPlaybackRate =
    totalAiVoice > 0 && origSpeakingDurSum > 0
      ? Number((origSpeakingDurSum / totalAiVoice).toFixed(2))
      : 1.0;

  return {
    segments: plannedSegments,
    syncedCaptions,
    totalOriginalDuration: round3(totalOrig),
    totalFinalDuration: round3(outCursor),
    totalAiVoiceDuration: round3(totalAiVoice),
    totalPreservedSilenceDuration: round3(totalSilence),
    speakingSegmentCount: speakCount,
    silenceSegmentCount: silenceCount,
    avgSpeakingPlaybackRate,
  };
}

export interface DubbingSegmentAudioFit {
  targetDuration: number;
  rawVoiceDuration: number;
  tempoRatio: number;
  atempoFilter: string | null;
  trailingSilenceSeconds: number;
}

/**
 * Fits a synthesized speaking segment's audio strictly inside its original video window [start, end]
 * without ever speeding up, slowing down, or cutting short the video itself.
 */
export function computeDubbingSegmentAudioFit(
  rawVoiceDuration: number,
  targetWindowDuration: number
): DubbingSegmentAudioFit {
  const target = Math.max(0.15, Number.isFinite(targetWindowDuration) ? targetWindowDuration : 1.0);
  const raw = Math.max(0.05, Number.isFinite(rawVoiceDuration) ? rawVoiceDuration : target);

  if (raw > target + 0.02) {
    const ratio = Math.min(4.0, Math.max(1.0, raw / target));
    return {
      targetDuration: round3(target),
      rawVoiceDuration: round3(raw),
      tempoRatio: Number(ratio.toFixed(4)),
      atempoFilter: buildAtempoFilterChain(ratio),
      trailingSilenceSeconds: 0,
    };
  }

  return {
    targetDuration: round3(target),
    rawVoiceDuration: round3(raw),
    tempoRatio: 1.0,
    atempoFilter: null,
    trailingSilenceSeconds: round3(Math.max(0, target - raw)),
  };
}

/**
 * Tool 2 (Myanmar Dubbing — Duration-Locked 1.0x Sync):
 * Preserves 100% of the original video speed (1.0x) and exact original video duration from start to finish.
 * Speaking segments never speed up or cut the video short; each dubbed voice line fits inside its exact
 * original [start, end] window so audio, captions, and video remain synchronized end-to-end.
 */
export function computeDurationLockedDubbingPlan(
  timeline: VideoTimelineSegment[],
  voiceDurationsById: Record<string, number>
): SegmentAwareTimelinePlan {
  let totalOrig = 0;
  let totalAiVoice = 0;
  let totalSilence = 0;
  let speakCount = 0;
  let silenceCount = 0;

  const plannedSegments: VideoTimelineSegment[] = [];
  const syncedCaptions: CaptionSegment[] = [];

  for (const seg of timeline) {
    const start = round3(Math.max(0, Number(seg.start || 0)));
    const end = round3(Math.max(start + 0.05, Number(seg.end || start + 0.05)));
    const origDur = round3(end - start);
    totalOrig += origDur;

    if (seg.kind === 'silence') {
      silenceCount += 1;
      totalSilence += origDur;
      plannedSegments.push({
        ...seg,
        start,
        end,
        duration: origDur,
        myanmarText: '',
        emoji: '',
        aiVoiceDuration: 0,
        setptsFactor: 1.0,
        videoPlaybackRate: 1.0,
        outputStart: start,
        outputEnd: end,
      });
      continue;
    }

    speakCount += 1;
    const measuredVoice = Number(voiceDurationsById[seg.id] ?? seg.aiVoiceDuration ?? 0);
    const hasVoice = Number.isFinite(measuredVoice) && measuredVoice > 0.03;
    if (hasVoice) {
      totalAiVoice += origDur;
    }

    plannedSegments.push({
      ...seg,
      start,
      end,
      duration: origDur,
      aiVoiceDuration: hasVoice ? origDur : 0,
      setptsFactor: 1.0,
      videoPlaybackRate: 1.0,
      outputStart: start,
      outputEnd: end,
    });

    const captionText = String(seg.myanmarText || seg.text || '').trim();
    if (captionText) {
      syncedCaptions.push({
        id: `cap_${seg.id}`,
        start,
        end: round3(Math.max(start + 0.2, end)),
        text: captionText,
        emoji: seg.emoji || '🎬',
      });
    }
  }

  const exactDuration = round3(totalOrig);

  return {
    segments: plannedSegments,
    syncedCaptions,
    totalOriginalDuration: exactDuration,
    totalFinalDuration: exactDuration,
    totalAiVoiceDuration: round3(totalAiVoice),
    totalPreservedSilenceDuration: round3(totalSilence),
    speakingSegmentCount: speakCount,
    silenceSegmentCount: silenceCount,
    avgSpeakingPlaybackRate: 1.0,
  };
}

export const DEFAULT_AUTO_SILENCE_CUT_CONFIG: AutoSilenceCutConfig = {
  enabled: true,
  noiseThresholdDb: -35,
  minSilenceDuration: 0.45,
  paddingSeconds: 0.08,
};

export function sanitizeAutoSilenceCutConfig(raw: unknown): AutoSilenceCutConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = obj.enabled === undefined ? true : Boolean(obj.enabled);
  const rawDb = Number(obj.noiseThresholdDb);
  const noiseThresholdDb = Number.isFinite(rawDb)
    ? Math.round(Math.min(-18, Math.max(-55, rawDb)))
    : DEFAULT_AUTO_SILENCE_CUT_CONFIG.noiseThresholdDb;
  const rawMinDur = Number(obj.minSilenceDuration);
  const minSilenceDuration = Number.isFinite(rawMinDur)
    ? Math.round(Math.min(3.0, Math.max(0.15, rawMinDur)) * 100) / 100
    : DEFAULT_AUTO_SILENCE_CUT_CONFIG.minSilenceDuration;
  const rawPad = Number(obj.paddingSeconds);
  const paddingSeconds = Number.isFinite(rawPad)
    ? Math.round(Math.min(0.3, Math.max(0, rawPad)) * 100) / 100
    : DEFAULT_AUTO_SILENCE_CUT_CONFIG.paddingSeconds;

  return {
    enabled,
    noiseThresholdDb,
    minSilenceDuration,
    paddingSeconds,
  };
}

/**
 * Computes audible segments to keep after automatically cutting silent intervals detected by FFmpeg.
 * Safeguards against 0-duration outputs by keeping the full clip if <0.35s would remain.
 */
export function computeKeepAudioSegmentsFromSilences(
  totalDuration: number,
  silences: SilenceInterval[],
  config: AutoSilenceCutConfig
): SilenceCutPlan {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(totalDuration) ? totalDuration : 12));
  const fallbackFull: SilenceCutPlan = {
    keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
    removedSilences: [],
    originalDuration: safeTotal,
    trimmedDuration: safeTotal,
    removedDuration: 0,
    didCut: false,
  };

  if (!config.enabled || !Array.isArray(silences) || silences.length === 0) {
    return fallbackFull;
  }

  // 1. Filter qualifying silent regions >= minSilenceDuration & merge overlapping silences
  const qualifying = silences
    .map((s) => ({
      start: Math.max(0, Math.min(safeTotal, Number(s.start || 0))),
      end: Math.max(0, Math.min(safeTotal, Number(s.end || 0))),
    }))
    .filter((s) => s.end - s.start >= config.minSilenceDuration)
    .sort((a, b) => a.start - b.start);

  if (qualifying.length === 0) {
    return fallbackFull;
  }

  const mergedSilences: Array<{ start: number; end: number }> = [];
  for (const s of qualifying) {
    const prev = mergedSilences[mergedSilences.length - 1];
    if (prev && s.start <= prev.end + 0.05) {
      prev.end = Math.max(prev.end, s.end);
    } else {
      mergedSilences.push({ start: s.start, end: s.end });
    }
  }

  // 2. Build complementary audible intervals
  const rawKept: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const sil of mergedSilences) {
    if (sil.start - cursor > 0.05) {
      rawKept.push({ start: cursor, end: sil.start });
    }
    cursor = Math.max(cursor, sil.end);
  }
  if (safeTotal - cursor > 0.05) {
    rawKept.push({ start: cursor, end: safeTotal });
  }

  if (rawKept.length === 0) {
    return fallbackFull;
  }

  // 3. Apply natural padding around kept audio & coalesce tiny micro-gaps (< 0.14s)
  const pad = Math.max(0, config.paddingSeconds);
  const padded = rawKept.map((seg) => ({
    start: Math.max(0, seg.start - pad),
    end: Math.min(safeTotal, seg.end + pad),
  }));

  const mergedKept: KeepAudioSegment[] = [];
  for (const seg of padded) {
    const prev = mergedKept[mergedKept.length - 1];
    if (prev && seg.start - prev.end < 0.14) {
      prev.end = round3(Math.max(prev.end, seg.end));
      prev.duration = round3(prev.end - prev.start);
    } else if (seg.end - seg.start >= 0.15) {
      const s = round3(seg.start);
      const e = round3(seg.end);
      mergedKept.push({ start: s, end: e, duration: round3(e - s) });
    }
  }

  const trimmedDuration = round3(mergedKept.reduce((acc, seg) => acc + seg.duration, 0));
  if (mergedKept.length === 0 || trimmedDuration < 0.35) {
    return fallbackFull;
  }

  // 4. Derive exact removed silence intervals from gaps between final kept segments
  const removedSilences: SilenceInterval[] = [];
  let gapCursor = 0;
  for (const seg of mergedKept) {
    if (seg.start - gapCursor >= 0.1) {
      const d = round3(seg.start - gapCursor);
      removedSilences.push({
        start: round3(gapCursor),
        end: seg.start,
        duration: d,
        midpoint: round3((gapCursor + seg.start) / 2),
      });
    }
    gapCursor = seg.end;
  }
  if (safeTotal - gapCursor >= 0.1) {
    const d = round3(safeTotal - gapCursor);
    removedSilences.push({
      start: round3(gapCursor),
      end: safeTotal,
      duration: d,
      midpoint: round3((gapCursor + safeTotal) / 2),
    });
  }

  const removedDuration = round3(Math.max(0, safeTotal - trimmedDuration));
  if (removedSilences.length === 0 || removedDuration < 0.15) {
    return fallbackFull;
  }

  return {
    keptSegments: mergedKept,
    removedSilences,
    originalDuration: safeTotal,
    trimmedDuration,
    removedDuration,
    didCut: true,
  };
}

/**
 * Maps an original video timestamp onto the concatenated silence-cut timeline.
 */
export function remapTimestampForSilenceCut(
  timestamp: number,
  keptSegments: KeepAudioSegment[]
): number {
  if (!Array.isArray(keptSegments) || keptSegments.length === 0) {
    return round3(Math.max(0, timestamp));
  }
  const t = Math.max(0, Number.isFinite(timestamp) ? timestamp : 0);
  let outCursor = 0;

  for (const seg of keptSegments) {
    if (t <= seg.start) {
      return round3(outCursor);
    }
    if (t <= seg.end) {
      return round3(outCursor + (t - seg.start));
    }
    outCursor += seg.duration;
  }

  return round3(outCursor);
}

/**
 * Remaps captions to stay frame-locked with the video after silent intervals are removed.
 */
export function remapCaptionsForSilenceCut(
  captions: CaptionSegment[],
  keptSegments: KeepAudioSegment[]
): CaptionSegment[] {
  if (!Array.isArray(captions) || captions.length === 0 || keptSegments.length === 0) {
    return captions;
  }
  const totalTrimmed = round3(keptSegments.reduce((sum, s) => sum + s.duration, 0));
  const remapped: CaptionSegment[] = [];

  for (const cap of captions) {
    const overlapsAnyKept = keptSegments.some((seg) => cap.end > seg.start + 0.05 && cap.start < seg.end - 0.05);
    if (!overlapsAnyKept) continue;

    const mappedStart = remapTimestampForSilenceCut(cap.start, keptSegments);
    const mappedEnd = remapTimestampForSilenceCut(cap.end, keptSegments);
    const safeStart = round3(Math.max(0, Math.min(totalTrimmed - 0.2, mappedStart)));
    const safeEnd = round3(Math.min(totalTrimmed, Math.max(safeStart + 0.25, mappedEnd)));
    if (safeEnd <= safeStart + 0.05) continue;

    remapped.push({
      ...cap,
      start: safeStart,
      end: safeEnd,
    });
  }

  return remapped;
}

/**
 * Builds FFmpeg trim + concat filter stages for keeping only non-silent intervals cleanly.
 */
export function buildSilenceCutFfmpegFilter(params: {
  keptSegments: KeepAudioSegment[];
  includeSourceAudio?: boolean;
  externalAudioInputLabel?: string | null;
  videoInputLabel?: string;
  outVideoLabel?: string;
  outAudioLabel?: string;
  outExternalAudioLabel?: string;
}): string[] {
  const {
    keptSegments,
    includeSourceAudio = false,
    externalAudioInputLabel = null,
    videoInputLabel = '[0:v]',
    outVideoLabel = '[v_cut]',
    outAudioLabel = '[a_cut]',
    outExternalAudioLabel = '[a_ext_cut]',
  } = params;

  if (!keptSegments || keptSegments.length === 0) return [];
  const filters: string[] = [];
  const n = keptSegments.length;

  // Video segments
  if (n === 1) {
    const seg = keptSegments[0];
    filters.push(
      `${videoInputLabel}trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},setpts=PTS-STARTPTS,fps=25,format=yuv420p,setsar=1${outVideoLabel}`
    );
  } else {
    const vSplitLabels = keptSegments.map((_, i) => `[vcut_in_${i}]`).join('');
    filters.push(`${videoInputLabel}fps=25,format=yuv420p,setsar=1,split=${n}${vSplitLabels}`);
    const vConcatInputs: string[] = [];
    for (let i = 0; i < n; i++) {
      const seg = keptSegments[i];
      filters.push(
        `[vcut_in_${i}]trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},setpts=PTS-STARTPTS[vcut_seg_${i}]`
      );
      vConcatInputs.push(`[vcut_seg_${i}]`);
    }
    filters.push(`${vConcatInputs.join('')}concat=n=${n}:v=1:a=0${outVideoLabel}`);
  }

  // Optional source audio track trimmed at identical segment bounds
  if (includeSourceAudio) {
    if (n === 1) {
      const seg = keptSegments[0];
      filters.push(
        `[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS${outAudioLabel}`
      );
    } else {
      const aSplitLabels = keptSegments.map((_, i) => `[acut_in_${i}]`).join('');
      filters.push(`[0:a]aresample=48000,aformat=channel_layouts=stereo,asplit=${n}${aSplitLabels}`);
      const aConcatInputs: string[] = [];
      for (let i = 0; i < n; i++) {
        const seg = keptSegments[i];
        filters.push(
          `[acut_in_${i}]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS[acut_seg_${i}]`
        );
        aConcatInputs.push(`[acut_seg_${i}]`);
      }
      filters.push(`${aConcatInputs.join('')}concat=n=${n}:v=0:a=1${outAudioLabel}`);
    }
  }

  // Optional external TTS audio track trimmed at identical segment bounds (e.g., duration-locked dubbing)
  if (externalAudioInputLabel) {
    if (n === 1) {
      const seg = keptSegments[0];
      filters.push(
        `${externalAudioInputLabel}aresample=48000,aformat=channel_layouts=mono,atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS${outExternalAudioLabel}`
      );
    } else {
      const eSplitLabels = keptSegments.map((_, i) => `[ecut_in_${i}]`).join('');
      filters.push(`${externalAudioInputLabel}aresample=48000,aformat=channel_layouts=mono,asplit=${n}${eSplitLabels}`);
      const eConcatInputs: string[] = [];
      for (let i = 0; i < n; i++) {
        const seg = keptSegments[i];
        filters.push(
          `[ecut_in_${i}]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS[ecut_seg_${i}]`
        );
        eConcatInputs.push(`[ecut_seg_${i}]`);
      }
      filters.push(`${eConcatInputs.join('')}concat=n=${n}:v=0:a=1${outExternalAudioLabel}`);
    }
  }

  return filters;
}

export interface UniformDubbingScheduledSlot {
  segmentId: string;
  originalStart: number;
  originalEnd: number;
  actualStart: number;
  actualEnd: number;
  rawVoiceDuration: number;
  fittedDuration: number;
  tempoRatio: number;
  atempoFilter: string | null;
  text: string;
  emoji: string;
}

export interface UniformDubbingScheduleResult {
  slots: UniformDubbingScheduledSlot[];
  baseUniformTempo: number;
  maxTempoApplied: number;
  totalDuration: number;
  syncedCaptions: CaptionSegment[];
  speechIntervals: Array<{ start: number; end: number }>;
}

/**
 * Schedules dubbing speech tracks with a steady, natural uniform voice speed across the whole video:
 * 1) Borrows slack from adjacent silence gaps (leaving a small breathing buffer before the next speaking turn)
 *    so sentences play at a consistent natural pace instead of speeding up and slowing down per cue.
 * 2) If dense dialogue still exceeds available windows, computes a single shared base tempo across all
 *    segments so narrator cadence stays smooth and consistent end-to-end.
 */
export function computeUniformDubbingSchedule(
  timeline: VideoTimelineSegment[],
  rawVoiceDurationsById: Record<string, number>,
  options?: { minBreathGapSec?: number; maxBaseUniformTempo?: number }
): UniformDubbingScheduleResult {
  const minGap = Math.max(0.05, options?.minBreathGapSec ?? 0.12);
  const maxBaseTempo = Math.min(1.5, Math.max(1.05, options?.maxBaseUniformTempo ?? 1.25));

  const safeTotal = round3(
    timeline.length > 0
      ? Math.max(0.5, Number(timeline[timeline.length - 1].end || 0))
      : 0.5
  );

  const speakingList = timeline.filter(
    (s) => s.kind === 'speaking' && (rawVoiceDurationsById[s.id] ?? 0) > 0.05
  );

  if (speakingList.length === 0) {
    return {
      slots: [],
      baseUniformTempo: 1.0,
      maxTempoApplied: 1.0,
      totalDuration: safeTotal,
      syncedCaptions: [],
      speechIntervals: [],
    };
  }

  // Compute maximum contiguous window each segment can borrow from trailing silence
  const expandedBounds = speakingList.map((seg, idx) => {
    const start = Math.max(0, Number(seg.start || 0));
    const origEnd = Math.min(safeTotal, Math.max(start + 0.15, Number(seg.end || start + 0.15)));
    const nextStart =
      idx + 1 < speakingList.length ? Number(speakingList[idx + 1].start || safeTotal) : safeTotal;
    const maxEnd =
      idx + 1 < speakingList.length
        ? Math.min(safeTotal, Math.max(origEnd, nextStart - minGap))
        : safeTotal;
    const rawDur = Math.max(0.05, Number(rawVoiceDurationsById[seg.id] || (origEnd - start)));
    return {
      seg,
      start,
      origEnd,
      maxEnd,
      availableDur: Math.max(0.15, maxEnd - start),
      rawDur,
    };
  });

  // Compute ONE shared uniform base tempo across the whole video when total speech exceeds slack
  const sumRaw = expandedBounds.reduce((acc, b) => acc + b.rawDur, 0);
  const sumAvail = expandedBounds.reduce((acc, b) => acc + b.availableDur, 0);
  const needsGlobalAdjustment = expandedBounds.some((b) => b.rawDur > b.availableDur + 0.04);
  const baseUniformTempo = needsGlobalAdjustment
    ? Number(Math.min(maxBaseTempo, Math.max(1.0, sumRaw / Math.max(0.25, sumAvail))).toFixed(4))
    : 1.0;

  const slots: UniformDubbingScheduledSlot[] = [];
  let cursor = 0;
  let maxTempoApplied = baseUniformTempo;

  for (let i = 0; i < expandedBounds.length; i++) {
    const item = expandedBounds[i];
    // Borrow slight leading silence if segment overflows trailing window
    const targetDurAtBase = item.rawDur / baseUniformTempo;
    let actualStart = Math.max(cursor, item.start);
    if (actualStart + targetDurAtBase > item.maxEnd && cursor < item.start) {
      const neededShift = actualStart + targetDurAtBase - item.maxEnd;
      actualStart = Math.max(cursor, item.start - neededShift);
    }

    const windowAvail = Math.max(0.15, item.maxEnd - actualStart);
    let tempoRatio = baseUniformTempo;
    let fittedDuration = targetDurAtBase;

    if (targetDurAtBase > windowAvail + 0.02) {
      tempoRatio = Math.min(2.2, Math.max(baseUniformTempo, item.rawDur / windowAvail));
      fittedDuration = windowAvail;
    }

    const roundedRatio = Number(tempoRatio.toFixed(4));
    if (roundedRatio > maxTempoApplied) {
      maxTempoApplied = roundedRatio;
    }

    const actualEnd = round3(Math.min(safeTotal, actualStart + fittedDuration));
    const safeFitted = round3(Math.max(0.15, actualEnd - round3(actualStart)));
    cursor = round3(Math.min(safeTotal, actualEnd + minGap));

    slots.push({
      segmentId: item.seg.id,
      originalStart: round3(item.start),
      originalEnd: round3(item.origEnd),
      actualStart: round3(actualStart),
      actualEnd,
      rawVoiceDuration: round3(item.rawDur),
      fittedDuration: safeFitted,
      tempoRatio: roundedRatio,
      atempoFilter: Math.abs(roundedRatio - 1.0) >= 0.02 ? buildAtempoFilterChain(roundedRatio) : null,
      text: String(item.seg.myanmarText || item.seg.text || '').trim(),
      emoji: String(item.seg.emoji || '🎬').trim() || '🎬',
    });
  }

  const syncedCaptions: CaptionSegment[] = slots
    .filter((s) => s.text.length > 0)
    .map((s) => ({
      id: `cap_${s.segmentId}`,
      start: s.actualStart,
      end: round3(Math.max(s.actualStart + 0.25, s.actualEnd)),
      text: s.text,
      emoji: s.emoji,
    }));

  const speechIntervals = slots.map((s) => ({ start: s.actualStart, end: s.actualEnd }));

  return {
    slots,
    baseUniformTempo: Number(baseUniformTempo.toFixed(4)),
    maxTempoApplied: Number(maxTempoApplied.toFixed(4)),
    totalDuration: safeTotal,
    syncedCaptions,
    speechIntervals,
  };
}

/**
 * Ensures Auto Silence Cut keeps EVERY active dubbed Burmese speech interval untouched
 * while still trimming pure silent dead air outside spoken sentences.
 */
export function protectSpeechIntervalsInKeptSegments(
  keptSegments: KeepAudioSegment[],
  speechIntervals: Array<{ start: number; end: number }>,
  totalDuration: number
): SilenceCutPlan {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(totalDuration) ? totalDuration : 12));
  const rawCombined: Array<{ start: number; end: number }> = [
    ...keptSegments.map((s) => ({
      start: Math.max(0, Math.min(safeTotal, Number(s.start || 0))),
      end: Math.max(0, Math.min(safeTotal, Number(s.end || 0))),
    })),
    ...speechIntervals.map((sp) => ({
      start: Math.max(0, Math.min(safeTotal, Number(sp.start || 0) - 0.05)),
      end: Math.max(0, Math.min(safeTotal, Number(sp.end || 0) + 0.08)),
    })),
  ]
    .filter((s) => s.end > s.start + 0.05)
    .sort((a, b) => a.start - b.start);

  if (rawCombined.length === 0) {
    return {
      keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
      removedSilences: [],
      originalDuration: safeTotal,
      trimmedDuration: safeTotal,
      removedDuration: 0,
      didCut: false,
    };
  }

  const mergedKept: KeepAudioSegment[] = [];
  for (const seg of rawCombined) {
    const prev = mergedKept[mergedKept.length - 1];
    if (prev && seg.start <= prev.end + 0.14) {
      prev.end = round3(Math.max(prev.end, seg.end));
      prev.duration = round3(prev.end - prev.start);
    } else {
      const s = round3(seg.start);
      const e = round3(seg.end);
      mergedKept.push({ start: s, end: e, duration: round3(e - s) });
    }
  }

  const trimmedDuration = round3(mergedKept.reduce((sum, s) => sum + s.duration, 0));
  const removedSilences: SilenceInterval[] = [];
  let gapCursor = 0;
  for (const seg of mergedKept) {
    if (seg.start - gapCursor >= 0.15) {
      removedSilences.push({
        start: round3(gapCursor),
        end: seg.start,
        duration: round3(seg.start - gapCursor),
        midpoint: round3((gapCursor + seg.start) / 2),
      });
    }
    gapCursor = seg.end;
  }
  if (safeTotal - gapCursor >= 0.15) {
    removedSilences.push({
      start: round3(gapCursor),
      end: safeTotal,
      duration: round3(safeTotal - gapCursor),
      midpoint: round3((gapCursor + safeTotal) / 2),
    });
  }

  const removedDuration = round3(Math.max(0, safeTotal - trimmedDuration));
  if (removedSilences.length === 0 || removedDuration < 0.15) {
    return {
      keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
      removedSilences: [],
      originalDuration: safeTotal,
      trimmedDuration: safeTotal,
      removedDuration: 0,
      didCut: false,
    };
  }

  return {
    keptSegments: mergedKept,
    removedSilences,
    originalDuration: safeTotal,
    trimmedDuration,
    removedDuration,
    didCut: true,
  };
}

export interface LockedVideoRecapSlot {
  beatId: string;
  sceneId: string;
  sceneStart: number;
  sceneEnd: number;
  actualStart: number;
  actualEnd: number;
  rawVoiceDuration: number;
  targetBeatDuration: number;
  fittedDuration: number;
  tempoRatio: number;
  atempoFilter: string | null;
  setptsFactor: number;
  videoPlaybackRate: number;
  alignmentStatus: RecapSceneMapping['alignmentStatus'];
  text: string;
  emoji: string;
}

export interface LockedVideoRecapScheduleResult {
  slots: LockedVideoRecapSlot[];
  videoPlaybackRate: number; // Overall average video speed matching AI voice
  setptsFactor: number; // Overall average setpts factor
  originalVideoDuration: number;
  totalOutputDuration: number; // Exact voice-synced output video & audio duration
  targetRecapDuration: number; // 0.90 * originalVideoDuration (script pacing guide)
  actualRawTtsDuration: number;
  actualFittedTtsDuration: number;
  durationDiffSeconds: number;
  coverageRatio: number;
  underfilledBeatIds: string[];
  overflowBeatIds: string[];
  maxTempoApplied: number;
  syncedCaptions: CaptionSegment[];
}

/**
 * Movie Recap (AI Voice & Scene Auto-Synced):
 * Maps each beat's AI Burmese TTS narration cleanly to its corresponding chronological scene [sceneStart, sceneEnd]
 * and computes per-scene setptsFactor / videoPlaybackRate so every video scene adapts its speed
 * to stay 100% synchronized with the AI voice narration and visuals.
 */
export function computeVoiceSyncedVideoRecapSchedule(
  beats: RecapBeat[],
  rawVoiceDurationsById: Record<string, number>,
  totalVideoDuration: number,
  options?: {
    textsById?: Record<string, string>;
    emojisById?: Record<string, string>;
    sceneMappings?: RecapSceneMapping[];
    minGapSec?: number;
    maxSceneSpeedupRatio?: number;
    maxSceneSlowdownRatio?: number;
  }
): LockedVideoRecapScheduleResult {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(totalVideoDuration) ? totalVideoDuration : 12));
  const targetRecapDuration = round3(safeTotal * 0.9);
  const minGap = Math.max(0.03, options?.minGapSec ?? 0.08);
  const minSetpts = Math.max(0.15, 1 / Math.max(1.5, options?.maxSceneSpeedupRatio ?? 5.0));
  const maxSetpts = Math.min(6.0, Math.max(1.5, options?.maxSceneSlowdownRatio ?? 5.0));

  if (!Array.isArray(beats) || beats.length === 0) {
    return {
      slots: [],
      videoPlaybackRate: 1.0,
      setptsFactor: 1.0,
      originalVideoDuration: safeTotal,
      totalOutputDuration: safeTotal,
      targetRecapDuration,
      actualRawTtsDuration: 0,
      actualFittedTtsDuration: 0,
      durationDiffSeconds: round3(-targetRecapDuration),
      coverageRatio: 0,
      underfilledBeatIds: [],
      overflowBeatIds: [],
      maxTempoApplied: 1.0,
      syncedCaptions: [],
    };
  }

  const mappingByBeatId = new Map<string, RecapSceneMapping>(
    (options?.sceneMappings || []).map((m) => [m.beatId, m])
  );

  const slots: LockedVideoRecapSlot[] = [];
  const underfilledBeatIds: string[] = [];
  const overflowBeatIds: string[] = [];

  let cursor = 0;
  let actualRawSum = 0;
  let actualFittedSum = 0;
  let maxTempoApplied = 1.0;

  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i];
    const mapped = mappingByBeatId.get(beat.id) || options?.sceneMappings?.[i];
    const useMappedWindow = Boolean(
      mapped &&
        (mapped.sceneMatchMode === 'character_visual_strict' ||
          mapped.sceneMatchMode === 'character_partial_strict') &&
        Number.isFinite(mapped.startTime) &&
        Number.isFinite(mapped.endTime) &&
        mapped.endTime > mapped.startTime + 0.15
    );
    const effectiveSceneId = (useMappedWindow ? mapped?.sceneId : beat.sceneId) || beat.sceneId || `scene_${i + 1}`;
    const rawSceneStart = useMappedWindow ? Number(mapped!.startTime) : Number(beat.start || 0);
    const rawSceneEnd = useMappedWindow ? Number(mapped!.endTime) : Number(beat.end || safeTotal);

    const sceneStart = round3(Math.max(0, Math.min(safeTotal - 0.15, rawSceneStart)));
    const sceneEnd = round3(Math.min(safeTotal, Math.max(sceneStart + 0.15, rawSceneEnd)));
    const sceneDur = Math.max(0.15, sceneEnd - sceneStart);
    const targetBeatDur = round3(sceneDur * 0.9);

    const rawDurInput = Number(rawVoiceDurationsById[beat.id] ?? 0);
    const hasAudio = Number.isFinite(rawDurInput) && rawDurInput > 0.05;
    const rawDur = hasAudio ? round3(rawDurInput) : 0;
    actualRawSum += rawDur;

    const isLast = i === beats.length - 1;
    const pauseAfter = isLast ? 0 : minGap;
    const text = String(options?.textsById?.[beat.id] ?? '').trim();
    const emoji = String(options?.emojisById?.[beat.id] ?? '🎬').trim() || '🎬';

    if (!hasAudio) {
      underfilledBeatIds.push(beat.id);
      const silentHold = round3(Math.max(0.25, Math.min(sceneDur, 2.0)));
      const slotStart = round3(cursor);
      const slotEnd = round3(slotStart + silentHold);
      cursor = slotEnd;
      const slotSetpts = Number(Math.min(maxSetpts, Math.max(minSetpts, silentHold / sceneDur)).toFixed(6));
      const slotRate = Number((sceneDur / silentHold).toFixed(2));

      slots.push({
        beatId: beat.id,
        sceneId: effectiveSceneId,
        sceneStart,
        sceneEnd,
        actualStart: slotStart,
        actualEnd: slotEnd,
        rawVoiceDuration: 0,
        targetBeatDuration: targetBeatDur,
        fittedDuration: 0,
        tempoRatio: 1.0,
        atempoFilter: null,
        setptsFactor: slotSetpts,
        videoPlaybackRate: slotRate,
        alignmentStatus: 'missing_audio',
        text,
        emoji,
      });
      continue;
    }

    if (rawDur < targetBeatDur * 0.72) {
      underfilledBeatIds.push(beat.id);
    }

    // Keep AI TTS completely natural (tempoRatio = 1.0) whenever within sane visual slow/fast bounds.
    // Only apply bounded WSOLA compression if single-beat voice would slow video down past maxSetpts (e.g. 5x slower).
    const maxSlotVoice = Math.max(0.25, sceneDur * maxSetpts - pauseAfter);
    let tempoRatio = 1.0;
    let fittedDuration = rawDur;
    let alignmentStatus: RecapSceneMapping['alignmentStatus'] = 'aligned';

    if (rawDur > maxSlotVoice + 0.02) {
      tempoRatio = Number(Math.min(1.85, rawDur / maxSlotVoice).toFixed(4));
      fittedDuration = round3(rawDur / tempoRatio);
      alignmentStatus = 'overflow_warning';
      overflowBeatIds.push(beat.id);
    } else if (rawDur > sceneDur * 2.5) {
      // Flag extreme monologue >2.5x scene length for optional script tightening while keeping natural speech
      overflowBeatIds.push(beat.id);
    }

    if (tempoRatio > maxTempoApplied) {
      maxTempoApplied = tempoRatio;
    }

    // Ensure scene speed never exceeds maxSceneSpeedupRatio (minSetpts) so short phrases don't become a blur
    const minSlotDur = round3(sceneDur * minSetpts);
    const slotTotalDur = round3(Math.max(fittedDuration + pauseAfter, minSlotDur));

    const actualStart = round3(cursor);
    const actualEnd = round3(actualStart + slotTotalDur);
    cursor = actualEnd;
    actualFittedSum += fittedDuration;

    const slotSetpts = Number(Math.min(maxSetpts, Math.max(minSetpts, slotTotalDur / sceneDur)).toFixed(6));
    const slotRate = Number((sceneDur / slotTotalDur).toFixed(2));

    slots.push({
      beatId: beat.id,
      sceneId: effectiveSceneId,
      sceneStart,
      sceneEnd,
      actualStart,
      actualEnd,
      rawVoiceDuration: rawDur,
      targetBeatDuration: targetBeatDur,
      fittedDuration,
      tempoRatio,
      atempoFilter: Math.abs(tempoRatio - 1.0) >= 0.02 ? buildAtempoFilterChain(tempoRatio) : null,
      setptsFactor: slotSetpts,
      videoPlaybackRate: slotRate,
      alignmentStatus,
      text,
      emoji,
    });
  }

  const syncedCaptions: CaptionSegment[] = slots
    .filter((s) => s.text.length > 0 && s.fittedDuration > 0)
    .map((s) => ({
      id: `cap_${s.beatId}`,
      start: s.actualStart,
      end: round3(s.actualStart + Math.max(0.2, s.fittedDuration)),
      text: s.text,
      emoji: s.emoji,
    }));

  const totalOutputDuration = round3(Math.max(0.5, cursor));
  const actualRawRounded = round3(actualRawSum);
  const actualFittedRounded = round3(actualFittedSum);
  const durationDiffSeconds = round3(actualFittedRounded - targetRecapDuration);
  const coverageRatio =
    targetRecapDuration > 0 ? Number((actualFittedRounded / targetRecapDuration).toFixed(3)) : 1;
  const overallPlaybackRate = Number(Math.max(0.15, Math.min(6.5, safeTotal / totalOutputDuration)).toFixed(2));
  const overallSetptsFactor = Number(Math.max(0.15, Math.min(6.5, totalOutputDuration / safeTotal)).toFixed(6));

  return {
    slots,
    videoPlaybackRate: overallPlaybackRate,
    setptsFactor: overallSetptsFactor,
    originalVideoDuration: safeTotal,
    totalOutputDuration,
    targetRecapDuration,
    actualRawTtsDuration: actualRawRounded,
    actualFittedTtsDuration: actualFittedRounded,
    durationDiffSeconds,
    coverageRatio,
    underfilledBeatIds,
    overflowBeatIds,
    maxTempoApplied: Number(maxTempoApplied.toFixed(4)),
    syncedCaptions,
  };
}

export const computeLockedVideoRecapSchedule = computeVoiceSyncedVideoRecapSchedule;

/**
 * Counts Burmese syllable/consonant units + Latin/digit words cleanly for dubbing pacing pre-checks.
 */
export function countBurmeseSyllablesApprox(text: string): number {
  const clean = String(text || '')
    .replace(/\[[^\]]{1,40}\]/g, ' ')
    .replace(/\([^)]{1,40}\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 0;

  // Approximate Burmese syllables: consonants/independent vowels/digits not acting as medial/virama tail
  const mmMatches = clean.match(/[\u1000-\u102A\u103F\u1040-\u1049](?!\u1039)/g);
  const mmSyllables = mmMatches ? mmMatches.length : 0;
  const nonMmWords = clean
    .replace(/[\u1000-\u109F]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w)).length;
  return mmSyllables + nonMmWords * 2;
}

export interface DubbingSyllablePacingCheck {
  syllables: number;
  estimatedSeconds: number;
  availableSeconds: number;
  fitsComfortably: boolean;
  tightFit: boolean;
  overflowRatio: number;
  adviceMy?: string;
}

/**
 * Pre-checks whether a Burmese dubbed line is likely to fit its spoken slot window at natural cadence
 * before TTS synthesis, avoiding frantic speed-up or clipped endings.
 */
export function checkDubbingSegmentSyllableFit(
  text: string,
  availableSeconds: number,
  speed: VoiceSpeed = 'normal'
): DubbingSyllablePacingCheck {
  const syllables = countBurmeseSyllablesApprox(text);
  const speedFactor = Math.max(0.75, Math.min(2.0, resolveVoiceSpeedNumeric(speed)));
  const syllablesPerSec = 4.15 * speedFactor;
  const estimatedSeconds = syllables > 0 ? round3(syllables / syllablesPerSec + 0.18) : 0;
  const safeAvail = Math.max(0.25, Number.isFinite(availableSeconds) ? availableSeconds : 1);
  const overflowRatio = Number((estimatedSeconds / safeAvail).toFixed(3));
  const tightFit = overflowRatio > 1.25;
  return {
    syllables,
    estimatedSeconds,
    availableSeconds: round3(safeAvail),
    fitsComfortably: !tightFit,
    tightFit,
    overflowRatio,
    ...(tightFit
      ? {
          adviceMy: `စာကြောင်းအရှည် (~${estimatedSeconds.toFixed(1)}s) သည် အချိန်ကွက် (${safeAvail.toFixed(1)}s) ထက် ကျော်လွန်နေပါသည် — စာသားတိုအောင်ပြင်ခြင်း သို့မဟုတ် ပြန်ထုတ်ခြင်း ပြုလုပ်နိုင်ပါသည်`,
        }
      : {}),
  };
}

export interface DubbingSilenceCutPlanResult {
  cutPlan: SilenceCutPlan;
  keptRangesBySegmentId: Record<string, KeepAudioSegment[]>;
  removedSilenceSegmentIds: string[];
}

/**
 * AI Dubbing Auto Silence Cut:
 * - ALWAYS removes EVERY timeline `kind === 'silence'` segment (never keeps any silence at 1.0x).
 * - Inside `kind === 'speaking'` segments, also removes any overlapping FFmpeg-detected silent/audio-less
 *   intervals (`>= minInternalSilenceSec`) while keeping `speechPaddingSec` around spoken edges.
 * - Falls back cleanly if `timeline` is not generated yet by using detected FFmpeg silences directly.
 */
export function buildDubbingSilenceCutPlan(params: {
  timeline: VideoTimelineSegment[];
  detectedSilences?: SilenceInterval[];
  totalDuration: number;
  minInternalSilenceSec?: number;
  speechPaddingSec?: number;
}): DubbingSilenceCutPlanResult {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(params.totalDuration) ? params.totalDuration : 12));
  const minInternal = Math.max(0.15, params.minInternalSilenceSec ?? 0.35);
  const pad = Math.max(0, Math.min(0.25, params.speechPaddingSec ?? 0.05));
  const timeline = Array.isArray(params.timeline) ? params.timeline : [];
  const rawDetected = Array.isArray(params.detectedSilences) ? params.detectedSilences : [];

  // Normalize and merge qualifying FFmpeg silences
  const normalizedSilences = rawDetected
    .map((s) => ({
      start: round3(Math.max(0, Math.min(safeTotal, Number(s.start || 0)))),
      end: round3(Math.max(0, Math.min(safeTotal, Number(s.end || 0)))),
    }))
    .filter((s) => s.end - s.start >= minInternal)
    .sort((a, b) => a.start - b.start);

  const mergedSilences: Array<{ start: number; end: number }> = [];
  for (const s of normalizedSilences) {
    const prev = mergedSilences[mergedSilences.length - 1];
    if (prev && s.start <= prev.end + 0.04) {
      prev.end = round3(Math.max(prev.end, s.end));
    } else {
      mergedSilences.push({ start: s.start, end: s.end });
    }
  }

  // Pre-transcription fallback: cut raw FFmpeg silences directly
  if (timeline.length === 0) {
    const cutPlan = computeKeepAudioSegmentsFromSilences(safeTotal, mergedSilences.map((s) => ({
      start: s.start,
      end: s.end,
      duration: round3(s.end - s.start),
      midpoint: round3((s.start + s.end) / 2),
    })), {
      enabled: true,
      noiseThresholdDb: -35,
      minSilenceDuration: minInternal,
      paddingSeconds: pad,
    });
    return {
      cutPlan,
      keptRangesBySegmentId: {},
      removedSilenceSegmentIds: [],
    };
  }

  const keptRangesBySegmentId: Record<string, KeepAudioSegment[]> = {};
  const removedSilenceSegmentIds: string[] = [];
  const rawAllKept: KeepAudioSegment[] = [];

  for (const seg of timeline) {
    if (seg.kind === 'silence') {
      removedSilenceSegmentIds.push(seg.id);
      continue;
    }

    const segStart = round3(Math.max(0, Math.min(safeTotal - 0.05, Number(seg.start || 0))));
    const segEnd = round3(Math.min(safeTotal, Math.max(segStart + 0.05, Number(seg.end || safeTotal))));
    if (segEnd - segStart < 0.05) continue;

    // Start with the speaking segment's full bounds and carve out internal silences
    let slices: Array<{ start: number; end: number }> = [{ start: segStart, end: segEnd }];
    for (const sil of mergedSilences) {
      if (sil.end <= segStart + 0.05 || sil.start >= segEnd - 0.05) continue;
      const cutStart = round3(Math.max(segStart, sil.start + pad));
      const cutEnd = round3(Math.min(segEnd, sil.end - pad));
      if (cutEnd - cutStart < minInternal) continue;

      const nextSlices: Array<{ start: number; end: number }> = [];
      for (const sl of slices) {
        if (cutEnd <= sl.start + 0.02 || cutStart >= sl.end - 0.02) {
          nextSlices.push(sl);
          continue;
        }
        if (cutStart - sl.start >= 0.12) {
          nextSlices.push({ start: sl.start, end: cutStart });
        }
        if (sl.end - cutEnd >= 0.12) {
          nextSlices.push({ start: cutEnd, end: sl.end });
        }
      }
      slices = nextSlices;
    }

    const hasExplicitText = String(seg.myanmarText || seg.text || '').trim().length > 0;
    if (slices.length === 0 && hasExplicitText) {
      // Preserve explicit spoken cue when track is audio-less or whispered below dB threshold
      slices = [{ start: segStart, end: segEnd }];
    }

    const segRanges: KeepAudioSegment[] = [];
    for (const sl of slices) {
      const s = round3(sl.start);
      const e = round3(sl.end);
      if (e - s >= 0.08) {
        const item = { start: s, end: e, duration: round3(e - s) };
        segRanges.push(item);
        rawAllKept.push(item);
      }
    }
    if (segRanges.length > 0) {
      keptRangesBySegmentId[seg.id] = segRanges;
    }
  }

  if (rawAllKept.length === 0) {
    return {
      cutPlan: {
        keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
        removedSilences: [],
        originalDuration: safeTotal,
        trimmedDuration: safeTotal,
        removedDuration: 0,
        didCut: false,
      },
      keptRangesBySegmentId,
      removedSilenceSegmentIds,
    };
  }

  const sortedKept = [...rawAllKept].sort((a, b) => a.start - b.start);
  const mergedKept: KeepAudioSegment[] = [];
  for (const r of sortedKept) {
    const prev = mergedKept[mergedKept.length - 1];
    if (prev && r.start <= prev.end + 0.08) {
      prev.end = round3(Math.max(prev.end, r.end));
      prev.duration = round3(prev.end - prev.start);
    } else {
      mergedKept.push({ ...r });
    }
  }

  const trimmedDuration = round3(mergedKept.reduce((sum, s) => sum + s.duration, 0));
  if (trimmedDuration < 0.25) {
    return {
      cutPlan: {
        keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
        removedSilences: [],
        originalDuration: safeTotal,
        trimmedDuration: safeTotal,
        removedDuration: 0,
        didCut: false,
      },
      keptRangesBySegmentId,
      removedSilenceSegmentIds,
    };
  }

  const removedSilences: SilenceInterval[] = [];
  let cursor = 0;
  for (const seg of mergedKept) {
    if (seg.start - cursor >= 0.08) {
      removedSilences.push({
        start: round3(cursor),
        end: seg.start,
        duration: round3(seg.start - cursor),
        midpoint: round3((cursor + seg.start) / 2),
      });
    }
    cursor = seg.end;
  }
  if (safeTotal - cursor >= 0.08) {
    removedSilences.push({
      start: round3(cursor),
      end: safeTotal,
      duration: round3(safeTotal - cursor),
      midpoint: round3((cursor + safeTotal) / 2),
    });
  }

  const removedDuration = round3(Math.max(0, safeTotal - trimmedDuration));
  const didCut =
    removedSilences.length > 0 &&
    (removedDuration >= 0.12 || removedSilenceSegmentIds.length > 0);

  if (!didCut) {
    return {
      cutPlan: {
        keptSegments: [{ start: 0, end: safeTotal, duration: safeTotal }],
        removedSilences: [],
        originalDuration: safeTotal,
        trimmedDuration: safeTotal,
        removedDuration: 0,
        didCut: false,
      },
      keptRangesBySegmentId,
      removedSilenceSegmentIds,
    };
  }

  return {
    cutPlan: {
      keptSegments: mergedKept,
      removedSilences,
      originalDuration: safeTotal,
      trimmedDuration,
      removedDuration,
      didCut: true,
    },
    keptRangesBySegmentId,
    removedSilenceSegmentIds,
  };
}

export interface SilenceCutDubbingSlot {
  segmentId: string;
  originalStart: number;
  originalEnd: number;
  keptRanges: KeepAudioSegment[];
  keptOriginalDuration: number;
  outputStart: number;
  outputEnd: number;
  rawVoiceDuration: number;
  fittedVoiceDuration: number;
  voiceTempoRatio: number;
  voiceAtempoFilter: string | null;
  videoSetptsFactor: number;
  videoPlaybackRate: number;
  text: string;
  emoji: string;
}

export interface SilenceCutDubbingScheduleResult {
  slots: SilenceCutDubbingSlot[];
  totalOriginalDuration: number;
  totalKeptSourceDuration: number;
  totalFinalDuration: number;
  totalRemovedSilenceDuration: number;
  totalAiVoiceDuration: number;
  avgSpeakingPlaybackRate: number;
  syncedCaptions: CaptionSegment[];
  cutPlan: SilenceCutPlan;
  keptRangesBySegmentId: Record<string, KeepAudioSegment[]>;
}

/**
 * Schedules ONLY non-silent speaking segments back-to-back on a compact timeline [0 .. totalFinalDuration],
 * dropping all `kind === 'silence'` and FFmpeg-detected silent/audio-less regions completely (zero 1.0x silence!).
 * Keeps the dubbed Burmese AI voice natural and syncs each speaking segment's video speed 1:1 to its voice.
 */
export function computeSilenceCutDubbingSchedule(
  timeline: VideoTimelineSegment[],
  rawVoiceDurationsById: Record<string, number>,
  dubbingCut: DubbingSilenceCutPlanResult,
  options?: { maxVideoSetpts?: number; minVideoSetpts?: number }
): SilenceCutDubbingScheduleResult {
  const maxSetpts = Math.min(3.5, Math.max(1.5, options?.maxVideoSetpts ?? 2.25));
  const minSetpts = Math.max(0.2, Math.min(0.6, options?.minVideoSetpts ?? 0.35));
  const safeTotal = dubbingCut.cutPlan.originalDuration;

  const speakingList = timeline.filter(
    (s) =>
      s.kind === 'speaking' &&
      String(s.myanmarText || s.text || '').trim().length > 0 &&
      (rawVoiceDurationsById[s.id] ?? 0) > 0.05
  );

  const slots: SilenceCutDubbingSlot[] = [];
  let outCursor = 0;
  let keptSourceSum = 0;
  let aiVoiceSum = 0;

  for (const seg of speakingList) {
    const segStart = round3(Math.max(0, Math.min(safeTotal - 0.05, Number(seg.start || 0))));
    const segEnd = round3(Math.min(safeTotal, Math.max(segStart + 0.05, Number(seg.end || safeTotal))));
    const rawRanges = dubbingCut.keptRangesBySegmentId[seg.id];
    const keptRanges: KeepAudioSegment[] =
      Array.isArray(rawRanges) && rawRanges.length > 0
        ? rawRanges
        : [{ start: segStart, end: segEnd, duration: round3(segEnd - segStart) }];

    const keptOriginalDuration = round3(
      Math.max(0.1, keptRanges.reduce((sum, r) => sum + r.duration, 0))
    );
    const rawVoiceDur = round3(Math.max(0.1, Number(rawVoiceDurationsById[seg.id] || keptOriginalDuration)));

    const rawRatio = rawVoiceDur / keptOriginalDuration;
    let fittedVoiceDuration = rawVoiceDur;
    let voiceTempoRatio = 1.0;

    if (rawRatio > maxSetpts) {
      fittedVoiceDuration = round3(Math.max(0.15, keptOriginalDuration * maxSetpts));
      voiceTempoRatio = Number(Math.min(4.0, rawVoiceDur / fittedVoiceDuration).toFixed(4));
    } else if (rawRatio < minSetpts) {
      fittedVoiceDuration = round3(Math.max(0.15, keptOriginalDuration * minSetpts));
      voiceTempoRatio = 1.0; // keep natural voice and gently pad short tail rather than artificial slow-mo
    }

    const videoSetptsFactor = Number(
      Math.min(10.0, Math.max(0.1, fittedVoiceDuration / keptOriginalDuration)).toFixed(6)
    );
    const videoPlaybackRate = Number((keptOriginalDuration / fittedVoiceDuration).toFixed(2));

    const outputStart = round3(outCursor);
    const outputEnd = round3(outCursor + fittedVoiceDuration);
    outCursor = outputEnd;
    keptSourceSum = round3(keptSourceSum + keptOriginalDuration);
    aiVoiceSum = round3(aiVoiceSum + fittedVoiceDuration);

    slots.push({
      segmentId: seg.id,
      originalStart: segStart,
      originalEnd: segEnd,
      keptRanges,
      keptOriginalDuration,
      outputStart,
      outputEnd,
      rawVoiceDuration: rawVoiceDur,
      fittedVoiceDuration,
      voiceTempoRatio,
      voiceAtempoFilter:
        Math.abs(voiceTempoRatio - 1.0) >= 0.02 ? buildAtempoFilterChain(voiceTempoRatio) : null,
      videoSetptsFactor,
      videoPlaybackRate,
      text: String(seg.myanmarText || seg.text || '').trim(),
      emoji: String(seg.emoji || '🎬').trim() || '🎬',
    });
  }

  const syncedCaptions: CaptionSegment[] = slots
    .filter((s) => s.text.length > 0)
    .map((s) => ({
      id: `cap_${s.segmentId}`,
      start: s.outputStart,
      end: round3(Math.max(s.outputStart + 0.25, s.outputEnd)),
      text: s.text,
      emoji: s.emoji,
    }));

  const totalFinalDuration = round3(Math.max(0.5, outCursor || dubbingCut.cutPlan.trimmedDuration));
  const totalRemovedSilenceDuration = round3(Math.max(0, safeTotal - keptSourceSum));
  const avgSpeakingPlaybackRate =
    aiVoiceSum > 0 && keptSourceSum > 0
      ? Number((keptSourceSum / aiVoiceSum).toFixed(2))
      : 1.0;

  return {
    slots,
    totalOriginalDuration: safeTotal,
    totalKeptSourceDuration: keptSourceSum,
    totalFinalDuration,
    totalRemovedSilenceDuration,
    totalAiVoiceDuration: aiVoiceSum,
    avgSpeakingPlaybackRate,
    syncedCaptions,
    cutPlan: dubbingCut.cutPlan,
    keptRangesBySegmentId: dubbingCut.keptRangesBySegmentId,
  };
}
