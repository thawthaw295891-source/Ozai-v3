import type {
  CaptionSegment,
  CharacterRegistryEntry,
  HybridMixMode,
  HybridProBeat,
  HybridProBeatRole,
  RecapStoryStage,
  SceneSummary,
  TranscriptSegment,
  VideoTimelineSegment,
  VoiceGender,
  VoiceSpeed,
} from '../types/studio';
import {
  buildAtempoFilterChain,
  buildFullRecapBeats,
  type RecapBeat,
} from './audioSync';
import {
  cleanRecapSpokenText,
  formatCharacterRegistryPromptBlock,
  normalizeBurmeseText,
  RECAP_STORY_STAGE_LABELS,
  type TimestampedTranscriptItem,
} from './recapScript';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function normalizeHybridMixMode(raw?: unknown): HybridMixMode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'story_heavy') return 'story_heavy';
  if (s === 'dialogue_heavy') return 'dialogue_heavy';
  return 'balanced';
}

const GENERIC_LABEL_PATTERNS = [
  /\b(?:man|woman|person|boy|girl|character|speaker|male|female)\s*(?:#?\d+|[a-z])\b/i,
  /အမျိုးသား\s*\(?\s*[၁-၉0-9]+\s*\)?/,
  /အမျိုးသမီး\s*\(?\s*[၁-၉0-9]+\s*\)?/,
  /လူ\s*\(?\s*[၁-၉0-9]+\s*\)?/,
];

export function hasGenericDetectionLabel(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  return GENERIC_LABEL_PATTERNS.some((re) => re.test(clean));
}

const FEMALE_CLUE_RE =
  /(?:အမျိုးသမီး|မိန်းကလေး|မိခင်|အမေ|ညီမ|အစ်မ|ဇနီး|သမီး|မင်းသမီး|ဒေါ်|မ(?:\s|$)|\b(?:woman|girl|female|lady|mother|mom|wife|daughter|sister|mrs|ms|miss|queen|princess|actress|she|her|hers|sarah|elena|claire|anna|nilar|alice|mary|sophia|jane|lisa|emma|mei|yuna|mia|maya|hannah|kate|grace|rachel|emily|chloe|nina)\b)/i;

const MALE_CLUE_RE =
  /(?:အမျိုးသား|ကောင်လေး|ဖခင်|အဖေ|အစ်ကို|ညီ|ခင်ပွန်း|သား|မင်းသား|ဦး|ကို(?:\s|$)|\b(?:man|boy|male|gentleman|father|dad|husband|son|brother|mr|sir|king|prince|actor|he|him|his|john|marcus|jack|david|alex|lucas|ethan|leo|tom|ryan|sam|adam|james|daniel|thiha|ken|jin|kai|ray|cole|miller|peter|michael)\b)/i;

export function inferCharacterGenderFromRegistryAndClues(params: {
  characterName?: string;
  sceneDescriptionMy?: string;
  originalText?: string;
  registry?: CharacterRegistryEntry[];
  defaultGender?: VoiceGender;
}): VoiceGender {
  const fallback: VoiceGender = params.defaultGender === 'male' ? 'male' : 'female';
  const charNeedle = String(params.characterName || '').trim().toLowerCase();

  let matchedEntry: CharacterRegistryEntry | undefined;
  if (charNeedle && Array.isArray(params.registry)) {
    matchedEntry = params.registry.find((entry) => {
      const candidates = [
        entry.burmeseName,
        entry.verifiedOriginalName,
        ...(entry.aliases || []),
      ]
        .filter(Boolean)
        .map((c) => String(c).trim().toLowerCase());
      return candidates.some(
        (c) => c === charNeedle || c.includes(charNeedle) || charNeedle.includes(c)
      );
    });
  }

  const clueCorpus = [
    params.characterName,
    matchedEntry?.burmeseName,
    matchedEntry?.verifiedOriginalName,
    matchedEntry?.verifiedOccupationOrTitle,
    matchedEntry?.verifiedRelationship,
    matchedEntry?.visualDescription,
    params.sceneDescriptionMy,
    params.originalText,
  ]
    .filter(Boolean)
    .join(' ');

  if (!clueCorpus.trim()) return fallback;

  const femaleHits = FEMALE_CLUE_RE.test(clueCorpus);
  const maleHits = MALE_CLUE_RE.test(clueCorpus);

  if (femaleHits && !maleHits) return 'female';
  if (maleHits && !femaleHits) return 'male';

  // If characterName specifically resolves unambiguously, prefer characterName cue over scene background
  const directNameCorpus = [
    params.characterName,
    matchedEntry?.verifiedOriginalName,
    matchedEntry?.verifiedRelationship,
  ]
    .filter(Boolean)
    .join(' ');
  const directFemale = FEMALE_CLUE_RE.test(directNameCorpus);
  const directMale = MALE_CLUE_RE.test(directNameCorpus);
  if (directFemale && !directMale) return 'female';
  if (directMale && !directFemale) return 'male';

  return fallback;
}

function resolveBestCharacterForBeat(params: {
  beat: RecapBeat;
  scenes: SceneSummary[];
  registry: CharacterRegistryEntry[];
}): string {
  const { beat, scenes, registry } = params;

  const findRegistryDisplay = (rawName: string): string => {
    const clean = String(rawName || '').trim();
    if (!clean || hasGenericDetectionLabel(clean)) return '';
    const lower = clean.toLowerCase();
    const match = registry.find((entry) => {
      const names = [entry.verifiedOriginalName, entry.burmeseName, ...(entry.aliases || [])]
        .filter(Boolean)
        .map((v) => String(v).trim().toLowerCase());
      return names.some((n) => n === lower || n.includes(lower) || lower.includes(n));
    });
    if (match) {
      return match.burmeseName || match.verifiedOriginalName || clean;
    }
    return clean;
  };

  if (Array.isArray(beat.characters)) {
    for (const ch of beat.characters) {
      const resolved = findRegistryDisplay(ch);
      if (resolved) return resolved;
    }
  }

  const matchedScene = scenes.find((sc) => {
    if (beat.sceneId && sc.sceneId === beat.sceneId) return true;
    const sStart = typeof sc.startTime === 'number' ? sc.startTime : sc.timestamp;
    const sEnd = typeof sc.endTime === 'number' ? sc.endTime : sc.timestamp + 2;
    return sEnd > beat.start - 0.5 && sStart < beat.end + 0.5;
  });

  if (matchedScene && Array.isArray(matchedScene.characters)) {
    for (const ch of matchedScene.characters) {
      const resolved = findRegistryDisplay(ch);
      if (resolved) return resolved;
    }
  }

  const timestampMatched = registry.find((entry) =>
    entry.relatedSceneTimestamps.some((ts) => ts >= beat.start - 1.2 && ts <= beat.end + 1.2)
  );
  if (timestampMatched) {
    return timestampMatched.burmeseName || timestampMatched.verifiedOriginalName || '';
  }

  return '';
}

function isSubstantiveSpokenSnippet(text: string): boolean {
  const clean = String(text || '')
    .replace(/\[(?:music|applause|laughter|silence|noise|sfx|sound|on-screen[^\]]*)\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;
  if (/^scene\s+part\s+\d+/i.test(clean)) return false;
  const words = clean.split(' ').filter(Boolean);
  return words.length >= 2 || clean.length >= 8;
}

export function buildHybridProTimelineBeats(params: {
  transcriptSegments?: TranscriptSegment[];
  timelineSegments?: VideoTimelineSegment[];
  scenes?: SceneSummary[];
  characterRegistry?: CharacterRegistryEntry[];
  durationSeconds: number;
  voiceSpeed?: VoiceSpeed;
  mixMode?: HybridMixMode;
  defaultGender?: VoiceGender;
  maxBeats?: number;
}): HybridProBeat[] {
  const safeDuration = Math.max(1, Number.isFinite(params.durationSeconds) ? params.durationSeconds : 12);
  const mixMode = normalizeHybridMixMode(params.mixMode);
  const defaultGender: VoiceGender = params.defaultGender === 'male' ? 'male' : 'female';
  const scenes = Array.isArray(params.scenes) ? params.scenes : [];
  const registry = Array.isArray(params.characterRegistry) ? params.characterRegistry : [];

  const speakingInputs: TimestampedTranscriptItem[] = [];
  if (Array.isArray(params.timelineSegments) && params.timelineSegments.length > 0) {
    for (const seg of params.timelineSegments) {
      if (seg.kind === 'speaking' && String(seg.text || '').trim()) {
        speakingInputs.push({
          start: Math.max(0, Number(seg.start || 0)),
          end: Math.min(safeDuration, Math.max(0, Number(seg.end || safeDuration))),
          text: String(seg.text).trim(),
        });
      }
    }
  } else if (Array.isArray(params.transcriptSegments) && params.transcriptSegments.length > 0) {
    for (const seg of params.transcriptSegments) {
      if (seg.kind !== 'silence' && String(seg.text || '').trim()) {
        speakingInputs.push({
          start: Math.max(0, Number(seg.start || 0)),
          end: Math.min(safeDuration, Math.max(0, Number(seg.end || safeDuration))),
          text: String(seg.text).trim(),
        });
      }
    }
  }

  const baseBeats = buildFullRecapBeats(
    speakingInputs,
    safeDuration,
    params.voiceSpeed ?? 1.0,
    { scenes, maxBeats: params.maxBeats ?? 24 }
  );

  // Score each beat for spoken dialogue density
  const dialogueScores = baseBeats.map((beat, idx) => {
    const overlappingSpeech = speakingInputs.filter(
      (sp) => sp.end > beat.start + 0.1 && sp.start < beat.end - 0.1 && isSubstantiveSpokenSnippet(sp.text)
    );
    const spokenText = overlappingSpeech.map((sp) => sp.text).join(' ').trim();
    const spokenDur = overlappingSpeech.reduce(
      (sum, sp) => sum + Math.max(0, Math.min(beat.end, sp.end) - Math.max(beat.start, sp.start)),
      0
    );
    const isOpening = idx === 0 && beat.storyStage === 'opening_hook';
    const isEnding = idx === baseBeats.length - 1 || beat.storyStage === 'full_ending';
    const hasSpeech = overlappingSpeech.length > 0 && spokenDur >= 0.45 && spokenText.length >= 6;
    const isStrongDialogueStage =
      beat.storyStage === 'important_dialogue' ||
      beat.storyStage === 'main_conflict' ||
      beat.storyStage === 'twists_reveals' ||
      beat.storyStage === 'climax';

    const score =
      (hasSpeech ? spokenDur * 2 : 0) +
      (isStrongDialogueStage ? 2.5 : 0) +
      (spokenText.includes('?') || spokenText.includes('!') ? 1.0 : 0);

    return {
      idx,
      hasSpeech,
      spokenText,
      isOpening,
      isEnding,
      score,
    };
  });

  // Choose which beats become in-character dubbed dialogue vs cinematic narrator storytelling
  const eligibleDialogue = dialogueScores
    .filter((d) => {
      if (!d.hasSpeech) return false;
      if (mixMode === 'story_heavy') return !d.isOpening && !d.isEnding;
      if (mixMode === 'dialogue_heavy') return baseBeats.length <= 2 || (!d.isOpening && !d.isEnding) || d.score >= 3;
      return !d.isOpening && !d.isEnding;
    })
    .sort((a, b) => b.score - a.score);

  const targetRatio =
    mixMode === 'story_heavy' ? 0.28 : mixMode === 'dialogue_heavy' ? 0.65 : 0.42;
  const maxDialogueBeats =
    eligibleDialogue.length === 0
      ? 0
      : Math.max(1, Math.min(eligibleDialogue.length, Math.round(baseBeats.length * targetRatio)));

  const dialogueIndexSet = new Set<number>(
    eligibleDialogue.slice(0, maxDialogueBeats).map((d) => d.idx)
  );

  // Ensure balanced mode doesn't clump all dialogue together when alternatives exist
  if (mixMode === 'balanced' && dialogueIndexSet.size === 0 && baseBeats.length >= 3) {
    const midFallback = dialogueScores.find((d) => d.hasSpeech && d.idx > 0 && d.idx < baseBeats.length - 1);
    if (midFallback) dialogueIndexSet.add(midFallback.idx);
  }

  return baseBeats.map((beat, idx) => {
    const info = dialogueScores[idx];
    const role: HybridProBeatRole = dialogueIndexSet.has(idx) ? 'dialogue' : 'narration';
    const resolvedCharName = resolveBestCharacterForBeat({ beat, scenes, registry });
    const originalSpeech = info?.spokenText || (isSubstantiveSpokenSnippet(beat.contextText) ? beat.contextText : '');
    const characterGender =
      role === 'dialogue'
        ? inferCharacterGenderFromRegistryAndClues({
            characterName: resolvedCharName,
            sceneDescriptionMy: beat.sceneDescriptionMy,
            originalText: originalSpeech,
            registry,
            defaultGender,
          })
        : defaultGender;

    return {
      id: beat.id,
      index: idx,
      role,
      start: round3(beat.start),
      end: round3(beat.end),
      duration: round3(Math.max(0.4, beat.end - beat.start)),
      ...(beat.sceneId ? { sceneId: beat.sceneId } : {}),
      storyStage: beat.storyStage || 'story_development',
      ...(originalSpeech ? { originalText: originalSpeech } : {}),
      ...(beat.sceneDescriptionMy ? { sceneDescriptionMy: beat.sceneDescriptionMy } : {}),
      ...(beat.onScreenText ? { onScreenText: beat.onScreenText } : {}),
      ...(role === 'dialogue' && resolvedCharName ? { characterName: resolvedCharName } : {}),
      characterGender,
      myanmarText: '',
      emoji: role === 'dialogue' ? '💬' : '🎬',
      ttsStatus: 'pending',
    };
  });
}

export function buildHybridProScriptPrompt(params: {
  beats: HybridProBeat[];
  durationSeconds: number;
  mixMode: HybridMixMode;
  voiceStyleName: string;
  voiceStyleDesc: string;
  speedNote: string;
  transcript: string;
  scenes?: SceneSummary[];
  storyAnalysisMy?: string;
  characterRegistry?: CharacterRegistryEntry[];
}): { systemInstruction: string; prompt: string } {
  const {
    beats,
    durationSeconds,
    mixMode,
    voiceStyleName,
    voiceStyleDesc,
    speedNote,
    transcript,
    scenes = [],
    storyAnalysisMy = '',
    characterRegistry = [],
  } = params;

  const registryBlock = formatCharacterRegistryPromptBlock(characterRegistry);
  const onScreenSummary = scenes
    .filter((sc) => String(sc.onScreenText || '').trim().length > 0)
    .map((sc) => `[${sc.timestamp.toFixed(1)}s] "${String(sc.onScreenText).trim()}"`)
    .join('\n');

  const beatLines = beats
    .map((b) => {
      const stage = RECAP_STORY_STAGE_LABELS[b.storyStage]?.en || b.storyStage;
      const wordTarget = Math.max(4, Math.round(b.duration * 2.5));
      const roleSpec =
        b.role === 'dialogue'
          ? `ROLE=dialogue (CHARACTER_DUBBING: speak directly in FIRST-PERSON as ${b.characterName || 'the on-screen speaker'} [${b.characterGender}], NO "သူက...လို့ပြောတယ်" wrapper)`
          : `ROLE=narration (CINEMATIC STORYTELLING narrator wrapping hook/context/action/ending smoothly)`;
      return `- Beat id="${b.id}" [${b.start.toFixed(2)}s -> ${b.end.toFixed(2)}s, ${b.duration.toFixed(2)}s, STAGE=${stage}, TARGET_WORDS=${wordTarget}] | ${roleSpec}${
        b.onScreenText ? ` | ON_SCREEN_TEXT="${b.onScreenText}"` : ''
      }${b.sceneDescriptionMy ? ` | SCENE=${b.sceneDescriptionMy}` : ''}${
        b.originalText ? ` | ORIGINAL_SPEECH="${b.originalText}"` : ''
      }`;
    })
    .join('\n');

  const mixGuidance =
    mixMode === 'story_heavy'
      ? 'Mix Balance: STORY-HEAVY (70%+ gripping Myanmar Movie Recap narration, punctuated by key dubbed character lines).'
      : mixMode === 'dialogue_heavy'
        ? 'Mix Balance: DIALOGUE-HEAVY (preserve vibrant dubbed character dialogue whenever characters speak, smoothly bridged by concise narrator transitions).'
        : 'Mix Balance: BALANCED PRO HYBRID (blend gripping cinematic Myanmar Movie Recap narration with natural character-voiced dubbed scenes seamlessly).';

  const systemInstruction = `You are ALPHA RECAP STUDIO's flagship Hybrid Pro Director combining Cinema-Grade Movie Recap Storytelling + Multi-Voice Character AI Dubbing in natural, grammatically accurate Burmese (မြန်မာစာ).
CRITICAL RULES:
1. Write clean, modern spoken Burmese with zero broken Unicode spacing or repeated marks.
2. NEVER use generic placeholders like "Man 1", "Man 2", "Woman 1", "Person A", "အမျိုးသား (၁)", "အမျိုးသမီး (၂)" anywhere in Burmese text or characterName.
3. Always use verified full character names from the Character Registry or clear contextual titles/descriptions supported by the movie.
4. For beats marked ROLE=dialogue: write direct, vivid FIRST-PERSON spoken Burmese dialogue matching that character's emotion and timing window so it sounds like real multi-actor dubbing!
5. For beats marked ROLE=narration: write engaging, cinematic third-person Myanmar Movie Recap storytelling connecting visual events, on-screen text/signs, and reaching a complete full ending on the final beat!
6. Prioritize ON_SCREEN_TEXT (letters, signs, burned-in titles, phone screens) accurately in Burmese.
7. thumbnailTitleMy MUST be strictly under 25 characters (max 24 chars).`;

  const prompt = `Create the complete synchronized Hybrid Pro script across ALL ${beats.length} chronological beats covering 0.00s to ${durationSeconds.toFixed(2)}s.

Voice Persona for Narrator Beats: ${voiceStyleName} (${voiceStyleDesc})
${speedNote}
${mixGuidance}

${storyAnalysisMy ? `Verified Visual Story Overview:\n${storyAnalysisMy}\n` : ''}
${registryBlock ? `${registryBlock}\n` : ''}
${onScreenSummary ? `Extracted On-Screen Texts (Prioritize accurate Burmese integration):\n${onScreenSummary}\n` : ''}
${transcript ? `Original Dialogue Transcript Context:\n"${transcript}"\n` : ''}

Chronological Beats (${beats.length} items — preserve exact id order):
${beatLines}

Output JSON schema:
- "thumbnailTitleMy": catchy Myanmar title <= 24 chars
- "segments": array of EXACTLY ${beats.length} items matching input beat id order:
  - "id": exact input beat id
  - "role": "narration" or "dialogue" (match input role unless character speech clearly fits better)
  - "characterName": character's real/contextual name for dialogue beats (empty string "" for narration)
  - "characterGender": "male" or "female"
  - "myanmarText": polished spoken Burmese text around TARGET_WORDS
  - "emoji": 1 expressive emoji`;

  return { systemInstruction, prompt };
}

export function buildHybridProSingleBeatRepairPrompt(params: {
  beat: HybridProBeat;
  previousBeat?: HybridProBeat | null;
  nextBeat?: HybridProBeat | null;
  characterRegistry?: CharacterRegistryEntry[];
  storyAnalysisMy?: string;
  instruction?: string;
}): { systemInstruction: string; prompt: string } {
  const { beat, previousBeat, nextBeat, characterRegistry = [], storyAnalysisMy = '', instruction = '' } = params;
  const registryBlock = formatCharacterRegistryPromptBlock(characterRegistry);
  const wordTarget = Math.max(4, Math.round(beat.duration * 2.5));

  const systemInstruction = `You are revising ONE single beat of a Hybrid Pro (Movie Recap + Multi-Voice Dubbing) Myanmar script. Keep adjacent continuity seamless, honor verified character names (zero generic Man 1 / Woman 1 labels), honor ON_SCREEN_TEXT, and write natural spoken Burmese fitting the beat window.`;

  const prompt = `Revise ONLY Beat "${beat.id}" [${beat.start.toFixed(2)}s -> ${beat.end.toFixed(2)}s, TARGET_WORDS=${wordTarget}, ROLE=${beat.role}].
${storyAnalysisMy ? `Story Overview: ${storyAnalysisMy}\n` : ''}
${registryBlock ? `${registryBlock}\n` : ''}
${previousBeat?.myanmarText ? `Previous Beat (${previousBeat.role}): "${previousBeat.myanmarText}"\n` : ''}
Current Beat Draft (${beat.role}, character="${beat.characterName || ''}"): "${beat.myanmarText}"
${beat.originalText ? `Original Spoken Audio: "${beat.originalText}"\n` : ''}
${beat.onScreenText ? `On-Screen Text: "${beat.onScreenText}"\n` : ''}
${beat.sceneDescriptionMy ? `Scene Visuals: ${beat.sceneDescriptionMy}\n` : ''}
${nextBeat?.myanmarText ? `Next Beat (${nextBeat.role}): "${nextBeat.myanmarText}"\n` : ''}
${instruction ? `User Director Instruction: ${instruction}\n` : ''}
Return JSON with: role ("narration" | "dialogue"), characterName (string), characterGender ("male" | "female"), myanmarText (natural Burmese string), emoji (string).`;

  return { systemInstruction, prompt };
}

export interface HybridProRenderSlot {
  beatId: string;
  role: HybridProBeatRole;
  characterName?: string;
  characterGender: VoiceGender;
  ttsVoiceUsed: string;
  sceneId: string;
  sceneStart: number;
  sceneEnd: number;
  actualStart: number;
  actualEnd: number;
  rawVoiceDuration: number;
  fittedDuration: number;
  tempoRatio: number;
  atempoFilter: string | null;
  setptsFactor: number;
  videoPlaybackRate: number;
  text: string;
  emoji: string;
}

export interface HybridProRenderSchedule {
  slots: HybridProRenderSlot[];
  originalVideoDuration: number;
  totalOutputDuration: number;
  actualRawTtsDuration: number;
  actualFittedTtsDuration: number;
  overallPlaybackRate: number;
  overallSetptsFactor: number;
  narrationCount: number;
  dialogueCount: number;
  syncedCaptions: CaptionSegment[];
}

export function computeHybridProRenderSchedule(
  beats: HybridProBeat[],
  rawVoiceDurationsById: Record<string, number>,
  originalVideoDuration: number,
  options?: {
    minGapSec?: number;
    voiceLabelByBeatId?: Record<string, string>;
  }
): HybridProRenderSchedule {
  const safeTotal = round3(Math.max(0.5, Number.isFinite(originalVideoDuration) ? originalVideoDuration : 12));
  const minGap = Math.max(0.03, options?.minGapSec ?? 0.1);

  if (!Array.isArray(beats) || beats.length === 0) {
    return {
      slots: [],
      originalVideoDuration: safeTotal,
      totalOutputDuration: safeTotal,
      actualRawTtsDuration: 0,
      actualFittedTtsDuration: 0,
      overallPlaybackRate: 1.0,
      overallSetptsFactor: 1.0,
      narrationCount: 0,
      dialogueCount: 0,
      syncedCaptions: [],
    };
  }

  const slots: HybridProRenderSlot[] = [];
  let cursor = 0;
  let actualRawSum = 0;
  let actualFittedSum = 0;
  let narrationCount = 0;
  let dialogueCount = 0;

  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i];
    const sceneStart = round3(Math.max(0, Math.min(safeTotal - 0.12, Number(beat.start || 0))));
    const sceneEnd = round3(Math.min(safeTotal, Math.max(sceneStart + 0.12, Number(beat.end || safeTotal))));
    const sceneDur = Math.max(0.12, sceneEnd - sceneStart);

    const rawDurInput = Number(rawVoiceDurationsById[beat.id] ?? 0);
    const hasAudio = Number.isFinite(rawDurInput) && rawDurInput > 0.05;
    const rawDur = hasAudio ? round3(rawDurInput) : 0;
    actualRawSum += rawDur;

    const isLast = i === beats.length - 1;
    const pauseAfter = isLast ? 0 : minGap;
    const text = normalizeBurmeseText(cleanRecapSpokenText(beat.myanmarText || ''));
    const emoji = String(beat.emoji || (beat.role === 'dialogue' ? '💬' : '🎬')).trim() || '🎬';
    const voiceUsed = String(options?.voiceLabelByBeatId?.[beat.id] || beat.ttsVoiceUsed || beat.characterGender || 'female');

    if (beat.role === 'dialogue') dialogueCount += 1;
    else narrationCount += 1;

    // Dialogue beats preserve tighter natural visual/lip timing; narration beats compress/expand smoothly across story windows
    const minSetpts = beat.role === 'dialogue' ? 0.62 : 0.28;
    const maxSetpts = beat.role === 'dialogue' ? 1.6 : 2.8;

    if (!hasAudio) {
      const holdDur = round3(Math.max(0.25, Math.min(sceneDur, beat.role === 'dialogue' ? sceneDur : 1.5)));
      const slotStart = round3(cursor);
      const slotEnd = round3(slotStart + holdDur);
      cursor = slotEnd;
      const slotSetpts = Number(Math.min(maxSetpts, Math.max(minSetpts, holdDur / sceneDur)).toFixed(6));
      slots.push({
        beatId: beat.id,
        role: beat.role,
        ...(beat.characterName ? { characterName: beat.characterName } : {}),
        characterGender: beat.characterGender,
        ttsVoiceUsed: voiceUsed,
        sceneId: beat.sceneId || `scene_${i + 1}`,
        sceneStart,
        sceneEnd,
        actualStart: slotStart,
        actualEnd: slotEnd,
        rawVoiceDuration: 0,
        fittedDuration: 0,
        tempoRatio: 1.0,
        atempoFilter: null,
        setptsFactor: slotSetpts,
        videoPlaybackRate: Number((sceneDur / holdDur).toFixed(2)),
        text,
        emoji,
      });
      continue;
    }

    const maxSlotVoice = Math.max(0.25, sceneDur * maxSetpts - pauseAfter);
    let tempoRatio = 1.0;
    let fittedDuration = rawDur;
    if (rawDur > maxSlotVoice + 0.02) {
      tempoRatio = Number(Math.min(beat.role === 'dialogue' ? 1.48 : 1.75, rawDur / maxSlotVoice).toFixed(4));
      fittedDuration = round3(rawDur / tempoRatio);
    }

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
      role: beat.role,
      ...(beat.characterName ? { characterName: beat.characterName } : {}),
      characterGender: beat.characterGender,
      ttsVoiceUsed: voiceUsed,
      sceneId: beat.sceneId || `scene_${i + 1}`,
      sceneStart,
      sceneEnd,
      actualStart,
      actualEnd,
      rawVoiceDuration: rawDur,
      fittedDuration,
      tempoRatio,
      atempoFilter: Math.abs(tempoRatio - 1.0) >= 0.02 ? buildAtempoFilterChain(tempoRatio) : null,
      setptsFactor: slotSetpts,
      videoPlaybackRate: slotRate,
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
      ...(s.role === 'dialogue' && s.characterName ? { originalText: s.characterName } : {}),
    }));

  const totalOutputDuration = round3(Math.max(0.5, cursor));
  const overallPlaybackRate = Number(Math.max(0.2, Math.min(4.5, safeTotal / totalOutputDuration)).toFixed(2));
  const overallSetptsFactor = Number(Math.max(0.2, Math.min(4.5, totalOutputDuration / safeTotal)).toFixed(6));

  return {
    slots,
    originalVideoDuration: safeTotal,
    totalOutputDuration,
    actualRawTtsDuration: round3(actualRawSum),
    actualFittedTtsDuration: round3(actualFittedSum),
    overallPlaybackRate,
    overallSetptsFactor,
    narrationCount,
    dialogueCount,
    syncedCaptions,
  };
}

export function validateHybridProPlan(beats: HybridProBeat[]): {
  valid: boolean;
  narrationCount: number;
  dialogueCount: number;
  maleDialogueCount: number;
  femaleDialogueCount: number;
  warnings: string[];
} {
  if (!Array.isArray(beats) || beats.length === 0) {
    return {
      valid: false,
      narrationCount: 0,
      dialogueCount: 0,
      maleDialogueCount: 0,
      femaleDialogueCount: 0,
      warnings: ['Hybrid Pro beat စာရင်း မတွေ့ရှိပါ'],
    };
  }

  let narrationCount = 0;
  let dialogueCount = 0;
  let maleDialogueCount = 0;
  let femaleDialogueCount = 0;
  const warnings: string[] = [];

  for (const beat of beats) {
    if (beat.role === 'dialogue') {
      dialogueCount += 1;
      if (beat.characterGender === 'male') maleDialogueCount += 1;
      else femaleDialogueCount += 1;
    } else {
      narrationCount += 1;
    }
    if (!String(beat.myanmarText || '').trim()) {
      warnings.push(`Beat ${beat.id} စာသား ဗလာဖြစ်နေပါသည်`);
    }
    if (hasGenericDetectionLabel(beat.myanmarText) || hasGenericDetectionLabel(beat.characterName || '')) {
      warnings.push(`Beat ${beat.id} တွင် Man 1 / Woman 1 ပုံစံ ယာယီအမည် ပါဝင်နေပါသည်`);
    }
  }

  const speakable = beats.filter((b) => String(b.myanmarText || '').trim().length > 0).length;
  return {
    valid: speakable > 0 && warnings.length === 0,
    narrationCount,
    dialogueCount,
    maleDialogueCount,
    femaleDialogueCount,
    warnings,
  };
}
