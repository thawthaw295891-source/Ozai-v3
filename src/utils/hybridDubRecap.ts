import type {
  CaptionSegment,
  CharacterRegistryEntry,
  EdgeVoiceId,
  MyanmarVoiceId,
  SceneSummary,
  TranscriptSegment,
  TtsEngineId,
  VoiceGender,
  VoiceSpeed,
} from '../types/studio';
import {
  buildAtempoFilterChain,
  scaleWordBudgetForVoiceSpeed,
  type SilenceInterval,
} from './audioSync';
import {
  cleanRecapSpokenText,
  findBannedGenericCharacterLabels,
  formatCharacterRegistryPromptBlock,
  formatCharacterRosterPromptBlock,
  formatTimestampedTranscriptContext,
  normalizeBurmeseText,
  type TimestampedTranscriptItem,
  type VerifiedCharacterProfile,
} from './recapScript';
import { sanitizeTtsSpeechText } from './studioLogic';

export type HybridBalanceMode = 'story_first' | 'balanced' | 'dialogue_first';

export type HybridVoiceMode = 'dual_character' | 'unified_pro';

export interface HybridDirectorBeat {
  id: string;
  kind: 'recap_narration' | 'dialogue_dub' | 'cut_silence';
  start: number;
  end: number;
  duration: number;
  sceneId?: string;
  sceneDescriptionMy?: string;
  onScreenText?: string;
  characterRefs: string[];
  originalText: string;
  myanmarText: string;
  emoji: string;
  voiceRole: 'narrator' | 'dialogue';
  voiceGender: VoiceGender;
  aiVoiceDuration: number;
  setptsFactor: number;
  videoPlaybackRate: number;
  outputStart: number;
  outputEnd: number;
  ttsStatus: 'pending' | 'generated' | 'failed' | 'synced';
}

export interface HybridProQualityReport {
  score: number;
  dialogueCount: number;
  narrationCount: number;
  cutSilenceCount: number;
  cutSilenceSeconds: number;
  characterConsistencyPassed: boolean;
  fullEndingCovered: boolean;
  onScreenTextUsedCount: number;
  dualVoiceActive: boolean;
  warnings: string[];
}

export interface HybridPlanSegmentWithBudget extends HybridDirectorBeat {
  maxMyanmarWords: number;
}

export interface HybridScheduledSlot {
  beatId: string;
  kind: HybridDirectorBeat['kind'];
  voiceRole: 'narrator' | 'dialogue';
  sceneStart: number;
  sceneEnd: number;
  originalDuration: number;
  rawVoiceDuration: number;
  fittedVoiceDuration: number;
  voiceAtempoFilter: string | null;
  videoSetptsFactor: number;
  videoPlaybackRate: number;
  outputStart: number;
  outputEnd: number;
}

export interface HybridAudioVideoScheduleResult {
  slots: HybridScheduledSlot[];
  syncedCaptions: CaptionSegment[];
  totalOriginalDuration: number;
  totalFinalDuration: number;
  totalAiVoiceDuration: number;
  cutSilenceCount: number;
  cutSilenceSeconds: number;
  avgPlaybackRate: number;
}

export interface HybridBeatVoiceResolution {
  ttsEngine: TtsEngineId;
  edgeVoiceId?: EdgeVoiceId;
  voiceStyle: MyanmarVoiceId;
  voiceGender: VoiceGender;
  pitchShiftSemitones?: number;
}

const HYBRID_BALANCE_GAP_MIN_SECONDS: Record<HybridBalanceMode, number> = {
  story_first: 0.75,
  balanced: 1.15,
  dialogue_first: 2.0,
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function overlapSeconds(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function findBestMatchingScene(
  start: number,
  end: number,
  scenes: SceneSummary[]
): SceneSummary | null {
  if (!Array.isArray(scenes) || scenes.length === 0) return null;
  let best: SceneSummary | null = null;
  let bestScore = -Infinity;
  const mid = (start + end) / 2;

  for (const sc of scenes) {
    const scStart = typeof sc.startTime === 'number' ? sc.startTime : Math.max(0, sc.timestamp - 1.2);
    const scEnd = typeof sc.endTime === 'number' ? sc.endTime : sc.timestamp + 1.2;
    const ov = overlapSeconds(start, end, scStart, scEnd);
    const dist =
      sc.timestamp < start
        ? start - sc.timestamp
        : sc.timestamp > end
          ? sc.timestamp - end
          : 0;
    if (ov <= 0 && dist > 1.2) continue;
    const score = ov * 10 - Math.abs(sc.timestamp - mid) * 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = sc;
    }
  }
  return best;
}

function isPureDeadSilenceGap(
  gapStart: number,
  gapEnd: number,
  detectedSilences: SilenceInterval[],
  matchingScene: SceneSummary | null
): boolean {
  const dur = gapEnd - gapStart;
  if (dur < 0.35) return true;

  // On-screen text (subtitles, title cards, nameplates, signs) or strong story event should ALWAYS be preserved as narration
  const hasOnScreenText = Boolean(matchingScene?.onScreenText && matchingScene.onScreenText.trim().length >= 2);
  if (hasOnScreenText) return false;

  const hasSceneStory = Boolean(
    (matchingScene?.storyEvent && matchingScene.storyEvent.trim().length >= 4) ||
      (matchingScene?.descriptionMy && matchingScene.descriptionMy.trim().length >= 8)
  );

  let silentCover = 0;
  for (const sil of detectedSilences) {
    silentCover += overlapSeconds(gapStart, gapEnd, sil.start, sil.end);
  }
  const silentRatio = silentCover / Math.max(0.1, dur);

  // If almost entirely dead silence and no clear story action, cut it cleanly
  if (silentRatio >= 0.8 && !hasSceneStory) return true;
  // Short gaps without strong story event are dead air
  if (!hasSceneStory) return true;

  return false;
}

export function buildHybridTimelinePlan(params: {
  transcriptSegments: TranscriptSegment[];
  scenes: SceneSummary[];
  detectedSilences?: SilenceInterval[];
  totalDuration: number;
  voiceSpeed?: VoiceSpeed;
  balanceMode?: HybridBalanceMode;
  characterRegistry?: CharacterRegistryEntry[];
  voiceGender?: VoiceGender;
}): HybridPlanSegmentWithBudget[] {
  const totalDuration = Math.max(1, Number(params.totalDuration || 12));
  const speed = params.voiceSpeed ?? 1.0;
  const balanceMode: HybridBalanceMode = params.balanceMode ?? 'balanced';
  const scenes = Array.isArray(params.scenes) ? params.scenes : [];
  const detectedSilences = Array.isArray(params.detectedSilences) ? params.detectedSilences : [];
  const registry = Array.isArray(params.characterRegistry) ? params.characterRegistry : [];
  const defaultGender: VoiceGender = params.voiceGender ?? 'female';
  const minBridgeGap = HYBRID_BALANCE_GAP_MIN_SECONDS[balanceMode];

  const spokenRaw = (Array.isArray(params.transcriptSegments) ? params.transcriptSegments : [])
    .filter((s) => s.kind !== 'silence' && String(s.text || '').trim().length > 0)
    .map((s) => ({
      start: clamp(Number(s.start || 0), 0, totalDuration),
      end: clamp(Number(s.end || totalDuration), 0, totalDuration),
      text: String(s.text || '').trim(),
    }))
    .filter((s) => s.end > s.start + 0.08)
    .sort((a, b) => a.start - b.start);

  const mergedSpoken: Array<{ start: number; end: number; text: string }> = [];
  for (const seg of spokenRaw) {
    const prev = mergedSpoken[mergedSpoken.length - 1];
    if (prev && seg.start <= prev.end + 0.08) {
      prev.end = Math.max(prev.end, seg.end);
      prev.text = `${prev.text} ${seg.text}`.trim();
    } else {
      mergedSpoken.push({ ...seg });
    }
  }

  // Fallback when video has no speech at all: convert key scenes into chronological recap_narration + cut empty dead-air scenes
  if (mergedSpoken.length === 0) {
    if (scenes.length > 0) {
      const sortedScenes = [...scenes].sort((a, b) => a.timestamp - b.timestamp);
      return sortedScenes.map((sc, idx) => {
        const start =
          typeof sc.startTime === 'number'
            ? clamp(sc.startTime, 0, totalDuration)
            : Number(((idx * totalDuration) / sortedScenes.length).toFixed(2));
        const end =
          typeof sc.endTime === 'number'
            ? clamp(sc.endTime, start + 0.25, totalDuration)
            : Number((((idx + 1) * totalDuration) / sortedScenes.length).toFixed(2));
        const dur = Math.max(0.25, Number((end - start).toFixed(3)));
        const charRefs = Array.isArray(sc.characters) ? sc.characters : [];
        return {
          id: `hb_${idx + 1}`,
          kind: 'recap_narration',
          start,
          end,
          duration: dur,
          sceneId: sc.sceneId || `scene_${idx + 1}`,
          sceneDescriptionMy: sc.descriptionMy,
          onScreenText: sc.onScreenText,
          characterRefs: charRefs,
          originalText: sc.onScreenText || sc.storyEvent || sc.descriptionMy || '',
          myanmarText: normalizeBurmeseText(sc.descriptionMy || ''),
          emoji: '🎬',
          voiceRole: 'narrator',
          voiceGender: defaultGender,
          aiVoiceDuration: dur,
          setptsFactor: 1.0,
          videoPlaybackRate: 1.0,
          outputStart: 0,
          outputEnd: 0,
          ttsStatus: 'pending',
          maxMyanmarWords: Math.max(4, scaleWordBudgetForVoiceSpeed(Math.round(dur * 2.5), speed)),
        };
      });
    }

    return [
      {
        id: 'hb_1',
        kind: 'recap_narration',
        start: 0,
        end: totalDuration,
        duration: totalDuration,
        characterRefs: registry.slice(0, 3).map((r) => r.burmeseName),
        originalText: 'Main visual sequence',
        myanmarText: '',
        emoji: '🎬',
        voiceRole: 'narrator',
        voiceGender: defaultGender,
        aiVoiceDuration: totalDuration,
        setptsFactor: 1.0,
        videoPlaybackRate: 1.0,
        outputStart: 0,
        outputEnd: 0,
        ttsStatus: 'pending',
        maxMyanmarWords: Math.max(6, scaleWordBudgetForVoiceSpeed(Math.round(totalDuration * 2.4), speed)),
      },
    ];
  }

  const beats: HybridPlanSegmentWithBudget[] = [];
  let cursor = 0;
  let seq = 1;

  const pushGapBeat = (gapStart: number, gapEnd: number) => {
    const dur = Number((gapEnd - gapStart).toFixed(3));
    if (dur < 0.25) return;
    const sc = findBestMatchingScene(gapStart, gapEnd, scenes);
    const hasOnScreen = Boolean(sc?.onScreenText && sc.onScreenText.trim().length >= 2);
    const deadAir = isPureDeadSilenceGap(gapStart, gapEnd, detectedSilences, sc);

    // Determine whether this non-spoken window should be narrated as a Story Bridge or cut as dead air
    const shouldNarrateBridge =
      !deadAir &&
      (hasOnScreen ||
        dur >= minBridgeGap ||
        (balanceMode === 'story_first' && Boolean(sc?.descriptionMy)));

    if (!shouldNarrateBridge) {
      beats.push({
        id: `hb_${seq++}`,
        kind: 'cut_silence',
        start: Number(gapStart.toFixed(3)),
        end: Number(gapEnd.toFixed(3)),
        duration: dur,
        sceneId: sc?.sceneId,
        sceneDescriptionMy: sc?.descriptionMy,
        onScreenText: sc?.onScreenText,
        characterRefs: Array.isArray(sc?.characters) ? sc.characters : [],
        originalText: '',
        myanmarText: '',
        emoji: '',
        voiceRole: 'narrator',
        voiceGender: defaultGender,
        aiVoiceDuration: 0,
        setptsFactor: 0,
        videoPlaybackRate: 0,
        outputStart: 0,
        outputEnd: 0,
        ttsStatus: 'synced',
        maxMyanmarWords: 0,
      });
      return;
    }

    const baseWords = Math.max(4, Math.round(dur * (balanceMode === 'story_first' ? 2.8 : 2.3)));
    beats.push({
      id: `hb_${seq++}`,
      kind: 'recap_narration',
      start: Number(gapStart.toFixed(3)),
      end: Number(gapEnd.toFixed(3)),
      duration: dur,
      sceneId: sc?.sceneId,
      sceneDescriptionMy: sc?.descriptionMy,
      onScreenText: sc?.onScreenText,
      characterRefs: Array.isArray(sc?.characters) ? sc.characters : [],
      originalText: [sc?.onScreenText, sc?.storyEvent, sc?.descriptionMy].filter(Boolean).join(' · '),
      myanmarText: '',
      emoji: '🎬',
      voiceRole: 'narrator',
      voiceGender: defaultGender,
      aiVoiceDuration: dur,
      setptsFactor: 1.0,
      videoPlaybackRate: 1.0,
      outputStart: 0,
      outputEnd: 0,
      ttsStatus: 'pending',
      maxMyanmarWords: Math.max(4, scaleWordBudgetForVoiceSpeed(baseWords, speed)),
    });
  };

  for (const sp of mergedSpoken) {
    if (sp.start > cursor + 0.25) {
      pushGapBeat(cursor, sp.start);
    }
    const segStart = cursor > sp.start ? cursor : sp.start;
    const segEnd = Math.max(segStart + 0.15, sp.end);
    const dur = Number((segEnd - segStart).toFixed(3));
    const sc = findBestMatchingScene(segStart, segEnd, scenes);
    const baseWords = Math.max(3, Math.round(dur * 2.55));
    const shouldInsertStoryLeadIn =
      balanceMode === 'story_first' &&
      beats.length === 0 &&
      segStart >= 0.4 &&
      Boolean(sc?.descriptionMy);
    void shouldInsertStoryLeadIn;

    beats.push({
      id: `hb_${seq++}`,
      kind: 'dialogue_dub',
      start: Number(segStart.toFixed(3)),
      end: Number(segEnd.toFixed(3)),
      duration: dur,
      sceneId: sc?.sceneId,
      sceneDescriptionMy: sc?.descriptionMy,
      onScreenText: sc?.onScreenText,
      characterRefs: Array.isArray(sc?.characters) ? sc.characters : [],
      originalText: sp.text,
      myanmarText: '',
      emoji: '🎙️',
      voiceRole: 'dialogue',
      voiceGender: defaultGender,
      aiVoiceDuration: dur,
      setptsFactor: 1.0,
      videoPlaybackRate: 1.0,
      outputStart: 0,
      outputEnd: 0,
      ttsStatus: 'pending',
      maxMyanmarWords: Math.max(3, scaleWordBudgetForVoiceSpeed(baseWords, speed)),
    });

    cursor = segEnd;
  }

  if (totalDuration > cursor + 0.25) {
    pushGapBeat(cursor, totalDuration);
  }

  // Ensure the final beat covers ending properly if story_first/balanced has an ending scene right at tail
  const activeBeats = beats.filter((b) => b.kind !== 'cut_silence');
  if (activeBeats.length === 0 && beats.length > 0) {
    const first = beats[0];
    first.kind = 'recap_narration';
    first.emoji = '🎬';
    first.maxMyanmarWords = Math.max(5, Math.round(first.duration * 2.4));
    first.ttsStatus = 'pending';
  }

  return beats;
}

export function buildHybridDirectorScriptPrompt(params: {
  durationSeconds: number;
  transcript: string;
  timestampedSegments: TimestampedTranscriptItem[];
  beats: HybridPlanSegmentWithBudget[];
  scenes: SceneSummary[];
  storyAnalysisMy: string;
  verifiedCharacters: VerifiedCharacterProfile[];
  characterRegistry: CharacterRegistryEntry[];
  balanceMode: HybridBalanceMode;
  voiceStyleName: string;
  voiceSpeed: VoiceSpeed;
}): { systemInstruction: string; prompt: string; activeBeats: HybridPlanSegmentWithBudget[] } {
  const activeBeats = params.beats.filter((b) => b.kind !== 'cut_silence');
  const registryBlock = formatCharacterRegistryPromptBlock(
    params.characterRegistry,
    params.verifiedCharacters
  );
  const rosterBlock =
    !registryBlock && params.verifiedCharacters.length > 0
      ? formatCharacterRosterPromptBlock(params.verifiedCharacters)
      : '';
  const characterSection = registryBlock || rosterBlock;
  const transcriptBlock = formatTimestampedTranscriptContext(params.timestampedSegments, 24);
  const onScreenTextList = params.scenes
    .filter((s) => s.onScreenText && s.onScreenText.trim().length > 0)
    .slice(0, 20)
    .map((s) => `- [${s.timestamp.toFixed(1)}s]: "${s.onScreenText?.trim()}"`)
    .join('\n');

  const balanceDirective =
    params.balanceMode === 'dialogue_first'
      ? 'HYBRID BALANCE = DIALOGUE FIRST: Keep DIALOGUE_DUB beats faithful, emotional, and punchy to original character lines; keep RECAP_NARRATION bridges brief and clarifying.'
      : params.balanceMode === 'story_first'
        ? 'HYBRID BALANCE = STORY RECAP FIRST: Make RECAP_NARRATION beats rich, cinematic Burmese storytelling; keep DIALOGUE_DUB beats punchy and integrated seamlessly into the narrative flow.'
        : 'HYBRID BALANCE = BALANCED PRO FUSION: Seamlessly blend faithful DIALOGUE_DUB character lines with vivid RECAP_NARRATION story bridges so viewers experience both real dialogue emotion and complete Movie Recap clarity.';

  const beatLines = activeBeats
    .map((b) => {
      const modeTag = b.kind === 'dialogue_dub' ? 'MODE=DIALOGUE_DUB' : 'MODE=RECAP_NARRATION';
      const chars = b.characterRefs.length > 0 ? `, CHARS=[${b.characterRefs.join(', ')}]` : '';
      const onScr = b.onScreenText ? ` | ON_SCREEN: "${b.onScreenText}"` : '';
      const vis = b.sceneDescriptionMy ? ` | SCENE: ${b.sceneDescriptionMy}` : '';
      return `- Beat id="${b.id}" [${b.start.toFixed(2)}s -> ${b.end.toFixed(2)}s, ${modeTag}, TARGET_WORDS=${b.maxMyanmarWords}${chars}]: "${b.originalText}"${onScr}${vis}`;
    })
    .join('\n');

  const systemInstruction = `You are the Chief Director & Myanmar Scriptwriter for ALPHA RECAP PRO (Hybrid AI Dubbing + Movie Recap).
Write natural, broadcast-grade spoken Burmese (မြန်မာစကားပြော စစ်စစ်) combining:
1. DIALOGUE_DUB beats: Direct, natural emotional Burmese spoken translation matching what characters actually say in that timestamp window.
2. RECAP_NARRATION beats: Vivid Burmese Movie Recap storytelling bridging visual action, on-screen clues, and full ending clarity.

NON-NEGOTIABLE RULES:
- Prioritize ON-SCREEN VIDEO TEXT ("ON_SCREEN") and Verified Character Registry names first.
- ALWAYS use verified COMPLETE character names (First + Last + title) consistently across all beats, or accurate contextual Burmese designations (ဆိုင်ရှင်, ရဲအရာရှိ, မန်နေဂျာ, အညိုရောင်ဝတ်စုံနဲ့ အမျိုးသား) when names are unverified.
- STRICTLY FORBIDDEN: Never output "Man 1", "Man 2", "Woman 1", "Person A", "အမျိုးသား (၁)", "အမျိုးသား ၂", or bracketed speaker tags like "[Narrator]:" or "(John):".
- Use grammatically accurate Myanmar Unicode words (no broken spaces inside syllables, natural "၊" and "။" punctuation) written purely for fluent AI voice delivery.
- Cover the complete arc including the Full Ending with zero hallucinated events.
- Keep "thumbnailTitleMy" strictly under 25 characters (<= 24 chars).`;

  const prompt = `Create the unified Hybrid AI Dubbing + Movie Recap script (${params.durationSeconds.toFixed(1)}s video).
${balanceDirective}
Voice Style: ${params.voiceStyleName} | Target Speed: ${String(params.voiceSpeed)}

${characterSection ? `${characterSection}\n` : ''}
${onScreenTextList ? `Primary On-Screen Video Text (Subtitles / Title Cards / Credits / Signs):\n${onScreenTextList}\n` : ''}
${params.storyAnalysisMy ? `Chronological Story Overview:\n${params.storyAnalysisMy}\n` : ''}
${transcriptBlock ? `Original Audio Transcript Context:\n${transcriptBlock}\n` : ''}
Active Hybrid Timeline Beats (${activeBeats.length} beats):
${beatLines}

Return STRICT JSON:
- "thumbnailTitleMy": Viral Burmese thumbnail headline (<= 24 characters).
- "segments": Array of EXACTLY ${activeBeats.length} items matching each active beat id in order:
  - "id": exact beat id
  - "myanmarText": natural spoken Burmese line close to TARGET_WORDS (dialogue line for DIALOGUE_DUB, storyteller line for RECAP_NARRATION; no speaker tags or brackets)
  - "emoji": 1 matching emoji (🎙️, 🎬, 🔥, 😱, 💬)`;

  return { systemInstruction, prompt, activeBeats };
}

export function resolveHybridBeatVoiceConfig(params: {
  voiceRole: 'narrator' | 'dialogue';
  hybridVoiceMode: HybridVoiceMode;
  ttsEngine: TtsEngineId;
  primaryEdgeVoiceId: EdgeVoiceId;
  primaryVoiceStyle: MyanmarVoiceId;
  primaryVoiceGender: VoiceGender;
}): HybridBeatVoiceResolution {
  if (params.hybridVoiceMode === 'unified_pro' || params.voiceRole === 'narrator') {
    return {
      ttsEngine: params.ttsEngine,
      edgeVoiceId: params.ttsEngine === 'edge-tts' ? params.primaryEdgeVoiceId : undefined,
      voiceStyle: params.primaryVoiceStyle,
      voiceGender: params.primaryVoiceGender,
      pitchShiftSemitones: 0,
    };
  }

  // dual_character mode for 'dialogue' beats: create crisp narrator vs character contrast
  if (params.ttsEngine === 'edge-tts') {
    const contrastEdge: EdgeVoiceId =
      params.primaryEdgeVoiceId === 'my-MM-NilarNeural'
        ? 'my-MM-ThihaNeural'
        : 'my-MM-NilarNeural';
    return {
      ttsEngine: 'edge-tts',
      edgeVoiceId: contrastEdge,
      voiceStyle: params.primaryVoiceStyle,
      voiceGender: contrastEdge === 'my-MM-ThihaNeural' ? 'male' : 'female',
      pitchShiftSemitones: 0,
    };
  }

  const contrastGender: VoiceGender = params.primaryVoiceGender === 'female' ? 'male' : 'female';
  const contrastStyle: MyanmarVoiceId =
    params.primaryVoiceStyle === 'dramatic_story' ? 'street_bro' : 'dramatic_story';
  return {
    ttsEngine: 'gemini-tts',
    voiceStyle: contrastStyle,
    voiceGender: contrastGender,
    pitchShiftSemitones: 0,
  };
}

export function computeHybridAudioVideoSchedule(
  beats: HybridDirectorBeat[],
  rawVoiceDurationsById: Record<string, number>,
  totalVideoDuration: number
): HybridAudioVideoScheduleResult {
  const slots: HybridScheduledSlot[] = [];
  const syncedCaptions: CaptionSegment[] = [];
  let cursor = 0;
  let cutSilenceCount = 0;
  let cutSilenceSeconds = 0;
  let totalAiVoice = 0;
  let rateSum = 0;

  for (const beat of beats) {
    if (beat.kind === 'cut_silence') {
      cutSilenceCount += 1;
      cutSilenceSeconds += Math.max(0, beat.end - beat.start);
      continue;
    }

    const origDur = Math.max(0.15, beat.end - beat.start);
    const rawVoice = Math.max(0.2, Number(rawVoiceDurationsById[beat.id] || origDur));
    const ratio = rawVoice / origDur;

    // Gentle voice tempo adaptation (0.90..1.18) keeps Burmese speech natural while preventing extreme slow-motion/fast-forward video
    let voiceTempo = 1.0;
    if (ratio > 1.35) {
      voiceTempo = clamp(ratio / 1.25, 1.0, 1.18);
    } else if (ratio < 0.72) {
      voiceTempo = clamp(ratio / 0.85, 0.9, 1.0);
    }

    const fittedVoice = Math.max(0.2, Number((rawVoice / voiceTempo).toFixed(3)));
    const voiceAtempoFilter =
      Math.abs(voiceTempo - 1.0) >= 0.03 ? buildAtempoFilterChain(voiceTempo) : null;

    const videoSetptsFactor = clamp(fittedVoice / origDur, 0.25, 4.0);
    const videoPlaybackRate = Number((1 / videoSetptsFactor).toFixed(2));
    const outputStart = Number(cursor.toFixed(3));
    const outputEnd = Number((cursor + fittedVoice).toFixed(3));

    slots.push({
      beatId: beat.id,
      kind: beat.kind,
      voiceRole: beat.voiceRole,
      sceneStart: beat.start,
      sceneEnd: beat.end,
      originalDuration: Number(origDur.toFixed(3)),
      rawVoiceDuration: Number(rawVoice.toFixed(3)),
      fittedVoiceDuration: fittedVoice,
      voiceAtempoFilter,
      videoSetptsFactor: Number(videoSetptsFactor.toFixed(6)),
      videoPlaybackRate,
      outputStart,
      outputEnd,
    });

    const cleanText = cleanRecapSpokenText(beat.myanmarText || beat.originalText);
    if (cleanText) {
      syncedCaptions.push({
        id: `cap_${beat.id}`,
        start: outputStart,
        end: outputEnd,
        text: cleanText,
        emoji: beat.emoji || (beat.kind === 'dialogue_dub' ? '🎙️' : '🎬'),
      });
    }

    cursor = outputEnd;
    totalAiVoice += fittedVoice;
    rateSum += videoPlaybackRate;
  }

  return {
    slots,
    syncedCaptions,
    totalOriginalDuration: Number(totalVideoDuration.toFixed(3)),
    totalFinalDuration: Number(cursor.toFixed(3)),
    totalAiVoiceDuration: Number(totalAiVoice.toFixed(3)),
    cutSilenceCount,
    cutSilenceSeconds: Number(cutSilenceSeconds.toFixed(2)),
    avgPlaybackRate: slots.length > 0 ? Number((rateSum / slots.length).toFixed(2)) : 1.0,
  };
}

export function evaluateHybridProQuality(params: {
  beats: HybridDirectorBeat[];
  characterRegistry: CharacterRegistryEntry[];
  hybridVoiceMode: HybridVoiceMode;
  originalDuration: number;
}): HybridProQualityReport {
  const active = params.beats.filter((b) => b.kind !== 'cut_silence');
  const cutSilences = params.beats.filter((b) => b.kind === 'cut_silence');
  const dialogueCount = active.filter((b) => b.kind === 'dialogue_dub').length;
  const narrationCount = active.filter((b) => b.kind === 'recap_narration').length;
  const cutSilenceSeconds = Number(
    cutSilences.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0).toFixed(2)
  );

  const combinedText = active.map((b) => `${b.myanmarText || ''} `).join(' ');
  const bannedHits = findBannedGenericCharacterLabels(combinedText);
  const characterConsistencyPassed = bannedHits.length === 0;

  const lastActive = active[active.length - 1];
  const fullEndingCovered =
    Boolean(lastActive) &&
    (lastActive.end >= params.originalDuration * 0.85 ||
      params.originalDuration - lastActive.end <= 3.0) &&
    sanitizeTtsSpeechText(lastActive.myanmarText).length > 0;

  const onScreenTextUsedCount = active.filter((b) => Boolean(b.onScreenText?.trim())).length;
  const dualVoiceActive =
    params.hybridVoiceMode === 'dual_character' && dialogueCount > 0 && narrationCount > 0;

  const warnings: string[] = [];
  if (!characterConsistencyPassed) {
    warnings.push(`ယာယီဇာတ်ကောင်အမည် (${bannedHits[0]}) တွေ့ရှိသဖြင့် အမည်အမှန်သို့ ပြင်ဆင်ပါ`);
  }
  if (!fullEndingCovered) {
    warnings.push('ဇာတ်သိမ်းပိုင်း (Full Ending) အပြည့်အစုံ ပါဝင်မှု စစ်ဆေးပါ');
  }
  if (params.characterRegistry.length > 0) {
    const knownUsed = params.characterRegistry.some(
      (c) => c.burmeseName && combinedText.includes(c.burmeseName)
    );
    if (!knownUsed && active.length >= 3) {
      warnings.push('Character Registry ထဲမှ အတည်ပြုပြီး နာမည်များ ထည့်သွင်းအသုံးပြုရန် အကြံပြုပါသည်');
    }
  }

  let score = 100;
  if (!characterConsistencyPassed) score -= 20;
  if (!fullEndingCovered) score -= 15;
  if (warnings.length > 0 && characterConsistencyPassed && fullEndingCovered) score -= 5;
  if (dualVoiceActive) score = Math.min(100, score);

  return {
    score: Math.max(50, score),
    dialogueCount,
    narrationCount,
    cutSilenceCount: cutSilences.length,
    cutSilenceSeconds,
    characterConsistencyPassed,
    fullEndingCovered,
    onScreenTextUsedCount,
    dualVoiceActive,
    warnings,
  };
}
